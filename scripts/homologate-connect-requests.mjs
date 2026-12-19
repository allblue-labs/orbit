#!/usr/bin/env node
/**
 * Homologação visual do CN-03 — solicitações diretas e oportunidades.
 *
 *   MAPBOX_ACCESS_TOKEN=pk.… \
 *   node scripts/homologate-connect-requests.mjs <pasta-de-saída> [udid-ou-serial]
 *
 * Sobe banco descartável (imagem PG compartilhada), API e portal em modo de
 * produção, com as flags do CN-03 ligadas e o envio REGIONAL desligado.
 * Publica as empresas de Recife pela API (as mesmas do CN-02) e cria
 * solicitações de consumidores visitantes **pela API pública** — uma nova com
 * foto, uma em análise, uma recusada e uma cancelada pelo consumidor. Depois
 * captura a caixa de oportunidades no portal (Playwright) e, com um
 * dispositivo, a jornada no app: perfil → assistente → protocolo → Pedidos
 * (Light e Dark) e as oportunidades na Área do proprietário. Nada fala com
 * staging ou produção. O token da Mapbox vai só por --dart-define e é
 * mascarado na saída; ele não entra no ambiente da API nem do portal.
 */
import { randomUUID } from "node:crypto";
import { access, mkdir, writeFile } from "node:fs/promises";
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

/**
 * Foto sintética (desenho de um split com gotejamento), gerada aqui: nenhuma
 * imagem pessoal entra na evidência. Vai pela API como qualquer foto.
 */
async function samplePhoto() {
  const require = createRequire(resolve(root, "backend/package.json"));
  const sharp = require("sharp");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="720">
    <defs><linearGradient id="wall" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#e9e4da"/><stop offset="1" stop-color="#d6cfc2"/>
    </linearGradient></defs>
    <rect width="960" height="720" fill="url(#wall)"/>
    <rect x="150" y="150" width="660" height="210" rx="34" fill="#fbfbfa" stroke="#c9c6bf" stroke-width="6"/>
    <rect x="190" y="300" width="580" height="26" rx="12" fill="#e3e2de"/>
    <circle cx="740" cy="200" r="9" fill="#3fb37f"/>
    <path d="M300 370 q8 40 0 70 q-8 -30 0 -70z" fill="#6aa9d8" opacity=".85"/>
    <path d="M420 370 q8 55 0 95 q-8 -40 0 -95z" fill="#6aa9d8" opacity=".8"/>
    <path d="M560 370 q8 35 0 60 q-8 -25 0 -60z" fill="#6aa9d8" opacity=".85"/>
    <rect x="0" y="610" width="960" height="110" fill="#b9a68a"/>
    <ellipse cx="430" cy="640" rx="160" ry="16" fill="#7fa9c9" opacity=".55"/>
  </svg>`;
  const jpeg = await sharp(Buffer.from(svg)).jpeg({ quality: 82 }).toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

/** Solicitações de visitantes, criadas e enviadas pela API pública. */
async function seedRequests(env, primary, web) {
  const api = client(env);
  const photo = await samplePhoto();
  const guest = async () =>
    (
      await api("POST", "/party/sessions/guest", {
        body: { platform: "IOS" },
      })
    ).accessToken;
  const send = async (bearer, body, { withPhoto = false } = {}) => {
    let draft = await api("POST", "/connect/requests", {
      token: bearer,
      body: {
        mode: "DIRECT",
        targetSlug: primary.slug,
        localityLabel: "Boa Viagem, Recife",
        ...body,
      },
      headers: { "idempotency-key": `homolog-c-${randomUUID()}` },
    });
    if (withPhoto)
      draft = await api("POST", `/connect/requests/${draft.id}/attachments`, {
        token: bearer,
        body: { expectedVersion: draft.version, dataUri: photo },
      });
    return api("POST", `/connect/requests/${draft.id}/submit`, {
      token: bearer,
      body: { expectedVersion: draft.version },
      headers: { "idempotency-key": `homolog-s-${randomUUID()}` },
    });
  };
  const q = `?businessUnitId=${primary.unitId}`;
  const opportunity = async (code) => {
    const page = await api("GET", `/connect/company/opportunities${q}`, {
      token: web,
    });
    const found = page.items.find((item) => item.request.code === code);
    if (!found) throw new Error(`Oportunidade ${code} não chegou à empresa.`);
    return found;
  };
  const respond = async (code, action, body = {}) => {
    const item = await opportunity(code);
    await api("POST", `/connect/company/opportunities/${item.id}/${action}`, {
      token: web,
      body: { expectedVersion: item.version, ...body },
      headers: { "idempotency-key": `homolog-${action}-${randomUUID()}` },
    });
  };

  const fresh = await send(
    await guest(),
    {
      serviceCode: "AC_CLEANING",
      equipmentType: "SPLIT_HI_WALL",
      equipmentCount: 2,
      description:
        "Os dois splits do apartamento estão pingando água na parede e com " +
        "cheiro forte ao ligar. Prefiro atendimento pela manhã.",
      details: {
        propertyType: "RESIDENTIAL",
        urgency: "THIS_WEEK",
        preferredPeriod: "MORNING",
        lastService: "OVER_12_MONTHS",
      },
      site: { latitude: -8.1212, longitude: -34.9031, source: "MAP_PIN" },
    },
    { withPhoto: true },
  );
  const analysed = await send(await guest(), {
    serviceCode: "AC_INSTALLATION",
    equipmentType: "SPLIT_HI_WALL",
    equipmentCount: 1,
    description:
      "Comprei um split de 12 mil BTU para o quarto e preciso instalar. " +
      "A parede é de alvenaria e o ponto elétrico já existe.",
    details: {
      propertyType: "RESIDENTIAL",
      urgency: "FLEXIBLE",
      capacityBtu: "12000",
      infrastructureReady: true,
    },
    localityLabel: "Pina, Recife",
    site: { latitude: -8.0956, longitude: -34.8853, source: "MAP_PIN" },
  });
  await respond(analysed.code, "acknowledge");
  const declined = await send(await guest(), {
    serviceCode: "PMOC_PROGRAM",
    equipmentCount: 12,
    description:
      "Escritório com doze aparelhos precisa de PMOC e laudo para a " +
      "vigilância sanitária ainda neste mês.",
    details: { propertyType: "COMMERCIAL", urgency: "URGENT" },
    localityLabel: "Imbiribeira, Recife",
    site: { latitude: -8.1102, longitude: -34.9125, source: "MAP_PIN" },
  });
  await respond(declined.code, "decline", {
    reason: "NO_CAPACITY",
    note: "Agenda de PMOC cheia até o próximo mês.",
  });
  const consumer = await guest();
  const cancelled = await send(consumer, {
    serviceCode: "AC_CLEANING",
    equipmentType: "SPLIT_HI_WALL",
    equipmentCount: 1,
    description:
      "Higienização do split da sala antes do verão; sem pressa para marcar.",
    details: { propertyType: "RESIDENTIAL", urgency: "FLEXIBLE" },
    localityLabel: "Setúbal, Recife",
    site: { latitude: -8.1301, longitude: -34.9052, source: "MAP_PIN" },
  });
  await api("POST", `/connect/requests/${cancelled.id}/cancel`, {
    token: consumer,
    body: { expectedVersion: cancelled.version },
    headers: { "idempotency-key": `homolog-x-${randomUUID()}` },
  });

  // Regional segue fechado até o CN-07: rascunho existe, envio não.
  const regional = await guest();
  const draft = await api("POST", "/connect/requests", {
    token: regional,
    body: {
      mode: "REGIONAL",
      serviceCode: "AC_CLEANING",
      equipmentType: "SPLIT_HI_WALL",
      equipmentCount: 1,
      description: "Pedido regional só para provar que o envio está fechado.",
      details: { propertyType: "RESIDENTIAL", urgency: "FLEXIBLE" },
      localityLabel: "Boa Viagem, Recife",
      site: { latitude: -8.1212, longitude: -34.9031, source: "MAP_PIN" },
    },
    headers: { "idempotency-key": `homolog-r-${randomUUID()}` },
  });
  const blocked = await fetch(
    `${env.ORBIT_API_URL}/connect/requests/${draft.id}/submit`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${regional}`,
        "idempotency-key": `homolog-rs-${randomUUID()}`,
      },
      body: JSON.stringify({ expectedVersion: draft.version }),
    },
  );
  const blockedBody = await blocked.json().catch(() => ({}));
  console.log(
    `regional: envio → ${blocked.status} ${blockedBody?.error?.code ?? ""}`,
  );
  if (blocked.ok)
    throw new Error("Envio regional não pode sair antes do CN-07.");

  const page = await api("GET", `/connect/company/opportunities${q}`, {
    token: web,
  });
  console.log(
    `caixa da empresa: ${page.items
      .map((item) => `${item.request.code}=${item.status}`)
      .join(", ")}`,
  );
  return { fresh: fresh.code, freshId: (await opportunity(fresh.code)).id };
}

/**
 * Atendente só com `connect.request.read` (CN-03, fechamento): sem gestão do
 * perfil, o portal precisa abrir o Connect direto na caixa de oportunidades.
 */
async function seedRequestReader(env, primary, web) {
  const api = client(env);
  const roles = await api("GET", "/organizations/current/roles", {
    token: web,
  });
  const list = Array.isArray(roles) ? roles : (roles?.items ?? []);
  const role =
    list.find((item) => !/owner|propriet/i.test(`${item.key} ${item.name}`)) ??
    list[0];
  const email = `atendimento.${randomUUID().slice(0, 8)}@orbit.local`;
  const created = await api("POST", "/organizations/current/team/members", {
    token: web,
    body: {
      email,
      firstName: "Atendimento",
      lastName: "Connect",
      roleId: role.id,
      businessUnitIds: [primary.unitId],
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
  const session = await api("POST", "/identity/login", {
    body: { email, password, client: "WEB" },
  });
  // A API confirma o corte: lê oportunidades, não lê o perfil comercial.
  const q = `?businessUnitId=${primary.unitId}`;
  await api("GET", `/connect/company/opportunities${q}`, {
    token: session.accessToken,
  });
  const profile = await fetch(
    `${env.ORBIT_API_URL}/connect/company/profile${q}`,
    { headers: { authorization: `Bearer ${session.accessToken}` } },
  );
  console.log(`atendente só-leitura: perfil → ${profile.status}`);
  if (profile.ok) throw new Error("Atendente não pode ler o perfil comercial.");
  return { email, password };
}

async function signIn(page, email, password) {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).first().fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  // O destino depende do papel (painel, operações…): basta sair do login.
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
    timeout: 60_000,
  });
  await page.waitForLoadState("networkidle");
}

async function dismissBiometrics(page) {
  const later = page.getByRole("button", { name: "Agora não" });
  await later
    .waitFor({ timeout: 15_000 })
    .then(() => later.click())
    .catch(() => {});
}

/** Fechamento do CN-03: link direto e acesso só por `connect.request.read`. */
async function closingEvidence(env, codes, reader) {
  const require = createRequire(resolve(root, "frontend/package.json"));
  const { chromium } = require("@playwright/test");
  const browser = await chromium
    .launch()
    .catch(() => chromium.launch({ channel: "chrome" }));
  try {
    const context = await browser.newContext({
      baseURL: env.ORBIT_WEB_URL,
      locale: "pt-BR",
      viewport: { width: 1440, height: 960 },
    });
    const page = await context.newPage();
    await signIn(page, reader.email, reader.password);
    // Primeiro acesso: o guia de boas-vindas cobre a tela.
    const guide = page.getByRole("dialog", { name: "Seu espaço começa aqui" });
    await guide
      .waitFor({ timeout: 15_000 })
      .then(() =>
        guide.getByRole("button", { name: "Pular e fazer depois" }).click(),
      )
      .catch(() => {});
    if (new URL(page.url()).pathname !== "/connect")
      throw new Error(`Atendente entrou por ${page.url()}, não pelo Connect.`);
    // Menu recolhido: o item é o link para /connect (rótulo em dica).
    const nav = page.locator('nav a[href="/connect"]').first();
    await nav.waitFor({ timeout: 30_000 }).catch(async (error) => {
      console.log(
        `atendente: sem menu Connect em ${new URL(page.url()).pathname}`,
      );
      await page.screenshot({
        path: `${out}/web-erro-atendente.png`,
        fullPage: true,
      });
      throw error;
    });
    // Link de notificação: abre a oportunidade, sem passar pela lista.
    await page.goto(`/connect?oportunidade=${codes.freshId}`);
    await dismissBiometrics(page);
    await page
      .getByText("Descrição do consumidor")
      .waitFor({ timeout: 60_000 });
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(800);
    if (await page.getByRole("tab", { name: "Perfil" }).count())
      throw new Error("Atendente não pode ver as abas do perfil.");
    await page.screenshot({
      path: `${out}/web-05-atendente-link-direto.png`,
      fullPage: true,
    });
    console.log("portal (atendente): menu Connect + link direto");
  } finally {
    await browser.close();
  }
}

async function webEvidence(env, codes) {
  const require = createRequire(resolve(root, "frontend/package.json"));
  const { chromium } = require("@playwright/test");
  const browser = await chromium
    .launch()
    .catch(() => chromium.launch({ channel: "chrome" }));
  try {
    const context = await browser.newContext({
      baseURL: env.ORBIT_WEB_URL,
      locale: "pt-BR",
      viewport: { width: 1440, height: 960 },
    });
    const page = await context.newPage();
    await page.goto("/login");
    await page.getByLabel(/e-?mail/i).fill(env.OWNER_EMAIL);
    await page.getByLabel(/senha/i).first().fill(env.OWNER_PASSWORD);
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await page.waitForURL(/\/(dashboard|)$/, { timeout: 60_000 });
    const guide = page.getByRole("dialog", { name: "Seu espaço começa aqui" });
    if (await guide.isVisible().catch(() => false))
      await guide.getByRole("button", { name: "Pular e fazer depois" }).click();
    await page.goto("/connect");
    // Convite de biometria do login: modal, esconde a página até fechar.
    const later = page.getByRole("button", { name: "Agora não" });
    await later
      .waitFor({ timeout: 15_000 })
      .then(() => later.click())
      .catch(() => {});
    const list = page.getByRole("list", { name: "Oportunidades recebidas" });
    await list.waitFor({ timeout: 60_000 }).catch(async (error) => {
      await page.screenshot({ path: `${out}/web-erro.png`, fullPage: true });
      throw error;
    });
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    await page.screenshot({
      path: `${out}/web-01-oportunidades-lista.png`,
      fullPage: true,
    });

    await list.getByText(codes.fresh).click();
    await page.getByText("Descrição do consumidor").waitFor();
    await page.waitForLoadState("networkidle");
    await page
      .locator("img[alt]")
      .last()
      .waitFor({ timeout: 15_000 })
      .catch(() => {});
    await page.waitForTimeout(800);
    await page.screenshot({
      path: `${out}/web-02-oportunidade-detalhe-foto.png`,
      fullPage: true,
    });

    await page.getByRole("button", { name: "Recusar" }).click();
    await page.getByRole("dialog").waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/web-03-recusa-motivo.png` });
    await page.getByRole("button", { name: "Voltar" }).click();

    await page.getByRole("combobox", { name: "Filtrar por situação" }).click();
    await page.getByRole("option", { name: "Recusadas" }).click();
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(600);
    await page.screenshot({
      path: `${out}/web-04-filtro-recusadas.png`,
      fullPage: true,
    });
    console.log("portal: 4 capturas");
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
    CONNECT_REQUEST_INTERVAL_MS: "3000",
    ...styles,
  });
  await withHttpTestStack(env, { compiled, web: true }, async (stack) => {
    const { companies, web } = await seedCompanies(stack);
    const primary = companies.find((company) => company.primary);
    const codes = await seedRequests(stack, primary, web);
    const reader = await seedRequestReader(stack, primary, web);
    if (process.env.ORBIT_HOMOLOGATION_SKIP_WEB !== "1") {
      await webEvidence(stack, codes);
      await closingEvidence(stack, codes, reader);
    }
    if (process.env.ORBIT_HOMOLOGATION_HOLD === "1") {
      await writeFile(
        `${out}/stack.json`,
        JSON.stringify({ api: stack.ORBIT_API_URL, web: stack.ORBIT_WEB_URL }),
      );
      console.log(`pilha no ar: ${stack.ORBIT_API_URL}`);
      while (
        !(await access(`${out}/.release`).then(
          () => true,
          () => false,
        ))
      )
        await new Promise((done) => setTimeout(done, 2000));
      return;
    }
    if (device)
      await runMobileHomologation({
        env: stack,
        out,
        device,
        token,
        test: "integration_test/connect_requests_homologation_test.dart",
        defines: {
          ORBIT_CONNECT_SLUG: primary.slug,
          ORBIT_OPPORTUNITY_CODE: codes.fresh,
        },
      });
  });
});
