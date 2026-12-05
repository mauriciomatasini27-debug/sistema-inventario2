import { expect, test, type Page } from "@playwright/test";

async function sinDesbordeHorizontal(page: Page, tag: string) {
  const raiz = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(raiz.scrollWidth, `${tag}: documento`).toBeLessThanOrEqual(raiz.clientWidth + 1);
}

async function correrMil(page: Page, url: string, tag: string) {
  await page.goto(url);
  // client:visible no hidruta la isla fuera del viewport: en stock a 360px hay que
  // acercar el catálogo antes de esperar las 1000 filas.
  await page.locator('[data-harness="mil"]').scrollIntoViewIfNeeded();
  await expect(page.locator("table[aria-rowcount]"), `${tag}: tabla`).toHaveAttribute("aria-rowcount", "1000");
  await sinDesbordeHorizontal(page, tag);
  expect(await page.locator("table tr").count(), `${tag}: filas en el DOM`).toBeLessThan(80);
}

test.describe("catalogo mil filas 360x800", () => {
  test("/panel/productos?seccion=precios virtualiza 1000 filas y llega a MIL-1000", async ({ page }, testInfo) => {
    await correrMil(page, "/panel/productos?seccion=precios&data=mil", "precios");
    await page.screenshot({ path: testInfo.outputPath("catalogo-precios-360.png"), fullPage: true });
  });

  test("/panel/productos virtualiza 1000 filas sin desborde", async ({ page }) => {
    await correrMil(page, "/panel/productos?data=mil", "stock");
  });
});

test.describe("catalogo mil con reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("/panel/productos?seccion=precios sin animacion y sin desborde", async ({ page }) => {
    expect(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
    await correrMil(page, "/panel/productos?seccion=precios&data=mil", "reduce");
  });
});
