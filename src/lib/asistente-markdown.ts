const MAPA_HTML: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escaparHtml(texto: string): string {
  return texto.replace(/[&<>"']/g, (c) => MAPA_HTML[c] ?? c);
}

export function sanitizarUrl(href: string): string | null {
  const limpio = href.trim();
  if (limpio === "") return null;
  if (limpio.startsWith("/") && !limpio.startsWith("//") && !limpio.startsWith("/\\")) {
    return limpio;
  }
  try {
    const url = new URL(limpio);
    if (url.protocol === "https:" || url.protocol === "http:") {
      return url.href;
    }
    return null;
  } catch (error) {
    void error;
    return null;
  }
}

function formatearEnfasis(textoEscapado: string): string {
  return textoEscapado
    .replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_\n]+?)__/g, "<strong>$1</strong>")
    .replace(/(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/g, "<em>$1</em>");
}

function renderizarInline(texto: string): string {
  const seguro = texto.replace(/\u0000/g, "");
  const tokens: string[] = [];
  const guardarToken = (html: string): string => {
    const idx = tokens.length;
    tokens.push(html);
    return `\u0000${idx}\u0000`;
  };

  let trabajado = seguro.replace(/`([^`\n]+)`/g, (_, codigo: string) =>
    guardarToken(`<code>${escaparHtml(codigo)}</code>`),
  );

  trabajado = trabajado.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_, etiqueta: string, urlCruda: string) => {
    const urlSegura = sanitizarUrl(urlCruda);
    if (!urlSegura) return etiqueta;
    const esExterna = urlSegura.startsWith("http://") || urlSegura.startsWith("https://");
    const attrsExtra = esExterna ? ' target="_blank" rel="noopener noreferrer"' : "";
    const etiquetaHtml = formatearEnfasis(escaparHtml(etiqueta));
    return guardarToken(
      `<a class="asistente-md-enlace" href="${escaparHtml(urlSegura)}"${attrsExtra}>${etiquetaHtml}</a>`,
    );
  });

  trabajado = formatearEnfasis(escaparHtml(trabajado));

  return trabajado.replace(/\u0000(\d+)\u0000/g, (_, idx: string) => tokens[Number(idx)] ?? "");
}

function dividirCeldasTabla(linea: string): string[] {
  const recortada = linea.trim();
  const sinBordes = recortada.replace(/^\|/, "").replace(/\|$/, "");
  return sinBordes.split("|").map((c) => c.trim());
}

function esSeparadorTabla(linea: string, cantidadColumnas: number): boolean {
  if (!linea.includes("-")) return false;
  const celdas = dividirCeldasTabla(linea);
  if (celdas.length !== cantidadColumnas || celdas.length === 0) return false;
  return celdas.every((c) => /^:?-{2,}:?$/.test(c));
}

function esFilaTabla(linea: string): boolean {
  const trimmed = linea.trim();
  if (trimmed.length <= 1 || !trimmed.includes("|")) return false;
  return trimmed.startsWith("|") || trimmed.endsWith("|");
}

function esInicioTabla(linea: string, siguiente: string | undefined): boolean {
  return (
    siguiente !== undefined &&
    esFilaTabla(linea) &&
    esSeparadorTabla(siguiente, dividirCeldasTabla(linea).length)
  );
}

const REGEX_LISTA_UL = /^\s{0,3}[-*]\s+(.+)$/;
const REGEX_LISTA_OL = /^\s{0,3}\d+\.\s+(.+)$/;
const REGEX_ENCABEZADO = /^#{1,4}\s+(.+)$/;

function consumirLista(
  lineas: ReadonlyArray<string>,
  inicio: number,
  regex: RegExp,
  etiqueta: "ul" | "ol",
): { readonly html: string; readonly siguienteIndice: number } {
  const items: string[] = [];
  let i = inicio;
  while (i < lineas.length) {
    const m = regex.exec(lineas[i] ?? "");
    if (!m) break;
    items.push(`<li>${renderizarInline(m[1] ?? "")}</li>`);
    i += 1;
  }
  return { html: `<${etiqueta}>${items.join("")}</${etiqueta}>`, siguienteIndice: i };
}

export function renderizarMarkdownSeguro(markdown: string): string {
  const normalizado = markdown.replace(/\r\n/g, "\n").trim();
  if (normalizado === "") return "";

  const lineas = normalizado.split("\n");
  const bloques: string[] = [];
  let i = 0;

  while (i < lineas.length) {
    const linea = lineas[i] ?? "";
    if (linea.trim() === "") {
      i += 1;
      continue;
    }

    if (esInicioTabla(linea, lineas[i + 1])) {
      const cabeceras = dividirCeldasTabla(linea);
      i += 2;
      const filas: string[][] = [];
      while (i < lineas.length && esFilaTabla(lineas[i] ?? "")) {
        const celdas = dividirCeldasTabla(lineas[i] ?? "");
        if (celdas.length > 0) filas.push(celdas);
        i += 1;
      }
      const ths = cabeceras.map((c) => `<th>${renderizarInline(c)}</th>`).join("");
      const trs = filas
        .map((fila) => {
          const tds = cabeceras
            .map((_, colIdx) => `<td>${renderizarInline(fila[colIdx] ?? "")}</td>`)
            .join("");
          return `<tr>${tds}</tr>`;
        })
        .join("");
      const tbody = trs ? `<tbody>${trs}</tbody>` : "";
      bloques.push(`<div class="asistente-tabla-wrap"><table><thead><tr>${ths}</tr></thead>${tbody}</table></div>`);
      continue;
    }

    if (REGEX_LISTA_UL.test(linea)) {
      const res = consumirLista(lineas, i, REGEX_LISTA_UL, "ul");
      bloques.push(res.html);
      i = res.siguienteIndice;
      continue;
    }

    if (REGEX_LISTA_OL.test(linea)) {
      const res = consumirLista(lineas, i, REGEX_LISTA_OL, "ol");
      bloques.push(res.html);
      i = res.siguienteIndice;
      continue;
    }

    const matchEnc = REGEX_ENCABEZADO.exec(linea.trim());
    if (matchEnc) {
      bloques.push(`<p class="asistente-md-subtitulo"><strong>${renderizarInline(matchEnc[1] ?? "")}</strong></p>`);
      i += 1;
      continue;
    }

    const parrafo: string[] = [];
    while (i < lineas.length) {
      const actual = lineas[i] ?? "";
      if (
        actual.trim() === "" ||
        REGEX_LISTA_UL.test(actual) ||
        REGEX_LISTA_OL.test(actual) ||
        REGEX_ENCABEZADO.test(actual.trim()) ||
        esInicioTabla(actual, lineas[i + 1])
      ) {
        break;
      }
      parrafo.push(renderizarInline(actual));
      i += 1;
    }
    if (parrafo.length > 0) {
      bloques.push(`<p>${parrafo.join("<br>")}</p>`);
    }
  }

  return bloques.join("");
}
