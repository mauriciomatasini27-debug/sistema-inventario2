// PROTOTIPO (desechable) — Orquestador de las 3 variantes de /panel/productos (#577).
// Estado 100% en memoria; no escribe en base ni toca APIs reales.
import { useCallback, useEffect, useState } from "react";
import {
  DESTINATARIOS_INICIALES,
  HISTORIAL_ALERTAS_INICIAL,
  PRODUCTOS_INICIALES,
  REGLAS_PRECIO_INICIALES,
  redondearConPaso,
  type DestinatarioAlertaProto,
  type ProductoProto,
  type ReglasPrecioProto,
} from "./datos.js";
import {
  ContenidoDetalleProducto,
  HojaAccionesSecundarias,
  HojaBase,
  HojaEscaner,
  HojaImportarStock,
  HojaNuevoProducto,
  type AccionProductoDetalle,
} from "./HojasProto.js";
import type { SubAlertas, SubPrecios } from "./SeccionesSecundarias.js";
import { VariantA, type PropsVarianteProductos, type SeccionProductos } from "./VariantA.js";
import { VariantB } from "./VariantB.js";
import { VariantC } from "./VariantC.js";

export interface PropsProductosProtoApp {
  variante: "A" | "B" | "C";
  rol: "dueno" | "empleado";
  seccionInicial: SeccionProductos;
  subAlertasInicial: SubAlertas;
  subPreciosInicial: SubPrecios;
  abrirImportarInicial?: boolean;
}

const ETIQUETA_SEC: Record<SeccionProductos, string> = {
  catalogo: "Catálogo",
  alertas: "Alertas",
  precios: "Precios",
};

export function ProductosProtoApp({
  variante,
  rol,
  seccionInicial,
  subAlertasInicial,
  subPreciosInicial,
  abrirImportarInicial = false,
}: PropsProductosProtoApp) {
  const [seccion, setSeccion] = useState<SeccionProductos>(
    rol === "empleado" && seccionInicial === "precios" ? "catalogo" : seccionInicial,
  );
  const [subAlertas, setSubAlertas] = useState<SubAlertas>(subAlertasInicial);
  const [subPrecios, setSubPrecios] = useState<SubPrecios>(subPreciosInicial);

  const [productos, setProductos] = useState<ProductoProto[]>(() =>
    PRODUCTOS_INICIALES.map((p) => ({ ...p, lotes: [...p.lotes] })),
  );
  const [destinatarios, setDestinatarios] = useState<DestinatarioAlertaProto[]>(() =>
    DESTINATARIOS_INICIALES.map((d) => ({ ...d })),
  );
  const [reglas, setReglas] = useState<ReglasPrecioProto>({ ...REGLAS_PRECIO_INICIALES });

  const [skuDetalle, setSkuDetalle] = useState<string | null>(null);
  const [accionDetalle, setAccionDetalle] = useState<AccionProductoDetalle>("ninguna");
  const [hojaAcciones, setHojaAcciones] = useState(false);
  const [hojaNuevo, setHojaNuevo] = useState(false);
  const [hojaImportar, setHojaImportar] = useState(abrirImportarInicial);
  const [hojaEscaner, setHojaEscaner] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const productoActivo = skuDetalle
    ? (productos.find((p) => p.sku === skuDetalle) ?? null)
    : null;

  const emitirEstado = useCallback((contexto?: string, accion?: string) => {
    if (typeof document === "undefined") return;
    document.dispatchEvent(new CustomEvent("proto:estado", { detail: { contexto, accion } }));
  }, []);

  const notificar = useCallback(
    (texto: string) => {
      setToastMsg(texto);
      emitirEstado(undefined, texto);
    },
    [emitirEstado],
  );

  useEffect(() => {
    if (!toastMsg) return;
    const t = window.setTimeout(() => setToastMsg(null), 3200);
    return () => window.clearTimeout(t);
  }, [toastMsg]);

  const sincronizarUrl = useCallback((sec: SeccionProductos, sub?: string) => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (sec === "catalogo") {
      url.searchParams.delete("seccion");
      url.searchParams.delete("sub");
    } else {
      url.searchParams.set("seccion", sec);
      if (sub) url.searchParams.set("sub", sub);
    }
    url.searchParams.delete("accion");
    window.history.replaceState({}, "", url.toString());
  }, []);

  const cambiarSeccion = useCallback(
    (nueva: SeccionProductos) => {
      if (rol === "empleado" && nueva === "precios") return;
      setSeccion(nueva);
      const sub = nueva === "alertas" ? subAlertas : nueva === "precios" ? subPrecios : undefined;
      sincronizarUrl(nueva, sub);
      emitirEstado(`Productos · ${ETIQUETA_SEC[nueva]}`, "");
    },
    [rol, subAlertas, subPrecios, sincronizarUrl, emitirEstado],
  );

  const cambiarSubAlertas = useCallback(
    (s: SubAlertas) => {
      setSubAlertas(s);
      sincronizarUrl("alertas", s);
      emitirEstado(`Productos · Alertas (${s})`, "");
    },
    [sincronizarUrl, emitirEstado],
  );

  const cambiarSubPrecios = useCallback(
    (s: SubPrecios) => {
      setSubPrecios(s);
      sincronizarUrl("precios", s);
      emitirEstado(`Productos · Precios (${s})`, "");
    },
    [sincronizarUrl, emitirEstado],
  );

  const abrirProducto = useCallback(
    (p: ProductoProto, accion: AccionProductoDetalle = "ninguna") => {
      setSkuDetalle(p.sku);
      setAccionDetalle(accion);
      emitirEstado(undefined, `Ficha: ${p.nombre}`);
    },
    [emitirEstado],
  );

  const actualizarProducto = useCallback(
    (sku: string, cambios: Partial<ProductoProto>, resumen: string) => {
      setProductos((prev) => prev.map((p) => (p.sku === sku ? { ...p, ...cambios } : p)));
      notificar(resumen);
    },
    [notificar],
  );

  const crearProducto = useCallback(
    (nuevo: ProductoProto) => {
      setProductos((prev) => [nuevo, ...prev]);
      notificar(`Producto agregado: ${nuevo.nombre}`);
    },
    [notificar],
  );

  const importarDemo = useCallback(() => {
    setProductos((prev) => {
      const actualizados = prev.map((p) => {
        if (p.sku === "BEB-001") return { ...p, stock: p.stock + 12 };
        if (p.sku === "BEB-003") return { ...p, stock: p.stock + 18 };
        return p;
      });
      const yaExiste = actualizados.some((p) => p.sku === "ALM-990");
      if (yaExiste) return actualizados;
      return [
        {
          sku: "ALM-990",
          codigo: "7790150112345",
          nombre: "Café Instantáneo La Virginia 170 g",
          categoria: "Almacén",
          stock: 8,
          minStock: 4,
          reorderQty: 8,
          precioVenta: 5200,
          costo: 4000,
          recargoPct: 30,
          lotes: [],
        },
        ...actualizados,
      ];
    });
    notificar("Importación aplicada: +30 u. y 1 producto nuevo");
  }, [notificar]);

  const alternarPausaDest = useCallback(
    (id: string) => {
      setDestinatarios((prev) =>
        prev.map((d) => (d.id === id ? { ...d, pausado: !d.pausado } : d)),
      );
      notificar("Estado de destinatario actualizado");
    },
    [notificar],
  );

  const aplicarAjusteMasivo = useCallback(
    (pct: number) => {
      if (pct === 0) return;
      setProductos((prev) =>
        prev.map((p) => {
          if (p.precioVenta === null) return p;
          const nuevoPrecio = redondearConPaso(p.precioVenta * (1 + pct / 100), reglas.pasoRedondeo);
          return { ...p, precioVenta: nuevoPrecio };
        }),
      );
      notificar(`Ajuste ${pct > 0 ? `+${pct}` : pct}% aplicado a precios vigentes`);
    },
    [reglas.pasoRedondeo, notificar],
  );

  const guardarReglas = useCallback(
    (r: ReglasPrecioProto) => {
      setReglas(r);
      notificar(`Reglas guardadas: recargo ${r.recargoDefectoPct}% · redondeo $${r.pasoRedondeo}`);
    },
    [notificar],
  );

  const pendientesCount = productos.filter(
    (p) => p.precioVenta === null || p.codigo === null,
  ).length;

  const propsComunes: PropsVarianteProductos = {
    rol,
    seccion,
    subAlertas,
    subPrecios,
    productos,
    destinatarios,
    historial: HISTORIAL_ALERTAS_INICIAL,
    reglas,
    alCambiarSeccion: cambiarSeccion,
    alCambiarSubAlertas: cambiarSubAlertas,
    alCambiarSubPrecios: cambiarSubPrecios,
    alAbrirProducto: abrirProducto,
    alAbrirAcciones: () => setHojaAcciones(true),
    alAbrirNuevo: () => setHojaNuevo(true),
    alAbrirEscaner: () => setHojaEscaner(true),
    alAbrirImportar: () => setHojaImportar(true),
    alActualizarProducto: actualizarProducto,
    alAlternarPausaDest: alternarPausaDest,
    alAplicarAjusteMasivo: aplicarAjusteMasivo,
    alGuardarReglas: guardarReglas,
    alNotificar: notificar,
  };

  return (
    <div className="pp-shell-inner">
      {variante === "A" && <VariantA {...propsComunes} />}
      {variante === "B" && <VariantB {...propsComunes} />}
      {variante === "C" && <VariantC {...propsComunes} />}

      {toastMsg ? (
        <div className="pp-toast" role="status" aria-live="polite">
          {toastMsg}
        </div>
      ) : null}

      {/* Hoja inferior de detalle del producto (usada por A, B y por C en mobile) */}
      <HojaBase
        abierta={productoActivo !== null}
        titulo={productoActivo?.nombre ?? ""}
        subtitulo={
          productoActivo
            ? `${productoActivo.categoria} · SKU ${productoActivo.sku}`
            : undefined
        }
        detentInicial="medium"
        alCerrar={() => {
          setSkuDetalle(null);
          setAccionDetalle("ninguna");
        }}
      >
        {productoActivo ? (
          <ContenidoDetalleProducto
            producto={productoActivo}
            rol={rol}
            reglas={reglas}
            conPestanas={variante === "C"}
            accionInicial={accionDetalle}
            alActualizar={actualizarProducto}
            alNotificar={notificar}
          />
        ) : null}
      </HojaBase>

      <HojaAccionesSecundarias
        abierta={hojaAcciones}
        pendientesCount={pendientesCount}
        alCerrar={() => setHojaAcciones(false)}
        alElegir={(acc) => {
          setHojaAcciones(false);
          if (acc === "nuevo") setHojaNuevo(true);
          else if (acc === "escanear") setHojaEscaner(true);
          else if (acc === "importar") setHojaImportar(true);
          else if (acc === "pendientes") {
            const pend = productos.find((p) => p.precioVenta === null || p.codigo === null);
            if (pend) abrirProducto(pend, pend.precioVenta === null && rol === "dueno" ? "precio" : "codigo");
          }
        }}
      />

      <HojaNuevoProducto
        abierta={hojaNuevo}
        rol={rol}
        reglas={reglas}
        alCerrar={() => setHojaNuevo(false)}
        alCrear={crearProducto}
      />

      <HojaImportarStock
        abierta={hojaImportar}
        alCerrar={() => setHojaImportar(false)}
        alImportarDemo={importarDemo}
      />

      <HojaEscaner
        abierta={hojaEscaner}
        productos={productos}
        alCerrar={() => setHojaEscaner(false)}
        alEncontrar={(p) => abrirProducto(p, "ingreso")}
      />
    </div>
  );
}
