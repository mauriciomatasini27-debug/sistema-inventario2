import { CUPO_ASISTENTE_POR_DEFECTO } from "../modules/ia/asistente.js";
import { CUPOS_WHATSAPP_MENSUALES, PRECIOS_MENSUALES_ARS } from "../modules/planes/catalogo.js";
import {
  capturarAtribucionEnNavegador,
  formatearAtribucionParaQuery,
  parsearAtribucionDeQuery,
} from "../modules/ventas/atribucion-web.js";

function formatearPrecioMensualArs(monto: number): string {
  return `$${monto.toLocaleString("es-AR")}/mes`;
}

export type SectionVariant = "dark" | "linen" | "white";

export interface Contacto {
  telefono: string;
  email: string;
  wa: string;
}

export interface Plan {
  id: "basico" | "plus" | "pro";
  nombre: string;
  precioUnico: string;
  destacado?: boolean;
  features: string[];
}

export interface FaqItem {
  q: string;
  a: string;
}

export type FuncionCategoria = "mostrador" | "stock" | "automatizacion";

export interface FuncionPilar {
  id: string;
  categoria: FuncionCategoria;
  etiqueta: string;
  plan: "Básico" | "Plus" | "Pro";
  titulo: string;
  resumen: string;
  puntos: readonly string[];
}

export interface Business {
  marca: string;
  heroTitulo: string;
  heroSubtitulo: string;
  contacto: Contacto;
  planes: Plan[];
}

export const business: Business = {
  marca: "ModoOps",
  heroTitulo: "Tu kiosco en orden, solo con tu celular",
  heroSubtitulo:
    "Sin comprar PC ni lector de barras: escaneá con la cámara, cobrá, controlá stock y cerrá la caja desde tu celular. Si tenés PC, también sincroniza.",
  contacto: {
    telefono: "+54 3547 53-2008",
    email: "mauriciomatasini27@gmail.com",
    wa: "https://wa.me/5493547532008",
  },
  planes: [
    {
      id: "basico",
      nombre: "Básico",
      precioUnico: formatearPrecioMensualArs(PRECIOS_MENSUALES_ARS.basico),
      features: [
        "Solo Dueño (sin empleados adicionales).",
        "Inventario, caja, escáner con cámara y venta desde el celular o PC.",
        "Alertas de stock mínimo por email.",
        "Sin consultas de stock por WhatsApp (disponibles en Plus y Pro).",
      ],
    },
    {
      id: "plus",
      nombre: "Plus",
      precioUnico: formatearPrecioMensualArs(PRECIOS_MENSUALES_ARS.plus),
      destacado: true,
      features: [
        "Hasta 2 empleados adicionales al Dueño.",
        `Todo lo de Básico, más hasta ${CUPOS_WHATSAPP_MENSUALES.plus} consultas y alertas por WhatsApp al mes.`,
        `Bot de rubro (kiosco) y Asistente IA (hasta ${CUPO_ASISTENTE_POR_DEFECTO} consultas/mes).`,
        "Costos y márgenes bloqueados exclusivamente para el Dueño.",
      ],
    },
    {
      id: "pro",
      nombre: "Pro",
      precioUnico: "A medida",
      features: [
        "Todo lo de Plus, con cupo de empleados a medida.",
        "Módulos avanzados (PyME, fábrica o flujos a medida).",
        `Hasta ${CUPOS_WHATSAPP_MENSUALES.pro} consultas de WhatsApp al mes y automatizaciones.`,
        "Facturación electrónica con ARCA.",
        "Configuración asistida y soporte prioritario.",
      ],
    },
  ],
};

export const brand = {
  name: business.marca,
  tagline: "Sistema de inventario para kioscos y mostrador desde el celular",
} as const;

export const contact = {
  email: business.contacto.email,
  whatsapp: business.contacto.wa,
  whatsappLabel: business.contacto.telefono,
} as const;

export const ctaPrueba = { label: "Probar 10 días", href: "#planes" } as const;
export const ctaDemo = { label: "Pedir demo", href: "#contacto" } as const;
export const ctaAltaLabel = "Probar 10 días" as const;

export type NavLabel = "Cómo funciona" | "Funciones" | "Planes" | "Preguntas" | "Contacto";

const GARANTIA_BAJA =
  "Sin permanencia, cancelás cuando quieras; conservás tus datos hasta 90 días tras el cierre." as const;

export type LandingBeat =
  | {
      tipo: "hero";
      id: "inicio";
      firma: string;
      titulo: string;
      subtitulo: string;
      ctas: readonly [typeof ctaPrueba, typeof ctaDemo];
    }
  | {
      tipo: "circuito";
      id: "circuito";
      variant: "linen";
      nav: "Cómo funciona";
      title: string;
      lead: string;
      steps: readonly string[];
    }
  | {
      tipo: "contraste";
      id: "contraste";
      variant: "dark";
      title: string;
      lead: string;
      rows: readonly { hoy: string; con: string }[];
      highlights: readonly { title: string; detail: string }[];
    }
  | {
      tipo: "funciones";
      id: "funciones";
      variant: "linen";
      nav: "Funciones";
      title: string;
      lead: string;
      pilares: readonly FuncionPilar[];
    }
  | {
      tipo: "oferta";
      id: "planes";
      variant: "white";
      nav: "Planes";
      title: string;
      lead: string;
      nota: string;
      garantia: typeof GARANTIA_BAJA;
      empezar: {
        title: "Cómo empezar";
        lead: string;
        steps: readonly { step: string; title: string; detail: string }[];
      };
    }
  | {
      tipo: "faq";
      id: "faq";
      variant: "linen";
      nav: "Preguntas";
      title: string;
      lead: string;
      items: readonly FaqItem[];
    }
  | {
      tipo: "contacto";
      id: "contacto";
      variant: "dark";
      nav: "Contacto";
    };

export const landingBeats: readonly LandingBeat[] = [
  {
    tipo: "hero",
    id: "inicio",
    firma: `${business.marca} — todo tu mostrador en el celular`,
    titulo: business.heroTitulo,
    subtitulo: business.heroSubtitulo,
    ctas: [ctaPrueba, ctaDemo],
  },
  {
    tipo: "circuito",
    id: "circuito",
    variant: "linen",
    nav: "Cómo funciona",
    title: "Mirá cómo funciona en vivo",
    lead: "Usalo 100% desde el celular o alterná con la PC cuando quieras.",
    steps: [
      "Cargás mercadería escaneando con la cámara.",
      "Actualizás precios sin planillas sueltas.",
      "Cobrás en segundos con cualquier medio.",
      "El stock y el fiado se descuentan solos.",
      "Cerrás caja y consultás al Asistente IA.",
    ],
  },
  {
    tipo: "contraste",
    id: "contraste",
    variant: "dark",
    title: "Hoy vs con ModoOps",
    lead: "Menos cuadernos, cero inversión en equipos y todo bajo control.",
    rows: [
      { hoy: "Comprar PC, monitor y lector de barras", con: "Usás tu celular y su cámara como escáner" },
      { hoy: "Precios de memoria y lista en cuaderno", con: "Precios y stock actualizados en vivo" },
      { hoy: "Cerrar la caja haciendo cuentas a mano", con: "Cada medio de pago conciliado solo" },
      { hoy: "Fiado en papelitos y faltantes a ojo", con: "Cuenta por cliente y alertas por WhatsApp" },
    ],
    highlights: [
      { title: "Solo con tu celular", detail: "Funciona como app instalada, sin comprar hardware." },
      { title: "Sin internet", detail: "Seguís vendiendo en corte de señal y sincroniza al volver." },
      { title: "Asistente IA seguro", detail: "Responde con tus datos reales; márgenes solo para el dueño." },
      { title: "1 caja, 1 depósito", detail: "Pensado para kioscos y almacenes de mostrador." },
    ],
  },
  {
    tipo: "funciones",
    id: "funciones",
    variant: "linen",
    nav: "Funciones",
    title: "Todo lo que trae ModoOps para tu negocio",
    lead: "Ocho pilares reales para vender más rápido, bajar merma y controlar tu caja desde el celular o la PC.",
    pilares: [
      {
        id: "mostrador",
        categoria: "mostrador",
        etiqueta: "Mostrador y ventas",
        plan: "Básico",
        titulo: "Mostrador sin comprar hardware",
        resumen: "Escaneá con la cámara del celular, cobrá con pagos mixtos y emití tickets al instante.",
        puntos: [
          "Escáner de código de barras con cámara y alta rápida de productos nuevos.",
          "Registro de efectivo, débito, Mercado Pago, QR, transferencia (incluidos pagos combinados) y ventas a cuenta (fiado).",
          "Vuelto automático, carga ágil con Enter y tickets en PDF o térmica Bluetooth 58/80 mm si ya tenés una.",
        ],
      },
      {
        id: "stock",
        categoria: "stock",
        etiqueta: "Stock y vencimientos",
        plan: "Básico",
        titulo: "Lotes y vencimientos FEFO",
        resumen: "Descuenta primero lo que vence antes y te avisa antes de quedarte sin mercadería.",
        puntos: [
          "Control por lotes con fecha de vencimiento y alertas tempranas en el panel para bajar merma.",
          "Mínimo por producto, detección de mercadería quieta y conteo físico auditado.",
          "Importación masiva por Excel o CSV y código de barras imprimible para cada producto.",
        ],
      },
      {
        id: "precios",
        categoria: "stock",
        etiqueta: "Precios y márgenes",
        plan: "Básico",
        titulo: "Precios masivos y protección de margen",
        resumen: "Actualizá listas en segundos por rubro o proveedor y cuidá tu rentabilidad ante cada suba.",
        puntos: [
          "Aumentos masivos por categoría o proveedor con redondeo comercial automático.",
          "Historial de precios de 90 días y alerta de caída de margen ante subas de costo.",
          "Costos y márgenes protegidos por rol: al sumar empleados (desde Plus), venden sin ver tu ganancia.",
        ],
      },
      {
        id: "caja",
        categoria: "mostrador",
        etiqueta: "Caja y fiado",
        plan: "Básico",
        titulo: "Caja ciega y fiado ordenado",
        resumen: "Arqueo por turno separado por medio de pago y cuenta corriente por cliente con tope.",
        puntos: [
          "Arqueo ciego de cierre de turno con registro claro de cada diferencia.",
          "Cuenta corriente de fiado con límite de crédito, abonos parciales y alertas de mora en el panel.",
          "Control de egresos, gastos diarios y resumen de turno listo en minutos.",
        ],
      },
      {
        id: "offline",
        categoria: "mostrador",
        etiqueta: "Modo offline real",
        plan: "Básico",
        titulo: "Vendés igual si se corta internet",
        resumen: "App instalable con catálogo local y sincronización automática apenas vuelve la señal.",
        puntos: [
          "Seguís cobrando y registrando salidas de stock en cortes de señal sin frenar la fila.",
          "Cola de sincronización con clave de idempotencia para evitar tickets duplicados al reconectar.",
          "Se instala directo desde el navegador (PWA) en Android, iOS o PC sin tiendas de apps.",
        ],
      },
      {
        id: "proveedores",
        categoria: "automatizacion",
        etiqueta: "OCR, Gmail y pagos",
        plan: "Plus",
        titulo: "OCR de comprobantes, Gmail y pagos",
        resumen: "Precargá facturas con foto o PDF, importá servicios desde Gmail y ordená tus pagos.",
        puntos: [
          "Lectura OCR de facturas y remitos (PDF o foto) para precargar datos e ítems, con revisión antes de confirmar.",
          "Conexión opcional con Gmail para leer facturas de servicios y crear borradores de vencimiento y monto.",
          "Órdenes de pago, beneficiarios, registro de ya pagué, resumen semanal y lectura de avisos bancarios.",
        ],
      },
      {
        id: "ia-whatsapp",
        categoria: "automatizacion",
        etiqueta: "WhatsApp + Asistente IA",
        plan: "Plus",
        titulo: "Asistente IA en panel y WhatsApp",
        resumen: "Preguntale a tu negocio en español criollo y recibí cifras verificadas directo de tu base.",
        puntos: [
          "Consultas de ventas, caja del día, fiado, stock bajo y rotación desde panel o WhatsApp según tu cupo mensual.",
          "Modo solo lectura: nunca modifica stock ni caja por accidente.",
          "Alertas automáticas de stock mínimo y vencimientos por WhatsApp (con opt-in y cupo mensual del plan).",
        ],
      },
      {
        id: "arca-seguridad",
        categoria: "automatizacion",
        etiqueta: "ARCA y control de acceso",
        plan: "Pro",
        titulo: "Facturación ARCA y control de acceso",
        resumen: "Comprobantes electrónicos con prueba previa junto a tu contador y permisos por rol.",
        puntos: [
          "Facturación electrónica integrada con ARCA (en Pro), validada primero en ambiente de prueba.",
          "Acceso con Google y sesiones revocables desde Básico; permisos granulares por empleado desde Plus.",
          "Exportación de tus datos cuando quieras y respaldo conservado por 90 días en todos los planes.",
        ],
      },
    ],
  },
  {
    tipo: "oferta",
    id: "planes",
    variant: "white",
    nav: "Planes",
    title: "Planes claros, sin letra chica",
    lead: "Arrancás gratis sin tarjeta y después elegís el plan según tu equipo.",
    nota: `Básico ${formatearPrecioMensualArs(PRECIOS_MENSUALES_ARS.basico)}, Plus ${formatearPrecioMensualArs(PRECIOS_MENSUALES_ARS.plus)}, Pro a medida según tu comercio. Suscripción mensual en Pesos argentinos por Mercado Pago. Empezás con 10 días gratis (+4 días extra al activar tu comercio); al vencer la prueba sin suscripción, el acceso se pausa con 30 días para regularizar antes de la baja automática (con 90 días de retención de datos).`,
    garantia: GARANTIA_BAJA,
    empezar: {
      title: "Cómo empezar",
      lead: "En menos de 5 minutos ya estás cobrando desde tu teléfono.",
      steps: [
        {
          step: "Paso 1",
          title: "Creás tu comercio",
          detail: "Ingresás con Google desde el celular y cargás tus primeros productos.",
        },
        {
          step: "Paso 2",
          title: "Usás todo en tu local",
          detail: "Probás caja, stock, fiado y asistente sobre tu operación real, sin tarjeta.",
        },
        {
          step: "Paso 3",
          title: "Elegís tu plan",
          detail: "Seguís con Básico, Plus o Pro en pesos por Mercado Pago.",
        },
      ],
    },
  },
  {
    tipo: "faq",
    id: "faq",
    variant: "linen",
    nav: "Preguntas",
    title: "Preguntas frecuentes",
    lead: "Lo esencial para decidir tranquilo.",
    items: [
      {
        q: "¿Puedo usar ModoOps solamente con el celular, sin computadora?",
        a: "Sí. Toda la operación —cargar productos, escanear códigos con la cámara, cobrar, llevar fiado, cerrar caja y consultar al Asistente IA— funciona al 100% desde el celular. Si además tenés una PC en el mostrador, ambos dispositivos se sincronizan sobre la misma caja.",
      },
      {
        q: "¿Qué pasa si se corta internet en el local?",
        a: "Seguís vendiendo y cobrando sin frenar la fila. El catálogo queda guardado en tu dispositivo y las ventas se sincronizan automáticamente apenas vuelve la señal.",
      },
      {
        q: "¿Cómo funciona el alta, la prueba y mis datos?",
        a: "El alta es autoservicio desde /alta con tu cuenta de Google, sin tarjeta. Arrancás con 10 días gratis con funciones Plus incluidas (+4 días extra al activar tu comercio). Al terminar elegís Básico, Plus o Pro con suscripción mensual en Pesos argentinos por Mercado Pago. Si no seguís, el acceso se pausa con 30 días para regularizar antes de la baja automática y conservamos tus datos hasta 90 días.",
      },
      {
        q: "¿Mis empleados pueden ver mis costos o márgenes en el Asistente IA?",
        a: "No. El Asistente IA es solo lectura (nunca modifica stock ni caja) y bloquea costos y márgenes exclusivamente para el Dueño, tanto en el panel como por WhatsApp.",
      },
      {
        q: "¿Incluye facturación electrónica ARCA?",
        a: "La Facturación ARCA viene incluida en el Plan Pro. Probamos todo primero en ambiente de prueba junto con tu contador antes de emitir en vivo; si arrancás en Básico o Plus y después la necesitás, podés pasar a Pro cuando quieras.",
      },
    ],
  },
  {
    tipo: "contacto",
    id: "contacto",
    variant: "dark",
    nav: "Contacto",
  },
];

export function beatPorId<T extends LandingBeat["id"]>(id: T): Extract<LandingBeat, { id: T }> {
  const beat = landingBeats.find((b) => b.id === id);
  if (!beat || beat.id !== id) throw new Error(`beat ausente: ${id}`);
  return beat as Extract<LandingBeat, { id: T }>;
}

export const nav = landingBeats.flatMap((b) =>
  "nav" in b && b.nav ? [{ href: `#${b.id}` as const, label: b.nav }] : [],
);

export interface Acceso {
  label: string;
  href: string;
}

export interface Accesos {
  comercio: Acceso;
  admin: Acceso;
}

export const accesos: Accesos = {
  comercio: { label: "Mi comercio", href: "/api/auth/login?next=/panel" },
  admin: { label: "Admin", href: "/api/auth/login?next=/admin" },
};

export const footer = {
  contactLead: "Escribinos por formulario, email o WhatsApp.",
  newsletterLead: "Novedades de caja, stock y reposición — sin spam.",
  copyright: `© ${new Date().getFullYear()} ModoOps. Sistema de inventario para kioscos y mostrador.`,
} as const;

export const contactConfigured = !(
  business.contacto.wa.includes("000000") || business.contacto.email.includes("example")
);

export const seo = {
  site: "https://modoops.com.ar",
  title: "ModoOps — Tu kiosco en orden, solo con tu celular",
  description:
    "Sistema de inventario para kioscos y mostrador 100% usable desde el celular: escáner con cámara, caja, stock, fiado y Asistente IA.",
  ogImage: "/images/og-inventario.png",
  ogImageAlt: "ModoOps — Tu kiosco en orden, solo con tu celular",
  locale: "es_AR",
  twitterCard: "summary_large_image",
} as const;

const UTM_STORAGE_KEY = "inventario_utm";

export function parseUtm(search: string): string {
  return formatearAtribucionParaQuery(parsearAtribucionDeQuery(search));
}

export function whatsappWithUtm(source: string): string {
  let utm = "";
  if (typeof window !== "undefined") {
    try {
      const atribucion = capturarAtribucionEnNavegador();
      const desdeCookie = formatearAtribucionParaQuery(atribucion);
      if (desdeCookie) {
        utm = desdeCookie;
        window.sessionStorage?.setItem(UTM_STORAGE_KEY, desdeCookie);
      } else {
        utm = window.sessionStorage?.getItem(UTM_STORAGE_KEY) || "";
      }
    } catch {
      try {
        utm = parseUtm(window.location.search);
      } catch {
        utm = "";
      }
    }
  }
  const text = encodeURIComponent(
    `Hola ModoOps — vengo de ${source}${utm ? ` (${utm})` : ""} — rubro: __, cajas: __`,
  );
  return `${contact.whatsapp}?text=${text}`;
}
