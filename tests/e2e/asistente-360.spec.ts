import { expect, test } from "@playwright/test";

const preguntas = [
  { texto: "¿Cuánto vendí este mes?", herramienta: "ventas_periodo" },
  { texto: "¿Qué está por vencer?", herramienta: "por_vencer" },
  { texto: "¿Quién me debe más?", herramienta: "deudores" },
  { texto: "¿Cuánto hay en caja?", herramienta: "caja_dia" },
  { texto: "¿Qué productos tienen stock bajo?", herramienta: "stock_bajo" },
  { texto: "¿Qué productos se vendieron más este mes?", herramienta: "top_productos" },
  { texto: "¿Cómo vienen las ventas este mes vs. el anterior?", herramienta: "comparar_ventas" },
  { texto: "¿Cuánto compré a proveedores este mes?", herramienta: "compras_proveedores" },
  { texto: "¿Cuánto gasté en servicios este mes?", herramienta: "servicios_gastos" },
  { texto: "¿Qué productos no rotan?", herramienta: "rotacion_lenta" },
];

for (const tema of ["light", "dark"] as const) {
  test(`P10-131: 360x640 muestra grilla 2x2 y compositor fijo visible sin scroll (${tema})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.emulateMedia({ colorScheme: tema });
    await page.route("**/api/asistente**", (route) => {
      if (route.request().method() === "GET") {
        return route.fulfill({
          json: {
            incluido: true,
            explicacion: "",
            preguntas,
            cupo: {
              usado: 5,
              cupo: 100,
              restante: 95,
              agotado: false,
              reinicia_el: "2027-01-01",
            },
            conversaciones: [],
          },
        });
      }
      return route.fulfill({
        json: {
          texto: "Hay $ 2.500,00 en caja.",
          rechazada: false,
          herramienta: "caja_dia",
          cifras: [{ etiqueta: "Total en caja", valor: "$ 2.500,00" }],
          reporte: { href: "/panel/caja", etiqueta: "caja" },
        },
      });
    });

    await page.goto("/panel");
    await page.locator("#asistente-abrir").click();
    await expect(page.locator("#asistente-drawer")).toBeVisible();

    await expect(page.locator(".asistente-chip--tarjeta")).toHaveCount(4);
    await expect(page.locator(".asistente-chip--pildora")).toHaveCount(6);
    await expect(page.locator("[data-asistente-chip]")).toHaveCount(10);
    await expect(page.locator("#asistente-nueva")).toBeHidden();

    const cajaInput = await page.locator("#asistente-pregunta").boundingBox();
    const cajaEnviar = await page.locator("#asistente-enviar").boundingBox();
    expect(cajaInput).not.toBeNull();
    expect(cajaEnviar).not.toBeNull();
    expect(cajaInput!.y + cajaInput!.height).toBeLessThanOrEqual(640);
    expect(cajaEnviar!.y + cajaEnviar!.height).toBeLessThanOrEqual(640);
    expect(cajaEnviar!.height).toBeGreaterThanOrEqual(44);
    expect(cajaEnviar!.width).toBeGreaterThanOrEqual(44);

    const desbordeVacio = await page.evaluate(() => {
      const chat = document.querySelector("#asistente-chat");
      return {
        doc: document.documentElement.scrollWidth - window.innerWidth,
        chat: chat ? chat.scrollWidth - chat.clientWidth : 0,
      };
    });
    expect(desbordeVacio.doc).toBeLessThanOrEqual(0);
    expect(desbordeVacio.chat).toBeLessThanOrEqual(1);

    await page.getByRole("button", { name: "¿Cuánto hay en caja?" }).click();
    await expect(page.locator("#asistente-respuesta")).toHaveText("Hay $ 2.500,00 en caja.");
    await expect(page.locator("#asistente-sugerencias")).toBeHidden();
    await expect(page.locator("#asistente-vacio-encabezado")).toBeHidden();
    await expect(page.locator("#asistente-nueva")).toBeVisible();

    const toggle = page.locator("#asistente-sugerencias-toggle");
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#asistente-sugerencias")).toBeVisible();
  });
}

test("P10-131: 403 sin_cupo en prueba deshabilita el compositor y muestra el aviso", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route("**/api/asistente**", (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({
        json: {
          incluido: true,
          explicacion: "",
          preguntas,
          cupo: {
            usado: 10,
            cupo: 10,
            restante: 0,
            agotado: false,
            reinicia_el: null,
          },
          conversaciones: [],
        },
      });
    }
    return route.fulfill({
      status: 403,
      json: {
        error: "Alcanzaste el límite de consultas del período de prueba.",
        codigo: "sin_cupo",
        reinicia_el: null,
      },
    });
  });

  await page.goto("/panel");
  await page.locator("#asistente-abrir").click();
  await page.locator("#asistente-pregunta").fill("¿Cuánto vendí este mes?");
  await page.locator("#asistente-enviar").click();

  await expect(page.locator("#asistente-estado")).toHaveText(
    "Alcanzaste el límite de consultas del período de prueba.",
  );
  await expect(page.locator("#asistente-pregunta")).toBeDisabled();
  await expect(page.locator("#asistente-enviar")).toBeDisabled();
  await expect(page.locator("[data-asistente-chip]:disabled")).toHaveCount(10);
});
