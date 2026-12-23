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
    "Sin comprar computadora ni lector de barras: escaneá con la cámara, cobrá, llevá el stock y cerrá la caja desde el celular. Si tenés computadora, se actualiza sola.",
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
        "Inventario, caja, escáner con cámara y venta desde el celular o la computadora.",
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
        "Facturación electrónica con ARCA (al activar el plan pago).",
        "Costos y márgenes visibles únicamente para el Dueño.",
      ],
    },
    {
      id: "pro",
      nombre: "Pro",
      precioUnico: "A medida",
      features: [
        "Todo lo de Plus (incluida Facturación ARCA), con cupo de empleados a medida.",
        "Módulos avanzados para comercios más grandes o flujos a medida.",
        `Hasta ${CUPOS_WHATSAPP_MENSUALES.pro} consultas de WhatsApp al mes y automatizaciones.`,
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

export type NavLabel = "Cómo funciona" | "Planes" | "Preguntas" | "Contacto";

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
    title: "Mirá cómo funciona en el mostrador",
    lead: "Usalo 100% desde el celular o alterná con la computadora cuando quieras.",
    steps: [
      "Cargás mercadería escaneando con la cámara.",
      "Actualizás precios sin planillas sueltas.",
      "Cobrás en segundos con cualquier medio.",
      "El stock y el fiado se descuentan solos.",
      "Cerrás caja y consultás al Asistente IA.",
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
      lead: "En menos de 5 minutos ya estás cobrando desde tu celular.",
      steps: [
        {
          step: "Paso 1",
          title: "Creás tu comercio",
          detail: "Ingresás con Google desde el celular y cargás tus primeros productos.",
        },
        {
          step: "Paso 2",
          title: "Usás todo en tu local",
          detail: "Probás caja, stock, fiado y asistente en tu operación real, sin tarjeta.",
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
        a: "Sí. Cargar productos, escanear códigos con la cámara, cobrar, llevar fiado, cerrar caja y consultar al Asistente IA anda al 100% desde el celular. Si además tenés computadora en el mostrador, todo se actualiza solo sobre la misma caja.",
      },
      {
        q: "¿Qué pasa si se corta internet en el local?",
        a: "Seguís vendiendo y cobrando sin frenar la fila. El catálogo queda guardado en tu celular y las ventas se suben solas apenas vuelve la señal.",
      },
      {
        q: "¿Cómo funciona el alta, la prueba y mis datos?",
        a: "El alta se hace en minutos desde /alta con tu cuenta de Google, sin tarjeta. Arrancás con 10 días gratis con funciones Plus incluidas (+4 días extra al activar tu comercio). Al terminar elegís Básico, Plus o Pro en Pesos argentinos por Mercado Pago. Si no seguís, el acceso se pausa con 30 días para regularizar antes de la baja automática y conservamos tus datos hasta 90 días.",
      },
      {
        q: "¿Mis empleados pueden ver mis costos o márgenes en el Asistente IA?",
        a: "No. El Asistente IA es solo lectura (nunca toca stock ni caja) y muestra costos y márgenes únicamente al Dueño, tanto en el panel como por WhatsApp.",
      },
      {
        q: "¿Incluye facturación electrónica ARCA?",
        a: "La Facturación ARCA viene incluida en los planes Plus y Pro pagos (no durante la prueba gratis). Antes de emitir comprobantes reales, validamos todo junto con tu contador en un entorno de ensayo sin valor fiscal; si arrancás en Básico y después la necesitás, podés pasar a Plus cuando quieras.",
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
