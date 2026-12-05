import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// A11y del panel (PANEL-583): axe sobre las pantallas canónicas, WCAG 2.2 A/AA,
// 0 violaciones critical/serious. Requiere la app levantada con control-app
// (CONTROL_APP_DEV=1) y el tenant sembrado (`control-app seed`), igual que el
// resto de la suite e2e.

const PANTALLAS_CANONICAS = [
  { ruta: "/panel", nombre: "Inicio" },
  { ruta: "/panel/caja", nombre: "Caja" },
  { ruta: "/panel/productos", nombre: "Productos" },
  { ruta: "/panel/productos?seccion=precios", nombre: "Precios" },
  { ruta: "/panel/productos?seccion=alertas", nombre: "Alertas" },
  { ruta: "/panel/fiado", nombre: "Fiado" },
  { ruta: "/panel/reportes", nombre: "Reportes" },
  { ruta: "/panel/devoluciones", nombre: "Devoluciones" },
  { ruta: "/panel/proveedores", nombre: "Proveedores" },
  { ruta: "/panel/servicios", nombre: "Servicios" },
  { ruta: "/panel/bot", nombre: "Bot" },
  { ruta: "/panel/ajustes", nombre: "Ajustes" },
  { ruta: "/venta", nombre: "Venta" },
] as const;

const ETIQUETAS_AXE = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

// /panel/ajustes exige sesión de Dueño (exigirDuenoDeRequest); el resto de las
// pantallas resuelve en modo "legado" como dueño sin cookie. Entramos como dueño
// vía la API dev para que todas auditen la vista real del Dueño.
async function iniciarComo(page: Page, rol: "duenio" | "empleado"): Promise<void> {
  const res = await page.request.post("/api/dev/control-app", {
    data: { accion: "login", rol },
  });
  expect(res.ok(), `No pude iniciar sesión como ${rol} (¿control-app seed?)`).toBeTruthy();
  const setCookie = res.headers()["set-cookie"] ?? "";
  const valor = setCookie.split(";")[0]?.replace("__Host-sesion=", "") ?? "";
  expect(valor).not.toBe("");
  await page.context().addCookies([
    { name: "__Host-sesion", value: valor, domain: "localhost", path: "/", httpOnly: true, secure: true, sameSite: "Lax" },
  ]);
}

async function abrirPantalla(page: Page, ruta: string): Promise<void> {
  await page.goto(ruta);
  // Dejar que hidraten las islas y terminen las cargas (aria-busy en cards, y
  // data-estado="cargando" en las tarjetas de acceso de Inicio) antes de medir
  // el árbol accesible. Si una pantalla no usa esos marcadores, resuelve de una.
  await page.waitForFunction(
    () => !document.querySelector('[aria-busy="true"], [data-estado="cargando"]'),
    undefined,
    { timeout: 20_000 },
  );
}

for (const { ruta, nombre } of PANTALLAS_CANONICAS) {
  test(`a11y ${nombre} (${ruta}) [dueño]: 0 violaciones critical/serious`, async ({ page }) => {
    await iniciarComo(page, "duenio");
    await abrirPantalla(page, ruta);

    const resultados = await new AxeBuilder({ page }).withTags(ETIQUETAS_AXE).analyze();
    const graves = resultados.violations.filter(
      (v) => v.impact === "critical" || v.impact === "serious",
    );

    const detalle = graves
      .map((v) => {
        const nodos = v.nodes
          .map((n) => `    - ${n.target.join(" ")} → ${n.failureSummary ?? ""}`)
          .join("\n");
        return `  [${v.impact}] ${v.id}: ${v.help}\n${nodos}`;
      })
      .join("\n");

    expect(graves, `Violaciones critical/serious en ${nombre} (${ruta}):\n${detalle}`).toEqual([]);
  });
}

for (const { ruta, nombre } of PANTALLAS_CANONICAS.filter((p) => p.ruta !== "/panel/ajustes")) {
  test(`a11y ${nombre} (${ruta}) [empleado]: 0 violaciones critical/serious`, async ({ page }) => {
    await iniciarComo(page, "empleado");
    await abrirPantalla(page, ruta);

    const resultados = await new AxeBuilder({ page }).withTags(ETIQUETAS_AXE).analyze();
    const graves = resultados.violations.filter(
      (v) => v.impact === "critical" || v.impact === "serious",
    );

    const detalle = graves
      .map((v) => {
        const nodos = v.nodes
          .map((n) => `    - ${n.target.join(" ")} → ${n.failureSummary ?? ""}`)
          .join("\n");
        return `  [${v.impact}] ${v.id}: ${v.help}\n${nodos}`;
      })
      .join("\n");

    expect(graves, `Violaciones critical/serious en ${nombre} (${ruta}) [empleado]:\n${detalle}`).toEqual([]);
  });
}
