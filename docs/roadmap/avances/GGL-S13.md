---
item: GGL-S13
estado: hecho
adr: ADR-0135
prd: PRD-GMAIL-01
fecha: 2026-12-02
---
GGL-S13 implementado en repo (ADR-0135): `POST /api/email/inbound` con firma Svix, ruteo opaco por HMAC en `inbound_email_routes` y rotación solo Dueño (`/api/email/forwarding` y tarjeta en `IntegracionGmail.astro`), cola sin contenido `email_inbound_jobs`, adaptador Resend Inbound, fallo cerrado `SPF`/`DKIM`/`ARC`, código de verificación Gmail TTL 15 min, prioridad PDF sobre logos inline, rate-limit `60/h` con `200 ignored` y dedupe 3 niveles por `attachment_sha256` (migración `0064_email_inbound` aplicada en Supabase el 2026-12-02).
