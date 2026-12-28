import { expect, test, type Locator, type Page } from "@playwright/test";

const SCROLLER_SELECTOR = '#card-catalogo [data-virtuoso-scroller="true"], #card-catalogo [data-testid="virtuoso-scroller"]';

async function esperarTablaMil(page: Page) {
  await expect(page.locator('table[aria-rowcount="1000"]')).toBeVisible({ timeout: 15_000 });
}

async function esperarDosFrames(page: Page) {
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

async function bajarAlFinalVirtuoso(page: Page, scroller: Locator) {
  for (let intento = 0; intento < 12; intento += 1) {
    const llego = await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop) <= 2;
    });
    await esperarDosFrames(page);
    const yaVisible = await page.locator("#card-catalogo tbody tr").filter({ hasText: "MIL-1000" }).count();
    if (yaVisible > 0 && llego) break;
  }
}

async function verificarSinSolapamientoFab(page: Page, target: Locator) {
  const fab = page.locator(".modo--fab");
  if ((await fab.count()) === 0 || !(await fab.isVisible())) return;
  const fabBox = await fab.boundingBox();
  const targetBox = await target.boundingBox();
  if (!fabBox || !targetBox) return;
  const cardBox = await page.locator("#card-catalogo").boundingBox();
  const visX1 = cardBox ? Math.max(targetBox.x, cardBox.x) : targetBox.x;
  const visY1 = cardBox ? Math.max(targetBox.y, cardBox.y) : targetBox.y;
  const visX2 = cardBox ? Math.min(targetBox.x + targetBox.width, cardBox.x + cardBox.width) : targetBox.x + targetBox.width;
  const visY2 = cardBox ? Math.min(targetBox.y + targetBox.height, cardBox.y + cardBox.height) : targetBox.y + targetBox.height;
  if (visX2 <= visX1 || visY2 <= visY1) return;
  const solapaX = visX1 < fabBox.x + fabBox.width && visX2 > fabBox.x;
  const solapaY = visY1 < fabBox.y + fabBox.height && visY2 > fabBox.y;
  expect(solapaX && solapaY).toBe(false);
}

test.describe("PRD-DS-05: ruta fija y CardScroll en /panel/productos", () => {
  test("360x800: sin scroll global, barra inmóvil, contador entero, scroller >= 240px y despeje FAB/nav", async ({ page }) => {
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
    expect(geom.tieneRutaFija).toBe(true);
    expect(geom.scrollHeight).toBeLessThanOrEqual(geom.innerHeight + 1);
    expect(geom.scrollWidth).toBeLessThanOrEqual(geom.innerWidth + 1);

    const barra = page.locator("#catalogo-barra-filtros");
    const scroller = page.locator(SCROLLER_SELECTOR).first();
    const contador = page.locator("#catalogo-contador");

    await expect(contador).toHaveAttribute("role", "status");
    await expect(contador).toHaveAttribute("aria-atomic", "true");

    const scrollerBox = await scroller.boundingBox();
    expect(scrollerBox).not.toBeNull();
    expect(scrollerBox!.height).toBeGreaterThanOrEqual(240);

    const scrollMetrics = await scroller.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(scrollMetrics.scrollHeight).toBeGreaterThan(scrollMetrics.clientHeight);

    const contadorRecorte = await page.evaluate(() => {
      const c = document.getElementById("catalogo-contador");
      const pie = c?.parentElement;
      if (!c || !pie) return null;
      return { cRight: c.getBoundingClientRect().right, pRight: pie.getBoundingClientRect().right };
    });
    expect(contadorRecorte).not.toBeNull();
    expect(contadorRecorte!.cRight).toBeLessThanOrEqual(contadorRecorte!.pRight + 1);

    const barraAntes = await barra.boundingBox();
    expect(barraAntes).not.toBeNull();

    await scroller.evaluate((el) => {
      el.scrollTop = Math.floor(el.scrollHeight * 0.5);
    });
    await esperarDosFrames(page);
    const barraMedio = await barra.boundingBox();
    expect(Math.abs((barraMedio?.y ?? 0) - barraAntes!.y)).toBeLessThanOrEqual(1);

    await bajarAlFinalVirtuoso(page, scroller);
    const ultimaFila = page.locator("#card-catalogo tbody tr").filter({ hasText: "MIL-1000" }).first();
    await expect(ultimaFila).toBeVisible({ timeout: 5_000 });

    const barraFin = await barra.boundingBox();
    expect(Math.abs((barraFin?.y ?? 0) - barraAntes!.y)).toBeLessThanOrEqual(1);

    const despejeNav = await page.evaluate(() => {
      const card = document.getElementById("card-catalogo");
      const nav = document.querySelector(".nav-tablero");
      if (!card || !nav) return null;
      return { cardBottom: card.getBoundingClientRect().bottom, navTop: nav.getBoundingClientRect().top };
    });
    if (despejeNav) {
      expect(despejeNav.cardBottom).toBeLessThanOrEqual(despejeNav.navTop + 1);
    }
    await verificarSinSolapamientoFab(page, ultimaFila);
  });

  test("1280x800: sin scroll global, barra inmóvil, despeje FAB y columna de acciones abierta", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/panel/productos?data=mil");
    await esperarTablaMil(page);

    const geom = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(geom.scrollHeight).toBeLessThanOrEqual(geom.innerHeight + 1);
    expect(geom.scrollWidth).toBeLessThanOrEqual(geom.innerWidth + 1);

    const barra = page.locator("#catalogo-barra-filtros");
    const scroller = page.locator(SCROLLER_SELECTOR).first();
    const barraAntes = await barra.boundingBox();
    await bajarAlFinalVirtuoso(page, scroller);
    const ultimaFila = page.locator("#card-catalogo tbody tr").filter({ hasText: "MIL-1000" }).first();
    await expect(ultimaFila).toBeVisible({ timeout: 5_000 });
    const barraDespues = await barra.boundingBox();
    expect(Math.abs((barraDespues?.y ?? 0) - barraAntes!.y)).toBeLessThanOrEqual(1);
    await expect(page.locator("#registro-codigo")).toBeVisible();
    await verificarSinSolapamientoFab(page, ultimaFila);
  });

  test("360x440 y 960x540: escape WCAG max-height: 600px relaja .ruta-fija sin colapsar el scroller", async ({ page }) => {
    for (const vp of [
      { width: 360, height: 440 },
      { width: 960, height: 540 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto("/panel/productos?data=mil");
      await page.locator("#card-catalogo").scrollIntoViewIfNeeded();
      await esperarTablaMil(page);

      const shellEstado = await page.locator(".panel-shell.ruta-fija").evaluate((el) => ({
        overflowY: getComputedStyle(el).overflowY,
      }));
      expect(shellEstado.overflowY).toBe("visible");

      const input = page.locator("#catalogo-filtro-q");
      await input.focus();
      await expect(input).toBeVisible();

      const scrollerBox = await page.locator(SCROLLER_SELECTOR).first().boundingBox();
      expect(scrollerBox).not.toBeNull();
      expect(scrollerBox!.height).toBeGreaterThanOrEqual(240);

      const overflowX = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflowX.scrollWidth).toBeLessThanOrEqual(overflowX.innerWidth + 1);
    }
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
