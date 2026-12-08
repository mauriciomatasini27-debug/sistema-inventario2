import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { armarHojaContacto, parseArgs } from "../scripts/ui-contacto.mjs";

function crearPng(ruta: string, w: number, h: number, color: string) {
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  writeFileSync(ruta, canvas.toBuffer("image/png"));
}

describe("ui-contacto: hoja de contacto 2x2", () => {
  it("parsea entradas, etiquetas y salida", () => {
    const res = parseArgs([
      "a.png",
      "b.png",
      "--etiquetas",
      "360 claro, 360 oscuro",
      "--salida",
      "out.png",
    ]);
    expect(res).toEqual({
      help: false,
      entradas: ["a.png", "b.png"],
      etiquetas: ["360 claro", "360 oscuro"],
      salida: "out.png",
    });
  });

  it("arma una imagen 2x2 con 4 capturas de viewport", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ui-contacto-"));
    try {
      const p1 = join(dir, "m-claro.png");
      const p2 = join(dir, "m-oscuro.png");
      const p3 = join(dir, "d-claro.png");
      const p4 = join(dir, "d-oscuro.png");
      const out = join(dir, "contacto.png");

      crearPng(p1, 360, 800, "#f7f5f2");
      crearPng(p2, 360, 800, "#1c1917");
      crearPng(p3, 1280, 800, "#f7f5f2");
      crearPng(p4, 1280, 800, "#1c1917");

      const res = await armarHojaContacto({
        entradas: [p1, p2, p3, p4],
        etiquetas: ["360 claro", "360 oscuro", "1280 claro", "1280 oscuro"],
        salida: out,
      });

      expect(res.vistas).toBe(4);
      const img = await loadImage(readFileSync(out));
      expect(img.width).toBe(res.width);
      expect(img.height).toBe(res.height);
      expect(img.width).toBeLessThanOrEqual(1400);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
