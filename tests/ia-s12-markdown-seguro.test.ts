import { describe, expect, it } from "vitest";
import { renderizarMarkdownSeguro, sanitizarUrl } from "../src/lib/asistente-markdown.js";

describe("IA-P0-12: renderizador Markdown sanitizado", () => {
  it("renderiza texto plano en párrafo sin alterar cifras", () => {
    expect(renderizarMarkdownSeguro("Hay $ 2.500,00 en caja.")).toBe(
      "<p>Hay $ 2.500,00 en caja.</p>",
    );
    expect(renderizarMarkdownSeguro("   ")).toBe("");
  });

  it("renderiza negritas sin dejar asteriscos literales", () => {
    const html = renderizarMarkdownSeguro("Vendiste **$ 15.000,00** en __total__.");
    expect(html).toBe("<p>Vendiste <strong>$ 15.000,00</strong> en <strong>total</strong>.</p>");
    expect(html).not.toContain("**");
    expect(html).not.toContain("__");
  });

  it("renderiza listas con viñetas y listas numeradas", () => {
    const html = renderizarMarkdownSeguro(
      "Resumen:\n- Café: **$ 1.200**\n- Medialunas: $ 800\n\nPasos:\n1. Revisar caja\n2. Cerrar turno",
    );
    expect(html).toContain("<p>Resumen:</p>");
    expect(html).toContain("<ul><li>Café: <strong>$ 1.200</strong></li><li>Medialunas: $ 800</li></ul>");
    expect(html).toContain("<ol><li>Revisar caja</li><li>Cerrar turno</li></ol>");
  });

  it("renderiza tablas compactas con alineación y formato inline", () => {
    const md = [
      "| Producto | Cantidad | Total |",
      "| --- | ---: | ---: |",
      "| **Café** | 10 | $ 15.000 |",
      "| Té | 5 | $ 4.000 |",
    ].join("\n");
    const html = renderizarMarkdownSeguro(md);
    expect(html).toContain('<div class="asistente-tabla-wrap"><table>');
    expect(html).toContain("<thead><tr><th>Producto</th><th>Cantidad</th><th>Total</th></tr></thead>");
    expect(html).toContain(
      "<tbody><tr><td><strong>Café</strong></td><td>10</td><td>$ 15.000</td></tr><tr><td>Té</td><td>5</td><td>$ 4.000</td></tr></tbody>",
    );
  });

  it("neutraliza HTML crudo, atributos peligrosos y scripts embebidos", () => {
    const payload = [
      '<script>alert("xss")</script>',
      '<img src="x" onerror="alert(1)">',
      '**<svg onload="alert(2)">hola</svg>**',
      "| <iframe src=//evil.com> | valor |",
      "| --- | --- |",
      "| <b onclick=alert(3)>x</b> | ok |",
    ].join("\n");
    const html = renderizarMarkdownSeguro(payload);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("<b ");
    expect(html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=&quot;x&quot; onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("&lt;svg onload=&quot;alert(2)&quot;&gt;hola&lt;/svg&gt;");
    expect(html).toContain("&lt;b onclick=alert(3)&gt;x&lt;/b&gt;");
  });

  it("permite enlaces seguros al panel y bloquea esquemas peligrosos", () => {
    expect(sanitizarUrl("/panel/ventas?periodo=mes")).toBe("/panel/ventas?periodo=mes");
    expect(sanitizarUrl("https://ejemplo.com/ayuda")).toBe("https://ejemplo.com/ayuda");
    expect(sanitizarUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizarUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizarUrl("//evil.com/phish")).toBeNull();
    expect(sanitizarUrl("/\\evil.com/phish")).toBeNull();

    const html = renderizarMarkdownSeguro(
      "Mirá [**ventas**](/panel/ventas) o [A & B](javascript:alert(1)).",
    );
    expect(html).toContain('<a class="asistente-md-enlace" href="/panel/ventas"><strong>ventas</strong></a>');
    expect(html).not.toContain("javascript:");
    expect(html).toContain("A &amp; B");
    expect(html).not.toContain("&amp;amp;");
  });
});
