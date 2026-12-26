import { expect, test, type Page } from "@playwright/test";

async function prepararAdminAutenticado(page: Page): Promise<void> {
  const seed = await page.request.post("/api/dev/control-app", {
    data: { accion: "seed", flota: true },
  });
  expect(
    seed.ok(),
    "No pude sembrar flota dev (levantá dev con CONTROL_APP_DEV=1 y ADMIN_ALLOWLIST_SUBS=control-app-duenio)",
  ).toBeTruthy();

  const login = await page.request.post("/api/dev/control-app", {
    data: { accion: "login", rol: "admin" },
  });
  expect(
    login.ok(),
    "No pude iniciar sesión admin (verificá ADMIN_ALLOWLIST_SUBS con exactamente 1 sub)",
  ).toBeTruthy();

  const setCookie = login.headers()["set-cookie"] ?? "";
  const valor = setCookie.split(";")[0]?.replace("__Host-sesion=", "") ?? "";
  expect(valor).not.toBe("");
  await page.context().addCookies([
    {
      name: "__Host-sesion",
      value: valor,
      domain: "localhost",
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    },
  ]);
}

test("/admin sin sesión devuelve 404 y no desborda", async ({ page }) => {
  const res = await page.goto("/admin");
  expect(res?.status()).toBe(404);
  const ancho = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(ancho).toBeLessThanOrEqual(1);
});

test("/admin autenticado sin desborde, con cards móviles, menú sin recorte y plan arriba del cajón", async ({ page }) => {
  await prepararAdminAutenticado(page);
  const res = await page.goto("/admin");
  expect(res?.status()).toBe(200);

  const filas = page.locator("#tenants-tabla tbody tr[data-id]");
  const primeraFila = filas.first();
  await expect(primeraFila).toBeVisible({ timeout: 15_000 });

  const overflowTabla = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflowTabla).toBeLessThanOrEqual(1);

  const viewport = page.viewportSize();
  if (viewport && viewport.width <= 700) {
    const overflowScroll = await page.evaluate(() => {
      const el = document.querySelector("#card-comercios .tabla-scroll");
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { x: cs.overflowX, y: cs.overflowY };
    });
    expect(overflowScroll).toEqual({ x: "visible", y: "visible" });

    const btnNombre = primeraFila.locator("td:first-child .fila-nombre");
    const slugMini = primeraFila.locator("td:first-child .mini");
    const boxNombre = await btnNombre.boundingBox();
    const boxMini = await slugMini.boundingBox();
    expect(boxNombre).not.toBeNull();
    expect(boxMini).not.toBeNull();
    if (boxNombre && boxMini) {
      expect(boxMini.y).toBeGreaterThanOrEqual(boxNombre.y + boxNombre.height - 2);
    }

    const ultimaFila = filas.last();
    const menuSummary = ultimaFila.locator("details.menu summary");
    await menuSummary.click();
    const menuLista = ultimaFila.locator("details.menu ul");
    await expect(menuLista).toBeVisible();
    await expect
      .poll(async () => {
        const b = await menuLista.boundingBox();
        return Boolean(b && b.height > 60 && b.x >= 0 && b.x + b.width <= viewport.width + 1);
      })
      .toBe(true);
    await menuLista.locator("button[data-ver]").click();
  } else {
    await primeraFila.locator("button.fila-nombre").click();
  }

  const cajon = page.locator("#tenant-detalle");
  await expect(cajon).toBeVisible();
  await expect
    .poll(async () => {
      const boxPlan = await page.locator("#form-plan").boundingBox();
      const boxDatos = await page.locator("#detalle-datos").boundingBox();
      return Boolean(boxPlan && boxDatos && boxPlan.y + boxPlan.height <= boxDatos.y + 4);
    })
    .toBe(true);

  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
    .toBeLessThanOrEqual(1);
});
