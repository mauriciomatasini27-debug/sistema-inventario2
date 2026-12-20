#!/usr/bin/env node
import { createReadStream, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import postgres from "postgres";

const args = process.argv.slice(2);
function getArg(flag) {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : null;
}

const jsonPath = getArg("--json");
const sepaPath = getArg("--sepa");
const offPath = getArg("--off");
const dbUrl = process.env.TENANT_DATABASE_URL || process.env.DATABASE_URL;

if (!jsonPath && !sepaPath && !offPath) {
  console.error("Uso: node scripts/seed-catalogo-maestro.mjs [--json <catalogo.json>] [--sepa <productos.csv>] [--off <off-ar.jsonl>]");
  process.exit(1);
}
if (!dbUrl) {
  console.error("Falta TENANT_DATABASE_URL (o DATABASE_URL) en el entorno.");
  process.exit(1);
}

function checkMod10(digitos) {
  let suma = 0;
  let peso = 3;
  for (let i = digitos.length - 2; i >= 0; i -= 1) {
    suma += Number(digitos[i]) * peso;
    peso = peso === 3 ? 1 : 3;
  }
  return Number(digitos[digitos.length - 1]) === (10 - (suma % 10)) % 10;
}

function normalizarGtin14(raw) {
  const d = String(raw ?? "").replace(/[\s-]+/g, "");
  if (!/^\d+$/.test(d)) return null;
  if (![8, 12, 13, 14].includes(d.length)) return null;
  if (/^2\d{12}$/.test(d)) return null;
  if (!checkMod10(d)) return null;
  return { ean: d, gtin14: d.padStart(14, "0") };
}

function titleCaseClean(s) {
  return String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
}

async function upsertBatch(sql, rows, preserveCurated) {
  if (rows.length === 0) return 0;
  const CHUNK = 500;
  let total = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    if (preserveCurated) {
      await sql`
        INSERT INTO catalog_master_products ${sql(
          slice,
          "gtin14",
          "ean",
          "nombre",
          "marca",
          "descripcion_completa",
          "sector",
          "contenido_neto",
          "controla_vencimiento",
          "por_peso",
          "rubros",
          "fuente",
          "source_url",
        )}
        ON CONFLICT (gtin14) DO UPDATE SET
          nombre = EXCLUDED.nombre,
          marca = COALESCE(EXCLUDED.marca, catalog_master_products.marca),
          descripcion_completa = COALESCE(EXCLUDED.descripcion_completa, catalog_master_products.descripcion_completa),
          contenido_neto = COALESCE(EXCLUDED.contenido_neto, catalog_master_products.contenido_neto),
          actualizado_en = now()
        WHERE catalog_master_products.fuente <> 'curado'
      `;
    } else {
      await sql`
        INSERT INTO catalog_master_products ${sql(
          slice,
          "gtin14",
          "ean",
          "nombre",
          "marca",
          "descripcion_completa",
          "sector",
          "contenido_neto",
          "controla_vencimiento",
          "por_peso",
          "rubros",
          "fuente",
          "source_url",
        )}
        ON CONFLICT (gtin14) DO UPDATE SET
          ean = EXCLUDED.ean,
          nombre = EXCLUDED.nombre,
          marca = EXCLUDED.marca,
          descripcion_completa = EXCLUDED.descripcion_completa,
          sector = EXCLUDED.sector,
          contenido_neto = EXCLUDED.contenido_neto,
          controla_vencimiento = EXCLUDED.controla_vencimiento,
          por_peso = EXCLUDED.por_peso,
          rubros = EXCLUDED.rubros,
          fuente = EXCLUDED.fuente,
          source_url = EXCLUDED.source_url,
          actualizado_en = now()
      `;
    }
    total += slice.length;
  }
  return total;
}

async function cargarJson(sql, filePath) {
  const data = JSON.parse(readFileSync(filePath, "utf8"));
  const items = Array.isArray(data) ? data : data.productos ?? [];
  const rows = [];
  for (const p of items) {
    const norm = normalizarGtin14(p.ean);
    if (!norm) continue;
    rows.push({
      gtin14: norm.gtin14,
      ean: norm.ean,
      nombre: titleCaseClean(p.nombre),
      marca: p.marca ? titleCaseClean(p.marca) : null,
      descripcion_completa: p.descripcion_completa ? String(p.descripcion_completa).trim() : null,
      sector: String(p.sector || "general").toLowerCase(),
      contenido_neto: p.contenido_neto ? String(p.contenido_neto).trim() : null,
      controla_vencimiento: Boolean(p.controla_vencimiento),
      por_peso: Boolean(p.por_peso),
      rubros: Array.isArray(p.rubros) ? p.rubros : [],
      fuente: "curado",
      source_url: p.source_url ? String(p.source_url).trim() : null,
    });
  }
  const n = await upsertBatch(sql, rows, false);
  console.log(`[seed-catalogo-maestro] JSON curado cargado: ${n} productos.`);
}

async function cargarSepa(sql, filePath) {
  const rl = createInterface({ input: createReadStream(filePath, { encoding: "utf8" }), crlfDelay: Infinity });
  let header = null;
  let idxId = -1;
  let idxEsEan = -1;
  let idxDesc = -1;
  let idxMarca = -1;
  let idxCant = -1;
  let idxUnidad = -1;

  const porGtin = new Map();
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("Última actualización")) continue;
    const cols = trimmed.split("|");
    if (!header) {
      header = cols.map((c) => c.trim().replace(/^"|"$/g, "").toLowerCase());
      idxId = header.indexOf("id_producto");
      idxEsEan = header.indexOf("productos_ean");
      idxDesc = header.indexOf("productos_descripcion");
      idxMarca = header.indexOf("productos_marca");
      idxCant = header.indexOf("productos_cantidad_presentacion");
      idxUnidad = header.indexOf("productos_unidad_medida_presentacion");
      if (idxId < 0 || idxDesc < 0) {
        throw new Error("Encabezado SEPA inválido: faltan id_producto o productos_descripcion.");
      }
      continue;
    }
    if (idxEsEan >= 0 && cols[idxEsEan]?.trim().replace(/^"|"$/g, "") !== "1") continue;
    const norm = normalizarGtin14(cols[idxId]?.replace(/^"|"$/g, ""));
    if (!norm) continue;
    const nombre = titleCaseClean(cols[idxDesc]?.replace(/^"|"$/g, ""));
    if (!nombre) continue;
    const marca = idxMarca >= 0 ? titleCaseClean(cols[idxMarca]?.replace(/^"|"$/g, "")) || null : null;
    const cant = idxCant >= 0 ? cols[idxCant]?.trim().replace(/^"|"$/g, "") : "";
    const unidad = idxUnidad >= 0 ? cols[idxUnidad]?.trim().replace(/^"|"$/g, "") : "";
    const contenidoNeto = cant && unidad ? `${cant} ${unidad}` : null;

    const prev = porGtin.get(norm.gtin14);
    if (!prev || nombre.length > prev.nombre.length) {
      porGtin.set(norm.gtin14, {
        gtin14: norm.gtin14,
        ean: norm.ean,
        nombre,
        marca,
        descripcion_completa: marca ? `${nombre} (${marca})` : nombre,
        sector: "general",
        contenido_neto: contenidoNeto,
        controla_vencimiento: false,
        por_peso: false,
        rubros: [],
        fuente: "sepa",
        source_url: "https://datos.produccion.gob.ar/dataset/sepa-precios",
      });
    }
  }
  const rows = [...porGtin.values()];
  const n = await upsertBatch(sql, rows, true);
  console.log(`[seed-catalogo-maestro] SEPA cargado: ${n} productos EAN únicos.`);
}

async function cargarOff(sql, filePath) {
  const rl = createInterface({ input: createReadStream(filePath, { encoding: "utf8" }), crlfDelay: Infinity });
  const porGtin = new Map();
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let obj;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const norm = normalizarGtin14(obj.code);
    if (!norm) continue;
    const countries = Array.isArray(obj.countries_tags) ? obj.countries_tags : [];
    const esAr = norm.ean.startsWith("779") || countries.includes("en:argentina");
    if (!esAr) continue;
    const nombre = titleCaseClean(obj.product_name_es || obj.product_name || obj.generic_name);
    if (!nombre) continue;
    const marca = obj.brands ? titleCaseClean(String(obj.brands).split(",")[0]) || null : null;
    const neto = obj.quantity ? titleCaseClean(obj.quantity) || null : null;
    porGtin.set(norm.gtin14, {
      gtin14: norm.gtin14,
      ean: norm.ean,
      nombre,
      marca,
      descripcion_completa: marca ? `${nombre} (${marca})` : nombre,
      sector: "general",
      contenido_neto: neto,
      controla_vencimiento: true,
      por_peso: false,
      source_url: `https://ar.openfoodfacts.org/producto/${norm.ean}`,
    });
  }
  const rows = [...porGtin.values()];
  const CHUNK = 500;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    await sql`
      INSERT INTO catalog_master_off ${sql(
        slice,
        "gtin14",
        "ean",
        "nombre",
        "marca",
        "descripcion_completa",
        "sector",
        "contenido_neto",
        "controla_vencimiento",
        "por_peso",
        "source_url",
      )}
      ON CONFLICT (gtin14) DO UPDATE SET
        nombre = EXCLUDED.nombre,
        marca = COALESCE(EXCLUDED.marca, catalog_master_off.marca),
        descripcion_completa = COALESCE(EXCLUDED.descripcion_completa, catalog_master_off.descripcion_completa),
        contenido_neto = COALESCE(EXCLUDED.contenido_neto, catalog_master_off.contenido_neto),
        actualizado_en = now()
    `;
  }
  console.log(`[seed-catalogo-maestro] Open Food Facts cargado (aislado ODbL): ${rows.length} productos.`);
}

const sql = postgres(dbUrl, { prepare: false });
try {
  if (jsonPath) await cargarJson(sql, jsonPath);
  if (sepaPath) await cargarSepa(sql, sepaPath);
  if (offPath) await cargarOff(sql, offPath);
} finally {
  await sql.end();
}
