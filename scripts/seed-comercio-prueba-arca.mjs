#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import postgres from "postgres";

const args = process.argv.slice(2);

function getArg(flag) {
  const idx = args.indexOf(flag);
  if (idx < 0) return null;
  const val = args[idx + 1];
  return val && !val.startsWith("--") ? val.trim() : null;
}

function hasFlag(flag) {
  return args.includes(flag);
}

function validarCuit(raw) {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (d.length !== 11) return null;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let suma = 0;
  for (let i = 0; i < 10; i += 1) {
    suma += Number(d[i]) * pesos[i];
  }
  const resto = 11 - (suma % 11);
  const verificador = resto === 11 ? 0 : resto === 10 ? 9 : resto;
  return verificador === Number(d[10]) ? d : null;
}

function esFechaIso(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v ?? "").trim());
  if (!m) return false;
  const anio = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  const dt = new Date(Date.UTC(anio, mes - 1, dia));
  return dt.getUTCFullYear() === anio && dt.getUTCMonth() + 1 === mes && dt.getUTCDate() === dia;
}

function uso() {
  console.error(
    [
      "Uso:",
      "  (set -a && source .env && set +a && node scripts/seed-comercio-prueba-arca.mjs \\",
      "    --email <tu-gmail> | --slug <slug-comercio> | --tenant-id <uuid> \\",
      "    [--cuit <11-digitos> --pto-vta <nro> --razon-social <texto> --domicilio <texto> \\",
      "     --inicio-actividades <YYYY-MM-DD> --condicion-iva <monotributo|exento|responsable_inscripto> \\",
      "     --iibb <texto> --modo <automatico|manual|desactivado>] [--dry-run])",
    ].join("\n"),
  );
}

if (hasFlag("--help") || hasFlag("-h")) {
  uso();
  process.exit(0);
}

const emailArg = getArg("--email");
const slugArg = getArg("--slug");
const tenantIdArg = getArg("--tenant-id");
const dryRun = hasFlag("--dry-run");

const cuitArg = getArg("--cuit");
const ptoVtaArg = getArg("--pto-vta");
const condIvaArg = getArg("--condicion-iva") ?? "monotributo";
const razonSocialArg = getArg("--razon-social");
const domicilioArg = getArg("--domicilio");
const inicioActArg = getArg("--inicio-actividades");
const iibbArg = getArg("--iibb");
const modoArg = getArg("--modo") ?? "automatico";

if (!emailArg && !slugArg && !tenantIdArg) {
  console.error("Indicá --email, --slug o --tenant-id para identificar tu comercio.");
  uso();
  process.exit(1);
}

let fiscalConfig = null;
if (cuitArg) {
  const cuitLimpio = validarCuit(cuitArg);
  if (!cuitLimpio) {
    console.error("CUIT inválido: verificá los 11 dígitos y el dígito verificador.");
    process.exit(1);
  }
  if (!ptoVtaArg || !/^\d{1,5}$/.test(ptoVtaArg) || Number(ptoVtaArg) <= 0) {
    console.error("Si pasás --cuit, también tenés que pasar --pto-vta numérico válido (ej. --pto-vta 2).");
    process.exit(1);
  }
  if (!["monotributo", "exento", "responsable_inscripto"].includes(condIvaArg)) {
    console.error("condicion-iva inválida. Usá monotributo, exento o responsable_inscripto.");
    process.exit(1);
  }
  if (!["automatico", "manual", "desactivado"].includes(modoArg)) {
    console.error("modo inválido. Usá automatico, manual o desactivado.");
    process.exit(1);
  }
  if (inicioActArg && !esFechaIso(inicioActArg)) {
    console.error("inicio-actividades debe tener formato YYYY-MM-DD válido.");
    process.exit(1);
  }
  fiscalConfig = {
    cuit: cuitLimpio,
    ptoVta: String(Number(ptoVtaArg)),
    condicionIva: condIvaArg,
    razonSocial: razonSocialArg || "Comercio de Prueba ARCA",
    domicilio: domicilioArg || "Av. Belgrano 100, Córdoba",
    inicioActividades: inicioActArg || "2024-01-01",
    iibb: iibbArg || null,
    modo: modoArg,
  };
}

const tenantDbUrl = process.env.TENANT_DATABASE_URL || process.env.DATABASE_URL;
const controlDbUrl = process.env.CONTROL_DATABASE_URL || tenantDbUrl;

if (!tenantDbUrl) {
  console.error("Falta TENANT_DATABASE_URL (o DATABASE_URL) en el entorno.");
  process.exit(1);
}

const UBICACIONES = ["Bebidas", "Almacén", "Lácteos", "Fiambrería"];

const PRODUCTOS = [
  {
    sku: "7790895000782",
    codigo: "7790895000782",
    nombre: "Coca-Cola Sabor Original 500 ml",
    sector: "bebidas",
    ubicacion: "Bebidas",
    costoCentavos: 120000n,
    precioCentavos: 180000n,
    stockInicial: 48,
    minStock: 12,
    reorderQty: 24,
    porPeso: false,
    controlaVencimiento: true,
    diasVencimiento: 180,
  },
  {
    sku: "7790895000997",
    codigo: "7790895000997",
    nombre: "Coca-Cola Sabor Original 2.25 l",
    sector: "bebidas",
    ubicacion: "Bebidas",
    costoCentavos: 260000n,
    precioCentavos: 380000n,
    stockInicial: 24,
    minStock: 6,
    reorderQty: 12,
    porPeso: false,
    controlaVencimiento: true,
    diasVencimiento: 180,
  },
  {
    sku: "7790315000446",
    codigo: "7790315000446",
    nombre: "Villavicencio Agua Mineral Natural 500 ml",
    sector: "bebidas",
    ubicacion: "Bebidas",
    costoCentavos: 65000n,
    precioCentavos: 110000n,
    stockInicial: 36,
    minStock: 12,
    reorderQty: 24,
    porPeso: false,
    controlaVencimiento: true,
    diasVencimiento: 365,
  },
  {
    sku: "7790387110159",
    codigo: "7790387110159",
    nombre: "Taragüi Yerba Mate 1 kg",
    sector: "infusiones",
    ubicacion: "Almacén",
    costoCentavos: 340000n,
    precioCentavos: 490000n,
    stockInicial: 20,
    minStock: 5,
    reorderQty: 10,
    porPeso: false,
    controlaVencimiento: true,
    diasVencimiento: 365,
  },
  {
    sku: "7792540260138",
    codigo: "7792540260138",
    nombre: "Ledesma Azúcar Clásica 1 kg",
    sector: "almacen",
    ubicacion: "Almacén",
    costoCentavos: 95000n,
    precioCentavos: 145000n,
    stockInicial: 30,
    minStock: 10,
    reorderQty: 20,
    porPeso: false,
    controlaVencimiento: true,
    diasVencimiento: 365,
  },
  {
    sku: "7790272001005",
    codigo: "7790272001005",
    nombre: "Natura Aceite de Girasol 900 ml",
    sector: "almacen",
    ubicacion: "Almacén",
    costoCentavos: 190000n,
    precioCentavos: 280000n,
    stockInicial: 18,
    minStock: 6,
    reorderQty: 12,
    porPeso: false,
    controlaVencimiento: true,
    diasVencimiento: 300,
  },
  {
    sku: "7790742335500",
    codigo: "7790742335500",
    nombre: "La Serenísima Leche Larga Vida Clásica 1 l",
    sector: "lacteos",
    ubicacion: "Lácteos",
    costoCentavos: 135000n,
    precioCentavos: 195000n,
    stockInicial: 24,
    minStock: 8,
    reorderQty: 12,
    porPeso: false,
    controlaVencimiento: true,
    diasVencimiento: 120,
  },
  {
    sku: "7790290001193",
    codigo: "7790290001193",
    nombre: "Fernet Branca 750 ml",
    sector: "bebidas",
    ubicacion: "Bebidas",
    costoCentavos: 1050000n,
    precioCentavos: 1450000n,
    stockInicial: 12,
    minStock: 3,
    reorderQty: 6,
    porPeso: false,
    controlaVencimiento: false,
    diasVencimiento: null,
  },
  {
    sku: "7795735000335",
    codigo: "7795735000335",
    nombre: "Don Satur Bizcochos Dulces 200 g",
    sector: "panificados",
    ubicacion: "Almacén",
    costoCentavos: 70000n,
    precioCentavos: 115000n,
    stockInicial: 30,
    minStock: 8,
    reorderQty: 16,
    porPeso: false,
    controlaVencimiento: true,
    diasVencimiento: 150,
  },
  {
    sku: "INT-QUESO-KG",
    codigo: "INT-QUESO-KG",
    nombre: "Queso Cremoso por kg",
    sector: "lacteos",
    ubicacion: "Fiambrería",
    costoCentavos: 680000n,
    precioCentavos: 950000n,
    stockInicial: 15000,
    minStock: 3000,
    reorderQty: 5000,
    porPeso: true,
    controlaVencimiento: true,
    diasVencimiento: 45,
  },
];

async function resolverTenant(controlSql) {
  if (tenantIdArg) {
    const rows = await controlSql`
      SELECT id, nombre_comercio, slug, estado, plan
      FROM tenants
      WHERE id = ${tenantIdArg}
      LIMIT 1
    `;
    return rows[0] ?? null;
  }
  if (slugArg) {
    const rows = await controlSql`
      SELECT id, nombre_comercio, slug, estado, plan
      FROM tenants
      WHERE slug = ${slugArg}
      LIMIT 1
    `;
    return rows[0] ?? null;
  }
  const rows = await controlSql`
    SELECT t.id, t.nombre_comercio, t.slug, t.estado, t.plan
    FROM tenants t
    INNER JOIN memberships m ON m.tenant_id = t.id
    INNER JOIN users u ON u.google_sub = m.google_sub
    WHERE lower(u.email) = lower(${emailArg})
      AND m.estado = 'activo'
      AND t.estado <> 'baja'
    ORDER BY t.created_at ASC
    LIMIT 1
  `;
  return rows[0] ?? null;
}

function sumarDias(dias) {
  if (dias === null) return null;
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + dias);
  return d;
}

const controlSql = postgres(controlDbUrl, { max: 1, prepare: false });
const sameDb = controlDbUrl === tenantDbUrl;
const tenantSql = sameDb ? controlSql : postgres(tenantDbUrl, { max: 1, prepare: false });

try {
  const tenant = await resolverTenant(controlSql);
  if (!tenant) {
    console.error("No se encontró un comercio activo para los parámetros indicados.");
    process.exit(1);
  }

  console.log(
    `Comercio resuelto: ${tenant.nombre_comercio} (slug=${tenant.slug}, plan=${tenant.plan}, estado=${tenant.estado})`,
  );

  if (dryRun) {
    console.log(`[dry-run] Se sembrarían ${UBICACIONES.length} ubicaciones y ${PRODUCTOS.length} productos.`);
    if (fiscalConfig) {
      console.log(
        `[dry-run] Se actualizaría fiscal_settings (CUIT ${fiscalConfig.cuit}, PtoVta ${fiscalConfig.ptoVta}, ${fiscalConfig.condicionIva}, modo ${fiscalConfig.modo}) y fiscal_wizard (paso=6, delegacion=activa).`,
      );
    }
    process.exit(0);
  }

  const resumen = await tenantSql.begin(async (tx) => {
    await tx`
      INSERT INTO tenant_code_sequences (tenant_id, next_code)
      VALUES (${tenant.id}, 1001)
      ON CONFLICT (tenant_id) DO NOTHING
    `;

    const ubicacionIds = new Map();
    for (const nombre of UBICACIONES) {
      const rows = await tx`
        INSERT INTO locations (tenant_id, nombre, archivada)
        VALUES (${tenant.id}, ${nombre}, false)
        ON CONFLICT (tenant_id, lower(nombre)) DO UPDATE SET
          archivada = locations.archivada
        RETURNING id
      `;
      ubicacionIds.set(nombre, rows[0].id);
    }

    let productosCreadosOActualizados = 0;
    let lotesCreados = 0;
    let lotesOmitidos = 0;

    for (const p of PRODUCTOS) {
      const locationId = ubicacionIds.get(p.ubicacion) ?? null;

      await tx`
        INSERT INTO products (
          tenant_id,
          sku,
          nombre,
          precio_centavos,
          por_peso,
          controla_vencimiento,
          archivado,
          stock_actual,
          sector,
          origen,
          location_id,
          min_stock,
          reorder_qty
        )
        VALUES (
          ${tenant.id},
          ${p.sku},
          ${p.nombre},
          ${p.precioCentavos.toString()},
          ${p.porPeso},
          ${p.controlaVencimiento},
          false,
          0,
          ${p.sector},
          NULL,
          ${locationId},
          ${p.minStock},
          ${p.reorderQty}
        )
        ON CONFLICT (tenant_id, sku) DO UPDATE SET
          nombre = EXCLUDED.nombre,
          precio_centavos = EXCLUDED.precio_centavos,
          por_peso = EXCLUDED.por_peso,
          controla_vencimiento = EXCLUDED.controla_vencimiento,
          archivado = false,
          sector = EXCLUDED.sector,
          location_id = EXCLUDED.location_id,
          min_stock = EXCLUDED.min_stock,
          reorder_qty = EXCLUDED.reorder_qty
      `;
      productosCreadosOActualizados += 1;

      await tx`
        INSERT INTO product_codes (tenant_id, codigo, sku, tipo, multiplicador)
        VALUES (${tenant.id}, ${p.codigo}, ${p.sku}, 'unidad', 1)
        ON CONFLICT (tenant_id, codigo) DO NOTHING
      `;

      const costoPrevio = await tx`
        SELECT id FROM cost_history
        WHERE tenant_id = ${tenant.id} AND sku = ${p.sku}
        LIMIT 1
      `;
      if (costoPrevio.length === 0) {
        await tx`
          INSERT INTO cost_history (
            tenant_id,
            sku,
            costo_centavos,
            precio_vigente_centavos,
            motivo,
            creado_por
          )
          VALUES (
            ${tenant.id},
            ${p.sku},
            ${p.costoCentavos.toString()},
            ${p.precioCentavos.toString()},
            'seed_prueba_arca',
            'script:seed-comercio-prueba-arca'
          )
        `;
      }

      await tx`
        INSERT INTO product_markups (tenant_id, sku, modo, markup_bp, precio_manual_centavos, updated_at)
        VALUES (${tenant.id}, ${p.sku}, 'manual', NULL, ${p.precioCentavos.toString()}, now())
        ON CONFLICT (tenant_id, sku) DO NOTHING
      `;

      const idemKey = `stock-inicial:${tenant.id}:${p.sku}`;
      const movPrevio = await tx`
        SELECT id FROM stock_movements
        WHERE tenant_id = ${tenant.id}
          AND (idem_key = ${idemKey} OR (sku = ${p.sku} AND tipo = 'ALTA'))
        LIMIT 1
      `;

      if (movPrevio.length === 0) {
        const loteId = randomUUID();
        const insertado = await tx`
          INSERT INTO stock_movements (
            tenant_id,
            idem_key,
            sku,
            lote_id,
            delta,
            tipo,
            motivo
          )
          VALUES (
            ${tenant.id},
            ${idemKey},
            ${p.sku},
            ${loteId},
            ${p.stockInicial},
            'ALTA',
            'seed_prueba_arca'
          )
          ON CONFLICT (idem_key) WHERE idem_key LIKE 'stock-inicial:%' DO NOTHING
          RETURNING id
        `;
        if (insertado.length > 0) {
          const venceEl = p.controlaVencimiento ? sumarDias(p.diasVencimiento) : null;
          await tx`
            INSERT INTO stock_lots (
              tenant_id,
              id,
              sku,
              cantidad,
              cantidad_restante,
              vence_el,
              costo_centavos
            )
            VALUES (
              ${tenant.id},
              ${loteId},
              ${p.sku},
              ${p.stockInicial},
              ${p.stockInicial},
              ${venceEl},
              ${p.costoCentavos.toString()}
            )
          `;
          await tx`
            UPDATE products
            SET stock_actual = stock_actual + ${p.stockInicial}
            WHERE tenant_id = ${tenant.id} AND sku = ${p.sku}
          `;
          lotesCreados += 1;
        } else {
          lotesOmitidos += 1;
        }
      } else {
        lotesOmitidos += 1;
      }
    }

    let fiscalActualizado = false;
    if (fiscalConfig) {
      await tx`
        INSERT INTO fiscal_settings (
          tenant_id,
          cuit,
          condicion_iva,
          punto_venta,
          modo,
          razon_social,
          domicilio_comercial,
          inicio_actividades,
          ingresos_brutos
        )
        VALUES (
          ${tenant.id}::text,
          ${fiscalConfig.cuit},
          ${fiscalConfig.condicionIva},
          ${fiscalConfig.ptoVta},
          ${fiscalConfig.modo},
          ${fiscalConfig.razonSocial},
          ${fiscalConfig.domicilio},
          ${fiscalConfig.inicioActividades},
          ${fiscalConfig.iibb}
        )
        ON CONFLICT (tenant_id) DO UPDATE SET
          cuit = EXCLUDED.cuit,
          condicion_iva = EXCLUDED.condicion_iva,
          punto_venta = EXCLUDED.punto_venta,
          modo = EXCLUDED.modo,
          razon_social = EXCLUDED.razon_social,
          domicilio_comercial = EXCLUDED.domicilio_comercial,
          inicio_actividades = EXCLUDED.inicio_actividades,
          ingresos_brutos = EXCLUDED.ingresos_brutos
      `;

      await tx`
        INSERT INTO fiscal_wizard (tenant_id, paso, delegacion, actualizado_en)
        VALUES (${tenant.id}::text, 6, 'activa', now())
        ON CONFLICT (tenant_id) DO UPDATE SET
          paso = 6,
          delegacion = 'activa',
          actualizado_en = now()
      `;
      fiscalActualizado = true;
    }

    return { productosCreadosOActualizados, lotesCreados, lotesOmitidos, fiscalActualizado };
  });

  console.log(
    `Listo: ${resumen.productosCreadosOActualizados} productos sembrados/actualizados, ${resumen.lotesCreados} lotes FEFO creados (${resumen.lotesOmitidos} ya tenían stock inicial).`,
  );
  if (resumen.fiscalActualizado) {
    console.log("Datos fiscales (0079) y wizard ARCA (delegacion=activa) actualizados.");
  }
} finally {
  if (!sameDb) await tenantSql.end({ timeout: 5 });
  await controlSql.end({ timeout: 5 });
}
