# Patrones de iOS para barra inferior, tarjetas y hojas inferiores, llevados a web

> Investigación para [#572](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/572) · Parte del mapa [#569](https://github.com/mauriciomatasini27-debug/sistema-inventario2/issues/569).
> Stack objetivo: **Astro MPA + islas React + Tailwind 4**, instalable como **PWA** (iOS y Android), tema claro y oscuro.
> Restricción fija de #569: **colores y tipografías no se tocan** (`tokens-papel.css` y `tema.css`); la estética iOS va por **forma, jerarquía espacial y comportamiento**.

---

## 1. Tab bar (barra inferior)

### Qué dicen las Apple HIG
- **Propósito:** permite alternar rápido entre secciones de primer nivel preservando el contexto de cada una. Es para **navegación**, nunca para disparar acciones sobre la vista actual (para eso existen las toolbars) ([HIG – Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars)).
- **Cantidad de pestañas:** recomienda entre **3 y 5 pestañas** en iPhone para mantener una arquitectura plana y legible. Si el ancho horizontal no alcanza, iOS colapsa el excedente en una pestaña «Más» (*More*), lo que reduce descubribilidad y conviene evitar ([HIG – Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars)). En #569 se fijó un **máximo de 4 accesos** y las Tarjetas de acceso reemplazan al menú «Más», lo cual calza exacto con la guía.
- **Altura y anatomía:** la altura estándar en iPhone vertical es **49 pt** (sin contar el área segura inferior) ([Apple Developer Documentation – UITabBar](https://developer.apple.com/documentation/uikit/uitabbar)). Cada ítem combina **ícono + etiqueta corta**; omitir etiquetas genera ambigüedad ([HIG – Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars)).
- **Estado activo y estabilidad:** el ítem activo se distingue de forma inequívoca con el **color de acento** de la app y, por convención de iOS, variante **rellena (filled)** frente a contorno en los inactivos ([HIG – Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars)). **Nunca ocultar ni deshabilitar** pestañas cuya sección esté vacía o temporalmente sin datos: eso vuelve inestable la navegación; en su lugar se muestra un estado vacío dentro de la vista ([HIG – Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars)).
- **Teclado en pantalla:** en iOS la tab bar **no sube encima del teclado**; el teclado la cubre (o la barra se oculta mientras se escribe) para maximizar el espacio vertical del formulario ([HIG – Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars), [Apple Documentation – keyboardLayoutGuide](https://developer.apple.com/documentation/uikit/uiview/keyboardlayoutguide)).

### Traducción a web accesible y PWA (iOS y Android)
- **Semántica HTML:** en una MPA donde cada pestaña navega a una ruta, usar `<nav aria-label="Navegación principal">` con enlaces `<a href="...">` y **`aria-current="page"`** en la ruta activa ([MDN – `aria-current`](https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Attributes/aria-current)). No usar `role="tablist"` salvo que cambie paneles dentro de la misma página sin navegar.
- **Área segura (`safe-area-inset-bottom`) y `viewport-fit=cover`:**
  - Agregar `viewport-fit=cover` en `<meta name="viewport">` para habilitar el renderizado edge-to-edge detrás del *Home Indicator* de iOS y la barra de gestos de Android ([WebKit Blog – Designing Websites for iPhone X](https://webkit.org/blog/7929/designing-websites-for-iphone-x/), [MDN – Viewport meta tag](https://developer.mozilla.org/en-US/docs/Web/HTML/Viewport_meta_tag)). Sin `viewport-fit=cover`, `env(safe-area-inset-bottom)` vale `0px` en iOS Safari y PWA standalone.
  - Aplicar en la barra fija:
    ```css
    .tab-bar {
      position: fixed;
      inset-inline: 0;
      bottom: 0;
      padding-bottom: env(safe-area-inset-bottom, 0px);
    }
    ```
    Y reservar el mismo alto + `env(safe-area-inset-bottom)` en el `padding-bottom` del contenido principal para que el último ítem no quede tapado ([MDN – `env()`](https://developer.mozilla.org/en-US/docs/Web/CSS/env)).
- **PWA standalone en iOS vs. Android:**
  - En el Web App Manifest (`display: "standalone"`), Android Chrome aplica modo standalone y expone `safe-area-inset-*` en layouts edge-to-edge ([web.dev – Web App Manifest](https://web.dev/learn/pwa/web-app-manifest)).
  - En iOS, cuando se agrega a pantalla de inicio, conviene declarar `<meta name="apple-mobile-web-app-capable" content="yes">` y `<meta name="apple-mobile-web-app-status-bar-style" content="default">` (o `black-translucent` si se extiende el fondo bajo la barra de estado respetando `env(safe-area-inset-top)`) ([Apple Safari HTML Reference – Meta Tags](https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariHTMLRef/Articles/MetaTags.html)).
  - Para ajustes exclusivos de PWA instalada, usar `@media (display-mode: standalone)` ([MDN – `display-mode`](https://developer.mozilla.org/en-US/docs/Web/CSS/@media/display-mode)).
- **Comportamiento con teclado virtual:**
  - `interactive-widget` en `<meta name="viewport">` controla si el teclado achica el *layout viewport* (`resizes-content`), solo el *visual viewport* (`resizes-visual`, default en Chrome 108+ Android) o se superpone (`overlays-content`). Soporta Chrome Android 108+ y Firefox Android 132+, **pero iOS Safari / WebKit no lo soporta** ([MDN – Viewport meta tag](https://developer.mozilla.org/en-US/docs/Web/HTML/Viewport_meta_tag), [Chrome Developers – Viewport resize behavior](https://developer.chrome.com/blog/viewport-resize-behavior)).
  - Lo mismo ocurre con la **VirtualKeyboard API** (`navigator.virtualKeyboard.overlaysContent = true` + `env(keyboard-inset-height)`): solo Chromium, sin soporte en iOS Safari ([MDN – VirtualKeyboard API](https://developer.mozilla.org/en-US/docs/Web/API/VirtualKeyboard_API)).
  - **Implicancia práctica:** mantener el comportamiento por defecto (`resizes-visual`, sin forzar `resizes-content`) hace que en Chrome Android e iOS Safari la tab bar quede **debajo del teclado** —igual que en iOS nativo— en lugar de saltar encima del teclado robando ~60 px. Si en algún formulario se detecta teclado abierto vía `window.visualViewport` (`resize`), como refuerzo opcional se puede ocultar la tab bar mientras un `<input>`/`<textarea>` tenga foco.

---

## 2. Tarjetas, listas agrupadas, áreas táctiles y feedback al presionar

### Qué dicen las Apple HIG
- **Listas agrupadas (`inset grouped`):** iOS define tres estilos de listas: *plain*, *grouped* e *inset grouped*. En **inset grouped**, las filas se agrupan dentro de contenedores con **esquinas redondeadas** y **margen lateral** respecto a los bordes de la pantalla, separando secciones con claridad (como en *Configuración* de iOS) ([HIG – Lists and tables](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables)).
- **Cuidado en anchos compactos:** la HIG advierte que el margen lateral de *inset grouped* reduce el ancho disponible para el texto en pantallas angostas, pudiendo provocar saltos de línea o truncamiento; conviene etiquetas concisas y jerarquía clara ([HIG – Lists and tables](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables)).
- **Área táctil mínima:** **44 × 44 pt** para cualquier control interactivo (botones, enlaces, filas, tarjetas). Si el ícono visual es más chico, el área sensible (*hit region*) debe expandirse mediante padding o restricciones de layout hasta alcanzar los 44 × 44 pt ([HIG – Layout](https://developer.apple.com/design/human-interface-guidelines/layout), [HIG – Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility)).
- **Feedback visual al interactuar:** cada toque debe devolver una respuesta inmediata y sutil que confirme la recepción del gesto, sin depender únicamente del movimiento ni del color ([HIG – Motion](https://developer.apple.com/design/human-interface-guidelines/motion), [HIG – Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility)).

### Traducción a web accesible
- **Tarjetas de acceso y listas *inset grouped*:** usar `<section>` con encabezados semánticos (`<h2>`) y listas `<ul>`/`<li>` o grilla CSS (`display: grid`) con margen lateral (`padding-inline: 16px`), radios generosos y separadores internos sutiles usando los tokens de superficie y borde ya existentes en `tokens-papel.css`/`tema.css` (funciona directo en tema claro y oscuro).
- **Áreas táctiles (WCAG 2.2 + HIG):**
  - WCAG 2.2 **SC 2.5.8 Target Size (Minimum, Nivel AA)** exige al menos **24 × 24 CSS px** (o espaciado equivalente) ([W3C – Understanding SC 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)).
  - WCAG 2.2 **SC 2.5.5 Target Size (Enhanced, Nivel AAA)** exige **44 × 44 CSS px**, coincidiendo 1:1 con los 44 × 44 pt de Apple HIG ([W3C – Understanding SC 2.5.5](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html)).
  - **Regla para el panel:** fijar `min-height: 44px; min-width: 44px` en todos los botones, ítems de barra inferior, botones de cierre de sheets y filas clicables.
- **Feedback al presionar en táctil y teclado:**
  - Usar `touch-action: manipulation` en controles presionables para eliminar el retardo de doble-tap sin interferir con el scroll vertical ([MDN – `touch-action`](https://developer.mozilla.org/en-US/docs/Web/CSS/touch-action)).
  - Reemplazar el destello azul/gris por defecto (`-webkit-tap-highlight-color: transparent`) por un estado `:active` explícito y económico para la GPU (cambio sutil de fondo o `transform: scale(0.98)` solo si no está activo `prefers-reduced-motion`).
  - Mantener siempre un `:focus-visible` de alto contraste para navegación por teclado.

---

## 3. Sheets (hojas inferiores / bottom sheets)

### Qué dicen las Apple HIG
- **Propósito:** presentan una vista modal o semicontextual para tareas acotadas (formularios cortos, acciones secundarias, detalle progresivo) sin sacar a la persona del flujo principal ([HIG – Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets)).
- **Detents:** alturas de reposo predefinidas en las que se ancla la hoja ([HIG – Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets)):
  - **`medium`:** aproximadamente la mitad de la altura disponible; ideal para detalle progresivo y controles rápidos manteniendo visible parte del contexto detrás.
  - **`large`:** altura expandida (casi pantalla completa); obligatorio cuando el contenido requiere foco sostenido o mayor espacio.
  - Si soporta ambos detents, incluye un **grabber** (barra horizontal pequeña arriba) para arrastrar entre `medium` y `large`.
- **Cierre y protección de datos:** siempre ofrecer cierre predecible: gesto de deslizar hacia abajo (*swipe down*) **y** un control explícito visible («Cerrar», «Cancelar» o «×»). Si el formulario dentro de la hoja tiene cambios sin guardar, interceptar el cierre accidental con una confirmación ([HIG – Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets)).

### Traducción a web accesible
- **`<dialog>` con `.showModal()` vs. Popover API (`popover`):**
  - **`<dialog>` + `showModal()`** es **Baseline Widely Available** (Chrome 37+, Edge 79+, Safari 15.4+, Firefox 98+) ([MDN – `<dialog>`](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/dialog), [WHATWG HTML Standard – The `dialog` element](https://html.spec.whatwg.org/multipage/interactive-elements.html#the-dialog-element)).
    - Renderiza en el **top layer** (sin peleas de `z-index`), crea `::backdrop` nativo, **atrapa el foco** dentro del diálogo, **devuelve el foco** al disparador al cerrarse, soporta cierre con `Escape` y vuelve **`inert`** automáticamente al resto del documento (impide foco, clics y lectura por lectores de pantalla en el fondo sin gestionar `aria-hidden` manualmente) ([MDN – `<dialog>`](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/dialog)).
  - **Popover API (`popover="auto"`)** es **Baseline Newly Available** (Chrome/Edge 114+, Safari 17+, Firefox 125+) ([MDN – Popover API](https://developer.mozilla.org/en-US/docs/Web/API/Popover_API)). Es **no modal**: provee *light dismiss* (clic afuera cierra), pero **no vuelve `inert` al fondo ni atrapa el foco**.
  - **Recomendación:** usar **`<dialog>` + `showModal()`** para hojas inferiores con formularios, confirmaciones o detalle progresivo (cumple el patrón modal de [WAI-ARIA APG – Dialog (Modal)](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/), sin envolverlo en landmarks redundantes). Reservar `popover` solo para menús livianos o pickers no bloqueantes.
- **`inert` manual:** disponible globalmente (Baseline Widely Available: Chrome/Edge 102+, Safari 15.5+, Firefox 112+) si se necesitara inhabilitar subárboles fuera de un `<dialog>` ([MDN – `inert`](https://developer.mozilla.org/en-US/docs/Web/HTML/Global_attributes/inert)).
- **Detents, gestos y scroll en web:**
  - Implementar detents con `max-height` / `height` en `dvh` (ej. `50dvh` para *medium* y `92dvh` para *large*) respetando `env(safe-area-inset-bottom)` en el pie de la hoja.
  - Aplicar `overscroll-behavior: contain` en el cuerpo scrolleable de la hoja para evitar que el scroll se propague a la página de atrás o dispare *pull-to-refresh* ([MDN – `overscroll-behavior`](https://developer.mozilla.org/en-US/docs/Web/CSS/overscroll-behavior)).
  - El arrastre para cambiar de detent o cerrar se implementa con Pointer Events sobre el encabezado/grabber (trasladando solo `transform: translateY(...)` en GPU), manteniendo siempre un botón explícito de cierre y el evento `cancel` de `<dialog>` para frenar el cierre con `Escape` o gesto cuando hay datos sin guardar.

---

## 4. Large titles y barras de navegación al hacer scroll

### Qué dicen las Apple HIG
- **Estructura (sin tocar tipografía de marca):** los títulos grandes (*large titles*) se usan en pantallas raíz o de primer nivel para orientar rápido a la persona. Al comenzar a scrollear hacia abajo, el título grande **colapsa suavemente en un título compacto inline** dentro de la barra de navegación superior; al volver al tope del scroll, reaparece expandido ([HIG – Navigation bars](https://developer.apple.com/design/human-interface-guidelines/navigation-bars), [HIG – Typography](https://developer.apple.com/design/human-interface-guidelines/typography)).

### Traducción a web accesible
- **HTML semántico:** mantener un único `<h1>` real en el documento (el título grande visible al inicio); el título compacto de la barra sticky puede sincronizarse como texto visual (`aria-hidden="true"`) o animarse sin duplicar encabezados para lectores de pantalla.
- **Mecánica de colapso al scrollear:**
  - **Opción confiable universal (recomendada hoy):** barra superior con `position: sticky; top: 0` + **`IntersectionObserver`** observando un elemento centinela (o el propio `<h1>`) que alterna un `data-scrolled="true"` en la barra superior para mostrar el título compacto y el borde/material traslúcido ([MDN – Intersection Observer API](https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API)). Tiene costo casi nulo y funciona en todos los navegadores móviles.
  - **CSS Scroll-driven animations (`animation-timeline: scroll()`):** permite vincular el colapso directamente al scroll sin JS. Alcanzó **Baseline 2026** (Chrome/Edge 115+, Safari 26+, Firefox 159+), pero conviene aplicarlo solo como mejora progresiva envuelto en `@supports (animation-timeline: scroll())` para cubrir iOS < 26 y dispositivos Android más viejos ([MDN – `animation-timeline`](https://developer.mozilla.org/en-US/docs/Web/CSS/animation-timeline), [Can I use – `animation-timeline`](https://caniuse.com/mdn-css_properties_animation-timeline)).
- **Anclas y foco:** definir `scroll-padding-top` igual al alto de la barra sticky para que al navegar con teclado o saltar a un campo con error el elemento enfocado no quede oculto debajo de la barra.

---

## 5. Materiales y blur (`backdrop-filter`)

### Qué dicen las Apple HIG
- **Uso semántico:** los materiales traslúcidos con desenfoque (*blur*) se reservan para **capas de control** (navigation bars, tab bars, sheets, menús flotantes) que flotan sobre el contenido, aportando profundidad y contexto sin competir con la información principal ([HIG – Materials](https://developer.apple.com/design/human-interface-guidelines/materials)).
- **Legibilidad y límite visual:** el texto y los íconos sobre un material deben mantener contraste alto en tema claro y oscuro. **No apilar materiales traslúcidos uno encima de otro** (*avoid glass-on-glass*) porque genera ruido visual y degrada legibilidad ([HIG – Materials](https://developer.apple.com/design/human-interface-guidelines/materials)).

### Traducción a web, soporte y costo en Android de gama baja
- **Soporte de `backdrop-filter`:** **Baseline Widely Available** en todos los navegadores modernos (Chrome 76+, Edge 79+, Safari 9+ con `-webkit-backdrop-filter` y 18+ sin prefijo, Firefox 103+) ([MDN – `backdrop-filter`](https://developer.mozilla.org/en-US/docs/Web/CSS/backdrop-filter), [Can I use – `backdrop-filter`](https://caniuse.com/css-backdrop-filter)). Incluir siempre fallback semitransparente/opaco y `@supports (backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))`.
- **Costo en Android de gama baja:** cada capa con `backdrop-filter: blur()` obliga a la GPU a muestrear, filtrar y recomponer todos los píxeles que scrollean detrás en cada frame. En teléfonos Android de entrada esto provoca caída de FPS (*jank*) si:
  1. Se aplica sobre áreas grandes (ej. un overlay de pantalla completa o muchas tarjetas a la vez).
  2. Se apilan dos elementos con blur (ej. sheet con blur sobre backdrop con blur).
  3. Se anima el radio del `blur()` en vez de `opacity`/`transform`.
- **Estrategia pragmática para el panel:**
  - Limitar `backdrop-filter` exclusivamente a **superficies chicas y fijas** (la barra inferior y la barra superior sticky cuando está scrolleada), con radio moderado (`blur(8px)`–`blur(12px)`) y fondo translúcido de alta opacidad (~80–85% sobre el token de superficie) para garantizar contraste en claro y oscuro.
  - En tarjetas de la grilla y en el `::backdrop` de los `<dialog>`, usar **superficies sólidas o velo oscuro simple sin `blur()`** (mejor rendimiento y evita *glass-on-glass*).
- **Accesibilidad (`prefers-reduced-transparency`):** la media query `@media (prefers-reduced-transparency: reduce)` permite desactivar `backdrop-filter` y pasar a fondo opaco cuando la persona activó «Reducir transparencia» en el SO ([MDN – `prefers-reduced-transparency`](https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-transparency)). Tiene soporte en Chrome/Edge 118+, pero sigue limitado en Safari y detrás de flag en Firefox ([Can I use – `prefers-reduced-transparency`](https://caniuse.com/mdn-css_at-rules_media_prefers-reduced-transparency)); tratarla como **mejora progresiva** además de asegurar contraste suficiente por defecto.

---

## 6. Movimiento y View Transitions API en MPA

### Qué dicen las Apple HIG
- **Propósito:** las transiciones deben ayudar a orientarse espacialmente y confirmar acciones, nunca ser meramente decorativas ni ser el único medio para comunicar un estado ([HIG – Motion](https://developer.apple.com/design/human-interface-guidelines/motion)).
- **Reducir movimiento (*Reduce Motion*):** cuando está activado en Accesibilidad del SO, se deben **reemplazar desplazamientos, zooms y escalas por disolvencias suaves (*cross-fade*)** y eliminar efectos de paralaje o animaciones automáticas ([HIG – Motion](https://developer.apple.com/design/human-interface-guidelines/motion)).

### Traducción a web (Astro MPA)
- **`prefers-reduced-motion`:** **Baseline Widely Available** (Chrome 74+, Safari 10.1+ macOS/iOS, Firefox 63+, Edge 79+) ([MDN – `prefers-reduced-motion`](https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion), [Can I use – `prefers-reduced-motion`](https://caniuse.com/prefers-reduced-motion)). Cuando coincide `reduce`, reducir duraciones de transición a `0.01ms` o cambiar desplazamientos de sheets/pantallas por un fade rápido.
- **View Transitions API cross-document (MPA nativo):**
  - Permite animar navegaciones entre páginas HTML distintas del mismo origen **sin convertir Astro en SPA**, declarando en el CSS común de ambas páginas:
    ```css
    @view-transition {
      navigation: auto;
    }
    ```
    ([MDN – `@view-transition`](https://developer.mozilla.org/en-US/docs/Web/CSS/@view-transition), [Chrome Developers – Cross-document view transitions](https://developer.chrome.com/docs/web-platform/view-transitions/cross-document)).
  - **Soporte:** **Chrome/Edge 126+** (desktop y Android), **Safari 18.2+** (macOS e iOS), **Firefox** todavía parcial/detrás de flag (`dom.viewTransitions.enabled`) ([Can I use – `@view-transition`](https://caniuse.com/mdn-css_at-rules_view-transition)).
  - **Degradación progresiva:** los navegadores sin soporte ignoran la regla y hacen navegación MPA estándar sin errores. Al asignar `view-transition-name` fijo a la barra inferior/lateral se evita que parpadee entre rutas, y siempre envolver animaciones de desplazamiento en `@media (prefers-reduced-motion: no-preference)`.

---

## 7. Adaptación a pantallas grandes (sidebar estilo iPad)

### Qué dicen las Apple HIG
- **Size classes (`compact` vs. `regular`), no dispositivos:** la HIG pide adaptar el layout según el espacio horizontal disponible y no por modelo de dispositivo ([HIG – Layout](https://developer.apple.com/design/human-interface-guidelines/layout)).
- **Tab bar en compacto → Sidebar en regular:** las **sidebars** viven en el borde inicial (*leading edge*) cuando hay espacio horizontal amplio (como iPad en pantalla completa o desktop), permitiendo ver jerarquías y contenido lado a lado; cuando el ancho se vuelve compacto (iPhone o Split View angosto), la navegación colapsa a una **tab bar** inferior ([HIG – Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars), [HIG – Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars)). Desde iPadOS 18 además existe el patrón híbrido donde una barra compacta puede expandirse a sidebar, pero para una estructura plana de ≤ 4 accesos (como #569), la **sidebar lateral fija en ancho regular** evita duplicar barras.

### Traducción a web accesible
- **Un solo `<nav>` adaptativo (sin diseño desktop separado):**
  - En mobile (`< 768px` o `< 1024px`, a validar en prototipo): `PanelShell` renderiza el `<nav aria-label="Navegación principal">` como **tab bar fija abajo** (4 accesos, ícono arriba + etiqueta abajo).
  - En tablet/desktop (`>= breakpoint`): el **mismo `<nav>`** pasa a **sidebar fija en el borde izquierdo** (`grid-template-columns: 240px 1fr`, ícono a la izquierda + etiqueta a la derecha), con la misma grilla de Tarjetas de acceso expandiendo columnas con CSS Grid (`repeat(auto-fill, minmax(...))`) y los `<dialog>` de hojas inferiores pudiendo presentarse centrados o como panel lateral/modal acotado en ancho (`max-width: 480px–560px`).

---

## 8. Matriz resumen para decisiones de #569

| Patrón | Regla clave HIG | Traducción web recomendada | Soporte / Riesgo principal |
|---|---|---|---|
| **Tab bar** | 3–5 ítems (máx. 4 en #569), 49 pt, ícono + etiqueta, estado activo claro, nunca ocultar ítems; el teclado la tapa | `<nav>` + `<a aria-current="page">`, `viewport-fit=cover` + `env(safe-area-inset-bottom)`, mantener `resizes-visual` | iOS Safari no soporta `interactive-widget` ni VirtualKeyboard API; no forzar barra encima del teclado |
| **Tarjetas y listas agrupadas** | Estilo *inset grouped*, toque mínimo 44 × 44 pt, feedback inmediato | Grid/listas con tokens actuales, `min-h-[44px] min-w-[44px]` (WCAG 2.5.5 AAA / 2.5.8 AA), `touch-action: manipulation`, `:active` + `:focus-visible` | En pantallas angostas (< 360 px) el margen lateral recorta texto: mantener títulos cortos |
| **Sheets (hojas inferiores)** | Detents `medium` (~50%) y `large` (~90%+), grabber + botón cerrar + confirmación si hay cambios | `<dialog>` + `showModal()` (top layer, foco e `inert` nativos), `overscroll-behavior: contain`, Pointer Events en header/grabber | `<dialog>` e `inert` son Baseline Widely Available; usar `popover` solo para menús no modales |
| **Large titles** | Título grande en vistas raíz que colapsa a barra compacta al scrollear | Un solo `<h1>` + barra `sticky` con `IntersectionObserver` (+ `scroll-padding-top`); `animation-timeline: scroll()` solo con `@supports` | `animation-timeline` es reciente en Safari (26+) y Firefox (159+); `IntersectionObserver` es universal |
| **Materiales / Blur** | Solo capas de control, nunca *glass-on-glass*, alto contraste | `backdrop-filter: blur(8–12px)` solo en barras fijas + `@supports` + fallback ~85% opaco + `@media (prefers-reduced-transparency: reduce)` | Costoso en GPU en Android gama baja si se abusa; no usar en tarjetas ni `::backdrop` |
| **Movimiento / MPA** | Con propósito; *Reduce Motion* → cross-fade sin desplazamiento | `@view-transition { navigation: auto; }` + `@media (prefers-reduced-motion: reduce)` | Cross-document View Transitions: Chrome 126+, Safari 18.2+, Firefox parcial (degradación segura) |
| **Pantallas grandes** | Size class `regular` → sidebar en borde inicial | Mismo `<nav>` pasa de barra inferior fija a sidebar izquierda en CSS Grid; sheets con `max-width` | Sin diseño desktop aparte ni duplicación de rutas |
