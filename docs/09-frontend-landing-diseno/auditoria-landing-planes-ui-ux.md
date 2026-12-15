---
id: MOD-09-AUDITORIA-LANDING-PLANES
tipo: historico
estado: hecho
modulos: [landing, planes, onboarding, billing]
depende_de: []
reemplaza: []
resumen: |
  Auditoría UI/UX de la landing page respecto a planes de pago, botones, CTAs y funcionalidades prometidas
  frente a la implementación real en frontend y backend.
---

# Auditoría UI/UX de Landing Page: Planes de Pago, Botones y Funcionalidades

> Investigación sobre fuentes primarias del repositorio (`/home/mauri2791/sistema-inventario2`). Cada afirmación cita archivo y líneas exactas del código fuente inspeccionado.

---

## 1. Resumen ejecutivo

La landing page (`src/pages/index.astro`, `src/data/business.ts`, `src/components/sections/*`, `src/components/ui/SiteHeader.astro`, `src/components/ui/ChatLanding.astro`) presenta una propuesta comercial estructurada en tres planes (**Básico**, **Plus**, **Pro**) con prueba gratuita de 14 días, checklist interactivo de diagnóstico, chat de ayuda con Modo y formularios de contacto/consulta.

Al contrastar cada botón, flujo y promesa comercial contra la implementación real en backend y panel (`src/pages/alta.astro`, `src/pages/api/onboarding/alta.ts`, `src/modules/planes/*`, `src/lib/repos/planes.ts`, `src/pages/panel/_secciones/AjustesPlan.astro`, `src/pages/api/plan/*`, `src/pages/api/landing-chat.ts`), se detectan **discrepancias críticas** que rompen el flujo de alta, contradicen los cupos y precios prometidos en los planes, o dejan elementos interactivos sin efecto real:

1. **Flujo de alta autoservicio bloqueado para usuarios no autenticados**: `/alta?plan=basico|plus` promete *"Sin contraseña ni tarjeta"* (`src/pages/alta.astro:7`), pero no inicia sesión con Google ni muestra botón de login; al enviar el formulario, `POST /api/onboarding/alta` rechaza con `403` (`src/pages/api/onboarding/alta.ts:47-48`).
2. **Prueba de 14 días inoperante en el alta autoservicio y sin plan activo asignado**: `alta.ts` crea el tenant con `esDemo: true` (`src/pages/api/onboarding/alta.ts:132,146`) y **no crea fila en `subscriptions`**. `evaluarPrueba()` desactiva la prueba si `esDemo === true` (`src/modules/planes/prueba.ts:36-39`), y `planIncluye()` devuelve `incluida: false` para todas las features al no haber suscripción activa (`src/lib/repos/planes.ts:834-837`).
3. **Cupos de WhatsApp invertidos/contradictorios respecto a lo prometido**: La landing promete hasta **100 consultas/mes** en Básico y **sin tope** en Plus (`src/data/business.ts:60,70`), pero `PLANES_ARS` —el catálogo que usa `leerCatalogo()` y `evaluarCupoConsultaBot()`— asigna **`0`** en Básico, **`50`** en Plus y **`150`** en Pro (`src/modules/planes/catalogo.ts:48-52,143-171`).
4. **Plan Pro "A medida" en landing vs. precio fijo y autoservicio en el panel**: La landing oculta el precio de Pro (*"A medida"*) y solo permite consultar (`src/data/business.ts:76-85`, `src/components/sections/Planes.astro:54-72`), mientras que dentro de la app Pro tiene precio fijo **`$40.000/mes`** (`src/modules/planes/catalogo.ts:45`) y cualquier dueño puede suscribirse por Mercado Pago sin cotización (`src/pages/panel/_secciones/AjustesPlan.astro:338-351`).
5. **Upgrades inmediatos de plan bloqueados en backend**: `POST /api/plan/cambiar` usa `billingProviderActual()` que devuelve `BillingProviderFalso` (siempre `pendiente`), respondiendo `409 requiere_cobro` (`src/pages/api/plan/cambiar.ts:96-103`, `src/modules/planes/proveedor.ts:308-342`).
6. **Elementos de UI decorativos o simulados**: el checklist de diagnóstico (`src/components/sections/Checklist.astro:16-31`) no persiste ni envía las casillas tildadas al pedir demo; el chat de la landing usa siempre `ProveedorLandingFake` por reglas de palabras clave (`src/pages/api/landing-chat.ts:39`, `src/modules/landing/chat.ts:69-102,120-133`); y los formularios de Contacto/Newsletter dependen de `PUBLIC_FORMSPREE_FORM_ID` (placeholder `tu_form_id_aqui` en `.env.example:86`).

---

## 2. Inventario de botones, CTAs, formularios y enlaces de la landing page

### 2.1. Header y navegación (`src/components/ui/SiteHeader.astro`, `src/layouts/BaseLayout.astro`)

| Elemento | Archivo y líneas | Destino / Handler real | Estado | Observaciones |
|---|---|---|---|---|
| Skip link `"Saltar al contenido"` | `BaseLayout.astro:53` | `<a href="#contenido">` | Funciona | Ancla al contenedor principal (`BaseLayout.astro:55`). |
| Logo `"Inventario"` | `SiteHeader.astro:11` | `<a href="/">` | Funciona | Recarga/vuelve a la raíz. |
| Links de navegación (`Cómo funciona`, `Planes`, `Preguntas`, `Contacto`) | `SiteHeader.astro:12-20`, `business.ts:453-455` | `#circuito`, `#planes`, `#faq`, `#contacto` | Funciona | Scroll a secciones con `id` coincidentes en `src/pages/index.astro`. |
| Botón `"Mi comercio"` | `SiteHeader.astro:22-28`, `business.ts:468` | `<a href="/api/auth/login?next=/panel">` | Funciona (condicional) | Inicia OAuth PKCE con Google (`src/pages/api/auth/login.ts:36-84`). Requiere `GOOGLE_LOGIN_CLIENT_ID/SECRET/REDIRECT` (`login.ts:48-50`). |
| CTA `"Probar 14 días"` (header) | `SiteHeader.astro:29-34`, `business.ts:103` | `<a href="#planes">` | Funciona | Baja a la sección `#planes`; no inicia el alta directamente. |
| Link `"Admin"` | `SiteHeader.astro:35-41`, `business.ts:469` | `<a href="/api/auth/login?next=/admin">` | Funciona (condicional) | Oculto en mobile (`hidden md:inline`). Expone acceso admin en header público. |

### 2.2. Hero (`src/components/sections/Hero.astro`)

| Elemento | Archivo y líneas | Destino / Handler real | Estado | Observaciones |
|---|---|---|---|---|
| CTA primario `"Probar 14 días"` | `Hero.astro:25-28`, `business.ts:103,242` | `<a href="#planes">` | Funciona | Scroll a `#planes`. |
| CTA secundario `"Pedir demo"` | `Hero.astro:25-28`, `business.ts:104,242` | `<a href="#contacto">` | Funciona | Scroll a `#contacto`. |

### 2.3. Sección Planes (`src/components/sections/Planes.astro`)

| Elemento | Archivo y líneas | Destino / Handler real | Estado | Observaciones |
|---|---|---|---|---|
| CTA Plan Básico `"Probar 14 días"` | `Planes.astro:74-76`, `business.ts:105` | `<a href="/alta?plan=basico">` | **Flujo roto / incompleto** | Abre `src/pages/alta.astro`, que no autentica al usuario; al enviar el form, `POST /api/onboarding/alta` falla con `403 "Iniciá sesión con Google para continuar."` (`alta.ts:47-48`). |
| CTA Plan Plus `"Probar 14 días"` | `Planes.astro:74-76`, `business.ts:105` | `<a href="/alta?plan=plus">` | **Flujo roto / incompleto** | Mismo bloqueo `403` sin sesión previa. Además, aunque `alta.ts:69` guarda `plan: "plus"` en `control.tenants`, no crea suscripción activa (`planIncluye` devuelve `false`). |
| Botón `"Consultar Plan Pro"` | `Planes.astro:56-62,159-164` | `dlg.showModal()` sobre `#consulta-pro-dialog` | Funciona | Abre el `<dialog>` de consulta comercial. |
| Link `"Hablar por WhatsApp"` (card Pro) | `Planes.astro:63-71,201-206` | `whatsappWithUtm("plan-pro")` -> `https://wa.me/5493547532008?text=...` | Funciona | Enlace externo a WhatsApp con tracking UTM en `sessionStorage` (`business.ts:524-548`). |
| Botón cerrar modal `✕` | `Planes.astro:98-105,165-167` | `dlg.close()` | Funciona | Cierra `#consulta-pro-dialog`. |
| Link `"O escribinos directo por WhatsApp"` (modal Pro) | `Planes.astro:132-140,201-206` | `whatsappWithUtm("plan-pro")` | Funciona | Redirige a WhatsApp externo. |
| Submit `"Enviar consulta"` (modal Pro) | `Planes.astro:141-147,168-198` | `POST /api/consultas-pro` | Funciona | Valida con Zod (`src/pages/api/consultas-pro.ts:32-43`), exige teléfono o email, tiene rate limit (5 cada 15 min) y persiste vía `crearConsultaPro()` (`consultas-pro.ts:66-73`). |

### 2.4. Sección Checklist (`src/components/sections/Checklist.astro`)

| Elemento | Archivo y líneas | Destino / Handler real | Estado | Observaciones |
|---|---|---|---|---|
| 5 checkboxes `"Tu mostrador en orden"` | `Checklist.astro:18-26`, `business.ts:340-346` | `<input type="checkbox">` sin `name`, `id`, ni listener JS | **Placeholder / sin funcionalidad** | El copy promete *"Tildá lo que ya tenés hoy. Lo que falta es tu plan de demo"* y *"Traé tu checklist a la demo"*, pero no se lee ni se envía al formulario de contacto ni a WhatsApp. |
| CTA `"Pedir demo con mi checklist"` | `Checklist.astro:30`, `business.ts:348` | `<a href="#contacto">` | **No cumple lo prometido** | Solo hace scroll a `#contacto`; no adjunta ni prellena los ítems marcados/faltantes del checklist en el mensaje. |

### 2.5. Sección Contacto y Footer (`src/components/sections/Contacto.astro`)

| Elemento | Archivo y líneas | Destino / Handler real | Estado | Observaciones |
|---|---|---|---|---|
| Formulario `"Escribinos"` / `"Enviar consulta"` | `Contacto.astro:64-99,204-235` | `POST https://formspree.io/f/${PUBLIC_FORMSPREE_FORM_ID}` | **Condicional (placeholder en `.env.example`)** | Si `PUBLIC_FORMSPREE_FORM_ID` falta o vale `tu_form_id_aqui` (`.env.example:86`), el formulario **no se renderiza** y muestra un fallback de texto con `mailto:` (`Contacto.astro:83-99`). |
| Botón `"WhatsApp +54 3547 53-2008"` | `Contacto.astro:107-115,199-200` | `whatsappWithUtm("contacto")` | Funciona | Enlace externo a `wa.me/5493547532008`. |
| Link email (`mauriciomatasini27@gmail.com`) | `Contacto.astro:89,118` | `mailto:mauriciomatasini27@gmail.com` | Funciona | Abre cliente de correo. |
| Formulario `"Newsletter"` / `"Suscribirme"` | `Contacto.astro:134-177,204-235` | `POST https://formspree.io/f/${PUBLIC_NEWSLETTER_FORM_ID \|\| PUBLIC_FORMSPREE_FORM_ID}` | **Condicional (placeholder en `.env.example`)** | Si no está configurado Formspree, no renderiza el input y muestra un `mailto:` con asunto `Newsletter` (`Contacto.astro:160-177`). |
| Links legales: `Privacidad`, `Términos`, `Eliminar datos` | `Contacto.astro:186-190` | `/privacidad`, `/terminos`, `/eliminar-datos` | Funciona | Páginas prerenderizadas existentes en `src/pages/privacidad.astro`, `terminos.astro`, `eliminar-datos.astro`. |

### 2.6. Chat flotante de ayuda (`src/components/ui/ChatLanding.astro`)

| Elemento | Archivo y líneas | Destino / Handler real | Estado | Observaciones |
|---|---|---|---|---|
| Invitación flotante (`Abrir chat`, `WhatsApp`, `Ir al formulario`, `×`) | `ChatLanding.astro:10-16,128-234` | Abre panel, `wa.me`, `#contacto`, o descarta | Funciona | Solo en desktop (`max-width: 639px` lo oculta, línea 194-199). |
| Burbuja `"Abrir chat con Modo"` y cerrar `×` | `ChatLanding.astro:18-45,57,241-259` | Toggle `#chat-panel` | Funciona | Manejo de foco y tecla `Escape`. |
| `"Escribinos por WhatsApp"` (cabecera y derivación) | `ChatLanding.astro:61-67,80-82,118-119,293-295` | `whatsappWithUtm("chat")` / link de API | Funciona | Enlace externo a WhatsApp. |
| `"O dejános tu consulta en el formulario"` | `ChatLanding.astro:83` | `<a href="#contacto">` | Funciona | Scroll a `#contacto`. |
| 3 botones de preguntas sugeridas | `ChatLanding.astro:5,73-77,324-331` | `enviarTexto(s.q)` -> `POST /api/landing-chat` | Funciona (limitado) | Toma las 3 primeras FAQ de `business.ts`. |
| Formulario del chat `"Enviar"` | `ChatLanding.astro:86-90,297-323` | `POST /api/landing-chat` | **Implementación fake/reglas** | El endpoint instancia siempre `new ProveedorLandingFake(...)` (`src/pages/api/landing-chat.ts:39`), que ignora cualquier LLM real y responde por coincidencia de keywords en `responderLanding()` (`src/modules/landing/chat.ts:69-102`). Cupo: 20 mensajes/día en memoria (`chat.ts:6,104-110`). |

---

## 3. Contraste de planes de pago y features: Landing vs. App real

### 3.1. Tabla comparativa por plan

| Aspecto / Promesa | Lo que dice la Landing (`src/data/business.ts`) | Lo que implementa la App (código fuente) | Veredicto |
|---|---|---|---|
| **Plan Básico — Precio** | `$20.000/mes` (`business.ts:55`, usando `PRECIOS_MENSUALES_ARS.basico`) | `PRECIOS_MENSUALES_ARS.basico = 20000` (`catalogo.ts:43`). Nota: `PLANES_EJEMPLO` tiene `precioMensualUSD: 15` (`catalogo.ts:120`). | **Coincide** en ARS (`PLANES_ARS`). |
| **Plan Básico — Usuarios** | *"Solo Dueño (sin empleados adicionales)."* (`business.ts:57`) | `CUPO_EMPLEADOS_DEFAULT.basico = 0` (`catalogo.ts:56`). Enforced en `invitarEmpleado` (`invitar-empleado.ts:97-99`) y al bajar de plan en `POST /api/plan/cambiar` (`cambiar.ts:71-84`). | **Coincide.** |
| **Plan Básico — WhatsApp consultas** | *"Consultas de stock por WhatsApp, hasta 100 al mes."* (`business.ts:60`) | `CUPOS_WHATSAPP_MENSUALES.basico = 0` en `PLANES_ARS` (`catalogo.ts:49,149`). `leerCatalogo()` devuelve `PLANES_ARS` (`repos/planes.ts:673-682`) y `evaluarCupoConsultaBot()` corta al llegar a `cupo` (`0`) (`repos/planes.ts:880-887`, `webhook.ts:1173`). *(Solo `PLANES_EJEMPLO` tiene `100`, `catalogo.ts:122`).* | **Contradicción crítica:** en producción el cupo real es **0**, no 100. |
| **Plan Plus — Precio** | `$30.000/mes` (`business.ts:66`, usando `PRECIOS_MENSUALES_ARS.plus`) | `PRECIOS_MENSUALES_ARS.plus = 30000` (`catalogo.ts:44`). | **Coincide.** |
| **Plan Plus — Usuarios** | *"Hasta 2 empleados adicionales al Dueño."* (`business.ts:69`) | `CUPO_EMPLEADOS_DEFAULT.plus = 2` (`catalogo.ts:57`), aplicado en `cupoEmpleadosEfectivo()` (`catalogo.ts:67-73`). | **Coincide.** |
| **Plan Plus — WhatsApp consultas** | *"Todo lo de Básico, sin tope en las consultas de WhatsApp."* (`business.ts:70`) | `CUPOS_WHATSAPP_MENSUALES.plus = 50` en `PLANES_ARS` (`catalogo.ts:50,158`). `medidorWhatsapp` y `evaluarCupoConsultaBot` aplican ese techo de **50/mes** (`plan-panel.ts:184-211`, `repos/planes.ts:880-888`). | **Contradicción crítica:** promete *sin tope*, pero aplica un límite de **50/mes**. |
| **Plan Plus — Alertas WA, Bot de rubro, Asistente IA** | *"Alertas de stock por WhatsApp."* / *"Bot adaptado a tu rubro y Asistente IA."* (`business.ts:71-72`) | `PLANES_ARS` habilita `alertas_whatsapp: true`, `bot_rubro: true`, `asistente_ia: true` (`catalogo.ts:157`). `POST /api/asistente` y `/api/bot-modulos` chequean `planIncluye(...)` (`asistente.ts:58`, `bot-modulos.ts:72`). | **Coincide** (solo cuando existe suscripción activa). |
| **Plan Pro — Precio y contratación** | *"A medida"* (`business.ts:78`), sin botón de alta; solo *"Consultar Plan Pro"* y WhatsApp (`Planes.astro:54-72`). | `PRECIOS_MENSUALES_ARS.pro = 40000` (`catalogo.ts:45`). En `/panel/ajustes?seccion=plan`, `vistaPlan()` lista Pro en `otros_planes` a `$40.000/mes` y `AjustesPlan.astro` permite suscribirse directo con Mercado Pago (`plan-panel.ts:251-253`, `AjustesPlan.astro:338-397`). | **Inconsistencia comercial:** en la landing es *"A medida"* por consulta, pero en el panel cuesta **$40.000/mes** self-serve. |
| **Plan Pro — WhatsApp consultas** | *"Mayor volumen de alertas y automatizaciones por WhatsApp."* (`business.ts:82`) | `CUPOS_WHATSAPP_MENSUALES.pro = 150` en `PLANES_ARS` (`catalogo.ts:51,167`). | **Implementado** con techo fijo de 150 consultas/mes. |
| **Plan Pro — Facturación ARCA** | *"Facturación electrónica con ARCA."* (`business.ts:83`), *"viene incluida solo en el Plan Pro"* (`business.ts:371`). | `facturacion_arca: true` solo en Pro (`catalogo.ts:166`). `planIncluye("facturacion_arca")` bloquea si no es Pro o si `estadoCobro` es `"prueba"` o `"cancelada"` (`repos/planes.ts:850-856`). `AjustesArcaPaseAPro.astro` muestra upsell fuera de Pro (`ajustes.astro:30-45`). | **Coincide.** |

### 3.2. Promesas transversales de prueba, cobro y operación

| Promesa en la Landing | Implementación real en el código | Veredicto |
|---|---|---|
| **"Prueba 14 días — Vendés en ambiente de prueba, nunca en tu caja real"** (`business.ts:322-325`) | `POST /api/onboarding/alta` crea el tenant real de producción (`esDemo: true`, `aprovisionar.ts:73` fija `trialHasta` a 14 días). **No existe un sandbox separado de "ambiente de prueba"**: es el mismo comercio con flag `esDemo: true`. Además, `evaluarPrueba()` retorna `en_prueba: false` y `prueba_vencida: false` cuando `esDemo` es `true` (`src/modules/planes/prueba.ts:36-39`), anulando el contador y el vencimiento de 14 días para altas autoservicio. | **No coincide / bug de ciclo de vida.** |
| **"Te das de alta, probás 14 días... y después elegís el plan"** (`business.ts:314`) | `alta.ts` no crea fila en `subscriptions`. Sin suscripción activa, `planIncluye()` devuelve `incluida: false` para **todas** las features (`repos/planes.ts:836-837`), y `/panel/ajustes?seccion=plan` muestra *"Sin plan activo"* y *"Sin plan activo, WhatsApp / Asistente IA no está disponible"* (`plan-panel.ts:158-169,260-276`). | **Roto:** durante la prueba el usuario queda sin plan activo ni features habilitadas. |
| **"Sin contraseña ni tarjeta"** (`src/pages/alta.astro:7`) | El alta exige sesión previa de Google OAuth (`POST /api/onboarding/alta:47-48`), pero `/alta` no redirige a `/api/auth/login` ni muestra botón de Google. | **Flujo roto** para visitantes nuevos desde la landing. |
| **Pasarela de pago (Mercado Pago)** | Suscripción inicial vía `POST /api/plan/suscribir` (`suscribir.ts:46-63`) crea preaprobación real en Mercado Pago si `MP_ACCESS_TOKEN` está configurado, y `POST /api/billing/webhooks/mercadopago` procesa avisos. **Sin embargo**, el cambio de plan con upgrade inmediato en `POST /api/plan/cambiar` usa `BillingProviderFalso` (`proveedor.ts:308-342`), devolviendo siempre `409 requiere_cobro` (`cambiar.ts:96-103`). | **Parcial:** alta de suscripción MP implementada; upgrade prorrateado incompleto. |
| **"Sin permanencia, cancelás cuando quieras, tus datos quedan"** (`business.ts:109,430-436`) | `POST /api/plan/cerrar-cuenta` (`cerrar-cuenta.ts:59`) cancela la preaprobación en MP sin devolución (`cancelar-mp.ts:14-35`), corta el acceso al instante y advierte que tras **90 días** los datos se borran o anonimizan (`AjustesPlan.astro:81-85`). | **Inconsistencia de copy:** la landing dice *"tus datos quedan"*, pero el cierre borra/anonimiza a los 90 días y corta el acceso de inmediato. |
| **"1 almacén, 2 cajas y venta celular"** (`business.ts:41,282-285`) | No hay restricción ni selector multi-caja (`caja_id` / "2 cajas") en `src/modules/cash/` ni en `src/pages/api/cash/shifts.ts` o `src/pages/venta.astro`. | **No verificado / sin soporte explícito** de 2 cajas independientes en el módulo de caja. |

---

## 4. Clasificación de hallazgos

### 4.1. Flujos rotos o bloqueados (Prioridad Alta)
- **Onboarding desde landing bloqueado por sesión faltante**: Los CTAs `"Probar 14 días"` de Básico y Plus llevan a `/alta?plan=...` (`Planes.astro:74`), página pública que no inicia login con Google y falla con `403` al enviar (`alta.ts:47-48`).
- **Alta autoservicio sin suscripción ni prueba operativa**: `alta.ts` marca `esDemo: true` y omite crear registro en `subscriptions`, provocando que `evaluarPrueba()` ignore los 14 días (`prueba.ts:37`) y `planIncluye()` bloquee todas las features (`repos/planes.ts:837`).
- **Upgrades de plan bloqueados por fake**: `POST /api/plan/cambiar` depende de `BillingProviderFalso` (`proveedor.ts:337-342`), haciendo imposible subir de plan desde ese endpoint (`cambiar.ts:103`).

### 4.2. Promesas de planes contradictorias con el código (Prioridad Alta)
- **Cupos de WhatsApp en `PLANES_ARS` vs. Landing**: Básico promete `100/mes` pero tiene `0` (`catalogo.ts:49`); Plus promete `sin tope` pero tiene `50/mes` (`catalogo.ts:50`).
- **Plan Pro "A medida" vs. precio fijo `$40.000/mes`**: La landing oculta el precio y pide consulta (`Planes.astro:54-72`), mientras el panel expone Pro a `$40.000/mes` con checkout directo de Mercado Pago (`AjustesPlan.astro:338-397`).

### 4.3. Botones / UI sin funcionalidad real o placeholders (Prioridad Media)
- **Checklist interactivo desconectado**: `Checklist.astro:18-31` tiene checkboxes sin estado ni envío; el CTA `"Pedir demo con mi checklist"` solo hace scroll a `#contacto`.
- **Chat de landing siempre en modo fake**: `POST /api/landing-chat` instancia `ProveedorLandingFake` (`landing-chat.ts:39`) sin conectar LLM real aunque exista `LANDING_LLM_KEY`.
- **Formularios de Contacto y Newsletter condicionados a Formspree**: Con el valor de `.env.example:86` (`tu_form_id_aqui`), ambos formularios desaparecen y muestran texto estático con `mailto:` (`Contacto.astro:83-99,160-177`).

### 4.4. Inconsistencias de copy / UX (Prioridad Media-Baja)
- **"Ambiente de prueba" vs. tenant real**: `business.ts:324` promete *"Vendés en ambiente de prueba, nunca en tu caja real"*, pero el alta aprovisiona el tenant definitivo del comercio (`alta.ts:124-150`).
- **"Tus datos quedan" vs. borrado a los 90 días**: `business.ts:109,431` contrasta con la advertencia de cierre de cuenta en `AjustesPlan.astro:81-85`.
- **Acceso `Admin` visible en header público**: `SiteHeader.astro:35-41` expone el enlace `/api/auth/login?next=/admin` a cualquier visitante en desktop.
- **Guard de `bot_rubro` permisivo sin suscripción**: `PATCH /api/bot-modulos` solo bloquea si `inc.planId !== null && inc.incluida === false` (`bot-modulos.ts:73`), permitiendo activar módulos si `planId === null`.
