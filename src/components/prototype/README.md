# Prototipo UI — Barra inferior + Inicio con saludo y Tarjetas de acceso (#576)

Rama desechable (`prototype/panel-barra-inicio`) — fuente primaria para el mapa #569. **No se mergea a `main` ni abre PR.**

## Pregunta que resuelve

¿Cómo se ven y se comportan la barra inferior (máx. 4 accesos, sin «Más») y el inicio (saludo + grilla de Tarjetas de acceso con ícono y dato opcional) en mobile, en tema claro y oscuro, sin tocar `tokens-papel.css` ni `tema.css`?

## Variantes probadas sobre `/panel?variant=A|B|C`

- **A (`2 cols + Tab bar`)** — **GANADORA**
- **B (`Bento + 3×N + Dock`)** — descartada
- **C (`Lista iOS + Split Dock`)** — descartada

## Veredicto de Mauri (Variante A, confirmada tal cual)

1. **4 accesos en la barra inferior:** `Inicio · Productos · Caja · Vender` (barra edge-to-edge estilo iOS Tab Bar con `backdrop-filter: blur(10px)` + fallback opaco y `safe-area-inset-bottom`, sin «Más»).
2. **Forma y tamaño de las Tarjetas de acceso:** rectangulares uniformes (`min-height: 96px`, `border-radius: 18px`, `padding: 13px`), ícono estilo Phosphor (`34×34` squircle) arriba a la izquierda, dato vivo opcional en pill (`tabular-nums`) arriba a la derecha y nombre abajo.
3. **Columnas:** **2 columnas** en mobile (`repeat(2, minmax(0, 1fr))`). La 9.ª tarjeta del Dueño (`Ajustes`) mantiene el mismo tamaño (media fila) para conservar el ritmo uniforme; en Empleado son 8 tarjetas (4×2) y `Caja` oculta el saldo cuando no tiene permiso `ver_saldos_caja`.
4. **Acceso activo:** tinte `--tema-acento` + ícono `fill` + etiqueta semibold (en sidebar desktop, fondo suave `--estado-pendiente-tint`).
5. **Botón `Vender`:** 4.º ítem integrado en la barra como píldora destacada `--color-star-glow` + texto blanco + sombra CTA.
6. **Botón flotante de Modo:** circular chico en esquina inferior derecha por encima de la barra, abriendo hoja inferior `<dialog>.showModal()` con Asistente IA y Problemas y sugerencias.
