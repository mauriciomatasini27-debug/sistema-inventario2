#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage } from "@napi-rs/canvas";

const HEADER_H = 32;
const GAP = 16;
const PAD = 16;
const MAX_CELL_W = 640;
const MAX_CELL_H = 480;

export function parseArgs(argv) {
  const entradas = [];
  const etiquetas = [];
  let salida = "";
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--salida" || arg === "-o") {
      salida = argv[++i] ?? "";
    } else if (arg === "--etiquetas" || arg === "-l") {
      const raw = argv[++i] ?? "";
      etiquetas.push(...raw.split(",").map((s) => s.trim()).filter(Boolean));
    } else if (arg === "--help" || arg === "-h") {
      return { help: true, entradas, etiquetas, salida };
    } else if (!arg.startsWith("-")) {
      entradas.push(arg);
    }
  }
  return { help: false, entradas, etiquetas, salida };
}

function escalar(w, h) {
  const ratio = Math.min(MAX_CELL_W / w, MAX_CELL_H / h, 1);
  return { w: Math.round(w * ratio), h: Math.round(h * ratio) };
}

/** @param {{ entradas: string[], etiquetas?: string[], salida: string }} opts */
export async function armarHojaContacto({ entradas, etiquetas = [], salida }) {
  if (!entradas.length || entradas.length > 4) {
    throw new Error("Pasá entre 1 y 4 imágenes PNG para armar la hoja de contacto.");
  }
  if (!salida) {
    throw new Error("Falta --salida <ruta.png>.");
  }

  const cargadas = await Promise.all(
    entradas.map(async (ruta, idx) => {
      const img = await loadImage(readFileSync(resolve(ruta)));
      const tam = escalar(img.width, img.height);
      return {
        img,
        w: tam.w,
        h: tam.h,
        etiqueta: etiquetas[idx] ?? ruta.split("/").pop() ?? `Vista ${idx + 1}`,
      };
    }),
  );

  const cols = cargadas.length === 1 ? 1 : 2;
  const rows = Math.ceil(cargadas.length / cols);
  const cellW = Math.max(...cargadas.map((c) => c.w));
  const cellH = Math.max(...cargadas.map((c) => c.h)) + HEADER_H;

  const totalW = PAD * 2 + cols * cellW + (cols - 1) * GAP;
  const totalH = PAD * 2 + rows * cellH + (rows - 1) * GAP;

  const canvas = createCanvas(totalW, totalH);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#e8e3d9";
  ctx.fillRect(0, 0, totalW, totalH);

  cargadas.forEach((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = PAD + col * (cellW + GAP);
    const y = PAD + row * (cellH + GAP);

    ctx.fillStyle = "#f7f5f2";
    ctx.fillRect(x, y, cellW, cellH);

    ctx.fillStyle = "#1c1917";
    ctx.fillRect(x, y, cellW, HEADER_H);
    ctx.fillStyle = "#f7f5f2";
    ctx.font = "600 13px sans-serif";
    ctx.fillText(item.etiqueta, x + 10, y + 21);

    const imgX = x + Math.floor((cellW - item.w) / 2);
    const imgY = y + HEADER_H;
    ctx.drawImage(item.img, imgX, imgY, item.w, item.h);

    ctx.strokeStyle = "#cbc3b4";
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH - 1);
  });

  const destino = resolve(salida);
  mkdirSync(dirname(destino), { recursive: true });
  writeFileSync(destino, canvas.toBuffer("image/png"));
  return { salida: destino, width: totalW, height: totalH, vistas: cargadas.length };
}

const esMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (esMain) {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    process.stdout.write(
      "Uso: node scripts/ui-contacto.mjs <img1.png> [img2.png ...] --salida <out.png> [--etiquetas '360 claro,360 oscuro,1280 claro,1280 oscuro']\n",
    );
    process.exit(0);
  }
  armarHojaContacto(parsed)
    .then((res) => process.stdout.write(`${JSON.stringify({ ok: true, ...res })}\n`))
    .catch((err) => {
      process.stderr.write(`${JSON.stringify({ ok: false, error: err.message })}\n`);
      process.exit(1);
    });
}
