import { expect, test } from "@playwright/test";

const preguntas = [
  { texto: "¿Cuánto vendí este mes?", herramienta: "ventas_periodo" },
  { texto: "¿Cuánto hay en caja?", herramienta: "caja_dia" },
];

const CONV_1 = "11111111-1111-4111-8111-111111111111";
const CONV_2 = "22222222-2222-4222-8222-222222222222";

test("IA-P0-11: chat multi-turno con SSE en vivo, selector de conversaciones y botón Nueva", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const postBodies: Array<Record<string, unknown>> = [];

  await page.route("**/api/asistente**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === "GET") {
      const convId = url.searchParams.get("conversacionId");
      if (convId === CONV_2) {
        return route.fulfill({
          json: {
            incluido: true,
            explicacion: "",
            preguntas,
            conversaciones: [
              { id: CONV_1, titulo: "¿Cuánto vendí este mes?", updatedAt: "2026-12-17T12:00:00.000Z" },
              { id: CONV_2, titulo: "Caja de ayer", updatedAt: "2026-12-16T12:00:00.000Z" },
            ],
            conversacion: {
              id: CONV_2,
              titulo: "Caja de ayer",
              updatedAt: "2026-12-16T12:00:00.000Z",
              mensajes: [
                { rol: "usuario", contenido: "¿Cuánto hubo en caja ayer?" },
                { rol: "asistente", contenido: "Ayer cerraste con $ 4.200,00." },
              ],
            },
          },
        });
      }
      return route.fulfill({
        json: {
          incluido: true,
          explicacion: "",
          preguntas,
          cupo: {
            usado: 2,
            cupo: 100,
            restante: 98,
            agotado: false,
            reinicia_el: "2027-01-01",
            explicacion: "",
          },
          conversaciones: [
            { id: CONV_2, titulo: "Caja de ayer", updatedAt: "2026-12-16T12:00:00.000Z" },
          ],
        },
      });
    }

    const body = JSON.parse(req.postData() ?? "{}") as Record<string, unknown>;
    postBodies.push(body);
    const esSegundoTurno = body.conversacionId === CONV_1;
    const sse = esSegundoTurno
      ? [
          'event: herramienta\ndata: {"herramienta":"caja_dia","mensaje":"Consultando caja del día…"}\n\n',
          'event: delta\ndata: {"texto":"Hay $ 2.500,00 "}\n\n',
          'event: delta\ndata: {"texto":"en caja."}\n\n',
          `event: fin\ndata: ${JSON.stringify({
            texto: "Hay $ 2.500,00 en caja.",
            rechazada: false,
            herramienta: "caja_dia",
            cifras: [{ etiqueta: "Total en caja", valor: "$ 2.500,00" }],
            reporte: { href: "/panel/caja", etiqueta: "caja" },
            conversacionId: CONV_1,
            cupo: {
              usado: 4,
              cupo: 100,
              restante: 96,
              agotado: false,
              reinicia_el: "2027-01-01",
            },
          })}\n\n`,
        ].join("")
      : [
          'event: herramienta\ndata: {"herramienta":"ventas_periodo","mensaje":"Consultando ventas del período…"}\n\n',
          'event: delta\ndata: {"texto":"Vendiste $ 15.000,00 "}\n\n',
          'event: delta\ndata: {"texto":"este mes."}\n\n',
          `event: fin\ndata: ${JSON.stringify({
            texto: "Vendiste $ 15.000,00 este mes.",
            rechazada: false,
            herramienta: "ventas_periodo",
            cifras: [{ etiqueta: "Total vendido", valor: "$ 15.000,00" }],
            reporte: { href: "/panel/ventas", etiqueta: "ventas" },
            conversacionId: CONV_1,
            cupo: {
              usado: 3,
              cupo: 100,
              restante: 97,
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
  await expect(page.locator("#asistente-conversaciones")).toBeVisible();

  await page.getByRole("button", { name: "¿Cuánto vendí este mes?" }).click();
  await expect(page.locator("#asistente-hilo")).toContainText("Vendiste $ 15.000,00 este mes.");
  await expect(page.locator("#asistente-medidor-texto")).toHaveText("Te quedan 97 de 100 consultas este mes");

  await page.locator("#asistente-pregunta").fill("¿Cuánto hay en caja?");
  await page.locator("#asistente-enviar").click();
  await expect(page.locator("#asistente-hilo")).toContainText("Vendiste $ 15.000,00 este mes.");
  await expect(page.locator("#asistente-hilo")).toContainText("Hay $ 2.500,00 en caja.");
  await expect(page.locator("#asistente-medidor-texto")).toHaveText("Te quedan 96 de 100 consultas este mes");

  expect(postBodies).toEqual([
    { pregunta: "¿Cuánto vendí este mes?" },
    { pregunta: "¿Cuánto hay en caja?", conversacionId: CONV_1 },
  ]);

  await page.locator("#asistente-conversaciones").selectOption(CONV_2);
  await expect(page.locator("#asistente-hilo")).toContainText("Ayer cerraste con $ 4.200,00.");
  await expect(page.locator("#asistente-hilo")).not.toContainText("Vendiste $ 15.000,00 este mes.");

  await page.locator("#asistente-nueva").click();
  await expect(page.locator("#asistente-hilo")).toBeHidden();
  await expect(page.locator("#asistente-conversaciones")).toHaveValue("");
  await expect(page.locator("#asistente-pregunta")).toBeFocused();
});

test("IA-P0-11: mobile 360px sin desborde horizontal con selector y conversación multi-turno", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.route("**/api/asistente**", (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({
        json: {
          incluido: true,
          explicacion: "",
          preguntas,
          conversaciones: [
            { id: CONV_2, titulo: "Caja de ayer con un título largo para probar el select", updatedAt: "2026-12-16T12:00:00.000Z" },
          ],
        },
      });
    }
    return route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream; charset=utf-8" },
      body: [
        'event: herramienta\ndata: {"herramienta":"caja_dia","mensaje":"Consultando caja del día…"}\n\n',
        'event: delta\ndata: {"texto":"Hay $ 2.500,00 en caja."}\n\n',
        `event: fin\ndata: ${JSON.stringify({
          texto: "Hay $ 2.500,00 en caja.",
          rechazada: false,
          conversacionId: CONV_1,
        })}\n\n`,
      ].join(""),
    });
  });

  await page.goto("/panel");
  await page.locator("#asistente-abrir").click();
  await expect(page.locator("#asistente-drawer")).toBeVisible();
  await page.getByRole("button", { name: "¿Cuánto hay en caja?" }).click();
  await expect(page.locator("#asistente-hilo")).toContainText("Hay $ 2.500,00 en caja.");

  const desborde = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(desborde).toBeLessThanOrEqual(0);
});
