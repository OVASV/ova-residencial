import { prisma } from "../db/prisma.js";

// Datos del estado de cuenta de una unidad (kardex mensual). Fuente única para el
// correo HTML y para el PDF que se comparte por WhatsApp.

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface Mov { fecha: string; concepto: string; cargo: number; abono: number; saldo: number }
export interface MesK { periodo: string; label: string; saldo_inicial: number; cargos: number; abonos: number; saldo_final: number; movimientos: Mov[] }

export interface EstadoCuentaData {
  nombreComplejo: string;
  logoUrl: string | null;
  propietario: string;
  numeroPropiedad: string | null;
  calle: string | null;
  bloque: string | null;
  kardex: MesK[];
  saldoFinal: number;
}

function nombreMes(periodo: string): string {
  const [y, m] = periodo.split("-").map(Number);
  const s = new Date(y, m - 1, 1).toLocaleDateString("es", { month: "long", year: "numeric" });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export async function getEstadoCuentaData(idUnidad: string): Promise<EstadoCuentaData | null> {
  const u = await prisma.unidades.findUnique({
    where: { id: idUnidad },
    include: {
      calles: { select: { nombre: true } },
      bloques: { select: { nombre: true } },
      complejos: { select: { nombre: true, logo_url: true } },
      historial_propietarios: {
        where: { fecha_fin: null },
        include: { propietarios: { select: { nombre: true, apellido: true, telefono: true, email: true } } },
      },
    },
  });
  if (!u) return null;

  const [cargos, pagos] = await Promise.all([
    prisma.cargos.findMany({
      where: { id_unidad: idUnidad, estado: { not: "anulado" } },
      orderBy: [{ periodo_mes: "asc" }, { concepto: "asc" }],
    }),
    prisma.pagos.findMany({
      where: { id_unidad: idUnidad, estado: { not: "anulado" } },
      orderBy: { fecha_pago: "asc" },
      include: { pago_cargos: { include: { cargos: { select: { concepto: true } } } } },
    }),
  ]);

  const prop = u.historial_propietarios[0]?.propietarios;

  const meses = new Map<string, { cargos: number; abonos: number; movs: Omit<Mov, "saldo">[] }>();
  const get = (k: string) => {
    let g = meses.get(k);
    if (!g) { g = { cargos: 0, abonos: 0, movs: [] }; meses.set(k, g); }
    return g;
  };
  for (const c of cargos) {
    const fecha = (c.periodo_mes instanceof Date ? c.periodo_mes.toISOString() : String(c.periodo_mes)).slice(0, 10);
    const g = get(fecha.slice(0, 7));
    g.cargos = r2(g.cargos + c.monto.toNumber());
    g.movs.push({ fecha, concepto: c.concepto, cargo: c.monto.toNumber(), abono: 0 });
  }
  for (const p of pagos) {
    const fecha = (p.fecha_pago instanceof Date ? p.fecha_pago.toISOString() : String(p.fecha_pago)).slice(0, 10);
    const g = get(fecha.slice(0, 7));
    g.abonos = r2(g.abonos + p.monto_total.toNumber());
    const ref = p.referencia_banco ? ` · ${p.referencia_banco}` : "";
    g.movs.push({ fecha, concepto: `Pago (${p.metodo}${ref})`, cargo: 0, abono: p.monto_total.toNumber() });
  }

  let saldo = 0;
  const kardex: MesK[] = [...meses.keys()].sort().map((k) => {
    const g = meses.get(k)!;
    const saldo_inicial = r2(saldo);
    const movs = g.movs
      .sort((a, b) => a.fecha.localeCompare(b.fecha))
      .map((m) => { saldo = r2(saldo + m.cargo - m.abono); return { ...m, saldo }; });
    return { periodo: k, label: nombreMes(k), saldo_inicial, cargos: g.cargos, abonos: g.abonos, saldo_final: r2(saldo), movimientos: movs };
  });

  return {
    nombreComplejo: u.complejos?.nombre ?? "Residencial",
    logoUrl: u.complejos?.logo_url ?? null,
    propietario: prop ? `${prop.nombre} ${prop.apellido}` : "Sin propietario",
    numeroPropiedad: u.numero_propiedad ?? null,
    calle: u.calles?.nombre ?? null,
    bloque: u.bloques?.nombre ?? null,
    kardex,
    saldoFinal: kardex.length ? kardex[kardex.length - 1].saldo_final : 0,
  };
}
