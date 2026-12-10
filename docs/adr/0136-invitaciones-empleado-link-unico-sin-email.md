---
id: ADR-0136
tipo: adr
estado: aceptado
modulos: [identidad, onboarding, planes]
depende_de: [ADR-0001, ADR-0003, ADR-0047]
reemplaza: []
reemplazado_por: ""
modifica: []
modificado_por: []
resumen: |
  Invitaciones de empleado de un solo uso sin email previo para reducir fricción en comercios chicos.
  Se mitiga con token de 256 bits, consumo atómico único, vencimiento de 7 días, revocación por el Dueño
  y validación estricta del Cupo de empleados del Plan de suscripción.
---
# ADR-0136 - Invitación de empleado por link único sin email previo

Estado: aceptado. Fecha: 2026-12-10. Fuentes: `GLOSSARY.md`, `src/modules/tenants/invitaciones.ts`, `src/pages/api/invitations/index.ts`, `src/pages/api/invitations/accept.ts`.

## Decisión

El Dueño genera una **Invitación de empleado** sin ingresar el email del Empleado previamente. El enlace contiene un token opaco de 256 bits (persistido solo como SHA-256), vence a los 7 días, puede cancelarse desde el **Panel empleados** y se consume atómicamente por el primer usuario autenticado con Google que lo acepta, sujeto al **Cupo de empleados** del **Plan de suscripción** (`Básico: 0`, `Plus: 2`, `Pro: a medida / ilimitado`). Si una invitación histórica o explícita trae `email`, se mantiene la validación de coincidencia de email.

## Por qué

En comercios chicos (almacenes, kioscos, despensas), el Dueño coordina con sus Empleados por WhatsApp y rara vez conoce la dirección de Gmail exacta del empleado al momento del alta u onboarding. Exigir el email por adelantado frena la adopción; el riesgo de reenvío accidental se acota haciendo el enlace de un solo uso, con vencimiento corto y revocable de inmediato (con revocación inmediata de la membresía si ingresara la persona equivocada).

## Qué cambia

- `invitations.email` pasa a ser nullable (`0067_planes_empleados_turnos.sql`).
- `POST /api/invitations` acepta solicitudes sin `email` y valida el **Cupo de empleados** (excluyendo al Dueño).
- `POST /api/invitations/accept` exige email coincidente solo cuando `invitation.email` no es nulo, y valida cupo + consumo único atómicamente.

## Pendientes

- Ninguno; la implementación entra en `P10-109`.
