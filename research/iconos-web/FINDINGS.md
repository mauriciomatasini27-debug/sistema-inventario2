# Investigación: Set de íconos web parecido a SF Symbols (#571)

- **Ticket:** `#571` (parte del mapa `#569` — rediseño mobile-first del panel con barra inferior + Tarjetas de acceso estilo iOS)
- **Stack objetivo:** Astro 7 (`^7.4.13`) + React 19 (`^19.3.1`) + Tailwind CSS 4 (`^4.3.3`). Hoy `package.json` **no tiene ninguna librería de íconos instalada**, así que la elección es limpia (sin costo de migración de dependencias).
- **Restricciones del mapa `#569`:** estética iOS por forma y comportamiento (sin tocar `tokens-papel.css` ni `tema.css`), soporte tema claro y oscuro, barra inferior de hasta 4 accesos (donde iOS usa variante rellena para el tab activo) y Tarjetas de acceso presionables en el inicio.

---

## 1. Por qué NO se puede usar SF Symbols en web (fuente primaria de Apple)

Apple no publica SF Symbols bajo una licencia open source ni permite distribuirlos en aplicaciones web multiplataforma. La restricción está fijada en el **Xcode and Apple SDKs Agreement** (sección *System-Provided Images*, comúnmente Sección 2.10/2.13 según revisión del acuerdo), disponible en el portal legal de Apple ([Apple Software License Agreements](https://www.apple.com/legal/sla/) y [Xcode and Apple SDKs Agreement](https://www.apple.com/legal/sla/docs/xcode.pdf)):

> *"The system-provided images and symbols owned by Apple and documented as such in Apple's Human Interface Guidelines for iOS, watchOS, iPadOS, tvOS, macOS, or visionOS (“System-Provided Images”) are licensed to You **solely for the purpose of developing Applications for Apple-branded products** that run on the system for which the image was provided."*

Además, las mismas condiciones y los documentos de diseño oficiales de Apple establecen:
1. **Exclusividad de plataforma Apple:** solo se pueden usar en aplicaciones desarrolladas para productos marca Apple (iOS, iPadOS, macOS, watchOS, tvOS, visionOS). Servirlos en una web app comercial que corre en Android, Windows o navegadores genéricos excede el alcance de la licencia ([SF Symbols — Apple Developer](https://developer.apple.com/sf-symbols/)).
2. **Restricción en recursos de diseño:** el kit de diseño descargable de [Apple Design Resources](https://developer.apple.com/design/resources/) se licencia únicamente para crear *mockups* y prototipos orientados a apps de plataformas Apple.
3. **Prohibición de marca/logo:** Apple prohíbe incorporar SF Symbols —o símbolos confusamente similares— en íconos de app, logos o usos marcarios ([Human Interface Guidelines — SF Symbols](https://developer.apple.com/design/human-interface-guidelines/sf-symbols)).

### Qué rasgos de SF Symbols buscamos replicar en el set web
Según las [Human Interface Guidelines — SF Symbols](https://developer.apple.com/design/human-interface-guidelines/sf-symbols) y [Tab Bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars):
- **Geometría:** trazos limpios con terminaciones y esquinas suavemente redondeadas, centrados ópticamente.
- **Pesos:** SF Symbols ofrece 9 pesos (de *ultralight* a *black*) para emparejar el grosor visual del ícono con la tipografía adyacente.
- **Variante rellena (`.fill`):** Apple recomienda explícitamente usar variantes rellenas (*filled*) en la barra inferior (*tab bar*) para reforzar el estado activo y la legibilidad.

---

## 2. Comparación de candidatos web

Se evaluaron 6 librerías open source maduras y activas: **Phosphor Icons**, **Tabler Icons**, **Lucide**, **Heroicons**, **Iconoir** y **Fluent UI System Icons**.

### Tabla comparativa general

| Criterio | **Phosphor Icons** | **Tabler Icons** | **Lucide** | **Heroicons** | **Iconoir** | **Fluent UI System Icons** |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Licencia (fuente primaria)** | **MIT** ([LICENSE](https://github.com/phosphor-icons/core/blob/main/LICENSE)) | **MIT** ([LICENSE](https://github.com/tabler/tabler-icons/blob/main/LICENSE)) | **ISC** ([LICENSE](https://github.com/lucide-icons/lucide/blob/main/LICENSE)) | **MIT** ([LICENSE](https://github.com/tailwindlabs/heroicons/blob/master/LICENSE)) | **MIT** ([LICENSE](https://github.com/iconoir-icons/iconoir/blob/main/LICENSE)) | **MIT** ([LICENSE](https://github.com/microsoft/fluentui-system-icons/blob/main/LICENSE)) |
| **Uso comercial web** | Sí, sin restricciones | Sí, sin restricciones | Sí, sin restricciones | Sí, sin restricciones | Sí, sin restricciones | Sí, sin restricciones |
| **Cantidad de íconos base** | **1.512** (9.072 SVGs totales) ([phosphoricons.com](https://phosphoricons.com/)) | **>5.200** outline / **>1.000** filled ([tabler.io/icons](https://tabler.io/icons)) | **~2.160+** ([lucide.dev](https://lucide.dev/icons/)) | **~300+** (~900+ con tamaños) ([heroicons.com](https://heroicons.com/)) | **1.383** regular / **288** solid ([iconoir.com](https://iconoir.com/)) | **Miles** en múltiples tamaños ([repo](https://github.com/microsoft/fluentui-system-icons)) |
| **Grilla y trazo** | Grilla `256×256` (diseñado para leer desde `16px`), extremos/esquinas redondeadas ([core](https://github.com/phosphor-icons/core)) | Grilla `24×24`, `stroke=2` (ajustable, ej. `1.5`), `linecap`/`linejoin="round"` ([docs](https://tabler.io/docs/icons/react)) | Grilla `24×24`, `stroke=2` (ajustable), `linecap`/`linejoin="round"` ([lucide.dev](https://lucide.dev/guide/basics/stroke-width)) | Grilla `24×24`, `stroke=1.5` (fijo en SVG), `linecap`/`linejoin="round"` ([heroicons](https://github.com/tailwindlabs/heroicons)) | Grilla `24×24`, `stroke=1.5` (ajustable), trazo redondeado ([iconoir](https://github.com/iconoir-icons/iconoir)) | Grilla `16/20/24/28/32/48px`, trazo suave y esquinas muy redondeadas ([repo](https://github.com/microsoft/fluentui-system-icons)) |
| **Pesos ópticos** | **6 pesos** (`thin`, `light`, `regular`, `bold`, `fill`, `duotone`) | Trazo ajustable (`stroke={1.5}`), sin pesos dibujados aparte | Trazo ajustable (`strokeWidth`), sin pesos dibujados aparte | 1 peso outline + 3 tamaños solid (`24`, `20`, `16`) | Trazo ajustable (`strokeWidth`) | Regular, Filled (y Light/Color en algunos) |
| **Parecido visual a SF Symbols** | **Muy alto:** proporciones armónicas, esquinas suaves y 6 pesos reales (lo más cercano al sistema de pesos de SF) | **Alto:** limpio y redondeado; bajando `stroke={1.75}` o `1.5` queda muy sobrio, aunque más "técnico/dashboard" que iOS | **Medio-alto:** limpio y redondeado, pero estética más minimalista/Feather que iOS y sin relleno | **Alto** (outline `1.5px` + solid muy elegante), pero catálogo chico | **Medio-alto:** trazo fino `1.5px` muy limpio, pero estética algo más geométrica/editorial | **Muy alto en suavidad** (esquinas orgánicas), pero lenguaje visual reconociblemente "Windows 11 / Microsoft" |
| **Variante rellena (estado activo)** | **100% de los íconos** (`weight="fill"`), cero *layout shift* (mismo `viewBox`) | **Parcial (~20%)**: >1.000 íconos tienen `Icon*Filled`; hay que verificar caso a caso | **No tiene** variantes rellenas dedicadas (pasar `fill="currentColor"` arruina íconos con trazos internos) | **100% de los íconos** (`/24/outline` + `/24/solid`) | **Parcial (~21%)**: solo 288 tienen versión solid | **Casi 100%** (`*Regular` + `*Filled` + util `bundleIcon`) |
| **Paquete React / Astro** | `@phosphor-icons/react` ([npm](https://www.npmjs.com/package/@phosphor-icons/react)) + `astro-icon` (`@iconify-json/ph`) | `@tabler/icons-react` ([npm](https://www.npmjs.com/package/@tabler/icons-react)) + `@tabler/icons-astro` ([docs](https://tabler.io/docs/icons/astro)) | `lucide-react` ([npm](https://www.npmjs.com/package/lucide-react)) + `astro-icon` (`@iconify-json/lucide`) | `@heroicons/react` ([npm](https://www.npmjs.com/package/@heroicons/react)) + `astro-icon` (`@iconify-json/heroicons`) | `iconoir-react` ([npm](https://www.npmjs.com/package/iconoir-react)) + `astro-icon` (`@iconify-json/iconoir`) | `@fluentui/react-icons` ([npm](https://www.npmjs.com/package/@fluentui/react-icons)) + `astro-icon` (`@iconify-json/fluent`) |
| **Deps de runtime** | **0** | **0** | **0** | **0** | **0** | **`@griffel/react` + `tslib`** (motor CSS-in-JS de Fluent v9) |
| **React 19** | Compatible (usar `/dist/ssr` en SSR/RSC sin `IconContext`) ([repo](https://github.com/phosphor-icons/react)) | Compatible ([npm](https://www.npmjs.com/package/@tabler/icons-react)) | Compatible ([repo](https://github.com/lucide-icons/lucide)) | Compatible ([repo](https://github.com/tailwindlabs/heroicons)) | Compatible ([npm](https://www.npmjs.com/package/iconoir-react)) | Compatible (`>=16.8 <20`) ([repo](https://github.com/microsoft/fluentui-system-icons)) |
| **Tree-shaking y peso por ícono** | Tree-shakeable por ícono, **pero** cada componente React incluye los **6 pesos** (~4–5 KB raw / ~1–1,5 KB gzip por ícono + ~2 KB base). En `.astro` vía `astro-icon`: **0 B JS** (solo 1 peso inline) | Tree-shakeable por ícono; outline y filled son componentes separados (~0,5–1 KB raw por ícono). En `.astro` vía `@tabler/icons-astro`: **0 B JS** | Tree-shakeable (`sideEffects: false`), ~0,5–1 KB raw por ícono ([lucide.dev](https://lucide.dev/guide/packages/lucide-react)) | Tree-shakeable por subruta (`/24/outline`, `/24/solid`), ~0,5–1 KB raw por ícono | Tree-shakeable, ~0,5–1 KB raw por ícono | Tree-shakeable por ícono (~0,5–1 KB), pero arrastra overhead inicial de `@griffel/react` |
| **Accesibilidad por defecto** | Pasa atributos SVG (`aria-hidden="true"` manual) y prop `alt` que inyecta `<title>` ([repo](https://github.com/phosphor-icons/react)) | Pasa atributos SVG (`aria-hidden="true"` manual en React/Astro) | Incluye **`aria-hidden="true"` por defecto** ([lucide.dev](https://lucide.dev/guide/basics/accessibility)) | Incluye **`aria-hidden="true"` por defecto** ([heroicons](https://github.com/tailwindlabs/heroicons)) | Pasa atributos SVG (`aria-hidden="true"` manual); `IconoirProvider` para defaults | Incluye **`aria-hidden="true"` por defecto**; prop `title` activa `role="img"` ([repo](https://github.com/microsoft/fluentui-system-icons)) |

### Notas técnicas clave para Astro 7 + React 19 + Tailwind 4
1. **Barrel imports en `astro dev` (Vite):** tanto `@phosphor-icons/react` como `lucide-react` y `@tabler/icons-react` exportan miles de archivos desde su entrada raíz. En desarrollo con Vite/Astro, importar desde el *barrel* raíz puede ralentizar el arranque/HMR. En todos los casos conviene centralizar los íconos usados en un archivo wrapper propio (ej. `src/components/ui/Icono.tsx`) o usar imports directos por archivo (en Phosphor: `@phosphor-icons/react/dist/ssr/House` o `@phosphor-icons/react/dist/csr/House`, documentado en [phosphor-icons/react README](https://github.com/phosphor-icons/react)).
2. **Islas React vs. componentes `.astro`:** si los íconos viven en componentes `.astro` estáticos (sin interactividad cliente), usar `astro-icon` con `@iconify-json/ph` (o `@tabler/icons-astro`) genera SVG inline en tiempo de build con **0 bytes de JavaScript al navegador**. En islas React interactivas (barra inferior, modales, filtros), se usa el paquete React correspondiente.
3. **Tema claro y oscuro:** todos los sets usan `currentColor` por defecto, por lo que heredan automáticamente las variables de color de `tokens-papel.css` y `tema.css` sin configuración extra.
4. **Accesibilidad (regla pareja para cualquier set):** cuando el ícono acompaña a una etiqueta visible (Tarjetas de acceso, ítems de barra inferior con texto), debe llevar `aria-hidden="true"`. Cuando un botón contiene solo ícono (ej. buscar o cerrar hoja inferior), el `<button>` debe llevar `aria-label`. Un wrapper propio `<Icono>` puede fijar `aria-hidden="true"` por defecto si no recibe `alt`/`aria-label`, igualando el buen default de Lucide/Heroicons en cualquier librería.

---

## 3. Cobertura de los 18 conceptos del panel

Referencia verificada contra los catálogos oficiales de cada set ([Phosphor](https://phosphoricons.com/), [Tabler](https://tabler.io/icons), [Lucide](https://lucide.dev/icons/), [Heroicons](https://heroicons.com/), [Iconoir](https://iconoir.com/), [Fluent](https://github.com/microsoft/fluentui-system-icons)).

> **Leyenda de variante rellena:** `(F)` = tiene variante rellena oficial dedicada; `(solo outline)` = sin variante rellena oficial.

| # | Concepto del panel | **Phosphor** (100% con `fill`) | **Tabler** (outline + `Filled` parcial) | **Lucide** (solo outline) | **Heroicons** (100% `outline` + `solid`) | **Iconoir** (`solid` parcial) | **Fluent** (`Regular` + `Filled`) |
| :- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | **Inicio** | `House` `(F)` | `home` `(F)` | `house` `(solo outline)` | `home` `(F)` | `home` `(F)` | `Home24` `(F)` |
| 2 | **Vender / Venta** | `Storefront` / `ShoppingCart` `(F)` | `shopping-cart` `(F)` / `building-store` | `store` / `shopping-cart` `(solo outline)` | `building-storefront` / `shopping-cart` `(F)` | `shop` / `cart` `(solo outline)` | `Cart24` / `ShoppingBag24` `(F)` |
| 3 | **Productos / Stock** | `Package` `(F)` | `package` `(solo outline)` / `box` | `package` `(solo outline)` | `cube` / `archive-box` `(F)` | `box-iso` `(solo outline)` | `Box24` `(F)` |
| 4 | **Caja** | `CashRegister` `(F)` | `cash-register` `(solo outline)` / `cash` | `wallet` / `banknote` `(solo outline)` | `banknotes` `(F)` _(sin caja registradora)_ | `wallet` `(F)` _(sin caja registradora)_ | `Money24` / `Wallet24` `(F)` _(sin caja registradora)_ |
| 5 | **Fiado** | `HandCoins` / `Notebook` `(F)` | `coin` / `address-book` / `wallet` | `hand-coins` / `book-open` `(solo outline)` | `credit-card` / `book-open` `(F)` _(aproximado)_ | `hand-cash` / `book` `(solo outline)` | `MoneyHand24` / `BookCoins24` `(F)` |
| 6 | **Precios** | `Tag` `(F)` | `tag` `(F)` | `tag` `(solo outline)` | `tag` `(F)` | `label` / `price-tag` `(solo outline)` | `Tag24` `(F)` |
| 7 | **Proveedores** | `Truck` `(F)` | `truck` / `truck-delivery` `(solo outline)` | `truck` `(solo outline)` | `truck` `(F)` | `delivery-truck` `(solo outline)` | `VehicleTruck24` `(F)` |
| 8 | **Consumos / Servicios** | `Lightning` / `Plug` `(F)` | `bolt` `(F)` / `plug` | `zap` / `plug` `(solo outline)` | `bolt` `(F)` | `flash` `(F)` | `Flash24` `(F)` |
| 9 | **Reportes** | `ChartBar` `(F)` | `chart-bar` / `report-analytics` | `chart-bar` `(solo outline)` | `chart-bar` `(F)` | `stats-report` `(solo outline)` | `DataBarVertical24` `(F)` |
| 10 | **Alertas** | `Bell` / `WarningCircle` `(F)` | `bell` `(F)` / `alert-circle` `(F)` | `bell` / `triangle-alert` `(solo outline)` | `bell` / `exclamation-triangle` `(F)` | `bell` `(F)` | `Alert24` `(F)` |
| 11 | **Bot / Mensajes** | `Robot` / `ChatCircle` `(F)` | `robot` / `message-circle` `(F)` | `bot` / `message-circle` `(solo outline)` | `chat-bubble-left-right` `(F)` _(sin robot)_ | `chat-bubble` `(F)` _(sin robot dedicado)_ | `Bot24` / `Chat24` `(F)` |
| 12 | **Ajustes** | `Gear` `(F)` | `settings` `(F)` | `settings` `(solo outline)` | `cog-6-tooth` `(F)` | `settings` `(solo outline)` | `Settings24` `(F)` |
| 13 | **Usuarios** | `Users` `(F)` | `users` `(solo outline)` / `user` `(F)` | `users` `(solo outline)` | `users` `(F)` | `group` `(solo outline)` | `People24` `(F)` |
| 14 | **Facturación** | `Receipt` `(F)` | `receipt` `(F)` / `file-invoice` | `receipt` / `file-text` `(solo outline)` | `receipt-percent` / `document-text` `(F)` | `page` / `journal` _(sin ticket/factura claro)_ | `Receipt24` `(F)` |
| 15 | **Devoluciones** | `ArrowUUpLeft` / `ArrowsCounterClockwise` `(F)` | `arrow-back-up` / `receipt-refund` | `undo-2` / `rotate-ccw` `(solo outline)` | `arrow-uturn-left` / `receipt-refund` `(F)` | `undo` / `refresh` `(solo outline)` | `ArrowUndo24` `(F)` |
| 16 | **Buscar** | `MagnifyingGlass` `(F)` | `search` `(solo outline)` | `search` `(solo outline)` | `magnifying-glass` `(F)` | `search` `(solo outline)` | `Search24` `(F)` |
| 17 | **Cuenta / Perfil** | `UserCircle` `(F)` | `user-circle` `(F)` | `circle-user` `(solo outline)` | `user-circle` `(F)` | `profile-circle` `(solo outline)` | `PersonCircle24` `(F)` |
| 18 | **Importar** | `UploadSimple` / `FileArrowUp` `(F)` | `upload` / `file-import` | `upload` / `file-up` `(solo outline)` | `arrow-up-tray` `(F)` | `upload` `(solo outline)` | `ArrowUpload24` `(F)` |

**Resumen de cobertura (18 conceptos):**
- **Phosphor:** **18/18 exactos**, y **18/18 con variante `fill` garantizada** (incluye `CashRegister`, `HandCoins` y `Robot`).
- **Tabler:** **18/18 exactos** en outline (incluye `cash-register`, `receipt-refund`, `file-import`, `robot`), pero variante `Filled` parcial (cubierta para barra inferior típica como `home`, `shopping-cart`, `bell`, `settings`, `user-circle`, `receipt`, `tag`, pero no para todos los de dominio como `package` o `cash-register`).
- **Lucide:** **17–18/18** en outline (usa `wallet`/`banknote` para caja; tiene `hand-coins` y `bot`), pero **0/18 con variante rellena nativa**.
- **Fluent:** **17–18/18** con `Regular` + `Filled` (sin caja registradora específica; usa `Money24`/`Wallet24`), pero con costo de `@griffel/react` y estética Windows.
- **Heroicons:** **15/18 exactos** (le faltan `cash-register`, `robot` y un símbolo propio para `fiado`), aunque todos tienen `outline` + `solid`.
- **Iconoir:** **15–16/18** (le faltan `cash-register`, `robot` y `receipt` claro) y solo ~21% tiene versión `solid`.

---

## 4. Recomendación

### Elección recomendada: **Phosphor Icons**

Para el rediseño estilo iOS del mapa `#569`, **Phosphor Icons** es la mejor opción integral:

1. **Lo más parecido a SF Symbols en la web bajo licencia MIT:** comparte la lógica de **múltiples pesos reales** (`thin`, `light`, `regular`, `bold`, `fill`, `duotone`) y terminaciones suavemente redondeadas. Permite usar `weight="regular"` (o `light` en títulos grandes) en reposo y `weight="fill"` en el ítem activo de la barra inferior —idéntico al patrón de *Tab Bar* de Apple HIG— sin ningún salto de layout (`viewBox="0 0 256 256"` uniforme).
2. **100% de cobertura en nuestros 18 conceptos y 100% con variante `fill`:** cubre incluso los conceptos más específicos del comercio argentino (`CashRegister` para Caja, `HandCoins` para Fiado, `Robot` para Bot, `Receipt` para Facturación, `Truck` para Proveedores, `Storefront` para Venta) sin tener que mezclar sets ni improvisar rellenos.
3. **Cero dependencias de runtime y compatible con Astro 7 + React 19 + Tailwind 4:** a diferencia de `@fluentui/react-icons` (que arrastra `@griffel/react`), `@phosphor-icons/react` no suma motor CSS-in-JS y hereda `currentColor` de `tokens-papel.css` en modo claro y oscuro.

### Cómo mitigar su único contra (peso por ícono en React)
Cada componente de `@phosphor-icons/react` empaqueta los 6 pesos (~4–5 KB sin comprimir / ~1–1,5 KB gzip por ícono). Para un panel de ~18–20 íconos en islas React, el costo total es de ~20–25 KB gzip, muy razonable, pero se puede optimizar todavía más con dos reglas simples:
- **En componentes `.astro` estáticos:** usar `astro-icon` + `@iconify-json/ph` (0 bytes de JS al cliente; solo inyecta el SVG del peso usado, ej. `ph:cash-register` o `ph:house-fill`).
- **En islas React:** crear un wrapper `src/components/ui/Icono.tsx` con imports directos (`@phosphor-icons/react/dist/ssr/<Nombre>` o `/dist/csr/<Nombre>`) para evitar que Vite procese el *barrel* completo en `astro dev`, y fijar `aria-hidden="true"` por defecto cuando no haya `alt`.

### Alternativa B (si en el prototipo el presupuesto de JS en Android gama baja exige mínimo absoluto)
**Tabler Icons** (`@tabler/icons-react` + `@tabler/icons-astro`, licencia MIT):
- Cada ícono pesa ~0,5–1 KB raw porque outline y filled son componentes separados, y cubre 18/18 conceptos en outline (con `stroke={1.75}` o `1.5` se acerca bastante a la ligereza de SF Symbols).
- **Trade-off:** la variante `Filled` no existe para el 100% del catálogo (aunque sí existe para los 4 candidatos naturales de la barra inferior: `home`, `shopping-cart`, `bell`, `user-circle`, `settings`, `receipt`). Si los íconos de las Tarjetas de acceso nunca necesitan alternar a `fill`, Tabler es un plan B muy sólido.

### Por qué descartar el resto
- **Lucide:** excelente librería general, pero **sin variante rellena nativa** (incompatible con el patrón de tab activo de iOS sin hackear `fill` y romper trazos internos).
- **Heroicons:** muy linda estética outline/solid, pero catálogo demasiado chico (~300 íconos; faltan conceptos clave de comercio como caja registradora, bot y fiado).
- **Iconoir:** cobertura incompleta de variantes solid (~21%) y algunos conceptos comerciales ausentes.
- **Fluent UI System Icons:** buena cobertura y relleno, pero depende de `@griffel/react` (CSS-in-JS innecesario en Astro + Tailwind 4) y su estética remite a Windows 11 más que a iOS.
