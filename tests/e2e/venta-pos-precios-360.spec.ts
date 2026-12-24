import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 360, height: 800 } });

test("POS 360px: freno en producto sin precio, Enter en precio y edicion por linea", async ({ page }) => {
  await page.route("**/api/products?**", async (route) => {
    const url = route.request().url();
    if (route.request().method() === "PATCH") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
      return;
    }
    if (url.toLowerCase().includes("q=gaseosa")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          productos: [{ sku: "SKU-CERO", nombre: "Gaseosa Sin Precio", precioCentavos: 0 }],
        }),
      });
      return;
    }
    await route.continue();
  });

  await page.goto("/venta");
  await page.fill("#sku", "gaseosa");
  await expect(page.locator("#resultados")).toContainText("Sin precio", { timeout: 10_000 });
  await page.locator("#resultados button").first().click();

  await expect(page.locator("#precio-error")).toBeVisible();
  await expect(page.locator("#precio")).toBeFocused();
  await expect(page.locator("#agregar-linea")).toHaveClass(/sg-flame-cta/);
  await expect(page.locator("#lista-carrito li")).toHaveCount(0);

  const sinOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(sinOverflow).toBe(true);

  await page.fill("#precio", "1250");
  await page.press("#precio", "Enter");
  await expect(page.locator("#lista-carrito")).toContainText("Gaseosa Sin Precio");
  await expect(page.locator("#lista-carrito .monto")).toHaveText("$1250.00");
  await expect(page.locator("#precio")).toHaveValue("");

  const btnEditar = page.getByRole("button", { name: "Editar precio SKU-CERO" });
  await btnEditar.click();
  await expect(page.locator("#hoja-precio-linea")).toBeVisible();
  await page.fill("#editar-precio-valor", "1500");
  await page.press("#editar-precio-valor", "Enter");
  await expect(page.locator("#hoja-precio-linea")).toBeHidden();
  await expect(page.locator("#lista-carrito .monto")).toHaveText("$1500.00");
  await expect(page.locator("#carrito-total")).toContainText("$1500.00");
});
