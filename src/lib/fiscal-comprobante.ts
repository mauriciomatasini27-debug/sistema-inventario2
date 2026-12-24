import { armar_qr_payload, MARCA_PRUEBA, QR_BASE, validar_cuit } from "../modules/fiscal/fiscal.js";
import {
  escapeHtml,
  etiquetaAlicuotaIva,
  etiquetaCondicionIvaEmisor,
  etiquetaCondicionIvaReceptor,
  etiquetaDocTipo,
  etiquetaEstadoFiscal,
  etiquetaTipoComprobante,
  formatearCuitTexto,
  formatearFechaFiscal,
  formatearImporteCentavos,
  formatearNroCbte,
  formatearNumeroComprobante,
  formatearPtoVta,
  parsearCentavos,
  type InfoTipoComprobante,
} from "./fiscal-formato.js";
import type { StoredFiscalDoc } from "./store.js";

export {
  escapeHtml,
  etiquetaAlicuotaIva,
  etiquetaCondicionIvaEmisor,
  etiquetaCondicionIvaReceptor,
  etiquetaDocTipo,
  etiquetaEstadoFiscal,
  etiquetaTipoComprobante,
  formatearCuitTexto,
  formatearFechaFiscal,
  formatearImporteCentavos,
  formatearNroCbte,
  formatearNumeroComprobante,
  formatearPtoVta,
  parsearCentavos,
  type InfoTipoComprobante,
};

export interface DatosEmisorComprobante {
  readonly cuit: string;
  readonly razon_social: string;
  readonly domicilio: string;
  readonly condicion_iva: string;
  readonly inicio_actividades: string;
  readonly pto_vta: string;
  readonly iibb?: string | null | undefined;
}

export interface ResumenComprobante {
  readonly id: string;
  readonly letra: "A" | "B" | "C" | "M" | "E" | "?";
  readonly tipoNombre: string;
  readonly codigoTipo: string;
  readonly ptoVtaFormateado: string;
  readonly nroFormateado: string;
  readonly numeroCompleto: string;
  readonly fechaFormateada: string;
  readonly estado: StoredFiscalDoc["estado"];
  readonly estadoEtiqueta: string;
  readonly cae: string | null;
  readonly caeVtoFormateado: string | null;
  readonly receptorDocEtiqueta: string;
  readonly receptorDocNro: string;
  readonly receptorCondIvaEtiqueta: string;
  readonly totalCentavos: bigint;
  readonly netoCentavos: bigint;
  readonly ivaCentavos: bigint | null;
  readonly etiquetaIva: string;
  readonly mostrarDesgloseIva: boolean;
  readonly totalPesos: string;
  readonly netoPesos: string;
  readonly ivaPesos: string | null;
  readonly comprobanteAsociado: string | null;
  readonly esPrueba: boolean;
  readonly qrUrl: string | null;
}

export function formatearFechaQr(yyyymmdd: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(yyyymmdd.trim());
  if (!m) return null;
  const anio = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  const dt = new Date(Date.UTC(anio, mes - 1, dia));
  if (dt.getUTCFullYear() !== anio || dt.getUTCMonth() !== mes - 1 || dt.getUTCDate() !== dia) {
    return null;
  }
  return `${m[1]}-${m[2]}-${m[3]}`;
}

export function resolverQrUrlComprobante(doc: StoredFiscalDoc, cuitEmisor: string): string | null {
  const guardado = doc.qr_payload?.trim() ?? "";
  if (guardado.length > 0 && guardado.startsWith(QR_BASE)) return guardado;
  if (!doc.cae || doc.cbte_nro === null) return null;
  const cuitLimpio = cuitEmisor.replace(/\D/g, "");
  if (!validar_cuit(cuitLimpio)) return null;
  const fechaQr = formatearFechaQr(doc.cbte_fch);
  if (!fechaQr) return null;
  return armar_qr_payload({
    fecha: fechaQr,
    cuit: Number(cuitLimpio),
    ptoVta: Number(doc.pto_vta),
    nroCmp: doc.cbte_nro,
    importeCentavos: parsearCentavos(doc.imp_total_centavos),
    cae: doc.cae,
    tipoCmp: Number(doc.cbte_tipo),
    docTipo: Number(doc.doc_tipo || "99"),
    docNro: doc.doc_nro || "0",
  });
}

export function construirResumenComprobante(
  doc: StoredFiscalDoc,
  emisor: DatosEmisorComprobante,
): ResumenComprobante {
  const tipo = etiquetaTipoComprobante(doc.cbte_tipo);
  const ptoVtaFormateado = formatearPtoVta(doc.pto_vta);
  const nroFormateado = formatearNroCbte(doc.cbte_nro);
  const totalCentavos = parsearCentavos(doc.imp_total_centavos);
  const ivaCentavos = doc.imp_iva_centavos ? parsearCentavos(doc.imp_iva_centavos) : null;
  const mostrarDesgloseIva =
    ivaCentavos !== null &&
    ivaCentavos > 0n &&
    (tipo.letra === "A" || tipo.letra === "B" || tipo.letra === "M");
  const netoCentavos = mostrarDesgloseIva && ivaCentavos !== null ? totalCentavos - ivaCentavos : totalCentavos;
  const docTipoLabel = etiquetaDocTipo(doc.doc_tipo);
  const receptorDocNro =
    doc.doc_tipo === "99" || !doc.doc_nro || doc.doc_nro === "0"
      ? "Sin identificar"
      : doc.doc_tipo === "80"
        ? formatearCuitTexto(doc.doc_nro)
        : doc.doc_nro;
  let comprobanteAsociado: string | null = null;
  if (doc.cbtes_asoc_tipo && doc.cbtes_asoc_pto_vta && doc.cbtes_asoc_nro !== null && doc.cbtes_asoc_nro !== undefined) {
    const asocTipo = etiquetaTipoComprobante(doc.cbtes_asoc_tipo);
    comprobanteAsociado = `${asocTipo.nombre} ${formatearNumeroComprobante(doc.cbtes_asoc_pto_vta, doc.cbtes_asoc_nro)}`;
  }
  return {
    id: doc.id,
    letra: tipo.letra,
    tipoNombre: tipo.nombre,
    codigoTipo: tipo.codigo,
    ptoVtaFormateado,
    nroFormateado,
    numeroCompleto: `${ptoVtaFormateado}-${nroFormateado}`,
    fechaFormateada: formatearFechaFiscal(doc.cbte_fch),
    estado: doc.estado,
    estadoEtiqueta: etiquetaEstadoFiscal(doc.estado),
    cae: doc.cae,
    caeVtoFormateado: doc.cae_vto ? formatearFechaFiscal(doc.cae_vto) : null,
    receptorDocEtiqueta: docTipoLabel,
    receptorDocNro,
    receptorCondIvaEtiqueta: etiquetaCondicionIvaReceptor(doc.cond_iva_receptor),
    totalCentavos,
    netoCentavos,
    ivaCentavos,
    etiquetaIva: etiquetaAlicuotaIva(doc.alic_iva_id),
    mostrarDesgloseIva,
    totalPesos: formatearImporteCentavos(totalCentavos),
    netoPesos: formatearImporteCentavos(netoCentavos),
    ivaPesos: ivaCentavos !== null ? formatearImporteCentavos(ivaCentavos) : null,
    comprobanteAsociado,
    esPrueba: Boolean(doc.marca && doc.marca.trim().length > 0),
    qrUrl: resolverQrUrlComprobante(doc, emisor.cuit),
  };
}

export function renderComprobanteHtmlA4(
  resumen: ResumenComprobante,
  emisor: DatosEmisorComprobante,
  qrDataUrl: string | null,
): string {
  const pdfHref = `/api/fiscal/comprobante?id=${encodeURIComponent(resumen.id)}&formato=pdf&descargar=1`;
  const cuitFormateado = formatearCuitTexto(emisor.cuit);
  const inicioFormateado = formatearFechaFiscal(emisor.inicio_actividades);
  const condIvaEmisor = etiquetaCondicionIvaEmisor(emisor.condicion_iva);
  const titulo = `${resumen.tipoNombre} ${resumen.numeroCompleto}`;
  const bannerPrueba = resumen.esPrueba
    ? `<div class="banner-prueba" role="note">${escapeHtml(MARCA_PRUEBA)}</div>`
    : "";
  const bloqueAsoc = resumen.comprobanteAsociado
    ? `<div class="fila-dato"><span>Comprobante asociado</span><strong>${escapeHtml(resumen.comprobanteAsociado)}</strong></div>`
    : "";
  const filasTotales =
    resumen.mostrarDesgloseIva && resumen.ivaPesos
      ? `<tr><td>Importe Neto Gravado</td><td class="num">${escapeHtml(resumen.netoPesos)}</td></tr>
       <tr><td>${escapeHtml(resumen.etiquetaIva)}</td><td class="num">${escapeHtml(resumen.ivaPesos)}</td></tr>
       <tr class="total"><td>Importe Total</td><td class="num">${escapeHtml(resumen.totalPesos)}</td></tr>`
      : `<tr><td>Subtotal</td><td class="num">${escapeHtml(resumen.totalPesos)}</td></tr>
       <tr class="total"><td>Importe Total</td><td class="num">${escapeHtml(resumen.totalPesos)}</td></tr>`;
  const qrValido = qrDataUrl !== null && qrDataUrl.startsWith("data:image/png;base64,");
  const bloqueQr = qrValido
    ? `<div class="qr-box"><img src="${escapeHtml(qrDataUrl)}" alt="Código QR ARCA RG 4892" width="128" height="128" /></div>`
    : `<div class="qr-box qr-vacio"><span>QR disponible al autorizar CAE</span></div>`;
  const bloqueCae = resumen.cae
    ? `<div class="cae-datos">
         <p><strong>Comprobante Autorizado</strong></p>
         <p class="leyenda-rg">Esta Administración Federal no se responsabiliza por los datos ingresados en el detalle de la operación (RG 4892).</p>
         <p class="tnum"><strong>CAE N°:</strong> ${escapeHtml(resumen.cae)}</p>
         <p class="tnum"><strong>Fecha de Vto. de CAE:</strong> ${escapeHtml(resumen.caeVtoFormateado ?? "—")}</p>
       </div>`
    : `<div class="cae-datos">
         <p><strong>Estado fiscal:</strong> ${escapeHtml(resumen.estadoEtiqueta)}</p>
         <p class="leyenda-rg">Comprobante aún sin CAE autorizado por ARCA.</p>
       </div>`;

  return `<!DOCTYPE html>
<html lang="es-AR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(titulo)}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px;
      background: #f3f1ed;
      color: #1c1917;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      font-size: 13px;
      line-height: 1.45;
    }
    .barra-acciones {
      max-width: 210mm;
      margin: 0 auto 14px;
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      justify-content: flex-end;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 38px;
      padding: 0 14px;
      border-radius: 8px;
      border: 1px solid #d6d3d1;
      background: #ffffff;
      color: #1c1917;
      font-size: 13px;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
    }
    .btn-primario {
      background: #1c1917;
      border-color: #1c1917;
      color: #ffffff;
    }
    .hoja-a4 {
      width: 210mm;
      max-width: 100%;
      min-height: 270mm;
      margin: 0 auto;
      padding: 14mm;
      background: #ffffff;
      border: 1px solid #d6d3d1;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .banner-prueba {
      text-align: center;
      padding: 6px 10px;
      border: 1px dashed #b45309;
      background: #fef3c7;
      color: #92400e;
      font-weight: 700;
      letter-spacing: 0.04em;
      font-size: 12px;
    }
    .encabezado {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 74px minmax(0, 1fr);
      border: 1px solid #292524;
    }
    .col-emisor, .col-meta {
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .col-letra {
      border-left: 1px solid #292524;
      border-right: 1px solid #292524;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-start;
      padding: 10px 6px;
      text-align: center;
    }
    .letra {
      font-size: 32px;
      font-weight: 800;
      line-height: 1;
    }
    .cod-tipo {
      margin-top: 4px;
      font-size: 10px;
      font-weight: 700;
      color: #44403c;
    }
    .razon-social {
      margin: 0 0 4px;
      font-size: 18px;
      font-weight: 700;
    }
    .titulo-cbte {
      margin: 0 0 6px;
      font-size: 18px;
      font-weight: 700;
      text-transform: uppercase;
    }
    .bloque {
      border: 1px solid #292524;
      padding: 10px 14px;
      display: grid;
      gap: 6px;
    }
    .bloque-titulo {
      margin: 0 0 2px;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #57534e;
    }
    .fila-dato {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 8px;
    }
    .tabla-totales {
      width: 100%;
      border-collapse: collapse;
      border: 1px solid #292524;
    }
    .tabla-totales td {
      padding: 10px 14px;
      border-bottom: 1px solid #e7e5e4;
    }
    .tabla-totales tr:last-child td { border-bottom: 0; }
    .tabla-totales tr.total td {
      font-size: 16px;
      font-weight: 800;
      background: #fafaf9;
      border-top: 1px solid #292524;
    }
    .num, .tnum {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .pie-arca {
      margin-top: auto;
      border: 1px solid #292524;
      padding: 12px 14px;
      display: flex;
      gap: 16px;
      align-items: center;
    }
    .qr-box {
      flex: 0 0 132px;
      width: 132px;
      height: 132px;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1px solid #d6d3d1;
      padding: 2px;
    }
    .qr-vacio {
      font-size: 11px;
      text-align: center;
      color: #57534e;
      padding: 8px;
    }
    .cae-datos {
      flex: 1 1 auto;
      display: grid;
      gap: 4px;
    }
    .cae-datos p { margin: 0; text-align: left; }
    .leyenda-rg { font-size: 11px; color: #57534e; }
    @media print {
      body { background: #ffffff; padding: 0; }
      .no-print { display: none !important; }
      .hoja-a4 { width: 100%; min-height: auto; border: 0; padding: 0; }
    }
  </style>
</head>
<body>
  <div class="barra-acciones no-print">
    <a class="btn" href="${escapeHtml(pdfHref)}">Descargar PDF A4</a>
    <button class="btn btn-primario" type="button" onclick="window.print()">Imprimir / Guardar PDF</button>
  </div>
  <main class="hoja-a4">
    ${bannerPrueba}
    <section class="encabezado">
      <div class="col-emisor">
        <h1 class="razon-social">${escapeHtml(emisor.razon_social)}</h1>
        <div><strong>Domicilio Comercial:</strong> ${escapeHtml(emisor.domicilio)}</div>
        <div><strong>Condición frente al IVA:</strong> ${escapeHtml(condIvaEmisor)}</div>
      </div>
      <div class="col-letra">
        <span class="letra">${escapeHtml(resumen.letra)}</span>
        <span class="cod-tipo">COD. ${escapeHtml(resumen.codigoTipo)}</span>
      </div>
      <div class="col-meta">
        <h2 class="titulo-cbte">${escapeHtml(resumen.tipoNombre)}</h2>
        <div class="tnum" style="text-align:left"><strong>Punto de Venta:</strong> ${escapeHtml(resumen.ptoVtaFormateado)} &nbsp; <strong>Comp. Nro:</strong> ${escapeHtml(resumen.nroFormateado)}</div>
        <div class="tnum" style="text-align:left"><strong>Fecha de Emisión:</strong> ${escapeHtml(resumen.fechaFormateada)}</div>
        <div class="tnum" style="text-align:left"><strong>CUIT:</strong> ${escapeHtml(cuitFormateado)}</div>
        <div><strong>Ingresos Brutos:</strong> ${escapeHtml(emisor.iibb && emisor.iibb.trim() ? emisor.iibb : "—")}</div>
        <div class="tnum" style="text-align:left"><strong>Inicio de Actividades:</strong> ${escapeHtml(inicioFormateado)}</div>
      </div>
    </section>

    <section class="bloque">
      <h3 class="bloque-titulo">Datos del receptor</h3>
      <div class="fila-dato"><span>Condición frente al IVA</span><strong>${escapeHtml(resumen.receptorCondIvaEtiqueta)}</strong></div>
      <div class="fila-dato"><span>${escapeHtml(resumen.receptorDocEtiqueta)}</span><strong class="tnum">${escapeHtml(resumen.receptorDocNro)}</strong></div>
      ${bloqueAsoc}
    </section>

    <section>
      <table class="tabla-totales" aria-label="Importes del comprobante">
        <tbody>
          ${filasTotales}
        </tbody>
      </table>
    </section>

    <footer class="pie-arca">
      ${bloqueQr}
      ${bloqueCae}
    </footer>
  </main>
</body>
</html>`;
}
