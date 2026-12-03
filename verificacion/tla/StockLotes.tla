------------------------------- MODULE StockLotes -------------------------------
EXTENDS Naturals, Sequences, FiniteSets

(***************************************************************************
Lotes y stock: el Historial de stock es la unica fuente de verdad (ADR-0124).
Describe el seam de src/lib/repos/stock.ts y sus caller de T01..T05:

  aplicarMovimiento(m)   -> Alta, Venta, BajaVencido, Devolucion
    con base: INSERT stock_movements + UPDATE products.stock_actual
              + UPDATE stock_lots.cantidad_restante en una transaccion;
              el espejo en memoria se escribe despues del commit.
    sin base: la memoria es el modo legítimo y la escritura es atomica.
    si la base falla: se propaga el error; NO se espeja en memoria.
  aplicarVentaLotes      -> decide FEFO y delega las escrituras al seam.
  sobreventa             -> movimiento VENTA con motivo "sobreventa"; se
                            registra pero no baja stock ni lote ( exclusion
                            de la proyeccion de Stock disponible ).
  devolucion             -> lee del Historial por idemKey de la venta TODOS
                            los Lotes consumidos, reparte proporcionalmente
                            entre todos ellos y da el sobrante por redondeo
                            al Lote de vencimiento mas cercano, en la misma
                            transaccion (ticket 05:12, ley 07:11).

Banderas (el codigo arreglado va en stock-lotes.cfg):
  ESPEJO_TRAS_FALLO TRUE = ante un fallo de base se escribe igual el espejo
                           en memoria (el bug que corrige T04). FALSE = se
                           propaga y no queda rastro.

El conjunto de Lotes es FINITO y arbitrario (constante Lotes de la config);
PREFIJOS son los conjuntos de Lotes que vencen hasta cada fecha, con el generico al final.
Una venta consume una cantidad por Lote, representada como una funcion
[Lotes -> 0..MAXCANT]; asi el reparto cubre todos los consumidos, no solo dos.
Se modelan dos escritores concurrentes (Ops) y claves acotadas (Idem):
reintentar una clave ya aplicada no produce movimientos nuevos.
***************************************************************************)

CONSTANTS Lotes, GEN, NA, PREFIJOS, Idem, Ops, MAXCANT, MAXSTOCK, MAXMOV, MAXOPS,
          SOBREVENTA, ESPEJO_TRAS_FALLO

Item == [lote: Lotes, cantidad: 1..MAXCANT]
Consumo == [Lotes -> 0..MAXCANT]
RECURSIVE SumaCantR(_, _)
SumaCantR(S, c) == IF S = {} THEN 0
                   ELSE LET x == CHOOSE e \in S : TRUE IN c[x] + SumaCantR(S \ {x}, c)
SumaCant(c) == SumaCantR(Lotes, c)
ConsumoPosible == {c \in Consumo : SumaCant(c) > 0 /\ SumaCant(c) <= MAXSTOCK}
Mov == [idem: Idem, lote: Lotes \cup {NA}, delta: (0 - MAXCANT)..MAXCANT,
        tipo: {"ALTA", "VENTA", "COMPENSATORIO", "MERMA"},
        motivo: {"", SOBREVENTA}]
Snapshot == [stock: 0..MAXSTOCK, lotes: [Lotes -> 0..MAXCANT], hist: Seq(Mov)]
Fallo == [idem: Idem, antes: Snapshot, despues: Snapshot]

\* Orden de vencimiento dado por prefijos anidados: Antes(x,y) significa que
\* x vence antes que y. No hace falta asignar numeros a los Lotes.
AntesIgual(x, y) == \A p \in PREFIJOS : y \in p => x \in p
Antes(x, y) == \E p \in PREFIJOS : x \in p /\ y \notin p

VARIABLES
  bdStock,    \* products.stock_actual en la base (proyeccion)
  bdLotes,    \* stock_lots.cantidad_restante en la base (proyeccion)
  bdHist,     \* stock_movements: unica fuente de verdad
  memStock,   \* espejo de stock_actual en memoria
  memLotes,   \* espejo de cantidad_restante en memoria
  memHist,    \* espejo del Historial en memoria
  idemp,      \* idemKey ya aplicadas con exito
  consumos,   \* por idemKey de venta, cantidad consumida por Lote (Historial)
  devoluciones, \* [idem, sale, cantidad] registradas
  reingresos, \* por idemKey de devolucion, reparto por Lote
  bajas,      \* todo evento que bajo cantidad_restante
  fallos,     \* intentos de escritura con la base caida
  hechos      \* operaciones iniciadas por escritor

vars == <<bdStock, bdLotes, bdHist, memStock, memLotes, memHist, idemp,
          consumos, devoluciones, reingresos, bajas, fallos, hechos>>

RECURSIVE SumSeqR(_)
SumSeqR(s) == IF Len(s) = 0 THEN 0 ELSE Head(s) + SumSeqR(Tail(s))
SumSeq(s) == SumSeqR(s)

SeqToSet(s) == {s[i] : i \in DOMAIN s}

SumaDeltas(h) ==
  LET sel == SelectSeq(h, LAMBDA m : m.motivo /= SOBREVENTA)
  IN SumSeq([i \in DOMAIN sel |-> sel[i].delta])
SumaLotes(L) == SumaCant(L)

\* Una entrada/salida escribe movimiento y proyecciones juntos. La sobreventa
\* se registra en el Historial pero no toca stock ni Lote.
AplicarMov(m, S, L, H) ==
  [stock |-> IF m.motivo = SOBREVENTA THEN S ELSE S + m.delta,
   lotes |-> IF /\ m.motivo /= SOBREVENTA
               /\ m.lote \in Lotes
              THEN [L EXCEPT ![m.lote] = @ + m.delta]
              ELSE L,
   hist |-> Append(H, m)]

RECURSIVE AplicarMsR(_, _, _, _)
AplicarMsR(ms, S, L, H) ==
  IF Len(ms) = 0 THEN [stock |-> S, lotes |-> L, hist |-> H]
  ELSE LET r == AplicarMov(ms[1], S, L, H)
       IN AplicarMsR([i \in 1..(Len(ms) - 1) |-> ms[i + 1]], r.stock, r.lotes, r.hist)
AplicarMs(ms, S, L, H) == AplicarMsR(ms, S, L, H)

\* Aplica una funcion de movimientos indexada por un conjunto finito de Lotes;
\* el orden no altera las proyecciones porque son sumas.
RECURSIVE AplicarMsFR(_, _, _, _, _)
AplicarMsFR(dom, ms, S, L, H) ==
  IF dom = {} THEN [stock |-> S, lotes |-> L, hist |-> H]
  ELSE LET x == CHOOSE e \in dom : TRUE
           r == AplicarMov(ms[x], S, L, H)
       IN AplicarMsFR(dom \ {x}, ms, r.stock, r.lotes, r.hist)
AplicarMsF(dom, ms, S, L, H) == AplicarMsFR(dom, ms, S, L, H)

\* FEFO: si queda un Lote que vence antes, la venta tiene que consumirlo.
FefoOk(c, L) ==
  \A m \in Lotes : c[m] > 0 =>
    \A l \in Lotes : Antes(l, m) /\ L[l] > 0 => c[l] > 0

\* Reparto proporcional entre TODOS los Lotes consumidos. El sobrante por
\* redondeo va al de vencimiento mas cercano. Devuelve una funcion por Lote,
\* con cero en los que no se consumieron.
Reparto(c, cant) ==
  LET total == SumaCant(c)
      crudas == [l \in Lotes |-> (cant * c[l]) \div total]
      sobr == cant - SumaCant(crudas)
      cerc == CHOOSE x \in Lotes : c[x] > 0 /\ \A y \in Lotes : c[y] > 0 => AntesIgual(x, y)
  IN [crudas EXCEPT ![cerc] = @ + sobr]

\* Confirmacion con base: commit y espejo se modelan en un solo paso; el
\* Historial de la base y el de la memoria quedan iguales.
Confirmar(k, nuevo) ==
  /\ bdStock' = nuevo.stock
  /\ bdLotes' = nuevo.lotes
  /\ bdHist' = nuevo.hist
  /\ memStock' = nuevo.stock
  /\ memLotes' = nuevo.lotes
  /\ memHist' = nuevo.hist
  /\ idemp' = idemp \cup {k}

Init ==
  /\ bdStock = 0 /\ memStock = 0
  /\ bdLotes = [l \in Lotes |-> 0] /\ memLotes = [l \in Lotes |-> 0]
  /\ bdHist = <<>> /\ memHist = <<>>
  /\ idemp = {}
  /\ consumos = [k \in Idem |-> [l \in Lotes |-> 0]]
  /\ devoluciones = {}
  /\ reingresos = [k \in Idem |-> [l \in Lotes |-> 0]]
  /\ bajas = {}
  /\ fallos = {}
  /\ hechos = [o \in Ops |-> 0]

Alta(o, k, l, c) ==
  /\ hechos[o] < MAXOPS
  /\ k \notin idemp
  /\ l \in Lotes
  /\ c \in 1..MAXCANT
  /\ bdStock + c <= MAXSTOCK
  /\ bdLotes[l] + c <= MAXCANT
  /\ Len(bdHist) < MAXMOV
  /\ LET m == [idem |-> k, lote |-> l, delta |-> c, tipo |-> "ALTA", motivo |-> ""]
         nuevo == AplicarMov(m, bdStock, bdLotes, bdHist)
     IN /\ Confirmar(k, nuevo)
        /\ UNCHANGED <<consumos, devoluciones, reingresos, bajas, fallos>>
  /\ hechos' = [hechos EXCEPT ![o] = @ + 1]

Venta(o, k, c) ==
  /\ hechos[o] < MAXOPS
  /\ k \notin idemp
  /\ c \in ConsumoPosible
  /\ FefoOk(c, bdLotes)
  /\ \A l \in Lotes : bdLotes[l] >= c[l]
  /\ SumaCant(c) <= bdStock
  /\ Len(bdHist) + Cardinality({l \in Lotes : c[l] > 0}) <= MAXMOV
  /\ LET dom == {l \in Lotes : c[l] > 0}
         ms == [l \in Lotes |-> [idem |-> k, lote |-> l,
                                  delta |-> (0 - c[l]),
                                  tipo |-> "VENTA", motivo |-> ""]]
         nuevo == AplicarMsF(dom, ms, bdStock, bdLotes, bdHist)
     IN /\ Confirmar(k, nuevo)
        /\ consumos' = [consumos EXCEPT ![k] = c]
        /\ bajas' = bajas \cup {[lote |-> l, delta |-> (0 - c[l])] : l \in dom}
        /\ UNCHANGED <<devoluciones, reingresos, fallos>>
  /\ hechos' = [hechos EXCEPT ![o] = @ + 1]

Sobreventa(o, k, c) ==
  /\ hechos[o] < MAXOPS
  /\ k \notin idemp
  /\ c \in 1..MAXCANT
  /\ bdStock < c
  /\ Len(bdHist) < MAXMOV
  /\ LET m == [idem |-> k, lote |-> NA, delta |-> (0 - c),
               tipo |-> "VENTA", motivo |-> SOBREVENTA]
         nuevo == AplicarMov(m, bdStock, bdLotes, bdHist)
     IN /\ Confirmar(k, nuevo)
        /\ UNCHANGED <<consumos, devoluciones, reingresos, bajas, fallos>>
  /\ hechos' = [hechos EXCEPT ![o] = @ + 1]

BajaVencido(o, k, l) ==
  /\ hechos[o] < MAXOPS
  /\ k \notin idemp
  /\ l \in Lotes \ {GEN}
  /\ bdLotes[l] > 0
  /\ Len(bdHist) < MAXMOV
  /\ LET c == bdLotes[l]
         m == [idem |-> k, lote |-> l, delta |-> (0 - c), tipo |-> "MERMA", motivo |-> ""]
         nuevo == AplicarMov(m, bdStock, bdLotes, bdHist)
     IN /\ Confirmar(k, nuevo)
        /\ bajas' = bajas \cup {[lote |-> l, delta |-> (0 - c)]}
        /\ UNCHANGED <<consumos, devoluciones, reingresos, fallos>>
  /\ hechos' = [hechos EXCEPT ![o] = @ + 1]

Devolucion(o, k, ks, c) ==
  /\ hechos[o] < MAXOPS
  /\ k \notin idemp
  /\ ks \in idemp
  /\ ks /= k
  /\ SumaCant(consumos[ks]) > 0
  /\ c \in 1..SumaCant(consumos[ks])
  /\ LET rep == Reparto(consumos[ks], c)
         dom == {l \in Lotes : rep[l] > 0}
         ms == [l \in Lotes |-> [idem |-> k, lote |-> l,
                                  delta |-> rep[l],
                                  tipo |-> "COMPENSATORIO", motivo |-> ""]]
         nuevo == AplicarMsF(dom, ms, bdStock, bdLotes, bdHist)
     IN /\ Len(bdHist) + Cardinality(dom) <= MAXMOV
        /\ bdStock + c <= MAXSTOCK
        /\ \A l \in Lotes : bdLotes[l] + rep[l] <= MAXCANT
        /\ Confirmar(k, nuevo)
        /\ reingresos' = [reingresos EXCEPT ![k] = rep]
        /\ devoluciones' = devoluciones \cup {[idem |-> k, sale |-> ks, cantidad |-> c]}
        /\ UNCHANGED <<consumos, bajas, fallos>>
  /\ hechos' = [hechos EXCEPT ![o] = @ + 1]

\* La base configurada falla: se propaga y no se toca la memoria. Con
\* ESPEJO_TRAS_FALLO el codigo viejo espeja igual (bug de T04).
Falla(o, k, l, c) ==
  /\ hechos[o] < MAXOPS
  /\ k \notin idemp
  /\ l \in Lotes
  /\ c \in 1..MAXCANT
  /\ bdLotes[l] >= c
  /\ bdStock >= c
  /\ Len(bdHist) < MAXMOV
  /\ LET m == [idem |-> k, lote |-> l, delta |-> (0 - c), tipo |-> "VENTA", motivo |-> ""]
         antes == [stock |-> memStock, lotes |-> memLotes, hist |-> memHist]
         nuevo == AplicarMov(m, memStock, memLotes, memHist)
         despues == IF ESPEJO_TRAS_FALLO
                    THEN [stock |-> nuevo.stock, lotes |-> nuevo.lotes, hist |-> nuevo.hist]
                    ELSE antes
     IN /\ fallos' = fallos \cup {[idem |-> k, antes |-> antes, despues |-> despues]}
        /\ IF ESPEJO_TRAS_FALLO
           THEN /\ memStock' = nuevo.stock
                /\ memLotes' = nuevo.lotes
                /\ memHist' = nuevo.hist
           ELSE UNCHANGED <<memStock, memLotes, memHist>>
        /\ UNCHANGED <<bdStock, bdLotes, bdHist, idemp, consumos,
                       devoluciones, reingresos, bajas>>
  /\ hechos' = [hechos EXCEPT ![o] = @ + 1]

Next ==
  \E o \in Ops, k \in Idem :
    \/ \E l \in Lotes, c \in 1..MAXCANT : \/ Alta(o, k, l, c) \/ Falla(o, k, l, c)
    \/ \E c \in ConsumoPosible : Venta(o, k, c)
    \/ \E c \in 1..MAXCANT : Sobreventa(o, k, c)
    \/ \E l \in Lotes \ {GEN} : BajaVencido(o, k, l)
    \/ \E ks \in Idem, c \in 1..MAXCANT : Devolucion(o, k, ks, c)

Spec == Init /\ [][Next]_vars

(* Leyes *)

\* 1. Los tres numeros coinciden en cada store: Historial (sin sobreventa),
\*    Stock disponible y suma de lotes.
TresNumeros ==
  /\ bdStock = SumaDeltas(bdHist) /\ bdStock = SumaLotes(bdLotes)
  /\ memStock = SumaDeltas(memHist) /\ memStock = SumaLotes(memLotes)

\* 2. Si la base falla, no se espeja: ningun movimiento vive solo en memoria
\*    y el intento fallido no deja rastro en las proyecciones.
SinEspejoTrasFallo ==
  /\ SeqToSet(memHist) \subseteq SeqToSet(bdHist)
  /\ \A f \in fallos : f.antes = f.despues

\* 3. Toda devolucion reingresa a TODOS los Lotes consumidos por la venta
\*    (clave de idempotencia), con el reparto proporcional y el sobrante al que
\*    vence antes, escrito en la misma transaccion que la devolucion.
DevolucionAlLoteOriginal ==
  \A d \in devoluciones :
    /\ reingresos[d.idem] = Reparto(consumos[d.sale], d.cantidad)
    /\ \A l \in Lotes : reingresos[d.idem][l] > 0 =>
         \E m \in SeqToSet(bdHist) :
           /\ m.tipo = "COMPENSATORIO" /\ m.idem = d.idem
           /\ m.lote = l /\ m.delta = reingresos[d.idem][l]

\* 4. Toda baja de Lote tiene su movimiento en el Historial, y todo
\*    movimiento de salida (salvo la sobreventa) tiene su baja.
BajaConMovimiento ==
  /\ \A b \in bajas : \E m \in SeqToSet(bdHist) : m.lote = b.lote /\ m.delta = b.delta
  /\ \A m \in SeqToSet(bdHist) :
       (m.delta < 0 /\ m.motivo /= SOBREVENTA) =>
         \E b \in bajas : b.lote = m.lote /\ b.delta = m.delta
===============================================================================
