import PDFDocument from "pdfkit";
import { loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import {
  ErrorRenderPdf,
  renderizarPrimeraPaginaPdfAJpeg,
} from "../src/lib/media/pdf-render.js";

function crearPdfDePrueba(
  paginas: readonly { readonly ancho: number; readonly alto: number; readonly texto: string }[],
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const primera = paginas[0];
    if (!primera) {
      reject(new Error("Se requiere al menos una página"));
      return;
    }
    const doc = new PDFDocument({ size: [primera.ancho, primera.alto], margin: 16 });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(new Uint8Array(Buffer.concat(chunks))));
    doc.on("error", reject);

    doc.fontSize(14).text(primera.texto, 16, 16);
    for (let i = 1; i < paginas.length; i++) {
      const pag = paginas[i]!;
      doc.addPage({ size: [pag.ancho, pag.alto], margin: 16 });
      doc.fontSize(14).text(pag.texto, 16, 16);
    }
    doc.end();
  });
}

describe("Ticket 06 — Render de primera página de PDF a JPEG (humo real)", () => {
  it("convierte un PDF mínimo a un JPEG válido decodificable en el runtime del proyecto", async () => {
    const pdf = await crearPdfDePrueba([
      { ancho: 200, alto: 300, texto: "Factura de Luz - Pagina 1" },
    ]);

    const jpeg = await renderizarPrimeraPaginaPdfAJpeg(pdf);

    expect(jpeg).toBeInstanceOf(Uint8Array);
    expect(jpeg.byteLength).toBeGreaterThan(100);
    // Firma JPEG: SOI (FF D8 FF) y EOI (FF D9)
    expect(jpeg[0]).toBe(0xff);
    expect(jpeg[1]).toBe(0xd8);
    expect(jpeg[2]).toBe(0xff);
    expect(jpeg[jpeg.byteLength - 2]).toBe(0xff);
    expect(jpeg[jpeg.byteLength - 1]).toBe(0xd9);

    const img = await loadImage(Buffer.from(jpeg));
    expect(img.width).toBeGreaterThan(0);
    expect(img.height).toBeGreaterThan(img.width);
  });

  it("renderiza únicamente la página 1 cuando el PDF tiene múltiples páginas", async () => {
    // Página 1 apaisada (320x160), página 2 vertical (160x400):
    // el JPEG resultante debe conservar la relación apaisada de la página 1.
    const pdf = await crearPdfDePrueba([
      { ancho: 320, alto: 160, texto: "Pagina 1 apaisada" },
      { ancho: 160, alto: 400, texto: "Pagina 2 vertical" },
    ]);

    const jpeg = await renderizarPrimeraPaginaPdfAJpeg(pdf);
    const img = await loadImage(Buffer.from(jpeg));

    expect(img.width).toBeGreaterThan(img.height);
    expect(Math.round((img.width / img.height) * 10)).toBe(20);
  });

  it("rechaza con ErrorRenderPdf (pdf_vacio) cuando recibe un buffer vacío", async () => {
    await expect(renderizarPrimeraPaginaPdfAJpeg(new Uint8Array(0))).rejects.toMatchObject({
      name: "ErrorRenderPdf",
      codigo: "pdf_vacio",
    });
  });

  it("rechaza con ErrorRenderPdf cuando recibe bytes que no son un PDF válido", async () => {
    const basura = new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05]);
    await expect(renderizarPrimeraPaginaPdfAJpeg(basura)).rejects.toMatchObject({
      name: "ErrorRenderPdf",
      codigo: "render_pdf_fallido",
    });
  });
});
