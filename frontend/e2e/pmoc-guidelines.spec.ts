/**
 * Diretrizes de PMOC — página pública, menu da landing e aba Compliance.
 *
 * ## O que se prova
 *
 * - a página abre sem sessão, com data de revisão, índice e referências;
 * - o índice funciona pelo teclado, e cada item leva à sua seção;
 * - o link existe no menu desktop e no menu mobile da landing, e o menu
 *   mobile abre e navega pelo teclado;
 * - em 375 px a leitura não transborda para os lados;
 * - em Configurações, a aba Compliance leva à mesma página.
 */
import { expect, test, type Page } from "@playwright/test";

import { assertClean, login, record, settled } from "./support";

const PATH = "/compliance/pmoc";
const TITULO = "Diretrizes de PMOC do Orbit";

async function semRolagemLateral(page: Page) {
  const { scroll, viewport } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(viewport);
}

test.describe("sem sessão", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("abre direto, com revisão, índice e referências oficiais", async ({
    page,
  }) => {
    const recorder = record(page);
    const response = await page.goto(PATH);
    expect(response?.status()).toBe(200);
    await settled(page);
    await expect(page).toHaveURL(new RegExp(`${PATH}$`));
    await expect(page).toHaveTitle(
      "PMOC: diretrizes do Plano de Manutenção, Operação e Controle — Orbit",
    );
    await expect(
      page.getByRole("heading", { level: 1, name: TITULO }),
    ).toBeVisible();
    await expect(page.getByText(/Última revisão:/)).toBeVisible();

    const indice = page.getByRole("navigation", { name: "Índice" });
    const itens = indice.getByRole("link");
    const total = await itens.count();
    expect(total).toBeGreaterThanOrEqual(6);
    for (let i = 0; i < total; i += 1) {
      const href = await itens.nth(i).getAttribute("href");
      expect(href).toMatch(/^#[a-z0-9-]+$/);
      await expect(page.locator(href!)).toHaveCount(1);
    }

    const referencias = page.locator("#referencias-oficiais");
    await expect(
      referencias.getByText("Revogada — referência histórica"),
    ).toBeVisible();
    const externos = referencias.getByRole("link");
    for (let i = 0; i < (await externos.count()); i += 1) {
      await expect(externos.nth(i)).toHaveAttribute("target", "_blank");
      await expect(externos.nth(i)).toHaveAttribute("rel", /noopener/);
      await expect(externos.nth(i)).toHaveAttribute("href", /^https:\/\//);
    }
    assertClean(recorder, PATH);
  });

  test("o índice funciona pelo teclado", async ({ page }) => {
    await page.goto(PATH);
    await settled(page);
    const alvo = page
      .getByRole("navigation", { name: "Índice" })
      .getByRole("link", { name: "Referências oficiais" });
    /* Tab a partir do topo até o item, sem clicar. */
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press("Tab");
      if (await alvo.evaluate((el) => el === document.activeElement)) break;
    }
    await expect(alvo).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#referencias-oficiais$/);
    await expect(
      page.getByRole("heading", { level: 2, name: "Referências oficiais" }),
    ).toBeInViewport();
  });

  test("menu desktop da landing leva às diretrizes", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await settled(page);
    const nav = page.getByRole("navigation", { name: "Navegação" });
    await nav.getByRole("link", { name: "Diretrizes de PMOC" }).click();
    await expect(page).toHaveURL(new RegExp(`${PATH}$`));
    await expect(
      page.getByRole("heading", { level: 1, name: TITULO }),
    ).toBeVisible();
  });

  test("menu mobile da landing abre e navega pelo teclado", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");
    await settled(page);
    await expect(
      page.getByRole("navigation", { name: "Navegação" }),
    ).toBeHidden();
    const abrir = page.getByRole("button", { name: "Abrir navegação" });
    await expect(abrir).toBeVisible();
    await abrir.focus();
    await page.keyboard.press("Enter");
    const item = page.getByRole("menuitem", { name: "Diretrizes de PMOC" });
    await expect(item).toBeVisible();
    for (let i = 0; i < 6; i += 1) {
      if (await item.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("ArrowDown");
    }
    await expect(item).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`${PATH}$`));
    await semRolagemLateral(page);
  });

  test("em tela pequena a leitura não transborda", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(PATH);
    await settled(page);
    await semRolagemLateral(page);
    await expect(
      page.getByRole("navigation", { name: "Índice" }),
    ).toBeVisible();
    await page.locator("#referencias-oficiais").scrollIntoViewIfNeeded();
    await semRolagemLateral(page);
  });
});

test("Configurações → Compliance leva às diretrizes", async ({ page }) => {
  const recorder = record(page);
  await login(page);
  await page.goto("/configuracoes?secao=compliance");
  await settled(page);
  await expect(page.getByRole("tab", { name: "Compliance" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const ler = page.getByRole("link", { name: "Ler diretrizes de PMOC" });
  await expect(ler).toBeVisible();
  await ler.click();
  await expect(page).toHaveURL(new RegExp(`${PATH}$`));
  await expect(
    page.getByRole("heading", { level: 1, name: TITULO }),
  ).toBeVisible();
  assertClean(recorder, "configurações → compliance");
});
