#!/usr/bin/env node
/**
 * Homologação do CN-04 — conversas contextuais entre consumidor e empresa.
 *
 *   MAPBOX_ACCESS_TOKEN=pk.… \
 *   node scripts/homologate-connect-conversations.mjs <pasta-de-saída> [udid-ou-serial]
 *
 * Sobe banco descartável, API e portal locais (nada fala com staging nem com
 * produção), com as flags do CN-03 e do CN-04 ligadas. Pela API pública:
 * um visitante envia uma solicitação direta, a empresa responde (ciência
 * implícita), o visitante responde, e o roteiro confere o isolamento —
 * outro visitante, ninguém e um atendente de outra unidade não enxergam a
 * conversa — e o corte de conteúdo depois da recusa. Depois captura o painel
 * de conversa no portal (claro e escuro) e, com um dispositivo, as duas
 * pontas no app. O token da Mapbox vai só por --dart-define e é mascarado.
 */
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import {
  root,
  withIntegrationEnvironment,
} from "./lib/integration-environment.mjs";
import { withHttpTestStack } from "./lib/http-test-stack.mjs";
import {
  client,
  runMobileHomologation,
  seedCompanies,
} from "./lib/connect-homologation.mjs";

const [outArg, device] = process.argv.slice(2);
if (!outArg) throw new Error("Informe a pasta de saída.");
const out = resolve(outArg);
const token = process.env.MAPBOX_ACCESS_TOKEN ?? "";
const styles = {
  CONNECT_MAPBOX_STYLE_LIGHT: process.env.CONNECT_MAPBOX_STYLE_LIGHT ?? "",
  CONNECT_MAPBOX_STYLE_DARK: process.env.CONNECT_MAPBOX_STYLE_DARK ?? "",
};
if (device && !token.startsWith("pk."))
  throw new Error("Defina MAPBOX_ACCESS_TOKEN (pk.) para o app.");
delete process.env.MAPBOX_ACCESS_TOKEN;
await mkdir(out, { recursive: true });

const check = (ok, message) => {
  if (!ok) throw new Error(`Falhou: ${message}`);
  console.log(`ok — ${message}`);
};

/** Status HTTP e código de erro, sem lançar (para os casos negativos). */
async function raw(env, method, path, { bearer, body } = {}) {
  const response = await fetch(`${env.ORBIT_API_URL}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      ...(method === "POST" ? { "idempotency-key": randomUUID() } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json().catch(() => ({}));
  return { status: response.status, code: json?.error?.code ?? "" };
}

async function guest(api) {
  return (
    await api("POST", "/party/sessions/guest", { body: { platform: "IOS" } })
  ).accessToken;
}

async function directRequest(api, bearer, slug, description) {
  const draft = await api("POST", "/connect/requests", {
    token: bearer,
    body: {
      mode: "DIRECT",
      targetSlug: slug,
      serviceCode: "AC_CLEANING",
      equipmentType: "SPLIT_HI_WALL",
      equipmentCount: 1,
      description,
      details: { propertyType: "RESIDENTIAL", urgency: "THIS_WEEK" },
      localityLabel: "Boa Viagem, Recife",
      site: { latitude: -8.1212, longitude: -34.9031, source: "MAP_PIN" },
    },
    headers: { "idempotency-key": `homolog-c-${randomUUID()}` },
  });
  return api("POST", `/connect/requests/${draft.id}/submit`, {
    token: bearer,
    body: { expectedVersion: draft.version },
    headers: { "idempotency-key": `homolog-s-${randomUUID()}` },
  });
}

/** Atendente só com `connect.request.read`, preso a uma unidade. */
async function unitReader(env, web, unitId) {
  const api = client(env);
  const roles = await api("GET", "/organizations/current/roles", {
    token: web,
  });
  const list = Array.isArray(roles) ? roles : (roles?.items ?? []);
  const role =
    list.find((item) => !/owner|propriet/i.test(`${item.key} ${item.name}`)) ??
    list[0];
  const email = `outra.unidade.${randomUUID().slice(0, 8)}@orbit.local`;
  const created = await api("POST", "/organizations/current/team/members", {
    token: web,
    body: {
      email,
      firstName: "Outra",
      lastName: "Unidade",
      roleId: role.id,
      businessUnitIds: [unitId],
      useRoleDefaults: false,
      permissions: ["connect.request.read"],
      allowedSurfaces: ["WEB"],
    },
  });
  const password = `Orbit#${randomUUID().replaceAll("-", "")}A1`;
  const first = await api("POST", "/identity/login", {
    body: { email, password: created.temporaryPassword, client: "WEB" },
  });
  await api("POST", "/identity/me/password", {
    token: first.accessToken,
    body: { currentPassword: created.temporaryPassword, newPassword: password },
  });
  return (
    await api("POST", "/identity/login", {
      body: { email, password, client: "WEB" },
    })
  ).accessToken;
}

async function seedConversations(env, primary, other, web) {
  const api = client(env);
  const consumer = await guest(api);
  const request = await directRequest(
    api,
    consumer,
    primary.slug,
    "O split do quarto pinga água na parede e faz barulho ao ligar. " +
      "Prefiro atendimento pela manhã.",
  );
  const list = await api(
    "GET",
    `/connect/company/conversations?businessUnitId=${primary.unitId}`,
    { token: web },
  );
  const conversation = list.items.find(
    (item) => item.request.code === request.code,
  );
  check(conversation, `conversa criada com a solicitação ${request.code}`);
  check(conversation.status === "OPEN", "conversa nasce aberta");

  // Antes da empresa responder, o consumidor fica limitado (anti-spam).
  const companyMessage = (body) =>
    api("POST", `/connect/company/conversations/${conversation.id}/messages`, {
      token: web,
      body: { body },
      headers: { "idempotency-key": `homolog-m-${randomUUID()}` },
    });
  const key = `homolog-p-${randomUUID()}`;
  const partyMessage = (body, idempotencyKey = key) =>
    api("POST", `/connect/conversations/${conversation.id}/messages`, {
      token: consumer,
      body: { body },
      headers: { "idempotency-key": idempotencyKey },
    });

  await companyMessage(
    "Olá! Consigo passar amanhã às 9h para avaliar. Fica bom para você?",
  );
  const opportunity = await api(
    "GET",
    `/connect/company/opportunities/${conversation.recipientId}`,
    { token: web },
  );
  check(
    opportunity.status === "ACKNOWLEDGED",
    "primeira mensagem da empresa registra a ciência (implícita)",
  );

  const mine = await api("GET", "/connect/conversations", { token: consumer });
  // Linhas de sistema (entrega, ciência) também contam como novidade.
  check(
    mine.items[0]?.unreadCount >= 1,
    `consumidor vê não lidas (${mine.items[0]?.unreadCount})`,
  );
  const first = await partyMessage("Fica ótimo, obrigado! Portaria principal.");
  const replay = await partyMessage(
    "Fica ótimo, obrigado! Portaria principal.",
  );
  check(
    replay.replayed === true && replay.message.id === first.message.id,
    "reenvio com a mesma chave devolve a mesma mensagem (idempotente)",
  );
  const second = await raw(
    env,
    "POST",
    `/connect/conversations/${conversation.id}/messages`,
    { bearer: consumer, body: { body: "Outro texto" } },
  );
  check(second.status === 201, "mensagem nova com chave nova é aceita");

  const page = await api(
    "GET",
    `/connect/conversations/${conversation.id}/messages?after=0&limit=2`,
    { token: consumer },
  );
  check(
    page.items.length === 2 && page.pollAfterMs === 5000,
    "paginação por seq e intervalo de consulta da conversa aberta (5 s)",
  );
  await api("POST", `/connect/conversations/${conversation.id}/read`, {
    token: consumer,
    body: { seq: page.latestSeq },
  });

  // Isolamento.
  const stranger = await guest(api);
  const otherParty = await raw(
    env,
    "GET",
    `/connect/conversations/${conversation.id}`,
    { bearer: stranger },
  );
  check(otherParty.status === 404, "outro visitante recebe 404");
  const strangerList = await api("GET", "/connect/conversations", {
    token: stranger,
  });
  check(strangerList.items.length === 0, "outro visitante lista 0 conversas");
  const anonymous = await raw(
    env,
    "GET",
    `/connect/conversations/${conversation.id}`,
  );
  check(anonymous.status === 401, "sem sessão recebe 401");
  const reader = await unitReader(env, web, other.unitId);
  const crossUnit = await raw(
    env,
    "GET",
    `/connect/company/opportunities/${conversation.recipientId}/conversation`,
    { bearer: reader },
  );
  check(
    crossUnit.status === 404 || crossUnit.status === 403,
    `atendente de outra unidade não lê a conversa (${crossUnit.status})`,
  );
  const crossUnitList = await api("GET", "/connect/company/conversations", {
    token: reader,
  });
  check(
    !crossUnitList.items.some((item) => item.id === conversation.id),
    "atendente de outra unidade não lista a conversa",
  );
  const partyAsCompany = await raw(
    env,
    "GET",
    `/connect/company/conversations/${conversation.id}/messages`,
    { bearer: consumer },
  );
  check(
    partyAsCompany.status === 401 || partyAsCompany.status === 403,
    `sessão de visitante não usa a rota da empresa (${partyAsCompany.status})`,
  );

  const terms = await api("GET", "/connect/company/provider-terms", {
    token: web,
  });
  console.log(
    `termos do prestador: exigido=${terms.required}, versão=${terms.currentVersion ?? "—"}`,
  );

  // Uma segunda solicitação fica aberta para o portal.
  const consumer2 = await guest(api);
  const open = await directRequest(
    api,
    consumer2,
    primary.slug,
    "Preciso instalar um split de 12 mil BTU no quarto; o ponto elétrico " +
      "já existe e a parede é de alvenaria.",
  );
  const list2 = await api(
    "GET",
    `/connect/company/conversations?businessUnitId=${primary.unitId}`,
    { token: web },
  );
  const openConversation = list2.items.find(
    (item) => item.request.code === open.code,
  );
  await api(
    "POST",
    `/connect/company/conversations/${openConversation.id}/messages`,
    {
      token: web,
      body: { body: "Boa tarde! Qual o modelo do aparelho?" },
      headers: { "idempotency-key": `homolog-m-${randomUUID()}` },
    },
  );
  await api("POST", `/connect/conversations/${openConversation.id}/messages`, {
    token: consumer2,
    body: {
      body: "É um inverter de 12.000 BTU, ainda na caixa. Posso mandar foto.",
    },
    headers: { "idempotency-key": `homolog-p-${randomUUID()}` },
  });

  // Recusa: só leitura para as duas pontas; a empresa perde o conteúdo do
  // consumidor.
  await api(
    "POST",
    `/connect/company/opportunities/${conversation.recipientId}/decline`,
    {
      token: web,
      body: {
        expectedVersion: opportunity.version,
        reason: "NO_CAPACITY",
        note: "Agenda cheia nesta semana.",
      },
      headers: { "idempotency-key": `homolog-d-${randomUUID()}` },
    },
  );
  const blocked = await raw(
    env,
    "POST",
    `/connect/conversations/${conversation.id}/messages`,
    { bearer: consumer, body: { body: "Ainda dá?" } },
  );
  check(
    blocked.status === 409 && blocked.code === "CONNECT_CONVERSATION_READ_ONLY",
    "depois da recusa, enviar → 409 CONNECT_CONVERSATION_READ_ONLY",
  );
  const companyView = await api(
    "GET",
    `/connect/company/conversations/${conversation.id}/messages`,
    { token: web },
  );
  check(
    companyView.conversation.status === "READ_ONLY" &&
      !companyView.items.some((item) => item.senderSide === "PARTY") &&
      companyView.conversation.hiddenMessageCount >= 2,
    `empresa perde o conteúdo do consumidor (ocultas=${companyView.conversation.hiddenMessageCount})`,
  );
  check(
    companyView.pollAfterMs === 60000,
    "conversa somente leitura consulta a cada 60 s",
  );
  const partyView = await api(
    "GET",
    `/connect/conversations/${conversation.id}/messages`,
    { token: consumer },
  );
  check(
    partyView.items.some((item) => item.senderSide === "PARTY") &&
      partyView.items.some((item) => item.senderSide === "COMPANY"),
    "consumidor mantém o histórico completo",
  );
  return {
    openRecipient: openConversation.recipientId,
    declinedRecipient: conversation.recipientId,
  };
}

async function webEvidence(env, ids) {
  const require = createRequire(resolve(root, "frontend/package.json"));
  const { chromium } = require("@playwright/test");
  const browser = await chromium
    .launch()
    .catch(() => chromium.launch({ channel: "chrome" }));
  try {
    for (const scheme of ["light", "dark"]) {
      const context = await browser.newContext({
        baseURL: env.ORBIT_WEB_URL,
        locale: "pt-BR",
        colorScheme: scheme,
        viewport: { width: 1440, height: 1100 },
      });
      const page = await context.newPage();
      await page.goto("/login");
      await page.getByLabel(/e-?mail/i).fill(env.OWNER_EMAIL);
      await page.getByLabel(/senha/i).first().fill(env.OWNER_PASSWORD);
      await page.getByRole("button", { name: "Entrar", exact: true }).click();
      await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
        timeout: 60_000,
      });
      const guide = page.getByRole("dialog", {
        name: "Seu espaço começa aqui",
      });
      await guide
        .waitFor({ timeout: 10_000 })
        .then(() =>
          guide.getByRole("button", { name: "Pular e fazer depois" }).click(),
        )
        .catch(() => {});
      const suffix = scheme === "dark" ? "-dark" : "";
      if (scheme === "light") {
        await page.goto("/connect");
        const later = page.getByRole("button", { name: "Agora não" });
        await later
          .waitFor({ timeout: 10_000 })
          .then(() => later.click())
          .catch(() => {});
        await page
          .getByRole("list", { name: "Oportunidades recebidas" })
          .waitFor({ timeout: 60_000 });
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(600);
        await page.screenshot({
          path: `${out}/web-10-oportunidades-mensagens-novas.png`,
          fullPage: true,
        });
      }
      await page.goto(`/connect?oportunidade=${ids.openRecipient}`);
      const later = page.getByRole("button", { name: "Agora não" });
      await later
        .waitFor({ timeout: 10_000 })
        .then(() => later.click())
        .catch(() => {});
      const panel = page.getByLabel("Conversa com o consumidor");
      await panel.waitFor({ timeout: 60_000 });
      await page.getByText("inverter de 12.000 BTU").waitFor();
      // Página inteira a partir do topo: com a página rolada, o cabeçalho
      // fixo apareceria no meio da captura.
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(800);
      await page.screenshot({
        path: `${out}/web-11-conversa-aberta${suffix}.png`,
        fullPage: true,
      });
      if (scheme === "light") {
        const input = page.getByLabel("Mensagem", { exact: true });
        await input.fill(
          "Pode mandar, por favor. Meu WhatsApp é 81 98888-0000",
        );
        await page.waitForTimeout(500);
        await page.screenshot({
          path: `${out}/web-12-aviso-contato.png`,
          fullPage: true,
        });
        await input.fill("Pode mandar a foto por aqui, por favor.");
        await page.getByRole("button", { name: "Enviar", exact: true }).click();
        await page
          .getByText("Pode mandar a foto por aqui, por favor.")
          .last()
          .waitFor();
        await page.waitForTimeout(800);
        await page.screenshot({
          path: `${out}/web-13-empresa-respondeu.png`,
          fullPage: true,
        });
        await page.getByLabel("Denunciar comunicação abusiva").click();
        await page.getByRole("dialog").waitFor();
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${out}/web-14-denuncia.png` });
        await page.keyboard.press("Escape");
      }
      await page.goto(`/connect?oportunidade=${ids.declinedRecipient}`);
      await page.getByLabel("Conversa com o consumidor").waitFor({
        timeout: 60_000,
      });
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(800);
      await page.screenshot({
        path: `${out}/web-15-conversa-somente-leitura${suffix}.png`,
        fullPage: true,
      });
      await context.close();
    }
    console.log("portal: capturas claro e escuro");
  } finally {
    await browser.close();
  }
}

await withIntegrationEnvironment(async ({ env, compiled }) => {
  Object.assign(env, {
    CONNECT_PUBLIC_ENABLED: "true",
    CONNECT_PROFILES_ENABLED: "true",
    PARTY_IDENTITY_ENABLED: "true",
    CONNECT_REQUESTS_ENABLED: "true",
    CONNECT_REGIONAL_REQUESTS_ENABLED: "false",
    CONNECT_CONVERSATIONS_ENABLED: "true",
    // B-06: termos do prestador sem versão publicada; o aceite não é exigido.
    CONNECT_PROVIDER_TERMS_REQUIRED: "false",
    CONNECT_REQUEST_INTERVAL_MS: "3000",
    ...styles,
  });
  await withHttpTestStack(env, { compiled, web: true }, async (stack) => {
    const { companies, web } = await seedCompanies(stack);
    const primary = companies.find((company) => company.primary);
    const other = companies.find((company) => !company.primary);
    const ids = await seedConversations(stack, primary, other, web);
    if (process.env.ORBIT_HOMOLOGATION_SKIP_WEB !== "1")
      await webEvidence(stack, ids);
    if (device)
      await runMobileHomologation({
        env: stack,
        out,
        device,
        token,
        test: "integration_test/connect_conversations_homologation_test.dart",
        defines: { ORBIT_CONNECT_SLUG: primary.slug },
      });
  });
});
