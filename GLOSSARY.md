# Inventario y catálogo

Vocabulario del catálogo de productos del comercio y de la venta.

## Language

**Código de producto**:
Identificador corto y legible (como un código EAN-8/EAN-13 o un código interno) que se asigna a un producto para buscarlo y cobrarlo en la venta. Cada producto tiene como máximo un Código de producto, es opcional y es único dentro de un comercio.
_Avoid_: SKU, código de barras, barcode, PLU

**Alta al vuelo**:
Creación de un producto a partir de un Código de producto desconocido durante una venta o una carga de stock. Tiene dos variantes: la **completa**, en la que el producto nace con su stock inicial, lote y ubicación en el momento; y la **provisoria**, en la que nace sin stock inicial para no frenar la venta sin conexión.
_Avoid_: alta rápida, crear sobre la marcha, alta desde el lector

**Alta de catálogo**:
Creación explícita de un producto en el catálogo del Comercio, con nombre y precio definidos, de forma manual o desde una importación.
_Avoid_: alta manual, carga de catálogo, alta de producto

**Producto provisorio**:
Producto que nace de la variante provisoria de una Alta al vuelo: tiene Código de producto y un precio para esa operación, pero no tiene stock inicial. Queda pendiente de cargar su stock inicial.
_Avoid_: producto temporal, producto fantasma, provisorio

**Tenant (Comercio)**:
Organización propietaria de los datos (productos, ventas, clientes, caja) en el sistema. Cada request de datos se resuelve a un único tenant, que determina qué base o filas se usan.
_Avoid_: organization, cuenta, tenant_id

**Numero de devolucion (D-\*)**:
Correlativo propio de cada Comercio para sus devoluciones: empieza en `D-000001` y sigue en orden dentro de ese Comercio, sin reutilizar el número de la venta ni depender de lo que emitan otros comercios.
_Avoid_: número global de devolución, correlativo único en toda la base, número de ticket de venta

**Ingesta Gmail**:
Flujo de lectura de comprobantes (facturas de servicios) que entran por correo Gmail: clasificación capa 1, extracción de PDF/OCR/cuerpo, creación de un borrador pendiente y registro de log.
_Avoid_: sync Gmail, sincronización, watcheo

**Dirección de reenvío**:
Dirección de correo única y opaca asignada a un Comercio para recibir facturas de servicios reenviadas (manual o automáticamente) sin conectar Gmail por OAuth.
_Avoid_: casilla de reenvío, alias de correo, email forwarding

**Ingesta por reenvío**:
Flujo de lectura de comprobantes (facturas de servicios) que entran por la Dirección de reenvío del Comercio y generan el mismo borrador pendiente que la Ingesta Gmail.
_Avoid_: ingesta inbound, webhook de facturas, reenvío Gmail

**Baseline**:
Estado de referencia mínimo aceptado de una pieza (skill, componente, política o gate): el nivel a partir del cual se considera disponible; el resto queda pendiente o como deuda aceptada.
_Avoid_: Umbral nuevo sin acuerdo, To Do, 'pendiente de definir'

**Unicidad por comercio**:
Restricción de identidad cuyo alcance es un Tenant (Comercio): el mismo valor puede existir en dos comercios, pero no repetirse dentro de uno.
_Avoid_: unicidad global, clave única global

**Pesos argentinos**:
Unidad monetaria en la que se expresan precios, totales y pagos del comercio.
_Avoid_: importe, plata, money, peso

**Peso**:
Magnitud física de un producto que se mide para cobrarlo por kilogramo.
_Avoid_: weight, kilograms, pesos argentinos

**Peso en gramos**:
Cantidad de masa de un producto o de una línea de venta, expresada en gramos enteros.
_Avoid_: gramaje, kilos, kg, weight

**Venta por peso**:
Venta en la que el precio de cada línea se calcula a partir del peso en gramos y de un precio por kilogramo, y no de una cantidad de unidades.
_Avoid_: venta a granel, venta por kg

**Tarjeta de acceso**:
Tarjeta presionable con ícono que lleva a una función del panel; puede mostrar un dato vivo (como el saldo de caja o avisos de stock bajo) o no. Reemplaza el menú "Más".
_Avoid_: kpicard, botón, widget, tile

### Precios

**Costo**:
Valor en Pesos argentinos que le cuesta al comercio adquirir o reponer una unidad o un kilogramo de un producto.
_Avoid_: precio de stock, precio de compra, precio de proveedor

**Precio de venta**:
Valor vigente en Pesos argentinos al que el comercio ofrece y cobra una unidad o un kilogramo de un producto al cliente.
_Avoid_: precio final, precio de lista, precio al público

**Porcentaje de recargo**:
Porcentaje que se suma sobre el Costo de un producto para obtener su Precio de venta sugerido o vigente.
_Avoid_: margen sobre costo, porcentaje de stock

**Margen bruto**:
Parte del Precio de venta que queda después de descontar el Costo, expresada como porcentaje del Precio de venta.
_Avoid_: ganancia, margen (a secas), recargo

**Margen neto**:
Parte del Precio de venta que queda después de descontar el Costo, los impuestos sobre la venta y las comisiones de cobro. Puede ser negativo cuando el producto se vende a pérdida real.
_Avoid_: ganancia real, utilidad, margen (a secas)

**Carga sobre precio**:
Parte del Precio de venta que no es Costo: gastos fijos, impuestos sobre la venta, comisiones de cobro y Margen neto. Tiene un tope máximo por encima del cual no se recomienda precio.
_Avoid_: carga operativa, carga (a secas), costo extra

**Ventas netas**:
Total vendido por el comercio en un período, ya con descuentos aplicados, menos las devoluciones del mismo período.
_Avoid_: facturación, ingresos, ventas brutas

### Stock y lotes

**Historial de stock**:
Registro inmutable de cada entrada y salida de mercadería de un comercio. Es la única verdad sobre el stock de un producto; cualquier otro número se comprueba contra él.
_Avoid_: movimientos de stock, log de stock, stock_movements

**Stock disponible**:
Cantidad de un producto que se puede vender en un momento dado, resultante de las entradas y salidas registradas en el historial.
_Avoid_: stock actual, existencias, saldo de stock

**Lote**:
Grupo de unidades de un mismo producto que entraron juntas y comparten vencimiento y costo. Es la unidad con la que se controla la rotación por vencimiento.
_Avoid_: partida, batch

**Lote genérico**:
Lote sin vencimiento que representa mercadería que entró sin una identificación de lote, como la carga inicial o un ajuste.
_Avoid_: lote ficticio, lote semilla

**FEFO**:
Regla por la que una venta descuenta primero las unidades con vencimiento más cercano y, entre las que vencen igual, las que entraron antes.
_Avoid_: rotación por vencimiento, primero en vencer primero

**Sobreventa**:
Venta confirmada por una cantidad mayor a la que había disponible al registrarla. Se contabiliza en caja y fiado, pero no representa una salida de stock.
_Avoid_: stock negativo, venta en descubierto

## Caja

**Movimiento de caja**:
Registro de un ingreso o egreso de dinero del comercio por cualquier medio de pago (efectivo, débito, Mercado Pago, QR o transferencia). No equivale a una entrada o salida del cajón de efectivo.
_Avoid_: movimiento de efectivo, egreso de caja (como salida de efectivo), cash movement

**Grupo contable**:
Clasificación exclusiva de cada egreso según cómo impacta en el precio: mercadería, gasto fijo, variable de venta o retiro del dueño. Cada categoría de egreso pertenece a exactamente un grupo.
_Avoid_: tipo de gasto, rubro, categoría (cuando se refiere al grupo)

## Roles

**Dueño**:
La persona que administra un Tenant (Comercio). Es el único rol con la checklist completa, el diálogo de bienvenida y el cuestionario de configuración.
_Avoid_: owner, admin, usuario dueño

**Empleado**:
La persona que trabaja en un Tenant (Comercio) sin administrarlo. Tiene su propio tour y una checklist corta, y no recibe el diálogo de bienvenida ni el cuestionario del Dueño.
_Avoid_: usuario, operador

**Empleado en turno**:
Empleado que tiene un turno de caja abierto en ese momento dentro del Tenant (Comercio). Si es quitado del comercio mientras está en turno, su acceso se revoca de inmediato y el turno queda pendiente de cierre por el Dueño.
_Avoid_: operador activo, cajero online

**Panel empleados**:
Pantalla exclusiva del Dueño donde ve qué Empleado está en turno, administra sus Empleados activos (incluido quitarlos del comercio) y gestiona las Invitaciones de empleado dentro de su Cupo de empleados.
_Avoid_: panel usuarios, gestión de usuarios, equipo

## Onboarding

**Cuestionario de configuración**:
Serie guiada de pasos con los que el Dueño completa la configuración inicial de su comercio. No es un requisito para entrar a la aplicación.
_Avoid_: wizard, onboarding

## Comprobantes

**Facturación ARCA**:
Emisión de comprobantes fiscales electrónicos (facturas, notas de crédito y notas de débito con CAE) ante ARCA mediante delegación fiscal del Tenant (Comercio). Es distinta de las facturas de servicios (luz, gas, internet) y de las facturas de proveedor.
_Avoid_: facturación AFIP, facturas (a secas), módulo fiscal

**Original**:
El archivo de un comprobante (factura, ticket o foto) tal como lo guarda la app en su propio almacenamiento. Es la fuente de verdad del comprobante y no depende de ningún servicio externo.
_Avoid_: archivo fuente, adjunto, espejo

**Copia en Photos**:
Duplicado opcional de un Original que la app sube a la cuenta de Google Photos del Dueño. Puede desaparecer sin que el comprobante pierda nada.
_Avoid_: espejo, respaldo en Google, backup

## Planes y suscripciones

**Plan de suscripción**:
Nivel mensual contratado por un Tenant (Comercio) — `Básico`, `Plus` o `Pro` — que define sus módulos habilitados y cupos. `Básico` y `Plus` tienen precio mensual fijo en Pesos argentinos; `Pro` tiene precio y Cupo de empleados acordados a medida.
_Avoid_: tier, paquete, plan base/demo

**Cupo de empleados**:
Cantidad máxima de Empleados activos permitidos simultáneamente en un Tenant (Comercio) según su Plan de suscripción (`0` en Básico, hasta `2` en Plus, y configurable a medida o ilimitado en Pro). El Dueño no consume cupo.
_Avoid_: límite de usuarios, asientos, seats

**Consulta Pro**:
Solicitud comercial enviada desde la landing por un interesado en el Plan Pro para relevar necesidades y acordar precio y Cupo de empleados a medida desde el Panel admin.
_Avoid_: lead, ticket de ventas, contacto pro

**Invitación de empleado**:
Enlace de un solo uso y con vencimiento generado por el Dueño dentro de su Cupo de empleados, que vincula al primer Empleado que ingresa con su cuenta de Google al Tenant (Comercio) sin requerir email previo.
_Avoid_: invite por mail, link abierto permanente

**Suscripción**:
Vínculo comercial entre un Tenant (Comercio) y un Plan de suscripción, con su origen de cobro (Mercado Pago o Manual), ciclo mensual y posible cambio programado.
_Avoid_: preapproval, cuenta paga, membresía, abono

**Cobro**:
Intento o acreditación individual de pago correspondiente a un ciclo de una Suscripción.
_Avoid_: pago (cuando se confunde con la Suscripción), abono

**Prospecto**:
Persona o comercio interesado que interactúa con el bot de ventas o llega desde una campaña de adquisición antes de contar con una Suscripción activa, y cuya procedencia y avance en el embudo comercial se registran hasta su conversión o descarte.
_Avoid_: lead, contacto comercial, usuario potencial

**Enlace de activación**:
Enlace de un solo uso enviado a un Prospecto tras autorizar su Suscripción desde el bot de ventas para reclamar su Tenant (Comercio) como Dueño al iniciar sesión y vincular automáticamente su número de WhatsApp.
_Avoid_: magic link, link de onboarding, invitación de dueño

**Estado de cobro**:
Situación de pago de una Suscripción (`prueba`, `pendiente`, `activa`, `gracia`, `mora`, `cancelada`) que determina si los módulos pagos están encendidos o pausados sin borrar datos.
_Avoid_: billing status, estado MP, deuda

**Prueba vencida**:
Situación de un Tenant (Comercio) real cuya prueba gratuita de 14 días finalizó sin contar con una Suscripción paga vigente (activa o en gracia), quedando en puerta de pago hasta regularizar o recibir la baja automática tras 30 días. Es independiente del bloqueo por mora de una Suscripción ya emitida.
_Avoid_: cuenta vencida, trial expired, suspendido por prueba

**Panel admin**:
Consola interna de gestión de la plataforma (`/admin`), accesible solo por el operador de la plataforma, que muestra el estado operativo, de suscripción y métricas agregadas de adopción de los comercios sin acceder a sus datos de negocio (ventas, montos, stock o clientes).
_Avoid_: control-aps, backoffice, panel superadmin

## Asistente IA

**Asistente IA**:
Módulo conversacional de solo lectura del Tenant (Comercio) que responde preguntas en lenguaje natural sobre sus propios datos operativos y comerciales, respetando el rol del usuario y su Plan de suscripción.
_Avoid_: bot, chat LLM, copiloto, panel del LLM

**Consulta IA**:
Cada pregunta enviada por un usuario al Asistente IA que consume una unidad del cupo mensual asignado al Tenant (Comercio) según su Plan de suscripción.
_Avoid_: prompt, mensaje de IA, crédito IA
