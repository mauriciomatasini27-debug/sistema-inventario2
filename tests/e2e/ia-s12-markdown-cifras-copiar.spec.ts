import { expect, test } from "@playwright/test";

const preguntas = [
  { texto: "¿Cuánto vendí este mes?", herramienta: "ventas_periodo" },
];

const RESPUESTA_MARKDOWN = [
  "Vendiste **$ 15.000,00** este mes.",
  "",
  "- Efectivo: **$ 9.000,00**",
  "- Transferencia: $ 6.000,00",
  "",
  "| Producto | Cantidad | Total |",
  "| --- | ---: | ---: |",
  "| Café | 10 | $ 10.000,00 |",
  "| Medialunas | 5 | $ 5.000,00 |",
  "",
  '<script>window.__xss=1</script><img src="x" onerror="window.__xss=2">',
].join("\n");

test("IA-P0-12: renderiza Markdown sanitizado, tarjetas de cifras, copiar y deep-link que cierra el drawer", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.addInitScript(() => {
    (window as unknown as { __copiado?: string }).__copiado = "";
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          (window as unknown as { __copiado?: string }).__copiado = text;
        },
      },
      configurable: true,
    });
  });

  await page.route("**/api/asistente**", async (route) => {
    const req = route.request();
    if (req.method() === "GET") {
      return route.fulfill({
        json: {
          incluido: true,
          explicacion: "",
          preguntas,
          cupo: {
            usado: 1,
            cupo: 100,
            restante: 99,
            agotado: false,
            reinicia_el: "2027-01-01",
          },
          conversaciones: [],
        },
      });
    }

    const sse = [
      'event: herramienta\ndata: {"herramienta":"ventas_periodo","mensaje":"Consultando ventas…"}\n\n',
      `event: delta\ndata: ${JSON.stringify({ texto: RESPUESTA_MARKDOWN })}\n\n`,
      `event: fin\ndata: ${JSON.stringify({
        texto: RESPUESTA_MARKDOWN,
        rechazada: false,
        herramienta: "ventas_periodo",
        cifras: [
          { etiqueta: "Total vendido", valor: "$ 15.000,00" },
          { etiqueta: "Ticket promedio", valor: "$ 1.500,00" },
        ],
        reporte: { href: "/panel/ventas", etiqueta: "ventas" },
        conversacionId: "11111111-1111-4111-8111-111111111111",
        cupo: {
          usado: 2,
          cupo: 100,
          restante: 98,
          agotado: false,
          reinicia_el: "2027-01-01",
        },
      })}\n\n`,
    ].join("");

    return route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream; charset=utf-8" },
      body: sse,
    });
  });

  await page.goto("/panel");
  await page.locator("#asistente-abrir").click();
  await expect(page.locator("#asistente-drawer")).toBeVisible();

  await page.getByRole("button", { name: "¿Cuánto vendí este mes?" }).click();

  const respuesta = page.locator("#asistente-respuesta");
  await expect(respuesta.locator("strong").first()).toHaveText("$ 15.000,00");
  await expect(respuesta.locator("ul li")).toHaveCount(2);
  await expect(respuesta.locator("table thead th")).toHaveCount(3);
  await expect(respuesta.locator("table tbody tr")).toHaveCount(2);
  await expect(respuesta).not.toContainText("**");

  await expect(respuesta.locator("script")).toHaveCount(0);
  await expect(respuesta.locator("img")).toHaveCount(0);
  const xss = await page.evaluate(() => (window as unknown as { __xss?: number }).__xss);
  expect(xss).toBeUndefined();

  await expect(page.locator("#asistente-cifras li")).toHaveCount(2);
  await expect(page.locator("#asistente-cifras")).toContainText("Total vendido");
  await expect(page.locator("#asistente-cifras")).toContainText("$ 15.000,00");

  const copiarBtn = page.getByRole("button", { name: "Copiar respuesta" });
  await copiarBtn.click();
  await expect(page.getByRole("button", { name: "Respuesta copiada" })).toHaveText("Copiado");
  const copiado = await page.evaluate(() => (window as unknown as { __copiado?: string }).__copiado);
  expect(copiado).toBe(RESPUESTA_MARKDOWN);

  const reporte = page.locator("#asistente-reporte");
  await expect(reporte).toHaveAttribute("href", "/panel/ventas");
  await reporte.click();
  await expect(page.locator("#asistente-drawer")).toBeHidden();
});

test("IA-P0-12: tabla y tarjetas de cifras en mobile 360px sin desborde horizontal del drawer", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });

  await page.route("**/api/asistente**", async (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({
        json: { incluido: true, explicacion: "", preguntas, conversaciones: [] },
      });
    }
    return route.fulfill({
      json: {
        texto: RESPUESTA_MARKDOWN,
        rechazada: false,
        cifras: [
          { etiqueta: "Total vendido", valor: "$ 15.000,00" },
          { etiqueta: "Ticket promedio", valor: "$ 1.500,00" },
        ],
        reporte: { href: "/panel/ventas", etiqueta: "ventas" },
      },
    });
  });

  await page.goto("/panel");
  await page.locator("#asistente-abrir").click();
  await page.getByRole("button", { name: "¿Cuánto vendí este mes?" }).click();
  await expect(page.locator("#asistente-respuesta table")).toBeVisible();

  const desborde = await page.evaluate(() => {
    const body = document.querySelector("#asistente-chat");
    if (!body) return false;
    return body.scrollWidth > body.clientWidth + 1;
  });
  expect(desborde).toBe(false);
});
