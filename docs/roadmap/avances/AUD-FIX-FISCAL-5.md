---
item: AUD-FIX-FISCAL-5
estado: hecho
adr: ADR-0127
prd: PRD-AUD-03
fecha: 2026-12-21
---
AUD-FIX-FISCAL-5: alinea WSFEv1/WSAA en `wsfe.ts` con los WSDL/XSD oficiales (`CantReg`, `ImpTotConc`, `minOccurs=1`, `consultar_envelope`, `SOAPAction` entrecomillado, `loginCms` con namespace/desescapado, Fault HTTP 500 y `codigoRechazo`) y normaliza `ImpTotal` `s:double` en `arca-provider.ts`.
