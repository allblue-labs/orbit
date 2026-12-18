#!/usr/bin/env node
/**
 * Homologação visual do CN-02 — presença comercial no Orbit Connect.
 *
 *   MAPBOX_ACCESS_TOKEN=pk.… CONNECT_MAPBOX_STYLE_LIGHT=mapbox://styles/… \
 *   CONNECT_MAPBOX_STYLE_DARK=mapbox://styles/… \
 *   node scripts/homologate-connect-profiles.mjs <pasta-de-saída> [udid-ou-serial]
 *
 * Sobe banco descartável (imagem PG compartilhada), API e portal em modo de
 * produção; cria unidades e perfis **só pela API pública** (adesão, edição,
 * geometria pela sessão móvel, publicação com Idempotency-Key); captura o
 * portal com Playwright e, com um dispositivo, o app no mapa real. Nada fala
 * com staging ou produção. O token da Mapbox vai só por --dart-define e é
 * mascarado na saída; ele não entra no ambiente da API nem do portal.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import {
  root,
  withIntegrationEnvironment,
} from "./lib/integration-environment.mjs";
import { withHttpTestStack } from "./lib/http-test-stack.mjs";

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

function cnpj() {
  const base =
    `${Date.now()}${Math.floor(Math.random() * 9999)}`.slice(-8) + "0001";
  const digit = (value) => {
    const weights =
      value.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const rest =
      [...value].reduce((sum, item, i) => sum + Number(item) * weights[i], 0) %
      11;
    return rest < 2 ? 0 : 11 - rest;
  };
  const first = digit(base);
  return `${base}${first}${digit(`${base}${first}`)}`;
}

function client(env) {
  return async (method, path, { token: bearer, body, headers } = {}) => {
    const response = await fetch(`${env.ORBIT_API_URL}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(
        `${method} ${path} → ${response.status} ${payload?.error?.code ?? ""}`,
      );
    return payload.data;
  };
}

const week = (days, opens, closes) =>
  days.map((day) => ({ day, opens, closes }));

/** Quatro empresas na Grande Recife; a última fica pausada (fora do mapa). */
const companies = [
  {
    primary: true,
    tradeName: "Clima Boa Viagem",
    profile: {
      displayName: "Clima Boa Viagem",
      headline: "Instalação e PMOC para residências e escritórios",
      description:
        "Equipe própria de técnicos em climatização desde 2012. Instalamos, " +
        "higienizamos e mantemos splits, cassetes e VRF com laudo e PMOC.",
      specialties: ["RESIDENTIAL_AC", "COMMERCIAL_AC"],
      segments: ["RESIDENTIAL", "CONDOMINIUM", "OFFICE"],
      serviceMode: "BOTH",
      acceptingRequests: true,
      brandColor: "#0F6CBD",
      businessHours: {
        weekly: [
          ...week(["MON", "TUE", "WED", "THU", "FRI"], "08:00", "18:00"),
          ...week(["SAT"], "08:00", "12:00"),
        ],
        emergency24h: false,
      },
    },
    services: [
      {
        serviceCode: "AC_INSTALLATION",
        equipmentTypes: ["SPLIT_HI_WALL", "SPLIT_CASSETTE"],
        commercialMode: "STARTING_AT",
        priceFromCents: 35000,
        description: "Instalação com tubulação de até 3 metros.",
        conditions: "Suporte e material extra à parte.",
      },
      {
        serviceCode: "AC_CLEANING",
        equipmentTypes: ["SPLIT_HI_WALL"],
        commercialMode: "VISIT_FEE",
        priceFromCents: 12000,
      },
      {
        serviceCode: "PMOC_PROGRAM",
        equipmentTypes: [],
        commercialMode: "CONTRACT",
      },
    ],
    certifications: [
      { kind: "NR35", title: "NR-35 — equipe de instalação", issuer: "SENAI" },
      {
        kind: "REFRIGERANT_HANDLING",
        title: "Manuseio de fluidos refrigerantes",
        issuer: "SENAI-PE",
      },
    ],
    locations: [
      {
        kind: "STOREFRONT",
        label: "Loja Boa Viagem",
        publicDisplay: "EXACT",
        latitude: -8.1194,
        longitude: -34.9006,
        source: "MAP_PIN",
        addressText: "Av. Conselheiro Aguiar, 2000 — Boa Viagem, Recife/PE",
      },
    ],
    coverage: [
      {
        kind: "RADIUS",
        label: "Zona Sul e Centro",
        center: { latitude: -8.1194, longitude: -34.9006 },
        radiusKm: 12,
      },
    ],
  },
  {
    tradeName: "Frio Norte Refrigeração",
    profile: {
      displayName: "Frio Norte Refrigeração",
      headline: "Refrigeração comercial com plantão 24 horas",
      description:
        "Manutenção de câmaras frias, balcões e expositores para mercados e " +
        "restaurantes de Olinda, Paulista e Recife. Atendimento no local.",
      specialties: ["COMMERCIAL_REFRIGERATION"],
      segments: ["RETAIL", "FOOD_SERVICE"],
      serviceMode: "ON_SITE",
      acceptingRequests: true,
      brandColor: "#0E7C86",
      businessHours: {
        weekly: week(["MON", "TUE", "WED", "THU", "FRI", "SAT"], "07:00", "19:00"),
        emergency24h: true,
      },
    },
    services: [
      {
        serviceCode: "COMMERCIAL_REFRIGERATION_MAINTENANCE",
        equipmentTypes: ["COLD_ROOM", "REFRIGERATED_DISPLAY"],
        commercialMode: "ON_QUOTE",
      },
      {
        serviceCode: "AC_CORRECTIVE_MAINTENANCE",
        equipmentTypes: ["SPLIT_HI_WALL"],
        commercialMode: "VISIT_FEE",
        priceFromCents: 9000,
      },
    ],
    certifications: [{ kind: "NR10", title: "NR-10", issuer: "SENAI" }],
    locations: [
      {
        kind: "SERVICE_BASE",
        label: "Base Olinda",
        publicDisplay: "APPROXIMATE",
        latitude: -8.0089,
        longitude: -34.8553,
        source: "MAP_PIN",
      },
    ],
    coverage: [
      { kind: "REGION", label: "Recife", regionCode: "recife-pe" },
      {
        kind: "POLYGON",
        label: "Olinda e Paulista",
        polygon: [
          { latitude: -7.97, longitude: -34.9 },
          { latitude: -7.9, longitude: -34.86 },
          { latitude: -7.93, longitude: -34.82 },
          { latitude: -8.03, longitude: -34.84 },
          { latitude: -8.03, longitude: -34.89 },
        ],
      },
    ],
  },
  {
    tradeName: "Ar Puro Jaboatão",
    profile: {
      displayName: "Ar Puro Jaboatão",
      headline: "Higienização e preventiva em Jaboatão",
      description:
        "Higienização de splits e manutenção preventiva para casas e " +
        "pequenos comércios de Jaboatão dos Guararapes e arredores.",
      specialties: ["RESIDENTIAL_AC"],
      segments: ["RESIDENTIAL"],
      serviceMode: "ON_SITE",
      acceptingRequests: false,
      brandColor: "#2E7D32",
      businessHours: {
        weekly: week(["MON", "TUE", "WED", "THU", "FRI"], "08:00", "17:00"),
        emergency24h: false,
      },
    },
    services: [
      {
        serviceCode: "AC_CLEANING",
        equipmentTypes: ["SPLIT_HI_WALL", "WINDOW_AC"],
        commercialMode: "STARTING_AT",
        priceFromCents: 15000,
      },
      {
        serviceCode: "AC_PREVENTIVE_MAINTENANCE",
        equipmentTypes: ["SPLIT_HI_WALL"],
        commercialMode: "ON_QUOTE",
      },
    ],
    certifications: [],
    locations: [
      {
        kind: "SERVICE_BASE",
        label: "Base Jaboatão",
        publicDisplay: "HIDDEN",
        latitude: -8.113,
        longitude: -35.0147,
        source: "MAP_PIN",
      },
    ],
    coverage: [
      {
        kind: "RADIUS",
        label: "Jaboatão e arredores",
        center: { latitude: -8.16, longitude: -34.98 },
        radiusKm: 9,
      },
    ],
  },
  {
    tradeName: "Refrigeração Madalena",
    pause: true,
    profile: {
      displayName: "Refrigeração Madalena",
      headline: "Perfil pausado — não pode aparecer no mapa",
      description:
        "Perfil publicado e depois pausado pela empresa. Serve para provar " +
        "que pausa tira o perfil do diretório público imediatamente.",
      specialties: ["RESIDENTIAL_AC"],
      segments: ["RESIDENTIAL"],
      serviceMode: "STOREFRONT",
      acceptingRequests: true,
      brandColor: "#B45309",
      businessHours: {
        weekly: week(["MON", "TUE", "WED", "THU", "FRI"], "09:00", "18:00"),
        emergency24h: false,
      },
    },
    services: [
      {
        serviceCode: "AC_INSTALLATION",
        equipmentTypes: ["SPLIT_HI_WALL"],
        commercialMode: "ON_QUOTE",
      },
    ],
    certifications: [],
    locations: [
      {
        kind: "STOREFRONT",
        label: "Loja Madalena",
        publicDisplay: "EXACT",
        latitude: -8.0539,
        longitude: -34.9087,
        source: "MAP_PIN",
        addressText: "Rua Real da Torre, 500 — Madalena, Recife/PE",
      },
    ],
    coverage: [],
  },
];

async function seed(env) {
  const api = client(env);
  const login = async (clientKind) =>
    (
      await api("POST", "/identity/login", {
        body: {
          email: env.OWNER_EMAIL,
          password: env.OWNER_PASSWORD,
          client: clientKind,
        },
      })
    ).accessToken;
  let web = await login("WEB");
  const listed = await api("GET", "/organizations/current/business-units", {
    token: web,
  });
  const units = Array.isArray(listed) ? listed : (listed?.items ?? []);
  const primary = units.find((unit) => unit.isPrimary) ?? units[0];
  for (const company of companies) {
    if (company.primary) {
      company.unitId = primary.id;
      continue;
    }
    const unit = await api("POST", "/organizations/current/business-units", {
      token: web,
      body: {
        legalName: `${company.tradeName} LTDA`,
        tradeName: company.tradeName,
        type: "BRANCH",
        documentType: "CNPJ",
        documentNumber: cnpj(),
        city: "Recife",
        street: "Rua de Homologação",
        stateCode: "PE",
      },
    });
    company.unitId = unit.id;
  }
  // Novas unidades entram no escopo da sessão no próximo login.
  web = await login("WEB");
  const mobile = await login("MOBILE");

  for (const company of companies) {
    const q = `?businessUnitId=${company.unitId}`;
    let view = await api("POST", "/connect/company/profile", {
      token: web,
      body: { businessUnitId: company.unitId },
    });
    const write = async (method, path, body, bearer = web) => {
      view = await api(method, `/connect/company/profile${path}${q}`, {
        token: bearer,
        body: { expectedVersion: view.version, ...body },
      });
    };
    await write("PATCH", "", company.profile);
    await write("PUT", "/services", { services: company.services });
    await write("PUT", "/certifications", {
      certifications: company.certifications,
    });
    await write("PUT", "/locations", { locations: company.locations }, mobile);
    if (company.coverage.length)
      await write("PUT", "/coverage", { areas: company.coverage }, mobile);
    const transition = async (action) => {
      view = await api("POST", `/connect/company/profile/${action}${q}`, {
        token: web,
        body: { expectedVersion: view.version },
        headers: { "idempotency-key": randomUUID() },
      });
    };
    await transition("publish");
    if (company.pause) await transition("pause");
    console.log(
      `perfil ${company.tradeName}: ${view.status}, visível=${view.visibility?.visible}`,
    );
  }

  // O diretório público, sem credencial: três empresas, nunca a pausada.
  const viewport = await api(
    "GET",
    "/connect/discovery/viewport?bbox=-35.2,-8.3,-34.7,-7.8",
  );
  const names = [
    ...new Set(viewport.features.map((feature) => feature.properties.name)),
  ];
  console.log(`diretório público (Grande Recife): ${names.join(", ")}`);
  if (names.includes("Refrigeração Madalena"))
    throw new Error("Perfil pausado apareceu no diretório público.");
}

async function webEvidence(env) {
  const require = createRequire(resolve(root, "frontend/package.json"));
  const { chromium } = require("@playwright/test");
  // Sem o Chromium da versão do Playwright, usa o Chrome instalado.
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
    await page
      .getByText("Clima Boa Viagem")
      .first()
      .waitFor({ timeout: 60_000 })
      .catch(async (error) => {
        await page.screenshot({ path: `${out}/web-erro.png`, fullPage: true });
        throw error;
      });
    await page.waitForLoadState("networkidle");
    // Convite de biometria do login: não faz parte do Connect.
    const later = page.getByRole("button", { name: "Agora não" });
    if (await later.isVisible().catch(() => false)) await later.click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/web-01-estado-e-perfil.png`, fullPage: true });
    const tabs = [
      ["Catálogo", "web-02-catalogo"],
      ["Certificações", "web-03-certificacoes"],
      ["Horários", "web-04-horarios"],
      ["Áreas", "web-05-areas-resumo-textual"],
      ["Pré-visualização", "web-06-pre-visualizacao"],
      ["Histórico", "web-07-historico"],
    ];
    for (const [tab, name] of tabs) {
      await page.getByRole("tab", { name: tab, exact: true }).click();
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
    }
    console.log("portal: 7 capturas");
  } finally {
    await browser.close();
  }
}

async function mobileEvidence(env) {
  const isAndroid = await new Promise((done) => {
    const adb = spawn("adb", ["devices"]);
    let text = "";
    adb.stdout.on("data", (chunk) => (text += chunk));
    adb.on("error", () => done(false));
    adb.on("close", () =>
      done(new RegExp(`^${device}\\s`, "m").test(text)),
    );
  });
  const exec = (command, args) =>
    new Promise((done) => {
      const child = spawn(command, args, { stdio: "ignore" });
      child.on("close", done);
      child.on("error", done);
    });
  const shot = (name) =>
    isAndroid
      ? exec("sh", ["-c", `adb -s ${device} exec-out screencap -p > "${out}/${name}.png"`])
      : exec("xcrun", ["simctl", "io", device, "screenshot", `${out}/${name}.png`]);
  const appearance = (mode) =>
    isAndroid
      ? exec("adb", ["-s", device, "shell", "cmd", "uimode", "night", mode === "dark" ? "yes" : "no"])
      : exec("xcrun", ["simctl", "ui", device, "appearance", mode]);
  const apiUrl = env.ORBIT_API_URL;
  // Reinstala do zero: permissão de localização "ainda não perguntada".
  // Se um diálogo de localização de uma execução anterior ficar preso no
  // simulador iOS (ele aparece até sobre um app vazio), reinicie o simulador
  // antes de rodar de novo.
  if (isAndroid) {
    const port = new URL(apiUrl).port;
    await exec("adb", ["-s", device, "reverse", `tcp:${port}`, `tcp:${port}`]);
    await exec("adb", ["-s", device, "uninstall", "com.allbluelabs.orbit"]);
  } else {
    await exec("xcrun", ["simctl", "uninstall", device, "com.allbluelabs.orbit"]);
  }
  await appearance("light");
  const flutter = spawn(
    env.ORBIT_FLUTTER_BIN || "flutter",
    [
      "test",
      "integration_test/connect_directory_homologation_test.dart",
      "-d",
      device,
      `--dart-define=MAPBOX_ACCESS_TOKEN=${token}`,
      "--dart-define=ORBIT_CONNECT_SHELL=true",
      `--dart-define=ORBIT_API_URL=${apiUrl}`,
      `--dart-define=ORBIT_OWNER_EMAIL=${env.OWNER_EMAIL}`,
      `--dart-define=ORBIT_OWNER_PASSWORD=${env.OWNER_PASSWORD}`,
    ],
    { cwd: resolve(root, "mobile"), env: process.env },
  );
  const mask = (text) => text.split(token).join("pk.***");
  let pending = Promise.resolve();
  const handle = (chunk) => {
    for (const line of mask(String(chunk)).split("\n")) {
      if (!line) continue;
      const shotMatch = line.match(/SHOT:([\w-]+)/);
      const modeMatch = line.match(/APPEARANCE:(light|dark)/);
      if (shotMatch) pending = pending.then(() => shot(shotMatch[1]));
      if (modeMatch) pending = pending.then(() => appearance(modeMatch[1]));
      console.log(line);
    }
  };
  flutter.stdout.on("data", handle);
  flutter.stderr.on("data", handle);
  const code = await new Promise((done) => flutter.on("close", done));
  await pending;
  await appearance("light");
  if (code !== 0) throw new Error(`Homologação móvel falhou (${code}).`);
}

await withIntegrationEnvironment(async ({ env, compiled }) => {
  Object.assign(env, {
    CONNECT_PUBLIC_ENABLED: "true",
    CONNECT_PROFILES_ENABLED: "true",
    PARTY_IDENTITY_ENABLED: "false",
    ...styles,
  });
  await withHttpTestStack(env, { compiled, web: true }, async (stack) => {
    await seed(stack);
    if (process.env.ORBIT_HOMOLOGATION_SKIP_WEB !== "1") await webEvidence(stack);
    if (process.env.ORBIT_HOMOLOGATION_HOLD === "1") {
      // Depuração: mantém a pilha no ar até existir `<saída>/.release`.
      await writeFile(
        `${out}/stack.json`,
        JSON.stringify({ api: stack.ORBIT_API_URL, web: stack.ORBIT_WEB_URL }),
      );
      console.log(`pilha no ar: ${stack.ORBIT_API_URL}`);
      while (!(await access(`${out}/.release`).then(() => true, () => false)))
        await new Promise((done) => setTimeout(done, 2000));
      return;
    }
    if (device) await mobileEvidence(stack);
  });
});
