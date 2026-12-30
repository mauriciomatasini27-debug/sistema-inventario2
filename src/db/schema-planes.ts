import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { tenants } from "./schema.js";
import type { PayloadConversion } from "../modules/ventas/outbox-conversiones.js";
import type { AnuncioMetadatos } from "../modules/ventas/prospecto.js";

// PRD-PLAN-01 PLAN-S1/S10 + PRD-IA-01 IA-S5 (ADR-0047, ADR-0045).
// Migraciones 0025 (planes/suscripciones/contadores) y 0026 (ai_usage).
// CHECKs, RLS y semilla de EJEMPLO viven en la migración, no acá.
// Dinero siempre bigint centavos.

export const plans = pgTable("plans", {
  id: text("id").primaryKey(), // 'basico' | 'plus' | 'pro'
  nombre: text("nombre").notNull(),
  precioMensualUsdCentavos: bigint("precio_mensual_usd_centavos", { mode: "bigint" }).notNull(),
  ejemplo: boolean("ejemplo").notNull().default(true),
  modulosRubro: text("modulos_rubro").array().notNull().default(sql`'{}'::text[]`),
  activo: boolean("activo").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const planFeatures = pgTable(
  "plan_features",
  {
    planId: text("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    feature: text("feature").notNull(),
    incluida: boolean("incluida").notNull(),
    // NULL = sin techo definido.
    cupoMensual: integer("cupo_mensual"),
  },
  (t) => [primaryKey({ name: "plan_features_pk", columns: [t.planId, t.feature] })],
);

export const ESTADOS_COBRO = [
  "prueba",
  "pendiente",
  "activa",
  "gracia",
  "mora",
  "cancelada",
] as const;
export type EstadoCobroSuscripcion = (typeof ESTADOS_COBRO)[number];

export const ORIGENES_SUSCRIPCION = ["mercadopago", "manual"] as const;
export type OrigenSuscripcion = (typeof ORIGENES_SUSCRIPCION)[number];

export function normalizarEstadoCobro(
  valor: string | null | undefined,
  estado: "activa" | "cancelada",
): EstadoCobroSuscripcion {
  if (valor && (ESTADOS_COBRO as ReadonlyArray<string>).includes(valor)) {
    return valor as EstadoCobroSuscripcion;
  }
  return estado === "cancelada" ? "cancelada" : "activa";
}

export function normalizarOrigen(valor: string | null | undefined): OrigenSuscripcion {
  return valor === "mercadopago" ? "mercadopago" : "manual";
}

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    planId: text("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "restrict" }),
    estado: text("estado").notNull().default("activa"), // 'activa' | 'cancelada'
    estadoCobro: text("estado_cobro").notNull().default("activa"),
    desde: timestamp("desde").notNull().defaultNow(),
    hasta: timestamp("hasta"),
    proximoCobro: timestamp("proximo_cobro"),
    fechaPrimerRechazo: timestamp("fecha_primer_rechazo"),
    motivoRechazo: text("motivo_rechazo"),
    planProgramado: text("plan_programado").references(() => plans.id, { onDelete: "set null" }),
    proveedor: text("proveedor").notNull().default("manual"),
    proveedorRef: text("proveedor_ref"),
    precioMensualArsCustom: integer("precio_mensual_ars_custom"),
    cupoEmpleadosCustom: integer("cupo_empleados_custom"),
    mpInitPointPendiente: text("mp_init_point_pendiente"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("subscriptions_tenant_id_idx").on(t.tenantId),
    uniqueIndex("subscriptions_tenant_activa_uq").on(t.tenantId).where(sql`"estado" = 'activa'`),
  ],
);

export const ESTADOS_CONSULTA_PRO = ["nueva", "contactada", "cerrada"] as const;
export type EstadoConsultaPro = (typeof ESTADOS_CONSULTA_PRO)[number];

export const proInquiries = pgTable("pro_inquiries", {
  id: uuid("id").primaryKey().defaultRandom(),
  nombre: varchar("nombre", { length: 120 }).notNull(),
  comercio: varchar("comercio", { length: 120 }).notNull(),
  telefono: varchar("telefono", { length: 60 }),
  email: varchar("email", { length: 320 }),
  mensaje: text("mensaje").notNull(),
  estado: text("estado").notNull().default("nueva"),
  notasAdmin: text("notas_admin"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const landingContacts = pgTable("landing_contacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  nombre: varchar("nombre", { length: 120 }).notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  mensaje: text("mensaje").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const newsletterSubscriptions = pgTable("newsletter_subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const usageCounters = pgTable(
  "usage_counters",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    mes: text("mes").notNull(), // 'AAAA-MM'
    feature: text("feature").notNull(),
    usado: integer("usado").notNull().default(0),
    costoCentavos: bigint("costo_centavos", { mode: "bigint" }).notNull().default(0n),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "usage_counters_pk", columns: [t.tenantId, t.mes, t.feature] })],
);

// IA-S5: una fila por consulta al asistente (RegistroUsoIA cuenta filas).
export const aiUsage = pgTable(
  "ai_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    mes: text("mes").notNull(),
    proveedor: text("proveedor"),
    modelo: text("modelo"),
    tokensIn: integer("tokens_in").notNull().default(0),
    tokensOut: integer("tokens_out").notNull().default(0),
    costoCentavos: bigint("costo_centavos", { mode: "bigint" }).notNull().default(0n),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("ai_usage_tenant_mes_idx").on(t.tenantId, t.mes)],
);

// BOT-S1/S2 (ADR-0039): interruptor por (tenant, módulo), migración 0028.
// Tenant sin filas = todos los módulos prendidos. CHECK y RLS en la migración.
export const tenantBotModules = pgTable(
  "tenant_bot_modules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    modulo: text("modulo").notNull(),
    activo: boolean("activo").notNull().default(true),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [unique("tenant_bot_modules_tenant_modulo_unique").on(t.tenantId, t.modulo)],
);

// ON4-SEED/ON4-5: registro de siembra de ubicaciones por plantilla de rubro,
// migración 0032. Una fila por tenant; RLS en la migración.
export const tenantLocationSeeds = pgTable("tenant_location_seeds", {
  tenantId: text("tenant_id").primaryKey(),
  rubro: text("rubro").notNull(),
  plantillaVersion: text("plantilla_version").notNull(),
  cantidad: integer("cantidad").notNull().default(0),
  sembradoAt: timestamp("sembrado_at").notNull().defaultNow(),
});

// PRD-STOCK-01 STOCK-S8 (ADR-0107): registro de siembra del catálogo de
// productos por plantilla de rubro, migración 0034. Una fila por tenant; RLS
// en la migración.
export const tenantProductSeeds = pgTable("tenant_product_seeds", {
  tenantId: text("tenant_id").primaryKey(),
  rubro: text("rubro").notNull(),
  plantillaVersion: text("plantilla_version").notNull(),
  cantidad: integer("cantidad").notNull().default(0),
  sembradoAt: timestamp("sembrado_at").notNull().defaultNow(),
});

export const ESTADOS_PROSPECTO = [
  "nuevo",
  "demo_vista",
  "link_mp_enviado",
  "prueba_iniciada",
  "convertido",
  "perdido",
] as const;

export const PASOS_BOT_VENTAS = [
  "inicio",
  "esperando_nombre",
  "esperando_rubro",
  "esperando_demo_resumen",
  "demo_completada",
  "esperando_email",
  "email_capturado",
  "link_mp_enviado",
  "consulta_pro_enviada",
] as const;

export const PLANES_PROSPECTO = ["basico", "plus", "pro"] as const;

export const DESTINOS_CONVERSION = ["meta_capi", "google_data_manager"] as const;
export const TIPOS_EVENTO_CONVERSION = ["StartTrial", "Subscribe_Purchase"] as const;
export const ESTADOS_OUTBOX_CONVERSION = ["pendiente", "enviado", "error"] as const;

export const prospects = pgTable(
  "prospects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    telefonoE164: text("telefono_e164").notNull().unique(),
    estado: text("estado").$type<(typeof ESTADOS_PROSPECTO)[number]>().notNull().default("nuevo"),
    pasoBot: text("paso_bot").$type<(typeof PASOS_BOT_VENTAS)[number]>().notNull().default("inicio"),
    nombre: text("nombre"),
    rubro: text("rubro"),
    planElegido: text("plan_elegido").$type<(typeof PLANES_PROSPECTO)[number]>(),
    email: text("email"),
    consultaProId: uuid("consulta_pro_id"),
    preapprovalId: text("preapproval_id"),
    preapprovalInitPoint: text("preapproval_init_point"),
    tenantId: uuid("tenant_id"),
    ctwaClid: text("ctwa_clid"),
    anuncioMetadatos: jsonb("anuncio_metadatos").$type<AnuncioMetadatos>(),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    utmContent: text("utm_content"),
    utmTerm: text("utm_term"),
    gclid: text("gclid"),
    fbclid: text("fbclid"),
    demoVistaEn: timestamp("demo_vista_en", { withTimezone: true }),
    primerContactoEn: timestamp("primer_contacto_en", { withTimezone: true }).notNull().defaultNow(),
    ultimoContactoEn: timestamp("ultimo_contacto_en", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("prospects_preapproval_id_idx")
      .on(t.preapprovalId)
      .where(sql`"preapproval_id" IS NOT NULL`),
    index("prospects_tenant_id_idx")
      .on(t.tenantId)
      .where(sql`"tenant_id" IS NOT NULL`),
    index("prospects_estado_ultimo_contacto_idx").on(t.estado, t.ultimoContactoEn),
  ],
);

export const conversionOutbox = pgTable(
  "conversion_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    claveIdempotencia: text("clave_idempotencia").notNull().unique(),
    destino: text("destino").$type<(typeof DESTINOS_CONVERSION)[number]>().notNull(),
    tipoEvento: text("tipo_evento").$type<(typeof TIPOS_EVENTO_CONVERSION)[number]>().notNull(),
    payload: jsonb("payload").$type<PayloadConversion>().notNull(),
    estado: text("estado").$type<(typeof ESTADOS_OUTBOX_CONVERSION)[number]>().notNull().default("pendiente"),
    intentos: integer("intentos").notNull().default(0),
    proximoReintentoEn: timestamp("proximo_reintento_en", { withTimezone: true }),
    ultimoError: text("ultimo_error"),
    creadoEn: timestamp("creado_en", { withTimezone: true }).notNull().defaultNow(),
    actualizadoEn: timestamp("actualizado_en", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("conversion_outbox_pendientes_idx").on(t.destino, t.estado, t.proximoReintentoEn, t.creadoEn),
  ],
);
