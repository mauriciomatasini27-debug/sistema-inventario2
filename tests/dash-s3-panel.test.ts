import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { moduloIndice } from "../src/lib/panel-modulos.js";

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

describe("PANEL-604: Bot en el índice y en las Tarjetas de acceso", () => {
  it("el bot apunta a la ruta canónica /panel/bot", () => {
    expect(moduloIndice("bot").href).toBe("/panel/bot");
    expect(leer("src/lib/panel-inicio.ts")).toContain('href: "/panel/bot"');
    expect(leer("src/pages/panel.astro")).not.toContain("<BotCard />");
  });
});
