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
  const caja = await toggle.boundingBox();
  expect(caja?.width ?? 0).toBeGreaterThanOrEqual(44);
  expect(caja?.height ?? 0).toBeGreaterThanOrEqual(44);
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-tema", "claro");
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
