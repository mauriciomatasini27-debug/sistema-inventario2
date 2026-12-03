import { createCanvas, DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";

export type RenderPdfPagina1AJpeg = (pdfBytes: Uint8Array) => Promise<Uint8Array>;

export type CodigoErrorRenderPdf = "pdf_vacio" | "render_pdf_fallido";

export class ErrorRenderPdf extends Error {
  readonly codigo: CodigoErrorRenderPdf;

  constructor(
    codigo: CodigoErrorRenderPdf,
    mensaje: string,
    opciones?: { readonly cause?: unknown },
  ) {
    super(mensaje, opciones);
    this.name = "ErrorRenderPdf";
    this.codigo = codigo;
  }
}

const ESCALA_POR_DEFECTO = 2;
const CALIDAD_JPEG_POR_DEFECTO = 85;

function asegurarGlobalesCanvas(): void {
  const g = globalThis as Record<string, unknown>;
  if (typeof g.DOMMatrix === "undefined") g.DOMMatrix = DOMMatrix;
  if (typeof g.ImageData === "undefined") g.ImageData = ImageData;
  if (typeof g.Path2D === "undefined") g.Path2D = Path2D;
}

export async function renderizarPrimeraPaginaPdfAJpeg(
  pdfBytes: Uint8Array,
): Promise<Uint8Array> {
  if (pdfBytes.byteLength === 0) {
    throw new ErrorRenderPdf("pdf_vacio", "El PDF está vacío");
  }

  asegurarGlobalesCanvas();

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // ADR-0104 [plataforma]: copiamos el buffer porque pdfjs puede transferir o consumir la vista entregada.
  const copiaBytes = new Uint8Array(pdfBytes);

  let loadingTask: ReturnType<typeof pdfjs.getDocument> | null = null;
  try {
    loadingTask = pdfjs.getDocument({
      data: copiaBytes,
      disableFontFace: true,
      useSystemFonts: false,
      verbosity: pdfjs.VerbosityLevel.ERRORS,
    });
    const doc = await loadingTask.promise;

    const pagina = await doc.getPage(1);
    const viewport = pagina.getViewport({ scale: ESCALA_POR_DEFECTO });
    const ancho = Math.max(1, Math.ceil(viewport.width));
    const alto = Math.max(1, Math.ceil(viewport.height));

    const canvas = createCanvas(ancho, alto);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, ancho, alto);

    const renderTask = pagina.render({
      canvas: canvas as unknown as HTMLCanvasElement,
      canvasContext: ctx as unknown as CanvasRenderingContext2D,
      viewport,
    });
    await renderTask.promise;
    pagina.cleanup();

    const jpegBuffer = await canvas.encode("jpeg", CALIDAD_JPEG_POR_DEFECTO);
    return new Uint8Array(jpegBuffer.buffer, jpegBuffer.byteOffset, jpegBuffer.byteLength);
  } catch (e) {
    if (e instanceof ErrorRenderPdf) throw e;
    throw new ErrorRenderPdf(
      "render_pdf_fallido",
      e instanceof Error ? e.message : "Error al renderizar la primera página del PDF",
      { cause: e },
    );
  } finally {
    if (loadingTask) {
      await loadingTask.destroy();
    }
  }
}
