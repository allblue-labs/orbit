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
import { access, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import {
  root,
  withIntegrationEnvironment,
} from "./lib/integration-environment.mjs";
import { withHttpTestStack } from "./lib/http-test-stack.mjs";
import {
  runMobileHomologation,
  seedCompanies as seed,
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
  await runMobileHomologation({
    env,
    out,
    device,
    token,
    test: "integration_test/connect_directory_homologation_test.dart",
  });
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
