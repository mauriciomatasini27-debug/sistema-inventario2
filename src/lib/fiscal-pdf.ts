import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { MARCA_PRUEBA } from "../modules/fiscal/fiscal.js";
import {
  etiquetaCondicionIvaEmisor,
  formatearCuitTexto,
  formatearFechaFiscal,
  type DatosEmisorComprobante,
  type ResumenComprobante,
} from "./fiscal-comprobante.js";

export async function generarQrDataUrl(qrUrl: string): Promise<string> {
  return QRCode.toDataURL(qrUrl, {
    width: 160,
    margin: 1,
    errorCorrectionLevel: "M",
  });
}

export async function generarComprobantePdfA4(
  resumen: ResumenComprobante,
  emisor: DatosEmisorComprobante,
): Promise<Buffer> {
  const qrPng = resumen.qrUrl
    ? await QRCode.toBuffer(resumen.qrUrl, {
        type: "png",
        width: 140,
        margin: 1,
        errorCorrectionLevel: "M",
      })
    : null;

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 40 });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const x0 = 40;
    const width = 515;
    let y = 40;

    if (resumen.esPrueba) {
      doc.rect(x0, y, width, 24).fillAndStroke("#FEF3C7", "#B45309");
      doc
        .fillColor("#92400E")
        .font("Helvetica-Bold")
        .fontSize(10)
        .text(MARCA_PRUEBA, x0, y + 7, { width, align: "center" });
      y += 32;
    }

    const midWidth = 58;
    const sideWidth = (width - midWidth) / 2;
    const innerWidth = sideWidth - 20;
    const midX = x0 + sideWidth;
    const rightX = midX + midWidth;

    const domicilioTexto = `Domicilio: ${emisor.domicilio}`;
    const condIvaTexto = `Condición IVA: ${etiquetaCondicionIvaEmisor(emisor.condicion_iva)}`;
    const tituloCbte = resumen.tipoNombre.toUpperCase();
    const metaLineas = [
      `Pto. Vta.: ${resumen.ptoVtaFormateado}   Comp. Nro.: ${resumen.nroFormateado}`,
      `Fecha de Emisión: ${resumen.fechaFormateada}`,
      `CUIT: ${formatearCuitTexto(emisor.cuit)}`,
      `IIBB: ${emisor.iibb && emisor.iibb.trim() ? emisor.iibb : "—"}`,
      `Inicio de Actividades: ${formatearFechaFiscal(emisor.inicio_actividades)}`,
    ];

    doc.font("Helvetica-Bold").fontSize(13.5);
    const hRazon = doc.heightOfString(emisor.razon_social, { width: innerWidth });
    doc.font("Helvetica").fontSize(9.5);
    const hDom = doc.heightOfString(domicilioTexto, { width: innerWidth });
    const hCond = doc.heightOfString(condIvaTexto, { width: innerWidth });
    const leftTotal = 12 + hRazon + 8 + hDom + 6 + hCond + 12;

    doc.font("Helvetica-Bold").fontSize(12.5);
    const hTitulo = doc.heightOfString(tituloCbte, { width: innerWidth });
    doc.font("Helvetica").fontSize(9.5);
    let rightTotal = 12 + hTitulo + 8;
    for (const linea of metaLineas) {
      rightTotal += doc.heightOfString(linea, { width: innerWidth }) + 4;
    }
    rightTotal += 10;

    const headerHeight = Math.max(134, Math.ceil(Math.max(leftTotal, rightTotal)));

    doc.strokeColor("#292524").lineWidth(1).rect(x0, y, width, headerHeight).stroke();
    doc.moveTo(midX, y).lineTo(midX, y + headerHeight).stroke();
    doc.moveTo(rightX, y).lineTo(rightX, y + headerHeight).stroke();

    let leftY = y + 12;
    doc.fillColor("#1C1917").font("Helvetica-Bold").fontSize(13.5).text(emisor.razon_social, x0 + 10, leftY, {
      width: innerWidth,
    });
    leftY += hRazon + 8;
    doc.font("Helvetica").fontSize(9.5).text(domicilioTexto, x0 + 10, leftY, { width: innerWidth });
    leftY += hDom + 6;
    doc.text(condIvaTexto, x0 + 10, leftY, { width: innerWidth });

    doc.font("Helvetica-Bold").fontSize(26).text(resumen.letra, midX, y + 14, { width: midWidth, align: "center" });
    doc
      .font("Helvetica-Bold")
      .fontSize(8.5)
      .fillColor("#44403C")
      .text(`COD. ${resumen.codigoTipo}`, midX, y + 48, { width: midWidth, align: "center" });

    let rightY = y + 12;
    doc.fillColor("#1C1917").font("Helvetica-Bold").fontSize(12.5).text(tituloCbte, rightX + 10, rightY, {
      width: innerWidth,
    });
    rightY += hTitulo + 8;
    doc.font("Helvetica").fontSize(9.5);
    for (const linea of metaLineas) {
      const hLinea = doc.heightOfString(linea, { width: innerWidth });
      doc.text(linea, rightX + 10, rightY, { width: innerWidth });
      rightY += hLinea + 4;
    }

    y += headerHeight + 16;

    const receptorLineas = [
      `Condición frente al IVA: ${resumen.receptorCondIvaEtiqueta}`,
      `${resumen.receptorDocEtiqueta}: ${resumen.receptorDocNro}`,
      ...(resumen.comprobanteAsociado ? [`Comprobante asociado: ${resumen.comprobanteAsociado}`] : []),
    ];
    doc.font("Helvetica").fontSize(10);
    let receptorContenidoH = 0;
    for (const rl of receptorLineas) {
      receptorContenidoH += doc.heightOfString(rl, { width: width - 20 }) + 4;
    }
    const receptorHeight = Math.max(60, Math.ceil(24 + receptorContenidoH + 8));
    doc.rect(x0, y, width, receptorHeight).stroke();
    doc
      .fillColor("#57534E")
      .font("Helvetica-Bold")
      .fontSize(8.5)
      .text("DATOS DEL RECEPTOR", x0 + 10, y + 8);
    let recY = y + 24;
    doc.fillColor("#1C1917").font("Helvetica").fontSize(10);
    for (const rl of receptorLineas) {
      const hRl = doc.heightOfString(rl, { width: width - 20 });
      doc.text(rl, x0 + 10, recY, { width: width - 20 });
      recY += hRl + 4;
    }

    y += receptorHeight + 18;

    const filas: Array<{ readonly etiqueta: string; readonly valor: string; readonly destacado?: boolean }> =
      resumen.mostrarDesgloseIva && resumen.ivaPesos
        ? [
            { etiqueta: "Importe Neto Gravado", valor: resumen.netoPesos },
            { etiqueta: resumen.etiquetaIva, valor: resumen.ivaPesos },
            { etiqueta: "Importe Total", valor: resumen.totalPesos, destacado: true },
          ]
        : [
            { etiqueta: "Subtotal", valor: resumen.totalPesos },
            { etiqueta: "Importe Total", valor: resumen.totalPesos, destacado: true },
          ];

    const rowHeight = 28;
    const tableHeight = filas.length * rowHeight;
    doc.rect(x0, y, width, tableHeight).stroke();

    filas.forEach((fila, idx) => {
      const ry = y + idx * rowHeight;
      if (idx > 0) {
        doc.moveTo(x0, ry).lineTo(x0 + width, ry).stroke();
      }
      if (fila.destacado) {
        doc.save();
        doc.rect(x0 + 0.5, ry + 0.5, width - 1, rowHeight - 1).fill("#FAFAF9");
        doc.restore();
      }
      doc
        .fillColor("#1C1917")
        .font(fila.destacado ? "Helvetica-Bold" : "Helvetica")
        .fontSize(fila.destacado ? 12 : 10)
        .text(fila.etiqueta, x0 + 12, ry + 8, { width: width / 2, ellipsis: true, height: rowHeight - 8 })
        .text(fila.valor, x0 + width / 2, ry + 8, {
          width: width / 2 - 12,
          align: "right",
          height: rowHeight - 8,
        });
    });

    const footerHeight = 130;
    const minFooterY = y + tableHeight + 18;
    let footerY = Math.max(655, minFooterY);
    if (footerY + footerHeight > 801) {
      doc.addPage({ size: "A4", margin: 40 });
      footerY = 40;
    }
    doc.rect(x0, footerY, width, footerHeight).stroke();

    if (qrPng) {
      doc.image(qrPng, x0 + 12, footerY + 10, { width: 110, height: 110 });
    } else {
      doc.rect(x0 + 12, footerY + 10, 110, 110).stroke();
      doc
        .fillColor("#57534E")
        .font("Helvetica")
        .fontSize(8.5)
        .text("QR disponible al autorizar CAE", x0 + 18, footerY + 52, { width: 98, align: "center" });
    }

    const caeX = x0 + 138;
    const caeW = width - 150;
    if (resumen.cae) {
      doc
        .fillColor("#1C1917")
        .font("Helvetica-Bold")
        .fontSize(11)
        .text("Comprobante Autorizado", caeX, footerY + 16, { width: caeW });
      doc
        .fillColor("#57534E")
        .font("Helvetica")
        .fontSize(8.5)
        .text(
          "Esta Administración Federal no se responsabiliza por los datos ingresados en el detalle de la operación (RG 4892).",
          caeX,
          footerY + 34,
          { width: caeW },
        );
      doc
        .fillColor("#1C1917")
        .font("Helvetica-Bold")
        .fontSize(10.5)
        .text(`CAE N°: ${resumen.cae}`, caeX, footerY + 72, { width: caeW })
        .text(`Fecha de Vto. de CAE: ${resumen.caeVtoFormateado ?? "—"}`, caeX, footerY + 90, { width: caeW });
    } else {
      doc
        .fillColor("#1C1917")
        .font("Helvetica-Bold")
        .fontSize(11)
        .text(`Estado fiscal: ${resumen.estadoEtiqueta}`, caeX, footerY + 26, { width: caeW });
      doc
        .fillColor("#57534E")
        .font("Helvetica")
        .fontSize(9.5)
        .text("Comprobante aún sin CAE autorizado por ARCA.", caeX, footerY + 48, { width: caeW });
    }

    doc.end();
  });
}
