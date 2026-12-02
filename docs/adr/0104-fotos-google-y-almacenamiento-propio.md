---
id: ADR-0104
tipo: adr
estado: propuesto
modulos: [compras, media]
depende_de: [ADR-0102, ADR-0005, ADR-0089, ADR-0028, PRD-CH-01, MOD-05-CONSUMOS-SERVICIOS, MOD-05-FACTURAS-PROVEEDORES]
reemplaza: []
reemplazado_por: ""
modifica: [ADR-0102]
modificado_por: []
resumen: |
  El Original de cada comprobante vive en R2 propio. La Copia en Photos es opcional (v1 solo
  facturas de servicios, página 1 en JPEG), comparte el cliente GOOGLE_INTEGRATIONS_* sin
  include_granted_scopes y la app nunca revoca tokens contra Google (modifica ADR-0102).
---
# ADR-0104 - Original en almacenamiento propio y Copia en Photos opcional

Estado: propuesto (actualizado 2026-12-02 tras diseño con Mauri). Fecha: 2026-10-19. Fuentes: `src/pages/api/media/upload-url.ts`, `src/offline/fotos.ts`, `docs/diseno/PRD-CH-01-canales-faltantes.md` (CH-S2), ADR-0028, ADR-0102, `docs/05-compras-servicios-pagos/consumos-servicios.md` (CS1.6, CS3), `GLOSSARY.md`.

## Decisión

1. **Dos etapas de construcción.** GGL-E4 se divide en dos etapas: primero el **almacenamiento propio** de Originales (R2, registro del medio, soporte de PDF hasta 10 MB), que también sirve a OCR y facturas aunque Photos nunca se active; segundo la **Copia en Photos**, una vez que Gmail esté operando en producción.
2. **Original en R2 como fuente de verdad.** El Original de cada factura, comprobante o foto se guarda en Cloudflare R2 (ADR-0028) con `sha256`, mime, tamaño y clave. Ese objeto es la fuente de verdad para OCR, visualización, auditoría y retención, se guarda cifrado en reposo y se sirve con URL firmada de vida corta. La clave lleva el prefijo del tenant y el tipo (`facturas/<tenant>/<sha256>.<ext>`); dos tenants con el mismo archivo no comparten objeto. Los PDFs de Gmail se suben del lado servidor y no usan el `upload-url` de fotos, que hoy acepta solo JPEG/WebP de 2 MB.
3. **Alcance de la Copia en Photos (v1).** La Copia en Photos es opcional y está apagada por defecto. En la primera versión copia **solo facturas de servicios** (CS3); facturas de proveedores y fotos de caja quedan para después. El opt-in es **un interruptor por comercio** ("Guardar copia en Google Photos"). Al activar o reconectar, solo se copian los comprobantes nuevos desde ese momento; no hay copias retroactivas de Originales anteriores. La ingesta y la facturación funcionan sin Photos.
4. **Scopes de Photos (vigentes tras 2025).** La integración pide `photoslibrary.appendonly` (subir y crear álbumes) y `photoslibrary.readonly.appcreateddata` (verificar que la copia existe y obtener su URL temporal si el Dueño la abre desde la ficha). No pide `photoslibrary.readonly`, sharing ni `edit`, y no lee la biblioteca existente. La Picker API queda fuera de alcance. Ambos scopes son sensibles (verificación OAuth estándar, sin auditoría CASA adicional sobre la de Gmail). La ficha muestra el Original por defecto; la Copia en Photos es secundaria.
5. **Un solo cliente OAuth y sin revocación contra Google (modifica ADR-0102 puntos 1 y 7).** Photos comparte el proyecto de Google Cloud y el cliente `GOOGLE_INTEGRATIONS_*` de Gmail (se descartan las variables `GOOGLE_PHOTOS_*`). Gmail y Photos usan flujos de autorización separados que piden solo sus propios scopes con `include_granted_scopes=false`, de modo que cada fila en `google_connections` (`tipo: "gmail"` o `"photos"`) guarda un refresh token limitado únicamente a sus permisos. Como Google ata los grants al proyecto completo —y revocar un token contra `https://oauth2.googleapis.com/revoke` invalida los demás clientes del mismo proyecto y la misma cuenta conectada en otro comercio—, **la app nunca llama al endpoint `revoke` de Google**, ni al desconectar Photos, ni al desconectar Gmail, ni durante la purga de retención de clientes. Desconectar borra el material cifrado en la base, apaga el interruptor, detiene el watch y descarta la cola pendiente, registra el evento `desconectada` con `motivo: "usuario"` (conservando `estado: "revocada"` en la columna de DB por el `CHECK` de `0030_google_integrations.sql` y exponiendo `"desconectada"` en salud/UI) y muestra un enlace a la página de permisos de la cuenta de Google del Dueño por si desea revocar el acceso al proyecto completo.
6. **Álbumes y metadatos.** La copia se sube a un álbum creado por la app, uno por tenant y tipo de servicio (CS3.2). El mapa `servicio -> album_id` se guarda en `photos_albumes` dentro de la conexión. Se guardan `photos_media_item_id` y el álbum en el registro del medio. La descripción del media item puede llevar servicio, proveedor, cuenta, vencimiento y monto; el nombre del álbum no lleva datos fiscales sensibles.
7. **Render de PDF a JPEG en Vercel.** Si el Original es PDF, el job de copia renderiza **solo la primera página** a JPEG usando `pdfjs-dist` + `@napi-rs/canvas` (compatible con funciones serverless de Vercel, sin binarios del sistema como poppler). El PDF completo queda en el Original. No se agrega conversión HEIC en servidor porque el cliente ya normaliza capturas a JPEG o WebP.
8. **Best effort y visibilidad de estado.** La subida corre en un job asíncrono (`pg_cron` + `pg_net`, ADR-0043) y es best effort: si Photos falla, la factura queda guardada igual. El job reintenta con backoff; tras tres fallos, la copia queda `pendiente`. Nunca se bloquea la confirmación de la factura ni el OCR por Photos. En la UI se muestra una marca discreta en la ficha de cada factura ("Copiado en Photos" o "Copia pendiente") y un contador de copias pendientes en el panel de Integraciones junto a la salud de Gmail.
9. **Sin borrado ni importación en Google.** La app no borra media items de Google ni importa fotos existentes de la biblioteca. Si el Dueño borra la Copia en Photos desde Google, la factura sigue completa con el Original propio.
10. **Retención provisoria y texto de consentimiento.** Los Originales se conservan mientras el comercio esté activo y 10 años después de la baja (regla provisoria a confirmar con contador/abogado junto con Ley 25.326 y P9-2). El consentimiento del opt-in de Photos usa este texto versionado:

> **Guardar una copia en Google Photos**
> Cada factura de servicio que guardes en la app se va a copiar también a un álbum de tu Google Photos. La app solo puede ver las fotos que ella misma creó: no ve ni toca el resto de tu biblioteca. La copia queda sujeta a las políticas de Google. Si la borrás desde Photos, tu factura sigue completa en la app. Podés desactivar esto cuando quieras.

## Por qué

- Desde el 31/03/2025 la Library API solo expone medios creados por la app; modelar Photos como copia opcional evita depender de permisos eliminados.
- Si el Dueño borra una foto en Google, el Original propio preserva la retención y la auditoría del comercio.
- En Google OAuth los grants son por proyecto + cuenta, no por Client ID; mantener un segundo cliente en el mismo proyecto no aislaba la revocación y duplicaba credenciales. Quitar `revoke` en la app evita que desconectar Photos rompa Gmail o que desconectar un comercio rompa otro comercio del mismo Dueño.
- `include_granted_scopes=false` evita que el refresh token de Photos arrastre permisos de Gmail y viceversa.
- La app corre en Vercel (`adapter: vercel()`), donde `poppler` no está disponible; `pdfjs-dist` + `@napi-rs/canvas` corre en el mismo runtime que los demás jobs.
- Copiar solo la primera página y solo desde la activación acota consumo de cuota, tiempo de ejecución serverless y evita volcar cientos de fotos viejas al activar.

## Qué cambia

- **Etapa 1 (almacenamiento propio):** cablear R2 (ADR-0028) reemplazando el stub de `src/pages/api/media/upload-url.ts`, guardar el registro del Original con prefijo por tenant y soportar subida server-side de PDFs de hasta 10 MB.
- **Ajuste a ADR-0102:** cambiar `include_granted_scopes` a `"false"` en `src/modules/integraciones/google-oauth.ts` y eliminar las llamadas a `GOOGLE_REVOKE_ENDPOINT` en desconexión y retención (borrado local, `estado: "revocada"` con `motivo: "usuario"` / `evento: "desconectada"` expuesto como `"desconectada"` en salud/UI + enlace a permisos de Google).
- **Etapa 2 (Copia en Photos):** flujo OAuth de Photos sobre `GOOGLE_INTEGRATIONS_*`, cliente de Photos con creación de álbum por tipo de servicio, render de página 1 de PDF a JPEG (`pdfjs-dist` + `@napi-rs/canvas`), job de copia con reintentos, opt-in por comercio en Integraciones con texto de consentimiento versionado, marca de estado en la ficha y contador de pendientes en Integraciones.
- Tests con un fake de Photos (éxito, cuota, `invalid_grant`, borrado en Google) y verificación de que no se piden scopes de lectura de biblioteca ni se invoca `revoke`.
- No cambia la ingesta de Gmail ni el pipeline de OCR.

## Pendientes

- Credenciales y bucket de R2 (`MEDIA_R2_*`), a configurar vía `/wizard`.
- Verificar en el `/wizard` de credenciales si `GOOGLE_LOGIN_*` comparte proyecto de Google Cloud con `GOOGLE_INTEGRATIONS_*`.
- Confirmar con contador/abogado la regla provisoria de retención de 10 años, borrado/exportación de Originales y encuadre de Ley 25.326 (junto con P9-2).
