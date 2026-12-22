---
name: voz-ar-ux-movil
description: "Voz argentina (voseo rioplatense de mostrador, sin jerga técnica) y criterios de UX móvil 360px para landing, formularios, modales, panel y POS de ModoOps."
---

# Voz argentina y UX móvil (ModoOps)

Guía local para copy de producto y experiencia móvil en `sistema-inventario2` (landing pública, alta, panel y `/venta`). Reemplaza las guías genéricas de redacción en inglés por reglas concretas para comercios de barrio argentinos.

## 1. Voz argentina (voseo rioplatense)

- **Voseo consistente siempre:** `probá`, `cobrá`, `cargá`, `elegí`, `empezá`, `revisá`, `dejanos`, `tenés`, `podés`, `querés`. Nunca mezclar `tú`/`usted` ni escribir `dejános` con tilde incorrecta.
- **Vocabulario de mostrador real:** hablar como en un kiosco, almacén, despensa, verdulería, librería o ferretería (`caja`, `fiado`, `mostrador`, `celu`, `código de barras`, `vencimientos`, `factura ARCA`, `Mercado Pago`, `stock`).
- **Cero jerga técnica ni anglicismos SaaS en UI pública:** evitar `multi-tenant`, `FEFO`, `outbox`, `sync`, `endpoint`, `payload`, `onboarding`, `dashboard` (usar `panel`), `workflow`, `stack`, `PWA`, `latencia`, `trial` (usar `prueba gratis`), `login`/`logout` (usar `Ingresar`/`Salir`), `SaaS`, `KPI`, `modal`, `toast`, nombres internos de tablas o rutas `/api/*`. En CTAs evitar `Dar de alta` burocrático; preferir `Empezar gratis` o `Crear tu cuenta`.
- **Formato regional `es-AR`:** moneda con punto de miles y coma decimal (`$ 1.250` o `$ 1.250,50`, sin `ARS` repetitivo en tarjetas angostas) y fechas `DD/MM/YYYY` o `DD/MM` (nunca `MM/DD/YYYY` ni ISO crudo).
- **Economía de texto:** titulares de hasta 8 palabras, bajadas de 1–2 frases, botones con verbo concreto (`Probar 30 días gratis`, `Ver planes`, `Escribir por WhatsApp`). Cero muros de texto ni promesas infladas.
- **Errores y estados vacíos accionables:** explicar qué pasó en una frase llana y mostrar el siguiente paso concreto (botón o enlace claro).

## 2. UX móvil (`360×800` primero, una mano en mostrador)

- **Cero overflow horizontal:** `scrollWidth <= innerWidth` en `360px` y `1280px`, claro y oscuro.
- **Áreas táctiles `>= 44×44px`:** botones, enlaces interactivos, chips, botones de cierre `×` y `<label>` de checkboxes. Dejar al menos `8px` de separación entre controles adyacentes.
- **Presupuesto de densidad en landing móvil:** evitar espacios muertos y grillas largas de tarjetas repetitivas (objetivo: `5` bloques claros, `<= 7` tarjetas totales y un único CTA principal visible en el primer pantallazo sin quedar tapado por widgets flotantes).
- **Widgets, modales y hojas móviles:**
  - Botones flotantes acotados (`<= 3.25rem` en móvil); paneles o diálogos como hoja inferior (`100dvh` + `env(safe-area-inset-bottom)` y `safe-area-inset-*` en barras fijas).
  - Preferir `<dialog>` nativo con `.showModal()` (o `role="dialog"` + `aria-modal="true"` + `aria-labelledby`), cierre con `Escape` y click afuera, foco atrapado y devuelto al disparador al cerrar, y `overscroll-behavior: contain`.
- **Formularios móviles sin fricción:**
  - `font-size >= 16px` en `<input>`, `<textarea>` y `<select>` para evitar auto-zoom en iOS.
  - `type="tel"` / `inputmode="numeric"` para teléfono, CUIT o código de barras (nunca `type="number"` para no perder ceros a la izquierda); `autocomplete` acorde (`name`, `organization`, `tel`, `email`).
  - `<label>` visible y asociado (no depender solo de `placeholder`), `aria-invalid="true"` + `aria-describedby` en errores pegados al campo (con `novalidate` cuando se usa validación propia).
  - Estado de envío visible (`disabled` + texto de progreso) para evitar doble envío en redes lentas.
- **Semántica, foco y superficies:**
  - Un solo `<h1>` por vista, jerarquía secuencial (`h1` → `h2` → `h3`) y landmarks `<header>`, `<nav>`, `<main>`, `<footer>`.
  - `:focus-visible` con anillo visible (`>= 3:1`), nunca `outline: none` sin reemplazo; botones de solo ícono (`TemaToggle`, menú móvil, `×`) con `aria-label` y estado (`aria-expanded` / `aria-pressed`).
  - Radios concéntricos (`radioExterior = radioInterior + padding`), alineación óptica en íconos y contraste AA (`>= 4.5:1` texto normal, `>= 3:1` texto grande/bordes) siempre con tokens semánticos del tema.
- **Números y tablas:** aplicar `.tnum` (`tabular-nums`) a precios, cantidades, totales y fechas. En `360px`, apilar o habilitar scroll horizontal con señal visual clara; nunca truncar montos.
- **Interacción y motion (ADR-0037):** encapsular `:hover` en `@media (hover: hover) and (pointer: fine)` para evitar estados pegados en táctil; animar solo `transform`/`opacity` en `< 300ms` respetando `prefers-reduced-motion`.

## 3. Cierre rápido antes de abrir PR

1. Recorrer la vista en `360px` y `1280px` (claro y oscuro) verificando lectura rápida, contraste AA y cero solapamientos (reflejarlo en specs Playwright como `tests/e2e/landing.spec.ts` cuando aplique).
2. Leer en voz alta los textos nuevos: si suena a manual de software o a traducción del inglés, reescribirlo en criollo claro.
3. Correr `npm run check:ui`, `npm run check:contrast`, `npm run review:gate` (`Verdict: Approve`) y `npm run verify`.
