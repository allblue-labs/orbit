/**
 * Peças comuns das homologações visuais do Orbit Connect (CN-02, CN-03…):
 * empresas de Recife criadas só pela API, cliente HTTP mínimo e o executor
 * do teste de integração no simulador/emulador, que captura cada `SHOT:` e
 * alterna Light/Dark em `APPEARANCE:`. O token da Mapbox só entra por
 * --dart-define e é mascarado na saída.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { root } from "./integration-environment.mjs";

export function cnpj() {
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

export function client(env) {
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

export const week = (days, opens, closes) =>
  days.map((day) => ({ day, opens, closes }));

/** Quatro empresas na Grande Recife; a última fica pausada (fora do mapa). */
export const companies = [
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
        weekly: week(
          ["MON", "TUE", "WED", "THU", "FRI", "SAT"],
          "07:00",
          "19:00",
        ),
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

export async function seedCompanies(env) {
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
    company.slug = view.slug;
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
  return { companies, web, mobile };
}

/**
 * Roda `test` (caminho relativo a mobile/) no `device`, com os
 * `defines` extras; screenshots em `out`. `onLine` recebe cada linha da
 * saída (já mascarada) e roda na mesma fila dos `SHOT:`.
 */
export async function runMobileHomologation({
  env,
  out,
  device,
  token,
  test,
  defines = {},
  onLine,
}) {
  const isAndroid = await new Promise((done) => {
    const adb = spawn("adb", ["devices"]);
    let text = "";
    adb.stdout.on("data", (chunk) => (text += chunk));
    adb.on("error", () => done(false));
    adb.on("close", () => done(new RegExp(`^${device}\\s`, "m").test(text)));
  });
  const exec = (command, args) =>
    new Promise((done) => {
      const child = spawn(command, args, { stdio: "ignore" });
      child.on("close", done);
      child.on("error", done);
    });
  const shot = (name) =>
    isAndroid
      ? exec("sh", [
          "-c",
          `adb -s ${device} exec-out screencap -p > "${out}/${name}.png"`,
        ])
      : exec("xcrun", [
          "simctl",
          "io",
          device,
          "screenshot",
          `${out}/${name}.png`,
        ]);
  const appearance = (mode) =>
    isAndroid
      ? exec("adb", [
          "-s",
          device,
          "shell",
          "cmd",
          "uimode",
          "night",
          mode === "dark" ? "yes" : "no",
        ])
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
    await exec("xcrun", [
      "simctl",
      "uninstall",
      device,
      "com.allbluelabs.orbit",
    ]);
  }
  await appearance("light");
  const flutter = spawn(
    env.ORBIT_FLUTTER_BIN || "flutter",
    [
      "test",
      test,
      "-d",
      device,
      `--dart-define=MAPBOX_ACCESS_TOKEN=${token}`,
      "--dart-define=ORBIT_CONNECT_SHELL=true",
      `--dart-define=ORBIT_API_URL=${apiUrl}`,
      `--dart-define=ORBIT_OWNER_EMAIL=${env.OWNER_EMAIL}`,
      `--dart-define=ORBIT_OWNER_PASSWORD=${env.OWNER_PASSWORD}`,
      ...Object.entries(defines).map(
        ([key, value]) => `--dart-define=${key}=${value}`,
      ),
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
      // Pedidos do teste ao roteiro (ex.: CN-05 registra o desafio de conta).
      if (onLine) pending = pending.then(() => onLine(line));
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
