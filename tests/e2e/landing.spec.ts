import { expect, test } from "@playwright/test";

test("landing renderiza los 5 beats en orden y 7 tarjetas visibles", async ({ page }) => {
  await page.goto("/");
  for (const id of [
    "#inicio",
    "#circuito",
    "#planes",
    "#faq",
    "#contacto",
  ]) {
    await expect(page.locator(id)).toBeVisible();
  }
  await expect(page.locator("#contraste")).toHaveCount(0);
  await expect(page.locator("#funciones")).toHaveCount(0);
  await expect(page.locator("#solucion")).toHaveCount(0);
  await expect(page.locator("#camino")).toHaveCount(0);
  await expect(page.locator("#como-trabajamos")).toHaveCount(0);
  await expect(page.locator(".galaxy-card:visible")).toHaveCount(7);
  await expect(page.locator("#inicio h1")).toContainText("celular");
});

test("hero muestra 2 CTA sin scroll horizontal a 360px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  await expect(page.locator('#inicio a[href="#planes"]')).toBeVisible();
  await expect(page.locator('#inicio a[href="#contacto"]')).toBeVisible();
  await expect(page.locator('#inicio a[href^="https://wa.me/"]')).toHaveCount(0);
  await expect(page.locator('#inicio a[href^="mailto:"]')).toHaveCount(0);
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - 360);
  expect(scroll).toBeLessThanOrEqual(1);
});

test("contacto ofrece formulario o fallback mailto y el panel sigue vivo", async ({
  page,
}) => {
  await page.goto("/#contacto");
  await expect(page.locator("#contacto")).toBeVisible();
  const formCount = await page.locator('#contacto form[action="/api/contacto"]').count();
  const fallbackCount = await page.locator('#contacto a[href^="mailto:"]').count();
  expect(formCount + fallbackCount).toBeGreaterThan(0);
  await page.goto("/panel");
  await expect(page.locator("h1.hello")).toContainText("Hola");
});

test("landing arranca en tema oscuro por defecto y permite cambiar a claro", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-tema", "oscuro");
  const toggle = page.locator("header button[data-tema-toggle]");
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  const caja = await toggle.boundingBox();
  expect(caja?.width ?? 0).toBeGreaterThanOrEqual(44);
  expect(caja?.height ?? 0).toBeGreaterThanOrEqual(44);
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-tema", "claro");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-tema", "claro");
});

test("chat landing abre desde FAB, muestra 4 chips, responde y cierra con Escape", async ({ page }) => {
  await page.goto("/");
  const fab = page.locator("[data-chat-abrir]");
  await expect(fab).toBeVisible();
  await fab.click();
  const panel = page.locator("[data-chat-panel]");
  await expect(panel).toBeVisible();
  const chips = page.locator("[data-chat-sugerencia]");
  await expect(chips).toHaveCount(4);
  await chips.first().click();
  await expect(page.locator("[data-chat-sugerencias]")).toBeHidden();
  await expect(page.locator("[data-chat-mensajes] .chat-ellos:not(.chat-escribiendo)")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
});

test("modal Plan Pro abre, valida campos y contacto inline, cierra con Escape y devuelve foco", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/#planes");
  const abrir = page.locator("[data-abrir-consulta-pro]");
  await expect(abrir).toBeVisible();
  await abrir.click();
  const dlg = page.locator("#consulta-pro-dialog");
  await expect(dlg).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - 360);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.locator("#consulta-pro-enviar").click();
  const nombre = dlg.locator('input[name="nombre"]');
  await expect(nombre).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#consulta-pro-estado")).toHaveAttribute("role", "alert");
  await nombre.fill("Martín");
  await expect(nombre).not.toHaveAttribute("aria-invalid", "true");
  await dlg.locator('input[name="comercio"]').fill("Kiosco Sur");
  await dlg.locator('textarea[name="mensaje"]').fill("Somos 5 empleados");
  await page.locator("#consulta-pro-enviar").click();
  await expect(page.locator("#consulta-pro-estado")).toContainText("teléfono o un email");
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();
  await expect(abrir).toBeFocused();
  await abrir.click();
  await expect(dlg).toBeVisible();
  await dlg.locator("[data-cerrar-consulta-pro]").click();
  await expect(dlg).toBeHidden();
});

test("tour de producto alterna pestañas y vista celular/compu", async ({ page }) => {
  await page.goto("/#circuito");
  const tabs = page.locator("#circuito .tour-tab");
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await tabs.nth(1).click();
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  const botones = page.locator("#circuito .device-btn");
  await expect(botones.first()).toHaveAttribute("aria-pressed", "true");
  await botones.nth(1).click();
  await expect(botones.nth(1)).toHaveAttribute("aria-pressed", "true");
});

test("faq abre y cierra acordeón al hacer clic", async ({ page }) => {
  await page.goto("/#faq");
  const item = page.locator("#faq details").first();
  await expect(item).not.toHaveAttribute("open", "");
  await item.locator("summary").click();
  await expect(item).toHaveAttribute("open", "");
  await item.locator("summary").click();
  await expect(item).not.toHaveAttribute("open", "");
});

test("contacto valida inline sin enviar y respeta tap targets de 44px en 360px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  for (const link of await page.locator("header a").all()) {
    const box = await link.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const form = page.locator('#contacto form[action="/api/contacto"]');
  await form.scrollIntoViewIfNeeded();
  await form.locator("[data-submit]").click();
  await expect(form.locator('input[name="nombre"]')).toHaveAttribute("aria-invalid", "true");
  await expect(form.locator("[data-form-error]")).toBeVisible();
  for (const legal of await page.locator('#contacto nav[aria-label="Información legal"] a').all()) {
    const box = await legal.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
});
