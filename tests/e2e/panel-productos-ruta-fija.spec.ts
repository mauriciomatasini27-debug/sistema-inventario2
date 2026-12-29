import { expect, test, type Locator, type Page } from "@playwright/test";

async function esperarTablaMil(page: Page) {
  await expect(page.locator('table[aria-rowcount="1000"]')).toBeVisible({ timeout: 15_000 });
}

async function esperarDosFrames(page: Page) {
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

async function bajarAlFinalVentana(page: Page) {
  for (let intento = 0; intento < 12; intento += 1) {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await esperarDosFrames(page);
    const yaVisible = await page.locator("#card-catalogo tbody tr[data-index]").filter({ hasText: "MIL-1000" }).count();
    if (yaVisible > 0) break;
  }
}

async function verificarSinSolapamientoFab(page: Page, target: Locator) {
  const fab = page.locator(".modo--fab");
  if ((await fab.count()) === 0 || !(await fab.isVisible())) return;
  const fabBox = await fab.boundingBox();
  const targetBox = await target.boundingBox();
  if (!fabBox || !targetBox) return;
  const solapaX = targetBox.x < fabBox.x + fabBox.width && targetBox.x + targetBox.width > fabBox.x;
  const solapaY = targetBox.y < fabBox.y + fabBox.height && targetBox.y + targetBox.height > fabBox.y;
  expect(solapaX && solapaY).toBe(false);
}

test.describe("P10-133: scroll natural, bandeja colapsable y tarjetas móviles en /panel/productos", () => {
  test("360x800: scroll vertical natural, bandeja colapsada, tarjetas con + Ingreso, contador y despeje FAB", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/panel/productos?data=mil");
    await esperarTablaMil(page);

    const geom = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      tieneRutaFija: Boolean(document.querySelector(".panel-shell.ruta-fija")),
    }));
    expect(geom.tieneRutaFija).toBe(false);
    expect(geom.scrollHeight).toBeGreaterThan(geom.innerHeight);
    expect(geom.scrollWidth).toBeLessThanOrEqual(geom.innerWidth + 1);

    const bandeja = page.locator("#productos-bandeja-pendientes");
    await expect(bandeja).toBeVisible();
    expect(await bandeja.getAttribute("open")).toBeNull();

    const contador = page.locator("#catalogo-contador");
    await expect(contador).toHaveAttribute("role", "status");
    await expect(contador).toHaveAttribute("aria-atomic", "true");
    const contadorRecorte = await page.evaluate(() => {
      const c = document.getElementById("catalogo-contador");
      const pie = c?.parentElement;
      if (!c || !pie) return null;
      return { cRight: c.getBoundingClientRect().right, pRight: pie.getBoundingClientRect().right };
    });
    expect(contadorRecorte).not.toBeNull();
    expect(contadorRecorte!.cRight).toBeLessThanOrEqual(contadorRecorte!.pRight + 1);

    const accionesResumen = page.locator("#acciones-stock-panel > summary");
    await expect(accionesResumen).toBeVisible();
    await verificarSinSolapamientoFab(page, accionesResumen);

    const primerIngreso = page.locator("#card-catalogo .btn-ingreso-rapido").first();
    await expect(primerIngreso).toBeVisible();
    await primerIngreso.click();
    await expect(page.locator("#ingreso-card")).toBeVisible();
    await expect(page.locator("#ingreso-producto-nombre")).toBeVisible();
    await expect(page.locator("#accion-codigo")).toHaveValue("ingreso");
    await expect(page.locator("#codigo-producto")).toHaveValue("MIL-0001");

    await page.keyboard.press("Escape");
    expect(await page.locator("#acciones-stock-panel").getAttribute("open")).toBeNull();

    await bajarAlFinalVentana(page);
    const ultimaFila = page.locator("#card-catalogo tbody tr[data-index]").filter({ hasText: "MIL-1000" }).first();
    await expect(ultimaFila).toBeVisible({ timeout: 5_000 });
  });

  test("1280x800 y resize a 360x800: panel abierto en escritorio y colapsado al bajar a móvil", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/panel/productos?data=mil");
    await esperarTablaMil(page);

    const geom = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      tieneRutaFija: Boolean(document.querySelector(".panel-shell.ruta-fija")),
    }));
    expect(geom.tieneRutaFija).toBe(false);
    expect(geom.scrollHeight).toBeGreaterThan(geom.innerHeight);
    expect(geom.scrollWidth).toBeLessThanOrEqual(geom.innerWidth + 1);
    await expect(page.locator("#registro-codigo")).toBeVisible();
    expect(await page.locator("#productos-bandeja-pendientes").getAttribute("open")).not.toBeNull();

    await page.setViewportSize({ width: 360, height: 800 });
    await esperarDosFrames(page);
    expect(await page.locator("#acciones-stock-panel").getAttribute("open")).toBeNull();
    expect(await page.locator("#productos-bandeja-pendientes").getAttribute("open")).toBeNull();
  });

  test("360x440: escape WCAG max-height: 600px desactiva sticky y mantiene buscador usable", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 440 });
    await page.goto("/panel/productos?data=mil");
    await page.locator("#card-catalogo").scrollIntoViewIfNeeded();
    await esperarTablaMil(page);

    const cabPos = await page.locator("#card-catalogo .card-scroll__cabecera").evaluate((el) => getComputedStyle(el).position);
    expect(cabPos).toBe("static");

    const input = page.locator("#catalogo-filtro-q");
    await input.focus();
    await expect(input).toBeVisible();

    const overflowX = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflowX.scrollWidth).toBeLessThanOrEqual(overflowX.innerWidth + 1);
  });

  test("no-regresión: ?seccion=alertas y ?seccion=precios no activan .ruta-fija", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    for (const ruta of ["/panel/productos?seccion=alertas", "/panel/productos?seccion=precios&data=mil"]) {
      await page.goto(ruta);
      const tieneRutaFija = await page.evaluate(() => Boolean(document.querySelector(".panel-shell.ruta-fija")));
      expect(tieneRutaFija).toBe(false);
    }
  });
});
