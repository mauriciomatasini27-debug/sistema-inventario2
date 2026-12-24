export interface CondicionIvaComprobante {
  readonly id: number;
  readonly desc: string;
  readonly clases: "A/M/C" | "B/C";
}

export const CONDICIONES_IVA_COMPROBANTE: ReadonlyArray<CondicionIvaComprobante> = [
  { id: 1, desc: "IVA Responsable Inscripto", clases: "A/M/C" },
  { id: 4, desc: "IVA Sujeto Exento", clases: "B/C" },
  { id: 5, desc: "Consumidor Final", clases: "B/C" },
  { id: 6, desc: "Responsable Monotributo", clases: "A/M/C" },
  { id: 7, desc: "Sujeto No Categorizado", clases: "B/C" },
  { id: 8, desc: "Proveedor del Exterior", clases: "B/C" },
  { id: 9, desc: "Cliente del Exterior", clases: "B/C" },
  { id: 10, desc: "IVA Liberado – Ley N° 19.640", clases: "B/C" },
  { id: 13, desc: "Monotributista Social", clases: "A/M/C" },
  { id: 15, desc: "IVA No Alcanzado", clases: "B/C" },
  { id: 16, desc: "Monotributo Trabajador Independiente Promovido", clases: "A/M/C" },
] as const;

export interface InfoTipoComprobante {
  readonly letra: "A" | "B" | "C" | "M" | "E" | "?";
  readonly nombre: string;
  readonly codigo: string;
}

const TIPOS_COMPROBANTE: Readonly<Record<string, InfoTipoComprobante>> = {
  "1": { letra: "A", nombre: "Factura A", codigo: "001" },
  "2": { letra: "A", nombre: "Nota de Débito A", codigo: "002" },
  "3": { letra: "A", nombre: "Nota de Crédito A", codigo: "003" },
  "6": { letra: "B", nombre: "Factura B", codigo: "006" },
  "7": { letra: "B", nombre: "Nota de Débito B", codigo: "007" },
  "8": { letra: "B", nombre: "Nota de Crédito B", codigo: "008" },
  "11": { letra: "C", nombre: "Factura C", codigo: "011" },
  "12": { letra: "C", nombre: "Nota de Débito C", codigo: "012" },
  "13": { letra: "C", nombre: "Nota de Crédito C", codigo: "013" },
  "19": { letra: "E", nombre: "Factura E", codigo: "019" },
  "20": { letra: "E", nombre: "Nota de Débito E", codigo: "020" },
  "21": { letra: "E", nombre: "Nota de Crédito E", codigo: "021" },
  "51": { letra: "M", nombre: "Factura M", codigo: "051" },
  "52": { letra: "M", nombre: "Nota de Débito M", codigo: "052" },
  "53": { letra: "M", nombre: "Nota de Crédito M", codigo: "053" },
};

const CONDICIONES_EMISOR: Readonly<Record<string, string>> = {
  monotributo: "Responsable Monotributo",
  responsable_inscripto: "IVA Responsable Inscripto",
  exento: "IVA Sujeto Exento",
};

const ESTADOS_FISCALES: Readonly<Record<string, string>> = {
  autorizado: "Autorizado",
  pendiente: "Pendiente",
  rechazado: "Rechazado",
  en_espera_de_datos: "Falta DNI/CUIT",
  espera_cae: "Espera CAE factura",
  respuesta_incierta: "En verificación",
  pendiente_de_sync: "Pendiente de sync",
};

const ALICUOTAS_IVA: Readonly<Record<string, string>> = {
  "3": "IVA 0%",
  "4": "IVA 10,5%",
  "5": "IVA 21%",
  "6": "IVA 27%",
  "8": "IVA 5%",
  "9": "IVA 2,5%",
};

export function etiquetaTipoComprobante(cbteTipo: string): InfoTipoComprobante {
  const conocido = TIPOS_COMPROBANTE[cbteTipo];
  if (conocido) return conocido;
  const limpio = cbteTipo.replace(/\D/g, "") || "0";
  return {
    letra: "?",
    nombre: `Comprobante ${limpio}`,
    codigo: limpio.padStart(3, "0"),
  };
}

export function etiquetaCondicionIvaEmisor(cond: string): string {
  return CONDICIONES_EMISOR[cond] ?? cond;
}

export function etiquetaCondicionIvaReceptor(cond: string | number): string {
  const num = Number(cond);
  const encontrada = CONDICIONES_IVA_COMPROBANTE.find((c) => c.id === num);
  return encontrada ? encontrada.desc : `Condición IVA ${String(cond)}`;
}

export function etiquetaAlicuotaIva(alicIvaId: string | null | undefined): string {
  if (!alicIvaId) return "IVA";
  return ALICUOTAS_IVA[alicIvaId.trim()] ?? "IVA";
}

export function etiquetaDocTipo(docTipo: string): string {
  if (docTipo === "80") return "CUIT";
  if (docTipo === "96") return "DNI";
  if (docTipo === "99") return "Consumidor Final";
  return `Doc. ${docTipo}`;
}

export function etiquetaEstadoFiscal(estado: string): string {
  return ESTADOS_FISCALES[estado] ?? estado;
}

export function formatearCuitTexto(cuit: string): string {
  const digitos = cuit.replace(/\D/g, "");
  if (digitos.length !== 11) return cuit;
  return `${digitos.slice(0, 2)}-${digitos.slice(2, 10)}-${digitos.slice(10)}`;
}

export function formatearFechaFiscal(valor: string | null | undefined): string {
  if (!valor) return "—";
  const limpio = valor.trim();
  const compacta = /^(\d{4})(\d{2})(\d{2})$/.exec(limpio);
  if (compacta) return `${compacta[3]}/${compacta[2]}/${compacta[1]}`;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(limpio);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  return limpio;
}

export function formatearPtoVta(ptoVta: string): string {
  const digitos = ptoVta.replace(/\D/g, "");
  return (digitos || "0").padStart(5, "0");
}

export function formatearNroCbte(cbteNro: number | null): string {
  if (cbteNro === null || !Number.isFinite(cbteNro)) return "Sin asignar";
  return String(Math.trunc(cbteNro)).padStart(8, "0");
}

export function formatearNumeroComprobante(ptoVta: string, cbteNro: number | null): string {
  return `${formatearPtoVta(ptoVta)}-${formatearNroCbte(cbteNro)}`;
}

export function formatearImporteCentavos(centavos: string | bigint | null | undefined): string {
  let n = 0n;
  if (typeof centavos === "bigint") {
    n = centavos;
  } else if (typeof centavos === "string" && /^-?\d+$/.test(centavos.trim())) {
    n = BigInt(centavos.trim());
  }
  const negativo = n < 0n;
  const abs = negativo ? -n : n;
  const enteros = (abs / 100n).toString();
  const decimales = (abs % 100n).toString().padStart(2, "0");
  const conMiles = enteros.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${negativo ? "-" : ""}$ ${conMiles},${decimales}`;
}

export function parsearCentavos(valor: string | null | undefined): bigint {
  if (!valor) return 0n;
  const limpio = valor.trim();
  return /^-?\d+$/.test(limpio) ? BigInt(limpio) : 0n;
}

export function escapeHtml(texto: string): string {
  return texto
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
