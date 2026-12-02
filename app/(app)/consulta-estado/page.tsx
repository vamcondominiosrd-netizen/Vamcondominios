"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  BarChart3,
  ClipboardCheck,
  FileText,
  Filter,
  Printer,
  RefreshCw,
  Search,
  WalletCards,
} from "lucide-react";

import { supabase } from "@/app/lib/supabaseClient";

import PageContainer from "@/components/vam/enterprise/PageContainer";
import ModuleMenu from "@/components/vam/enterprise/ModuleMenu";
import ModuleToolbar from "@/components/vam/enterprise/ModuleToolbar";
import ModuleActions from "@/components/vam/enterprise/ModuleActions";
import SectionCard from "@/components/vam/enterprise/SectionCard";
import EmptyState from "@/components/vam/enterprise/EmptyState";

const MODULO_NOMBRE = "Estado de Cuenta Financiero";
const MODULO_VERSION = "v2.0.2";
const MODULO_FECHA = "02/12/2026";

type Unidad = {
  id: number;
  codigo: string;
  tipo: string | null;
  cuota_mensual_actual: number | null;
  activa: boolean | null;
};

type PropietarioApartamento = {
  id: number;
  condominio_id: number;
  no_apartamento: string | null;
  nombre_propietario: string | null;
  cedula: string | null;
  telefono: string | null;
  correo: string | null;
  estado: string | null;
};

type Cargo = {
  id: number;
  periodo: string | null;
  concepto: string | null;
  monto: number | null;
  monto_pagado: number | null;
  balance: number | null;
  estado: string | null;
  fecha_pago: string | null;
  fecha_vencimiento?: string | null;
  tipo_cargo?: string | null;
  fecha_fuente?: "APLICACION" | "IDENTIFICADO" | "PERIODO" | "NO_VINCULADA";
  fechas_multiples?: number;
};

type PagoReal = {
  id: number;
  fecha_pago: string | null;
  monto: number | null;
  periodo: string | null;
  referencia: string | null;
  descripcion: string | null;
  origen: string | null;
  pago_identificado_id: number | null;
  periodo_identificado?: string | null;
};

type SaldoInicial = {
  id: number;
  monto_original: number | null;
  monto_pagado: number | null;
  balance: number;
  estado: string | null;
  fecha_corte: string | null;
};

type AplicacionInicial = {
  id: number;
  saldo_inicial_id: number;
  pago_id: number;
  monto_aplicado: number;
  fecha_aplicacion: string | null;
  observacion: string | null;
};

type AplicacionHistorica = {
  id: number;
  pago_id: number;
  monto_aplicado: number;
  origen: "CARGO" | "SALDO_INICIAL";
  concepto: string;
  periodo: string | null;
  fecha_aplicacion: string | null;
};

type AplicacionDetallePago = {
  id: number;
  pago_id: number;
  cargo_periodico_id: number | null;
  monto_aplicado: number;
  cargo: {
    periodo: string | null;
    concepto: string | null;
    tipo_cargo: string | null;
  } | null;
};

function nombreConceptoPago(cargo: AplicacionDetallePago["cargo"]): string {
  const tipo = normalizar(cargo?.tipo_cargo);
  if (tipo === "GAS") return "Consumo de gas";
  if (tipo === "ORDINARIO" || tipo === "MANTENIMIENTO") return "Mantenimiento";
  if (tipo === "SALDO_INICIAL") return "Saldo inicial";
  return cargo?.concepto || "Cargo aplicado";
}

function dinero(valor: number | null | undefined) {
  return Number(valor || 0).toLocaleString("es-DO", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function normalizar(valor: string | null | undefined) {
  return String(valor || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
}

function formatoFecha(fecha: string | null | undefined) {
  if (!fecha) return "-";

  const limpia = String(fecha).slice(0, 10);
  const [anio, mes, dia] = limpia.split("-");

  if (!anio || !mes || !dia) return String(fecha);

  return `${dia}/${mes}/${anio}`;
}

function periodoBonito(periodo: string | null | undefined) {
  if (!periodo) return "-";

  const [anio, mes] = String(periodo).split("-");
  const meses = [
    "Enero",
    "Febrero",
    "Marzo",
    "Abril",
    "Mayo",
    "Junio",
    "Julio",
    "Agosto",
    "Septiembre",
    "Octubre",
    "Noviembre",
    "Diciembre",
  ];

  const indice = Number(mes || 0) - 1;
  if (!anio || indice < 0 || indice > 11) return String(periodo);

  return `${meses[indice]} ${anio}`;
}

// La deuda inicial se identifica únicamente cuando existe un cargo explícito.
// No se reconstruye a partir de pagos anteriores ni se duplica en los totales.
function esCargoDeudaInicial(cargo: Pick<Cargo, "concepto">) {
  const concepto = String(cargo.concepto || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
  return /\b(SALDO\s+INICIAL|DEUDA\s+INICIAL|BALANCE\s+INICIAL|ARRASTRE\s+DE\s+DEUDA)\b/.test(concepto);
}

function grupoCargo(c:Cargo) {
  const t=normalizar(c.tipo_cargo);
  if(t==="SALDO_INICIAL" || esCargoDeudaInicial(c)) return "Deuda inicial";
  if(t==="GAS") return "Gas";
  if(t==="ORDINARIO" || t==="MANTENIMIENTO") return "Mantenimiento";
  if(t==="MORA") return "Mora";
  if(t==="EXTRAORDINARIO") return "Extraordinario";
  if(t.includes("EXONERACION") || Number(c.monto)<0) return "Ajustes y exoneraciones";
  return "Otros cargos";
}

export default function ConsultaEstadoPage() {
  const [unidades, setUnidades] = useState<Unidad[]>([]);
  const [propietarios, setPropietarios] = useState<PropietarioApartamento[]>(
    [],
  );
  const [cargos, setCargos] = useState<Cargo[]>([]);
  const [saldosIniciales, setSaldosIniciales] = useState<SaldoInicial[]>([]);
  const [creditosApertura, setCreditosApertura] = useState<{id:number; monto_original:number; monto_disponible:number; concepto:string; estado:string}[]>([]);
  const [consultaRealizada, setConsultaRealizada] = useState(false);

  const [condominioId, setCondominioId] = useState("");
  const [condominioNombre, setCondominioNombre] = useState("");
  const [condominioRnc, setCondominioRnc] = useState("");
  const [impresionMontada, setImpresionMontada] = useState(false);

  useEffect(() => {
    setImpresionMontada(true);
  }, []);

  const [unidadId, setUnidadId] = useState("");
  const [busqueda, setBusqueda] = useState("");

  const [mensaje, setMensaje] = useState("");
  const [loading, setLoading] = useState(false);
  const [cargandoBase, setCargandoBase] = useState(false);
  const [saldoFavorDisponible, setSaldoFavorDisponible] = useState(0);
  const [pagosReales, setPagosReales] = useState<PagoReal[]>([]);
  const [aplicacionesDetallePagos, setAplicacionesDetallePagos] = useState<AplicacionDetallePago[]>([]);
  const [aplicacionesIniciales, setAplicacionesIniciales] = useState<AplicacionInicial[]>([]);
  const [alertaDetallePagos, setAlertaDetallePagos] = useState("");
  const [alertaFechas, setAlertaFechas] = useState("");

  useEffect(() => {
    const idGuardado = localStorage.getItem("condominio_id") || "";
    const nombreGuardado =
      localStorage.getItem("condominio_nombre") ||
      localStorage.getItem("condominio") ||
      "";

    setCondominioId(idGuardado);
    setCondominioNombre(nombreGuardado);
    setCondominioRnc(idGuardado === "1" ? "430289002" : "");

    if (!idGuardado) {
      setMensaje(
        "No hay condominio seleccionado en la sesión. Debe iniciar sesión nuevamente.",
      );
      return;
    }

    cargarBase(idGuardado);
    // El RNC es propio de cada condominio, no de VAM.
    // Se recupera de su registro cuando está disponible; no se inventa para otros condominios.
    async function cargarIdentificacionCondominio() {
      const { data, error } = await supabase
        .from("condominios")
        .select("*")
        .eq("id", Number(idGuardado))
        .maybeSingle();

      if (error || !data) {
        if (error) console.warn("No se pudo consultar el RNC del condominio:", error.message);
        return;
      }

      const registro = data as Record<string, unknown>;
      const nombre = String(registro.nombre || "").trim();
      const rnc = String(registro.rnc || registro.RNC || "").trim();
      if (nombre) setCondominioNombre(nombre);
      if (rnc) setCondominioRnc(rnc);
    }
    void cargarIdentificacionCondominio();
  }, []);

  async function cargarBase(id: string) {
    setCargandoBase(true);
    setUnidadId("");
    setCargos([]);
    setSaldosIniciales([]);
    setConsultaRealizada(false);
    setSaldoFavorDisponible(0);
    setCreditosApertura([]);
    setPagosReales([]);
    setAplicacionesDetallePagos([]);
    setAplicacionesIniciales([]);
    setAlertaDetallePagos("");
    setAlertaFechas("");
    setMensaje("");

    await Promise.all([cargarUnidades(id), cargarPropietarios(id)]);

    setCargandoBase(false);
  }

  async function cargarUnidades(id: string) {
    const { data, error } = await supabase
      .from("unidades")
      .select("id, codigo, tipo, cuota_mensual_actual, activa")
      .eq("condominio_id", Number(id))
      .eq("activa", true)
      .order("codigo", { ascending: true });

    if (error) {
      setMensaje("Error cargando unidades: " + error.message);
      setUnidades([]);
      return;
    }

    setUnidades((data as Unidad[]) || []);
  }

  async function cargarPropietarios(id: string) {
    const { data, error } = await supabase
      .from("propietarios_apartamentos")
      .select(
        "id, condominio_id, no_apartamento, nombre_propietario, cedula, telefono, correo, estado",
      )
      .eq("condominio_id", Number(id))
      .order("no_apartamento", { ascending: true });

    if (error) {
      setMensaje("Error cargando propietarios: " + error.message);
      setPropietarios([]);
      return;
    }

    setPropietarios((data as PropietarioApartamento[]) || []);
  }

  async function consultarEstado(idUnidad?: string) {
    const unidadConsulta = idUnidad || unidadId;
    if (!condominioId || !unidadConsulta) {
      setMensaje("Debe seleccionar una unidad/apartamento.");
      return;
    }

    setLoading(true);
    setMensaje("");
    setCargos([]);
    setSaldosIniciales([]);
    setConsultaRealizada(false);
    setPagosReales([]);
    setAplicacionesDetallePagos([]);
    setAplicacionesIniciales([]);
    setAlertaDetallePagos("");
    setSaldoFavorDisponible(0);
    setCreditosApertura([]);
    setAlertaFechas("");

    try {
      const { data, error } = await supabase
        .from("cargos_periodicos")
        .select("id, periodo, concepto, monto, monto_pagado, balance, estado, tipo_cargo, fecha_vencimiento")
        .eq("condominio_id", Number(condominioId))
        .eq("unidad_id", Number(unidadConsulta))
        .order("periodo", { ascending: true });

      if (error) throw new Error("Error consultando cargos: " + error.message);
      const cargosBase = (data || []) as Omit<Cargo, "fecha_pago">[];
      const [pagosResult, aplicacionesResult, creditosResult, inicialesResult, inicialesAplicacionesResult] = await Promise.all([
        supabase
          .from("pagos")
          .select("id, fecha_pago, monto, periodo, referencia, descripcion, origen, pago_identificado_id")
          .eq("condominio_id", Number(condominioId))
          .eq("unidad_id", Number(unidadConsulta))
          .order("fecha_pago", { ascending: true })
          .order("id", { ascending: true }),
        supabase
          .from("pagos_aplicaciones")
          .select("cargo_periodico_id, pago_id, monto_aplicado, observacion")
          .eq("condominio_id", Number(condominioId)).eq("unidad_id", Number(unidadConsulta))
          .in("cargo_periodico_id", cargosBase.length ? cargosBase.map((cargo) => Number(cargo.id)) : [-1]),
        supabase
          .from("creditos_propietarios")
          .select("id, monto_original, monto_disponible, concepto, estado, pago_id")
          .eq("condominio_id", Number(condominioId))
          .eq("unidad_id", Number(unidadConsulta))
          ,
        supabase.from("saldos_iniciales_propietarios")
          .select("id, monto_original, monto_pagado, balance, estado, fecha_corte")
          .eq("condominio_id", Number(condominioId))
          .eq("unidad_id", Number(unidadConsulta))
          ,
        supabase.from("saldos_iniciales_aplicaciones")
          .select("id, saldo_inicial_id, pago_id, monto_aplicado, fecha_aplicacion, observacion")
          .eq("condominio_id", Number(condominioId))
          .eq("unidad_id", Number(unidadConsulta))
          .order("fecha_aplicacion", { ascending: true })
          .order("id", { ascending: true }),

      ]);

      if (pagosResult.error) throw new Error("Error consultando pagos reales: " + pagosResult.error.message);
      if (aplicacionesResult.error) throw new Error("Error consultando aplicaciones: " + aplicacionesResult.error.message);
      if (creditosResult.error) throw new Error("Error consultando créditos: " + creditosResult.error.message);
      if (inicialesResult.error) throw new Error("Error consultando saldos iniciales: " + inicialesResult.error.message);
      if (inicialesAplicacionesResult.error) throw new Error("Error consultando aplicaciones a saldos iniciales: " + inicialesAplicacionesResult.error.message);
      setAplicacionesIniciales(((inicialesAplicacionesResult.data || []) as any[]).map(fila => ({
        id: Number(fila.id),
        saldo_inicial_id: Number(fila.saldo_inicial_id),
        pago_id: Number(fila.pago_id),
        monto_aplicado: Number(fila.monto_aplicado || 0),
        fecha_aplicacion: fila.fecha_aplicacion || null,
        observacion: fila.observacion || null,
      })));
      setSaldosIniciales(((inicialesResult.data || []) as SaldoInicial[]).filter(item => !["ANULADO", "CANCELADO"].includes(normalizar(item.estado))));
      setCreditosApertura((creditosResult.data || []).filter(c => c.pago_id == null && /APERTURA/i.test(c.concepto || "") && ["DISPONIBLE", "APLICADO", "PARCIAL"].includes(normalizar(c.estado))));

      const pagosUnidad = (pagosResult.data || []) as PagoReal[];

      // Detalle histórico: se consulta por ID de pago (no solo por cargos vigentes),
      // para registrar una única vez cada depósito aunque cubra mantenimiento y gas.
      // No se generan ni modifican aplicaciones; este reporte es 100% lectura.
      if (pagosUnidad.length > 0) {
        const idsPagos = pagosUnidad.map((p) => Number(p.id));
        const { data: detalleData, error: detalleError } = await supabase
          .from("pagos_aplicaciones")
          .select(`
            id, pago_id, cargo_periodico_id, monto_aplicado,
            cargos_periodicos (periodo, concepto, tipo_cargo)
          `)
          .eq("condominio_id", Number(condominioId)).eq("unidad_id", Number(unidadConsulta))
          .in("pago_id", idsPagos)
          .order("id", { ascending: true });

        if (detalleError) {
          setAlertaDetallePagos(
            "No se pudo consultar el desglose de aplicaciones: " + detalleError.message +
            ". Los importes recibidos se muestran, pero su distribución no está verificada."
          );
        } else {
          const registros: AplicacionDetallePago[] = ((detalleData || []) as any[]).map((fila) => {
            const vinculo = Array.isArray(fila.cargos_periodicos)
              ? fila.cargos_periodicos[0] || null
              : fila.cargos_periodicos || null;
            return {
              id: Number(fila.id),
              pago_id: Number(fila.pago_id),
              cargo_periodico_id: fila.cargo_periodico_id == null ? null : Number(fila.cargo_periodico_id),
              monto_aplicado: Number(fila.monto_aplicado || 0),
              cargo: vinculo ? {
                periodo: vinculo.periodo || null,
                concepto: vinculo.concepto || null,
                tipo_cargo: vinculo.tipo_cargo || null,
              } : null,
            };
          });
          setAplicacionesDetallePagos(registros);
        }
      }

      const mapaPagos = new Map(pagosUnidad.map((pago) => [Number(pago.id), pago]));
      const identificadosIds = Array.from(new Set(pagosUnidad
        .map((pago) => Number(pago.pago_identificado_id || 0))
        .filter((id) => id > 0)));
      const identificados = new Map<number, { periodo: string | null; fecha_posteo: string | null }>();

      if (identificadosIds.length) {
        const { data: identificadosData, error: identificadosError } = await supabase
          .from("pagos_identificados")
          .select("id, periodo, fecha_posteo")
          .eq("condominio_id", Number(condominioId)).eq("unidad_id", Number(unidadConsulta))
          .in("id", identificadosIds);
        if (identificadosError) {
          // No inventamos fechas si el identificador bancario no puede consultarse.
          setAlertaFechas("No se pudo consultar la identificación de algunos pagos bancarios. Revise el detalle de depósitos.");
        } else {
          (identificadosData || []).forEach((fila: any) => {
            identificados.set(Number(fila.id), {
              periodo: fila.periodo ? String(fila.periodo) : null,
              fecha_posteo: fila.fecha_posteo ? String(fila.fecha_posteo).slice(0, 10) : null,
            });
          });
        }
      }

      const fechasPorCargo = new Map<number, Array<{ fecha: string; origen: Cargo["fecha_fuente"] }>>();
      const pagosConAplicacion = new Set<number>();
      const pagosAplicadosAlSaldoInicial = new Set<number>(
        ((inicialesAplicacionesResult.data || []) as any[])
          .map(fila => Number(fila.pago_id || 0))
          .filter(id => id > 0)
      );
      for (const aplicacion of (aplicacionesResult.data || []) as any[]) {
        const cargoId = Number(aplicacion.cargo_periodico_id || 0);
        const pagoId = Number(aplicacion.pago_id || 0);
        const pagoAsociado = mapaPagos.get(pagoId);
        if (!cargoId || !pagoAsociado) continue;
        pagosConAplicacion.add(pagoId);
        const fecha = String(pagoAsociado.fecha_pago || "").slice(0, 10);
        if (!fecha) continue;
        const lista = fechasPorCargo.get(cargoId) || [];
        lista.push({ fecha, origen: "APLICACION" });
        fechasPorCargo.set(cargoId, lista);
      }

      // Respaldo para cargos anteriores a pagos_aplicaciones: usar SOLO períodos
      // explícitos en el pago o en pagos_identificados; nunca deducir el mes
      // desde la fecha del banco ni repartir depósitos a meses arbitrarios.
      const cargoPorPeriodo = new Map<string, number[]>();
      for (const cargo of cargosBase) {
        const clave = String(cargo.periodo || "").trim();
        if (!clave) continue;
        cargoPorPeriodo.set(clave, [...(cargoPorPeriodo.get(clave) || []), cargo.id]);
      }
      for (const pagoReal of pagosUnidad) {
        // Nunca atribuir a septiembre u otro cargo un depósito que se vinculó
        // formalmente a la deuda inicial, aunque la descripción diga "mantenimiento".
        if (pagosConAplicacion.has(Number(pagoReal.id)) ||
            pagosAplicadosAlSaldoInicial.has(Number(pagoReal.id))) continue;
        const identificacion = identificados.get(Number(pagoReal.pago_identificado_id || 0));
        const periodo = String(pagoReal.periodo || identificacion?.periodo || "").trim();
        const periodos = periodo.split(",").map((item) => item.trim()).filter(Boolean);
        // Sin asignación inequívoca no mostramos una fecha como si estuviera
        // vinculada al cargo: la fecha del depósito queda en el detalle real.
        if (periodos.length !== 1 || !/^\d{4}-(0[1-9]|1[0-2])$/.test(periodos[0])) continue;
        const candidatos = cargoPorPeriodo.get(periodos[0]) || [];
        if (candidatos.length !== 1) continue;
        const fecha = String(pagoReal.fecha_pago || identificacion?.fecha_posteo || "").slice(0, 10);
        if (!fecha) continue;
        const cargoId = candidatos[0];
        // No atribuir el depósito completo a un solo cargo si supera mucho la
        // cuota y no existe distribución documental por períodos.
        const cargo = cargosBase.find((c) => c.id === cargoId);
        if (Number(pagoReal.monto || 0) > Number(cargo?.monto || 0) * 1.1) continue;
        const lista = fechasPorCargo.get(cargoId) || [];
        lista.push({ fecha, origen: pagoReal.periodo ? "PERIODO" : "IDENTIFICADO" });
        fechasPorCargo.set(cargoId, lista);
      }

      const cargosConFecha: Cargo[] = cargosBase.map((cargo) => {
        const vinculadas = fechasPorCargo.get(Number(cargo.id)) || [];
        const fechas = Array.from(new Set(vinculadas.map((item) => item.fecha))).sort();
        const fechaFuente = vinculadas.some((item) => item.origen === "APLICACION")
          ? "APLICACION"
          : vinculadas[0]?.origen || "NO_VINCULADA";
        return {
          ...cargo,
          // Una fecha de depósito no representa pago de un cargo sin importe aplicado.
          fecha_pago: Number(cargo.monto_pagado || 0) > 0 ? fechas.at(-1) || null : null,
          fecha_fuente: fechaFuente,
          fechas_multiples: fechas.length,
        };
      });

      setCargos(cargosConFecha);
      setPagosReales(pagosUnidad.map((registro) => ({
        ...registro,
        periodo_identificado: identificados.get(Number(registro.pago_identificado_id || 0))?.periodo || null,
      })));
      setSaldoFavorDisponible((creditosResult.data || []).filter(c => normalizar(c.estado) === "DISPONIBLE" && Number(c.monto_disponible) > 0).reduce(
        (sum: number, credito: any) => sum + Number(credito.monto_disponible || 0), 0,
      ));
      setConsultaRealizada(true);
    } catch (error: any) {
      setMensaje(error?.message || "No se pudo consultar el estado de cuenta.");
    } finally {
      setLoading(false);
    }
  }

  async function refrescar() {
    if (!condominioId || loading) return;
    // Refrescar no debe borrar la unidad escogida.
    await Promise.all([cargarUnidades(condominioId), cargarPropietarios(condominioId)]);
    if (unidadId) await consultarEstado(unidadId);
  }

  function limpiarConsulta() {
    setUnidadId("");
    setCargos([]);
    setSaldosIniciales([]);
    setConsultaRealizada(false);
    setSaldoFavorDisponible(0);
    setCreditosApertura([]);
    setPagosReales([]);
    setAplicacionesDetallePagos([]);
    setAplicacionesIniciales([]);
    setAlertaDetallePagos("");
    setAlertaFechas("");
    setMensaje("");
    setBusqueda("");
  }

  function imprimirEstado() {
    window.print();
  }

  function obtenerPropietario(unidad: Unidad | null) {
    if (!unidad) return null;

    return (
      propietarios.find(
        (p) => normalizar(p.no_apartamento) === normalizar(unidad.codigo),
      ) || null
    );
  }

  const unidadesFiltradas = useMemo(() => {
    const texto = busqueda.toLowerCase().trim();

    if (!texto) return unidades;

    return unidades.filter((unidad) => {
      const propietario = obtenerPropietario(unidad);

      const combinado = `
        ${unidad.codigo || ""}
        ${unidad.tipo || ""}
        ${propietario?.nombre_propietario || ""}
        ${propietario?.cedula || ""}
        ${propietario?.telefono || ""}
        ${propietario?.correo || ""}
      `.toLowerCase();

      return combinado.includes(texto);
    });
  }, [unidades, propietarios, busqueda]);

  const unidadSeleccionada = useMemo(() => {
    return unidades.find((u) => String(u.id) === String(unidadId)) || null;
  }, [unidades, unidadId]);

  const propietarioSeleccionado = useMemo(() => {
    return obtenerPropietario(unidadSeleccionada);
  }, [unidadSeleccionada, propietarios]);

  // Cada pago se cuenta una sola vez como recibido, aunque se aplique a
  // mantenimiento, gas y/o deuda inicial. Las aplicaciones se presentan aparte.
  const pagosConDetalle = useMemo(() => {
    const indice = new Map<number, AplicacionHistorica[]>();
    for (const aplicacion of aplicacionesDetallePagos) {
      const lista = indice.get(aplicacion.pago_id) || [];
      lista.push({
        id: aplicacion.id,
        pago_id: aplicacion.pago_id,
        monto_aplicado: Number(aplicacion.monto_aplicado || 0),
        origen: "CARGO",
        concepto: nombreConceptoPago(aplicacion.cargo),
        periodo: aplicacion.cargo?.periodo || null,
        fecha_aplicacion: null,
      });
      indice.set(aplicacion.pago_id, lista);
    }
    for (const aplicacion of aplicacionesIniciales) {
      const lista = indice.get(aplicacion.pago_id) || [];
      const saldo = saldosIniciales.find(s => s.id === aplicacion.saldo_inicial_id);
      lista.push({
        id: aplicacion.id,
        pago_id: aplicacion.pago_id,
        monto_aplicado: Number(aplicacion.monto_aplicado || 0),
        origen: "SALDO_INICIAL",
        concepto: "Saldo de apertura",
        periodo: saldo?.fecha_corte || null,
        fecha_aplicacion: aplicacion.fecha_aplicacion,
      });
      indice.set(aplicacion.pago_id, lista);
    }
    return [...pagosReales]
      .sort((a, b) =>
        String(a.fecha_pago || "").localeCompare(String(b.fecha_pago || "")) || a.id - b.id
      )
      .map(pago => {
        const aplicaciones = indice.get(Number(pago.id)) || [];
        const aplicado = aplicaciones.reduce((sum, app) => sum + app.monto_aplicado, 0);
        const recibido = Number(pago.monto || 0);
        return { ...pago, aplicaciones, aplicado, recibido, diferencia: recibido - aplicado };
      });
  }, [pagosReales, aplicacionesDetallePagos, aplicacionesIniciales, saldosIniciales]);

  const totalRecibidoHistorico = pagosConDetalle.reduce((suma, pago) => suma + pago.recibido, 0);
  const totalAplicadoHistorico = pagosConDetalle.reduce((suma, pago) => suma + pago.aplicado, 0);
  const activos = cargos.filter(c => !["ANULADO", "CANCELADO"].includes(normalizar(c.estado)));
  const inicialesDuplicables = activos.filter(c => esCargoDeudaInicial(c) || normalizar(c.tipo_cargo) === "SALDO_INICIAL");
  const conflictoInicial = saldosIniciales.length > 0 && inicialesDuplicables.length > 0;
  // Fechas de depósitos con aplicación documental; no inferir fechas de créditos.
  const fechasPagoPorFila = new Map<string, Set<string>>();
  const pagosPorId = new Map(pagosReales.map(p => [Number(p.id), p]));
  const agregarFechaPago = (clave: string, pagoId: number, monto: number) => {
    const fecha = pagosPorId.get(Number(pagoId))?.fecha_pago?.slice(0, 10);
    if (!fecha || Number(monto) <= 0) return;
    const fechas = fechasPagoPorFila.get(clave) || new Set<string>();
    fechas.add(fecha);
    fechasPagoPorFila.set(clave, fechas);
  };
  aplicacionesDetallePagos.forEach(a => agregarFechaPago(`c-${a.cargo_periodico_id}`, a.pago_id, a.monto_aplicado));
  aplicacionesIniciales.forEach(a => agregarFechaPago(`s-${a.saldo_inicial_id}`, a.pago_id, a.monto_aplicado));
  const fechasDocumentadas = (clave: string) => Array.from(fechasPagoPorFila.get(clave) || []).sort();
  const filas = [...saldosIniciales.map(c => ({key:`s-${c.id}`, grupo:"Deuda inicial", concepto:`Saldo inicial al ${formatoFecha(c.fecha_corte)}`, periodo:c.fecha_corte || "", monto:Number(c.monto_original || 0), aplicado:Number(c.monto_pagado || 0), balance:Number(c.balance || 0), vence:null as string | null})), ...activos.map(c => ({key:`c-${c.id}`, grupo:grupoCargo(c), concepto:`${grupoCargo(c) === "Otros cargos" || grupoCargo(c) === "Ajustes y exoneraciones" ? c.concepto || grupoCargo(c) : grupoCargo(c)} · ${periodoBonito(c.periodo)}`, periodo:c.periodo || "", monto:Number(c.monto || 0), aplicado:Number(c.monto_pagado || 0), balance:Number(c.balance || 0), vence:c.fecha_vencimiento || null}))];
  const grupos = ["Deuda inicial", "Gas", "Mantenimiento", "Mora", "Extraordinario", "Ajustes y exoneraciones", "Otros cargos"].map(nombre => ({nombre, filas:filas.filter(f=>f.grupo===nombre).sort((a,b)=>a.periodo.localeCompare(b.periodo))})).filter(g=>g.filas.length);
  const sumar = (items:typeof filas, campo:"monto"|"aplicado"|"balance") => items.reduce((n,f)=>n+Math.round(f[campo]*100),0)/100;
  const balancePendiente = sumar(filas,"balance");
  const totalFacturado = sumar(filas,"monto");
  const totalAplicado = sumar(filas,"aplicado");
  const hoy = new Intl.DateTimeFormat("en-CA", {timeZone:"America/Santo_Domingo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const vencido = sumar(filas.filter(f=>f.balance>0 && f.vence && f.vence<hoy),"balance");
  const sinVencimiento = sumar(filas.filter(f=>f.balance>0 && !f.vence),"balance");
  const porVencer = sumar(filas.filter(f=>f.balance>0 && f.vence && f.vence>=hoy),"balance");
  const aperturaOriginal = creditosApertura.reduce((n,c)=>n+Number(c.monto_original || 0),0);
  const aperturaDisponible = creditosApertura.reduce((n,c)=>n+Number(c.monto_disponible || 0),0);
  const diferencia = Math.round((totalFacturado-totalAplicado-balancePendiente)*100)/100;
  const posiblesDuplicados = activos.some((c,i)=>activos.slice(i+1).some(d=>grupoCargo(c)===grupoCargo(d) && c.periodo===d.periodo && Number(c.monto)===Number(d.monto)));
  const revisar = conflictoInicial || posiblesDuplicados || Math.abs(diferencia)>0.009 || filas.some(f=>f.balance<0) || !!alertaDetallePagos;
  const filasApertura = filas.filter(f=>f.grupo==="Deuda inicial");
  const saldoApertura = sumar(filasApertura,"monto");
  const cargosPosteriores = filas.filter(f=>f.grupo!=="Deuda inicial");
  const mesValido = (v:string) => /^\d{4}-(0[1-9]|1[0-2])/.test(v);
  const corteApertura = filasApertura[0]?.periodo || "";
  const puedeEvolucion = !revisar && filasApertura.length===1 && filasApertura[0].key.startsWith("s-") && mesValido(corteApertura) && aperturaOriginal===0 && saldoFavorDisponible===0 && cargosPosteriores.every(f=>mesValido(f.periodo) && f.periodo.slice(0,7)>corteApertura.slice(0,7)) && pagosConDetalle.every(p=>mesValido(p.fecha_pago || "") && (p.fecha_pago || "")>corteApertura && Math.abs(p.diferencia)<0.01) && Math.abs(totalFacturado-totalRecibidoHistorico-balancePendiente)<0.01;
  const mesesMovimientos = Array.from(new Set([...cargosPosteriores.map(f=>f.periodo.slice(0,7)),...pagosConDetalle.map(p=>(p.fecha_pago || "").slice(0,7))])).sort();
  let acumuladoCentavos = Math.round(saldoApertura*100);
  const evolucion = puedeEvolucion ? mesesMovimientos.map(mes=>{
    const cargosMes = sumar(cargosPosteriores.filter(f=>f.periodo.slice(0,7)===mes),"monto");
    const pagosMes = pagosConDetalle.filter(p=>(p.fecha_pago || "").slice(0,7)===mes).reduce((n,p)=>n+Math.round(p.recibido*100),0)/100;
    acumuladoCentavos += Math.round(cargosMes*100)-Math.round(pagosMes*100);
    return {mes,cargosMes,pagosMes,balance:acumuladoCentavos/100};
  }) : [];
  const reporte = () => (
    <article className="vam-report">
      <header className="vam-brand"><img src="/logo-vam-estado.jpg" alt="VAM" onError={e=>{e.currentTarget.style.display="none";}}/><div><strong>VAM · ADMINISTRACIÓN DE CONDOMINIOS</strong><h1>ESTADO DE CUENTA</h1><div>{condominioNombre}</div>{condominioRnc && <div>RNC: {condominioRnc}</div>}</div></header>
      <div className="vam-owner"><strong>{propietarioSeleccionado?.nombre_propietario || "Propietario no registrado"} · {unidadSeleccionada?.codigo}</strong><span>Consulta actual: {formatoFecha(hoy)} · RD$</span></div>
      {revisar && <p className="vam-warning">REVISIÓN ADMINISTRATIVA REQUERIDA. {conflictoInicial && "Coexisten saldos iniciales y cargos de apertura; no se ha confirmado su correspondencia. "}{posiblesDuplicados && "Existen posibles cargos duplicados. "}{filas.some(f=>f.balance<0) && "Existen ajustes con balance negativo; verificar su tratamiento. "}{Math.abs(diferencia)>0.009 && `Diferencia contable: RD$ ${dinero(diferencia)}. `}{alertaDetallePagos}</p>}
      <div className="vam-total"><span>{revisar ? "BALANCE REGISTRADO · POR VALIDAR" : "BALANCE TOTAL PENDIENTE"}</span><strong>RD$ {dinero(balancePendiente)}</strong></div>
      {creditosApertura.length>0 && <section><h2>CRÉDITO DE APERTURA</h2><p>Original: RD$ {dinero(aperturaOriginal)} · Utilizado según saldo registrado: RD$ {dinero(aperturaOriginal-aperturaDisponible)} · Disponible: RD$ {dinero(aperturaDisponible)}</p></section>}
      {filas.some(f=>f.grupo==="Deuda inicial") && <section><h2>SALDO DE APERTURA</h2><table><tbody>{filas.filter(f=>f.grupo==="Deuda inicial").map(f=><tr key={f.key}><td>{f.concepto.replace("Saldo inicial", "Saldo anterior")}</td><td>{dinero(f.monto)}</td></tr>)}</tbody><tfoot><tr><td>Total saldo de apertura original</td><td>{dinero(sumar(filas.filter(f=>f.grupo==="Deuda inicial"),"monto"))}</td></tr></tfoot></table><p>Los abonos a este saldo se detallan en el historial de pagos. El saldo de apertura no representa la deuda total actual.</p></section>}
      {grupos.filter(g=>g.nombre!=="Deuda inicial").map(g=><section key={g.nombre}><h2>{g.nombre.toUpperCase()}</h2><table><thead><tr><th>Concepto</th><th>Cargo</th><th>Aplicado</th><th>Fecha de pago</th><th>Pendiente</th></tr></thead><tbody>{g.filas.map(f=><tr key={f.key}><td>{f.concepto}</td><td>{dinero(f.monto)}</td><td>{dinero(f.aplicado)}</td><td className="vam-dates">{fechasDocumentadas(f.key).length ? fechasDocumentadas(f.key).map(fecha => <div key={fecha}>{formatoFecha(fecha)}</div>) : f.aplicado > 0 ? "Sin fecha vinculada" : "—"}</td><td className={f.balance>0?"vam-due":""}>{dinero(f.balance)}</td></tr>)}</tbody><tfoot><tr><td>Subtotal</td><td>{dinero(sumar(g.filas,"monto"))}</td><td>{dinero(sumar(g.filas,"aplicado"))}</td><td></td><td>{dinero(sumar(g.filas,"balance"))}</td></tr></tfoot></table></section>)}
      <section><h2>PAGOS RECIBIDOS Y DISTRIBUCIÓN</h2>{alertaFechas && <p>{alertaFechas}</p>}{!pagosConDetalle.length && <p>No hay pagos registrados.</p>}{pagosConDetalle.map(p=><div className="vam-payment" key={p.id}><strong>{formatoFecha(p.fecha_pago)} · Ref. {p.referencia || "—"} · Recibido RD$ {dinero(p.recibido)}</strong><table><thead><tr><th>Concepto de aplicación</th><th>Monto aplicado</th></tr></thead><tbody>{p.aplicaciones.map(a=><tr key={`${a.origen}-${a.id}`}><td>Abono a {a.concepto.toLocaleLowerCase("es-DO")} · {a.origen==="SALDO_INICIAL"?formatoFecha(a.periodo):periodoBonito(a.periodo)}</td><td>{dinero(a.monto_aplicado)}</td></tr>)}<tr><td>Total aplicado del pago</td><td>{dinero(p.aplicado)}</td></tr>{Math.abs(p.diferencia)>0.009 && <tr><td>Diferencia sin conciliar en este desglose</td><td>{dinero(p.diferencia)}</td></tr>}</tbody></table></div>)}<p>Total recibido: RD$ {dinero(totalRecibidoHistorico)} · Total aplicado de los pagos: RD$ {dinero(totalAplicadoHistorico)}.</p></section>
      <section><h2>EVOLUCIÓN MENSUAL DEL BALANCE</h2>{puedeEvolucion ? <><p>Cargos por período registrado y pagos por fecha de recepción. No constituye un corte histórico certificado.</p><table><thead><tr><th>Período</th><th>Cargos</th><th>Pagos</th><th>Acumulado</th></tr></thead><tbody><tr><td>Saldo de apertura</td><td>—</td><td>—</td><td>{dinero(saldoApertura)}</td></tr>{evolucion.map(m=><tr key={m.mes}><td>{periodoBonito(m.mes)}</td><td>{dinero(m.cargosMes)}</td><td>{dinero(m.pagosMes)}</td><td>{dinero(m.balance)}</td></tr>)}</tbody></table></> : <p>Desglose mensual no disponible: requiere conciliar períodos, saldo de apertura, pagos y créditos. Consulte el detalle de obligaciones y pagos.</p>}</section>
      <section><h2>RESUMEN FINANCIERO</h2><table><tbody>{[["Saldo de apertura original",saldoApertura],...grupos.filter(g=>g.nombre!=="Deuda inicial").map(g=>[g.nombre,sumar(g.filas,"monto")]),["Total obligaciones y ajustes",totalFacturado],["Menos: total aplicado a obligaciones",-totalAplicado],["Balance registrado",balancePendiente],["Cargos positivos vencidos",vencido],["Cargos positivos por vencer",porVencer],["Cargos positivos sin vencimiento",sinVencimiento],["Saldo a favor disponible (no descontado)",saldoFavorDisponible],["Pagos recibidos (informativo)",totalRecibidoHistorico]].map(([label,value])=><tr key={String(label)}><td>{label}</td><td>{dinero(Number(value))}</td></tr>)}</tbody></table></section>
      <div className="vam-total" style={{marginTop:16}}><span>{revisar ? "BALANCE REGISTRADO · POR VALIDAR" : "BALANCE TOTAL PENDIENTE"}</span><strong>RD$ {dinero(balancePendiente)}</strong></div>
      <footer>VAM Administración de Condominios · 829-792-9292 · {MODULO_VERSION}<br/>Saldos vigentes a la fecha de consulta. Las fechas de pago corresponden a depósitos vinculados; los créditos pueden no tener fecha de depósito.</footer>
    </article>
  );

  return (
    <PageContainer>
      <div className="vam-screen-content">
      <ModuleMenu
        title="Control y Seguimiento"
        subtitle="Revisión de pagos, créditos, estados de cuenta y reportes financieros."
        tone="blue"
        items={[
          {
            href: "/finanzas/pagos/cuadre-propietario",
            label: "Cuadre de pagos",
            icon: ClipboardCheck,
          },
          {
            href: "/creditos-propietarios",
            label: "Saldos a favor",
            icon: WalletCards,
          },
          {
            href: "/consulta-estado",
            label: "Estado de cuenta",
            icon: FileText,
          },
          {
            href: "/reportes",
            label: "Reporte financiero",
            icon: BarChart3,
          },
        ]}
      />

      <ModuleToolbar
        title="Consulta de Estado de Cuenta"
        subtitle={`Consulta rediseñada de cargos generados, pagos aplicados, fecha real de pago y saldo a favor por apartamento. Condominio: ${
          condominioNombre || "No seleccionado"
        }.`}
        icon={FileText}
        actions={
          <ModuleActions
            onRefresh={refrescar}
            extra={
              <button
                type="button"
                onClick={imprimirEstado}
                disabled={!consultaRealizada || loading || revisar}
                className="inline-flex items-center gap-2 rounded-xl border bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Printer className="h-4 w-4" />
                Imprimir
              </button>
            }
          />
        }
      />

      {mensaje && (
        <div className="rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm font-semibold text-blue-800">
          {mensaje}
        </div>
      )}

      <SectionCard
        title="Seleccionar apartamento"
        subtitle="Busque por apartamento, propietario, teléfono, cédula o correo."
        action={
          cargandoBase ? (
            <div className="inline-flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-2 text-sm font-bold text-slate-600">
              <RefreshCw className="h-4 w-4 animate-spin" />
              Cargando
            </div>
          ) : (
            <div className="inline-flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-2 text-sm font-bold text-slate-600">
              <Filter className="h-4 w-4" />
              Unidades: {unidadesFiltradas.length}
            </div>
          )
        }
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-5">
          <div>
            <label className="mb-1 block text-sm font-semibold">
              Condominio
            </label>

            <input
              type="text"
              value={condominioNombre || `Condominio ID ${condominioId}`}
              disabled
              className="w-full rounded-xl border bg-slate-100 px-4 py-3 text-sm text-slate-700"
            />
          </div>

          <div className="md:col-span-2">
            <label className="mb-1 block text-sm font-semibold">
              Buscar propietario
            </label>

            <div className="relative">
              <Search className="pointer-events-none absolute left-4 top-3.5 h-4 w-4 text-slate-400" />

              <input
                type="text"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                className="w-full rounded-xl border px-10 py-3 text-sm"
                placeholder="Apto, propietario, teléfono..."
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-sm font-semibold">
              Apartamento / unidad
            </label>

            <select
              value={unidadId}
              disabled={loading || cargandoBase}
              onChange={(e) => {
                const valor = e.target.value;
                setUnidadId(valor);
                setCargos([]);
                setSaldosIniciales([]);
                setConsultaRealizada(false);
                setSaldoFavorDisponible(0);
    setCreditosApertura([]);
                setPagosReales([]);
                setAplicacionesDetallePagos([]);
                setAplicacionesIniciales([]);
                setAlertaDetallePagos("");
                setAlertaFechas("");
                setMensaje("");

                if (valor) {
                  consultarEstado(valor);
                }
              }}
              className="w-full rounded-xl border bg-white px-4 py-3 text-sm"
            >
              <option value="">Seleccione apartamento</option>

              {unidadesFiltradas.map((u) => {
                const propietario = obtenerPropietario(u);

                return (
                  <option key={u.id} value={u.id}>
                    {u.codigo} - {" "}
                    {propietario?.nombre_propietario || "Sin propietario"}
                  </option>
                );
              })}
            </select>
          </div>

          <div className="flex items-end gap-2">
            <button
              onClick={() => consultarEstado()}
              disabled={loading || !unidadId}
              className="inline-flex w-full items-center justify-center rounded-xl bg-blue-700 px-4 py-3 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {loading ? "Consultando..." : "Consultar"}
            </button>

            <button
              onClick={limpiarConsulta}
              disabled={loading}
              type="button"
              className="rounded-xl bg-slate-700 px-4 py-3 text-sm font-bold text-white hover:bg-slate-800"
            >
              Limpiar
            </button>
          </div>
        </div>
      </SectionCard>

      {unidadSeleccionada && (
        <SectionCard
          title="Datos del propietario"
          subtitle="Información principal del apartamento consultado."
          action={
            <div className="rounded-xl bg-slate-100 px-4 py-2 text-sm font-black text-slate-700">
              {unidadSeleccionada.codigo}
            </div>
          }
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-5">
            <InfoLine label="Apartamento" value={unidadSeleccionada.codigo} />

            <InfoLine
              label="Propietario"
              value={
                propietarioSeleccionado?.nombre_propietario || "Sin propietario"
              }
            />

            <InfoLine
              label="Teléfono"
              value={propietarioSeleccionado?.telefono || "-"}
            />

            <InfoLine
              label="Correo"
              value={propietarioSeleccionado?.correo || "-"}
            />

            <InfoLine
              label="Cuota actual"
              value={`RD$ ${dinero(unidadSeleccionada.cuota_mensual_actual)}`}
              highlight
            />
          </div>
        </SectionCard>
      )}

      {consultaRealizada && !loading && reporte()}

      {!unidadSeleccionada && !loading && (
        <SectionCard
          title="Estado de cuenta"
          subtitle="Seleccione un apartamento para consultar su estado."
        >
          <EmptyState
            title="Seleccione un apartamento"
            description="Al seleccionar una unidad, el sistema mostrará sus cargos generados, pagos aplicados, fecha real de pago y saldo pendiente."
          />
        </SectionCard>
      )}

      </div>

      {/* Se monta fuera del diseño administrativo para imprimir sin encabezados superpuestos. */}
      {impresionMontada && consultaRealizada && !revisar && unidadSeleccionada && createPortal(
        <div className="vam-print-sheet">{reporte()}</div>,
        document.body,
      )}

      <style jsx global>{`
        .vam-print-sheet{display:none}.vam-report{background:white;color:#102744;padding:20px;font-family:Arial,sans-serif;font-size:15px}.vam-brand{display:flex;align-items:center;gap:16px;border-bottom:3px solid #b99550;padding-bottom:12px}.vam-brand img{width:100px;height:85px;object-fit:contain}.vam-brand h1{font-size:25px;font-weight:900;margin:4px 0}.vam-owner{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:14px 0}.vam-total{background:#102744;color:white;padding:15px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}.vam-total strong{font-size:25px;color:#fff}.vam-report h2{background:#102744;color:white;padding:7px 10px;font-weight:700;margin:16px 0 0;font-size:15px}.vam-report table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}.vam-report td,.vam-report th{padding:7px;border-bottom:1px solid #d7dee7;text-align:right}.vam-report td:first-child,.vam-report th:first-child{text-align:left}.vam-report th,.vam-report tfoot{background:#edf1f6;font-weight:700}.vam-dates{white-space:nowrap;font-size:.88em}.vam-due{color:#a51d25;font-weight:700}.vam-payment{margin:10px 0;border:1px solid #d7dee7;padding:8px}.vam-warning{background:#fff2d6;padding:10px;color:#854d0e}.vam-report footer{border-top:2px solid #b99550;margin-top:16px;padding-top:8px;font-size:12px}.vam-report p{margin:8px 0}
        @media print{@page{size:letter portrait;margin:.4in}body>*:not(.vam-print-sheet){display:none!important}.vam-print-sheet{display:block!important}.vam-report{padding:0;font-size:11pt;print-color-adjust:exact;-webkit-print-color-adjust:exact}.vam-report h2{font-size:11pt;break-after:avoid}.vam-report td,.vam-report th{padding:4px 5px}.vam-report thead{display:table-header-group}.vam-report tr,.vam-payment,.vam-brand,.vam-total{break-inside:avoid}.vam-report tfoot{display:table-row-group}.vam-brand img{width:80px;height:65px}.vam-report footer{font-size:9pt}}
      `}</style>
    </PageContainer>
  );
}

function InfoLine({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <div className="rounded-xl border bg-slate-50 px-4 py-3">
      <p className="text-xs font-black uppercase text-slate-500">{label}</p>
      <p
        className={`mt-1 text-sm font-black ${
          highlight ? "text-blue-700" : "text-slate-900"
        }`}
      >
        {value}
      </p>
    </div>
  );
}
