#!/usr/bin/env node
/**
 * Homologação do CN-05 — propostas, negociação e contratação.
 *
 *   MAPBOX_ACCESS_TOKEN=pk.… \
 *   node scripts/homologate-connect-proposals.mjs <pasta-de-saída> [udid-ou-serial]
 *
 * Sobe banco descartável, API e portal locais (nada fala com staging nem com
 * produção) com as flags do CN-03 ao CN-05 ligadas. Pela API real: o
 * visitante recebe e negocia a proposta sem conta (ajuste → nova versão),
 * a contratação exige conta (conversão preserva pedido e propostas), versões
 * substituídas e retiradas não são aceitas, dois aceites simultâneos geram
 * um único contrato, o contato vai só para a empresa contratada, a conversão
 * ERP é idempotente e sem lançamento financeiro, e o isolamento entre
 * visitantes e unidades se mantém. Depois captura o portal (claro e escuro)
 * e, com um dispositivo, as duas pontas no app.
 *
 * Único atalho: o ambiente local não tem provedor de e-mail, então o código
 * da conta é registrado direto pela função do banco
 * (`app_party_create_account_challenge`) com um código conhecido; a
 * conclusão (`POST /party/accounts/complete`) é a rota real. A entrega do
 * código por e-mail está coberta no e2e do backend.
 */
import { createHmac, randomUUID } from "node:crypto";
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

/** Código conhecido pelo roteiro e pelo teste do app (só neste banco). */
const ACCOUNT_CODE = "246813";
const day = 24 * 3600 * 1000;

const check = (ok, message) => {
  if (!ok) throw new Error(`Falhou: ${message}`);
  console.log(`ok — ${message}`);
};

/** Status HTTP, código de erro e dados, sem lançar. */
async function raw(env, method, path, { bearer, body, key } = {}) {
  const response = await fetch(`${env.ORBIT_API_URL}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      ...(method === "POST" ? { "idempotency-key": key ?? randomUUID() } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json().catch(() => ({}));
  return {
    status: response.status,
    code: json?.error?.code ?? "",
    data: json?.data ?? json,
  };
}

const CONTENT = (over = {}) => ({
  kind: "SERVICE_QUOTE",
  title: "Higienização completa de 2 splits",
  summary:
    "Limpeza com bomba de alta pressão, bactericida e revisão elétrica dos dois aparelhos.",
  items: [
    {
      kind: "SERVICE",
      description: "Higienização split 12 mil BTU",
      unit: "UN",
      quantity: "1",
      unitPrice: "250.00",
    },
    {
      kind: "MATERIAL",
      description: "Bactericida",
      unit: "L",
      quantity: "1.5",
      unitPrice: "10.05",
    },
    {
      kind: "FEE",
      description: "Deslocamento",
      unit: "UN",
      quantity: "1",
      unitPrice: "35.00",
    },
  ],
  discount: "15.08",
  discountReason: "Primeiro atendimento",
  paymentTerms: "50% na aprovação e 50% na conclusão",
  paymentMethods: ["PIX", "CREDIT_CARD"],
  maxInstallments: 3,
  validUntil: new Date(Date.now() + 7 * day).toISOString(),
  availabilityNote: "Manhãs de segunda a sexta",
  estimatedDuration: "2 horas",
  warrantyDays: 90,
  warrantyTerms: "Garantia do serviço executado.",
  materialsIncluded: true,
  notes: "Deixar acesso livre à condensadora.",
  limitations: "Não inclui troca de peças.",
  ...over,
});

async function guest(api) {
  return api("POST", "/party/sessions/guest", { body: { platform: "IOS" } });
}

async function directRequest(api, bearer, slug, description) {
  const draft = await api("POST", "/connect/requests", {
    token: bearer,
    body: {
      mode: "DIRECT",
      targetSlug: slug,
      serviceCode: "AC_CLEANING",
      equipmentType: "SPLIT_HI_WALL",
      equipmentCount: 2,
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

/** Atendente só com leitura do Connect, preso a outra unidade. */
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
      permissions: [
        "connect.request.read",
        "connect.proposal.manage",
        "connect.contract.convert",
      ],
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

/**
 * Registra o desafio de conta com o código conhecido pela função do banco
 * (sem provedor de e-mail local). O hash é o mesmo do PartyTokenService.
 */
async function registerChallenge(env, { challengeId, partyId, email }) {
  const require = createRequire(resolve(root, "backend/package.json"));
  const { Client } = require("pg");
  const db = new Client({ connectionString: env.DATABASE_URL });
  await db.connect();
  try {
    const key = createHmac("sha256", env.JWT_ACCESS_SECRET)
      .update("orbit/party/challenge/v1")
      .digest();
    const hash = createHmac("sha256", key)
      .update(`${challengeId}:${ACCOUNT_CODE}`)
      .digest("hex");
    const { rows } = await db.query(
      `SELECT app_party_create_account_challenge($1::uuid, $2::uuid, $3, $4,
         now() + interval '10 minutes') AS created`,
      [challengeId, partyId, email.trim().toLowerCase(), hash],
    );
    if (rows[0]?.created !== true)
      throw new Error("Desafio de conta não foi criado.");
  } finally {
    await db.end();
  }
}

async function uuidV7(env) {
  const require = createRequire(resolve(root, "backend/package.json"));
  const { Client } = require("pg");
  const db = new Client({ connectionString: env.DATABASE_URL });
  await db.connect();
  try {
    return (await db.query("SELECT app_uuid_v7() AS id")).rows[0].id;
  } finally {
    await db.end();
  }
}

/** Visitante vira conta pela rota real de conclusão; devolve o novo token. */
async function toAccount(env, session, label) {
  const api = client(env);
  const config = await api("GET", "/connect/config");
  const email = `cn05.${label}.${randomUUID().slice(0, 8)}@orbit.local`;
  const challengeId = await uuidV7(env);
  await registerChallenge(env, {
    challengeId,
    partyId: session.party.id,
    email,
  });
  const done = await api("POST", "/party/accounts/complete", {
    token: session.accessToken,
    body: {
      challengeId,
      code: ACCOUNT_CODE,
      termsVersion: config.legal.termsVersion,
      privacyVersion: config.legal.privacyVersion,
    },
  });
  return { ...session, accessToken: done.accessToken, email, done };
}

const CONTACT = {
  fullName: "Ana Beatriz Souza",
  phone: "81999990000",
  address: {
    street: "Rua dos Navegantes",
    number: "1200",
    complement: "apto 802",
    district: "Boa Viagem",
    city: "Recife",
    state: "PE",
    postalCode: "51021-010",
  },
};

async function seedProposals(env, primary, other, web) {
  const api = client(env);
  const opportunityFor = async (code) =>
    (
      await api(
        "GET",
        "/connect/company/opportunities",
        { token: web },
      )
    ).items.find((item) => item.request.code === code);
  const company = (method, path, body) =>
    api(method, `/connect/company${path}`, { token: web, body });
  const sendProposal = async (opportunityId, over = {}, fromLatest = false) => {
    const draft = await company(
      "POST",
      `/opportunities/${opportunityId}/proposals`,
      fromLatest ? { fromLatest: true } : { content: CONTENT(over) },
    );
    const ready = fromLatest
      ? await company("PATCH", `/proposals/${draft.id}`, {
          expectedRowVersion: draft.rowVersion,
          content: CONTENT(over),
        })
      : draft;
    return company("POST", `/proposals/${ready.id}/send`);
  };

  // 1) Visitante pede; a empresa calcula e envia (sem conta do consumidor).
  const consumer = await guest(api);
  const request = await directRequest(
    api,
    consumer.accessToken,
    primary.slug,
    "Os dois splits do apartamento pingam água e têm cheiro forte ao ligar.",
  );
  const opportunity = await opportunityFor(request.code);
  check(opportunity, `oportunidade ${request.code} chegou à empresa`);
  const context = await company(
    "GET",
    `/opportunities/${opportunity.id}/commercial-context`,
  );
  check(
    context.schema === "orbit.connect.commercial-context" &&
      context.request?.code === request.code,
    `contexto comercial versionado para IA (${context.schema} v${context.version}), sem LLM`,
  );
  const preview = await company("POST", "/proposals/preview", CONTENT());
  check(
    preview.totals.total === "285.00",
    `pré-visualização calculada no servidor: total ${preview.totals.total} (1,5 × 10,05 = 15,08, HALF_UP)`,
  );
  const v1 = await sendProposal(opportunity.id);
  check(
    v1.status === "SENT" && v1.version === 1 && v1.totals.total === "285.00",
    "versão 1 enviada, imutável, total R$ 285,00",
  );

  const partyList = await api("GET", `/connect/proposals?requestId=${request.id}`, {
    token: consumer.accessToken,
  });
  check(
    partyList.items.length === 1 && partyList.items[0].acceptable,
    "visitante vê a proposta vigente sem cadastro",
  );
  const viewed = await api("GET", `/connect/proposals/${v1.id}`, {
    token: consumer.accessToken,
  });
  check(viewed.status === "VIEWED", "abrir a proposta registra a visualização");

  // 2) Negociação pela conversa → nova versão.
  const adjustKey = `homolog-adj-${randomUUID()}`;
  const adjust = () =>
    raw(env, "POST", `/connect/proposals/${v1.id}/adjustments`, {
      bearer: consumer.accessToken,
      key: adjustKey,
      body: { body: "Consegue incluir a limpeza da condensadora no mesmo valor?" },
    });
  const firstAdjust = await adjust();
  const replayAdjust = await adjust();
  check(
    firstAdjust.status < 300 && replayAdjust.status < 300,
    "pedido de ajuste aceito e idempotente pela mesma chave",
  );
  const conversations = await api("GET", "/connect/conversations", {
    token: consumer.accessToken,
  });
  const conversation = conversations.items.find(
    (item) => item.request.code === request.code,
  );
  const messages = await api(
    "GET",
    `/connect/conversations/${conversation.id}/messages?after=0&limit=50`,
    { token: consumer.accessToken },
  );
  const adjustMessages = messages.items.filter(
    (item) => item.proposalId === v1.id && item.kind === "TEXT",
  );
  check(
    adjustMessages.length === 1 &&
      adjustMessages[0].body.startsWith("Pedido de ajuste — versão 1") &&
      messages.items.some((item) => item.systemCode === "PROPOSAL_SENT"),
    "ajuste vira uma única mensagem na conversa ligada à versão 1; envio tem linha informativa",
  );
  const v2 = await sendProposal(
    opportunity.id,
    { discount: "35.08", discountReason: "Condensadora incluída" },
    true,
  );
  check(
    v2.version === 2 && v2.totals.total === "265.00",
    `versão 2 enviada com o ajuste: total ${v2.totals.total}`,
  );
  const old = await api("GET", `/connect/proposals/${v1.id}`, {
    token: consumer.accessToken,
  });
  check(old.status === "SUPERSEDED", "versão 1 fica substituída");

  // 3) Contratar exige conta; a conversão preserva pedido e propostas.
  const guestAccept = await raw(env, "POST", `/connect/proposals/${v2.id}/accept`, {
    bearer: consumer.accessToken,
    body: { contentHash: v2.contentHash, confirmed: true, shareContact: true, ...CONTACT },
  });
  check(
    guestAccept.status === 403 && guestAccept.code === "CONNECT_ACCOUNT_REQUIRED",
    "visitante não contrata: 403 CONNECT_ACCOUNT_REQUIRED",
  );
  const account = await toAccount(env, consumer, "contrata");
  check(
    account.done.outcome === "ATTACHED" &&
      account.done.partyId === consumer.party.id,
    `visitante vira conta (${account.done.outcome})`,
  );
  const preserved = await api("GET", `/connect/proposals?requestId=${request.id}`, {
    token: account.accessToken,
  });
  check(
    preserved.items.length >= 1 &&
      preserved.items.some((item) => item.id === v2.id),
    "pedido e propostas preservados depois da conversão",
  );
  const superseded = await raw(env, "POST", `/connect/proposals/${v1.id}/accept`, {
    bearer: account.accessToken,
    body: { contentHash: v1.contentHash, confirmed: true, shareContact: true, ...CONTACT },
  });
  check(
    superseded.status === 409 && superseded.code === "CONNECT_PROPOSAL_SUPERSEDED",
    "versão substituída não é aceita: 409 CONNECT_PROPOSAL_SUPERSEDED",
  );
  const unconfirmed = await raw(env, "POST", `/connect/proposals/${v2.id}/accept`, {
    bearer: account.accessToken,
    body: { contentHash: v2.contentHash, confirmed: false, shareContact: true, ...CONTACT },
  });
  check(
    unconfirmed.status === 422 || unconfirmed.status === 400,
    `sem confirmação explícita não há contrato (${unconfirmed.status} ${unconfirmed.code})`,
  );

  // 4) Dois aceites simultâneos: um contrato só.
  const keys = [`homolog-a-${randomUUID()}`, `homolog-a-${randomUUID()}`];
  const race = await Promise.all(
    keys.map((key) =>
      raw(env, "POST", `/connect/proposals/${v2.id}/accept`, {
        bearer: account.accessToken,
        key,
        body: { contentHash: v2.contentHash, confirmed: true, shareContact: true, ...CONTACT },
      }),
    ),
  );
  const winners = race.filter((item) => item.status < 300);
  const contractIds = new Set(winners.map((item) => item.data.contract.id));
  check(
    contractIds.size === 1,
    `aceites simultâneos → um contrato (${race.map((item) => item.status).join(", ")})`,
  );
  const winnerKey = keys[race.findIndex((item) => item.status < 300)];
  const replay = await raw(env, "POST", `/connect/proposals/${v2.id}/accept`, {
    bearer: account.accessToken,
    key: winnerKey,
    body: { contentHash: v2.contentHash, confirmed: true, shareContact: true, ...CONTACT },
  });
  check(
    replay.status < 300 &&
      replay.data.replayed === true &&
      replay.data.contract.id === [...contractIds][0],
    "reenvio do aceite com a mesma chave devolve o mesmo contrato",
  );
  const contractId = [...contractIds][0];

  // 5) Proteção de dados: contato só para a contratada; isolamento.
  const companyContract = await company("GET", `/contracts/${contractId}`);
  check(
    companyContract.contact?.fullName === CONTACT.fullName &&
      companyContract.contact?.address?.street === CONTACT.address.street &&
      companyContract.contact?.email === account.email,
    "empresa contratada recebe nome, telefone, e-mail e endereço",
  );
  const reader = await unitReader(env, web, other.unitId);
  const crossUnit = await raw(env, "GET", `/connect/company/contracts/${contractId}`, {
    bearer: reader,
  });
  check(
    crossUnit.status === 404 || crossUnit.status === 403,
    `outra unidade não lê o contrato (${crossUnit.status})`,
  );
  const crossProposals = await raw(
    env,
    "GET",
    `/connect/company/opportunities/${opportunity.id}/proposals`,
    { bearer: reader },
  );
  check(
    crossProposals.status === 404 || crossProposals.status === 403,
    `outra unidade não lê preços da proposta (${crossProposals.status})`,
  );
  const stranger = await guest(api);
  const strangerContracts = await api("GET", "/connect/contracts", {
    token: stranger.accessToken,
  });
  const strangerProposal = await raw(env, "GET", `/connect/proposals/${v2.id}`, {
    bearer: stranger.accessToken,
  });
  check(
    strangerContracts.items.length === 0 && strangerProposal.status === 404,
    "outro visitante não vê contratos nem propostas alheias (404)",
  );
  const anonymous = await raw(env, "GET", `/connect/proposals/${v2.id}`);
  check(anonymous.status === 401, "sem sessão recebe 401");
  const afterContract = await raw(
    env,
    "POST",
    `/connect/company/opportunities/${opportunity.id}/proposals`,
    { bearer: web, body: { fromLatest: true } },
  );
  check(
    afterContract.status === 409,
    `nova versão depois da contratação é recusada (${afterContract.code})`,
  );

  // 6) Agenda e conversão ERP idempotente, sem lançamento financeiro.
  await company("POST", `/contracts/${contractId}/stage`, {
    action: "SCHEDULE",
    scheduledFor: new Date(Date.now() + 2 * day).toISOString(),
  });
  const [convertA, convertB] = await Promise.all(
    [0, 1].map(() =>
      raw(env, "POST", `/connect/company/contracts/${contractId}/erp-conversion`, {
        bearer: web,
        body: { createOperation: true },
      }),
    ),
  );
  console.log(
    `conversões simultâneas: ${convertA.status} ${convertA.code || ""} / ${convertB.status} ${convertB.code || ""}`,
  );
  const converted = await company("POST", `/contracts/${contractId}/erp-conversion`, {
    createOperation: true,
  });
  const again = await company("POST", `/contracts/${contractId}/erp-conversion`, {
    createOperation: true,
  });
  check(
    converted.erp?.status === "DONE" &&
      again.erp?.quoteId === converted.erp.quoteId &&
      again.erp?.operationId === converted.erp.operationId,
    "conversão ERP idempotente: mesmo cliente, orçamento e OS",
  );
  const quote = await api("GET", `/quotes/${converted.erp.quoteId}`, {
    token: web,
  });
  console.log(
    `orçamento ERP: status ${quote.status}, total ${quote.total ?? quote.totals?.total ?? "—"}`,
  );
  check(
    String(quote.total ?? quote.totals?.total ?? "").startsWith("265"),
    "orçamento do ERP com o mesmo total da versão contratada",
  );

  // 7) Retirada: proposta retirada não é aceita.
  const consumer2 = await guest(api);
  const request2 = await directRequest(
    api,
    consumer2.accessToken,
    primary.slug,
    "Preciso instalar um split de 12 mil BTU no quarto; o ponto elétrico já existe.",
  );
  const opportunity2 = await opportunityFor(request2.code);
  const w1 = await sendProposal(opportunity2.id, {
    title: "Instalação de split 12 mil BTU",
  });
  await company("POST", `/proposals/${w1.id}/withdraw`, {
    reason: "Valor do material mudou.",
  });
  const account2 = await toAccount(env, consumer2, "retirada");
  const withdrawn = await raw(env, "POST", `/connect/proposals/${w1.id}/accept`, {
    bearer: account2.accessToken,
    body: { contentHash: w1.contentHash, confirmed: true, shareContact: true, ...CONTACT },
  });
  check(
    withdrawn.status === 409 && withdrawn.code === "CONNECT_PROPOSAL_WITHDRAWN",
    "proposta retirada não é aceita: 409 CONNECT_PROPOSAL_WITHDRAWN",
  );

  // 8) Uma negociação fica aberta para o portal (versões + ajuste pedido).
  const consumer3 = await guest(api);
  const request3 = await directRequest(
    api,
    consumer3.accessToken,
    primary.slug,
    "Split da sala desligando sozinho depois de alguns minutos.",
  );
  const opportunity3 = await opportunityFor(request3.code);
  const n1 = await sendProposal(opportunity3.id, {
    kind: "TECHNICAL_VISIT",
    title: "Visita técnica para diagnóstico",
    items: [
      {
        kind: "VISIT",
        description: "Visita técnica com diagnóstico",
        unit: "UN",
        quantity: "1",
        unitPrice: "120.00",
      },
    ],
    discount: null,
    discountReason: null,
  });
  await api("POST", `/connect/proposals/${n1.id}/adjustments`, {
    token: consumer3.accessToken,
    body: { body: "Se eu fechar o conserto com vocês, a visita é abatida?" },
    headers: { "idempotency-key": `homolog-adj-${randomUUID()}` },
  });
  await sendProposal(
    opportunity3.id,
    {
      kind: "TECHNICAL_VISIT",
      title: "Visita técnica para diagnóstico",
      items: [
        {
          kind: "VISIT",
          description: "Visita técnica com diagnóstico",
          unit: "UN",
          quantity: "1",
          unitPrice: "120.00",
        },
      ],
      discount: null,
      discountReason: null,
      notes: "Valor da visita abatido se o conserto for contratado.",
    },
    true,
  );
  return {
    negotiation: opportunity3.id,
    contracted: opportunity.id,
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
      const open = async (id) => {
        await page.goto(`/connect?oportunidade=${id}`);
        const later = page.getByRole("button", { name: "Agora não" });
        await later
          .waitFor({ timeout: 10_000 })
          .then(() => later.click())
          .catch(() => {});
        await page.getByTestId("connect-proposals").waitFor({ timeout: 60_000 });
        await page.waitForLoadState("networkidle");
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForTimeout(800);
      };
      await open(ids.negotiation);
      await page.screenshot({
        path: `${out}/web-20-propostas-versoes${suffix}.png`,
        fullPage: true,
      });
      if (scheme === "light") {
        await page.getByRole("button", { name: "Nova versão" }).click();
        const composer = page.getByTestId("proposal-composer");
        await composer.waitFor({ timeout: 30_000 });
        await composer.getByLabel("Valor unitário (R$)").first().fill("100.00");
        await page.waitForTimeout(1500);
        await composer.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: `${out}/web-21-composicao-pre-visualizacao.png`,
          fullPage: true,
        });
      }
      await open(ids.contracted);
      await page.getByTestId("connect-contract").waitFor({ timeout: 30_000 });
      await page.screenshot({
        path: `${out}/web-22-contratado-erp${suffix}.png`,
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
    CONNECT_PROPOSALS_ENABLED: "true",
    // B-06: termos do prestador sem versão publicada; o aceite não é exigido.
    CONNECT_PROVIDER_TERMS_REQUIRED: "false",
    CONNECT_REQUEST_INTERVAL_MS: "3000",
    ...styles,
  });
  await withHttpTestStack(env, { compiled, web: true }, async (stack) => {
    const { companies, web } = await seedCompanies(stack);
    const primary = companies.find((company) => company.primary);
    const other = companies.find((company) => !company.primary);
    const ids = await seedProposals(stack, primary, other, web);
    if (process.env.ORBIT_HOMOLOGATION_SKIP_WEB !== "1")
      await webEvidence(stack, ids);
    if (device)
      await runMobileHomologation({
        env: stack,
        out,
        device,
        token,
        test: "integration_test/connect_proposals_homologation_test.dart",
        defines: { ORBIT_CONNECT_SLUG: primary.slug },
        onLine: async (line) => {
          const match = line.match(/ACCOUNT:([\w-]+):([\w-]+):(\S+)/);
          if (!match) return;
          await registerChallenge(stack, {
            challengeId: match[1],
            partyId: match[2],
            email: match[3],
          });
          console.log("desafio de conta registrado para o app");
        },
      });
  });
});
