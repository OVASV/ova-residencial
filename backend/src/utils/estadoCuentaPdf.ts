import PDFDocument from "pdfkit";
import fs from "node:fs";
import path from "node:path";
import { createHmac } from "node:crypto";
import { UPLOAD_DIR } from "../upload.js";
import { getEstadoCuentaData, type EstadoCuentaData } from "./estadoCuentaData.js";

const VERDE = "#085041";
const NAVY = "#0C1B30";
const GRIS = "#6b7280";
const TENUE = "#9aa0a6";
const LINEA = "#e2e5e2";
const DEUDA = "#b91c1c";
const FAVOR = "#15803d";
const TZ = "America/El_Salvador";

const money = (n: number) => {
  const s = "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? "-" + s : s;
};
const num = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// "2026-03-05" -> "05/03/2026" (sin pasar por Date: evita corrimientos de zona horaria)
const fFecha = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split("-"); return `${d}/${m}/${y}`; };
const fFechaHora = (d: Date) =>
  d.toLocaleString("es-SV", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });

// Estado de cuenta en PDF (Buffer): kardex por mes con subtotales y saldo a la fecha.
export function generarEstadoCuentaPdf(d: EstadoCuentaData, logoPath: string | null, emitido = new Date()): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 48, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const L = doc.page.margins.left;
    const R = doc.page.width - doc.page.margins.right;
    const W = R - L;
    const LIMITE = doc.page.height - 64; // deja espacio al pie de página

    // Columnas del kardex
    const wNum = 74;
    const xSaldo = R - wNum;
    const xAbono = xSaldo - wNum;
    const xCargo = xAbono - wNum;
    const wFecha = 56;
    const xConc = L + wFecha + 6;
    const wConc = xCargo - xConc - 6;

    // ---- Encabezado ----
    doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(20).text("Estado de Cuenta", L, 48);
    doc.font("Helvetica").fontSize(9).fillColor(GRIS).text(`Emitido: ${fFechaHora(emitido)}`, L, 74);
    doc.font("Helvetica-Bold").fontSize(12).fillColor(VERDE)
      .text(d.nombreComplejo, L, 52, { width: W, align: "right" });
    if (logoPath && fs.existsSync(logoPath)) {
      try { doc.image(logoPath, R - 44, 70, { fit: [44, 44] }); } catch { /* ignora logo inválido */ }
    }
    doc.moveTo(L, 104).lineTo(R, 104).lineWidth(2).strokeColor(VERDE).stroke();

    // ---- Datos de la propiedad ----
    let y = 118;
    doc.roundedRect(L, y, W, 58, 4).fillColor("#f7f8f7").fill();
    const col = W / 2;
    campo(doc, "PROPIETARIO", d.propietario, L + 14, y + 12, col - 20);
    campo(doc, "PROPIEDAD", `#${d.numeroPropiedad ?? "—"}`, L + col + 6, y + 12, col - 20);
    campo(doc, "CALLE", d.calle ?? "—", L + 14, y + 34, col - 20);
    campo(doc, "BLOQUE", d.bloque ?? "—", L + col + 6, y + 34, col - 20);
    y += 76;

    const encabezadoColumnas = () => {
      doc.font("Helvetica-Bold").fontSize(7.5).fillColor(TENUE);
      doc.text("FECHA", L, y, { width: wFecha, lineBreak: false });
      doc.text("CONCEPTO", xConc, y, { width: wConc, lineBreak: false });
      doc.text("CARGO", xCargo, y, { width: wNum, align: "right", lineBreak: false });
      doc.text("ABONO", xAbono, y, { width: wNum, align: "right", lineBreak: false });
      doc.text("SALDO", xSaldo, y, { width: wNum, align: "right", lineBreak: false });
      y += 12;
      doc.moveTo(L, y).lineTo(R, y).lineWidth(1).strokeColor(VERDE).opacity(0.25).stroke().opacity(1);
      y += 6;
    };

    // Salta de página si no cabe `alto`; en la nueva página repite el encabezado de columnas.
    const asegurar = (alto: number) => {
      if (y + alto <= LIMITE) return;
      doc.addPage();
      y = 48;
      doc.font("Helvetica-Bold").fontSize(9).fillColor(VERDE)
        .text(`${d.nombreComplejo} · Estado de cuenta · Propiedad #${d.numeroPropiedad ?? "—"}`, L, y, { width: W, lineBreak: false });
      y += 20;
      encabezadoColumnas();
    };

    encabezadoColumnas();

    if (d.kardex.length === 0) {
      doc.font("Helvetica").fontSize(10).fillColor(GRIS).text("Sin movimientos registrados.", L, y + 4);
      y += 30;
    }

    for (const m of d.kardex) {
      asegurar(34);
      // Cabecera del mes
      doc.rect(L, y, W, 17).fillColor("#f3f4f6").fill();
      doc.font("Helvetica-Bold").fontSize(9).fillColor(VERDE).text(m.label, L + 6, y + 4.5, { width: W / 2, lineBreak: false });
      doc.font("Helvetica").fontSize(7.5).fillColor(TENUE)
        .text(`Saldo inicial: ${num(m.saldo_inicial)}`, L, y + 5, { width: W - 6, align: "right", lineBreak: false });
      y += 21;

      for (const mv of m.movimientos) {
        doc.font("Helvetica").fontSize(8.5);
        const alto = Math.max(14, doc.heightOfString(mv.concepto, { width: wConc }) + 5);
        asegurar(alto);
        doc.fillColor("#333").text(fFecha(mv.fecha), L, y + 2.5, { width: wFecha, lineBreak: false });
        doc.fillColor("#333").text(mv.concepto, xConc, y + 2.5, { width: wConc });
        if (mv.cargo) doc.fillColor("#333").text(num(mv.cargo), xCargo, y + 2.5, { width: wNum, align: "right", lineBreak: false });
        if (mv.abono) doc.fillColor(FAVOR).text(num(mv.abono), xAbono, y + 2.5, { width: wNum, align: "right", lineBreak: false });
        doc.font("Helvetica-Bold").fillColor("#333").text(num(mv.saldo), xSaldo, y + 2.5, { width: wNum, align: "right", lineBreak: false });
        y += alto;
        doc.moveTo(L, y).lineTo(R, y).lineWidth(0.5).strokeColor(LINEA).stroke();
      }

      asegurar(18);
      doc.font("Helvetica-Bold").fontSize(7.5).fillColor(TENUE)
        .text(`SUBTOTAL ${m.label.toUpperCase()}`, xConc, y + 4, { width: wConc, align: "right", lineBreak: false });
      doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#333")
        .text(num(m.cargos), xCargo, y + 3.5, { width: wNum, align: "right", lineBreak: false });
      doc.fillColor(FAVOR).text(num(m.abonos), xAbono, y + 3.5, { width: wNum, align: "right", lineBreak: false });
      doc.fillColor("#333").text(num(m.saldo_final), xSaldo, y + 3.5, { width: wNum, align: "right", lineBreak: false });
      y += 22;
    }

    // ---- Saldo a la fecha ----
    asegurar(78);
    y += 6;
    const color = d.saldoFinal > 0 ? DEUDA : FAVOR;
    doc.roundedRect(L, y, W, 40, 4).lineWidth(1.5).strokeColor(VERDE).stroke();
    doc.font("Helvetica-Bold").fontSize(11).fillColor(VERDE).text("SALDO A LA FECHA", L + 16, y + 14, { lineBreak: false });
    doc.fontSize(16).fillColor(color)
      .text(money(d.saldoFinal), R - 196, y + 11, { width: 180, align: "right", lineBreak: false });
    y += 48;
    if (d.saldoFinal < 0) {
      doc.font("Helvetica").fontSize(7.5).fillColor(TENUE)
        .text("Un saldo negativo indica crédito a favor del propietario.", L, y, { width: W, align: "right", lineBreak: false });
      y += 11;
    }
    doc.font("Helvetica").fontSize(7).fillColor("#b0b5ba")
      .text("Este saldo puede variar según la actualización de abonos registrados por la administración.",
        L, y, { width: W, align: "right", lineBreak: false });

    // ---- Pie de página (numeración) ----
    const rango = doc.bufferedPageRange();
    for (let i = 0; i < rango.count; i++) {
      doc.switchToPage(rango.start + i);
      doc.page.margins.bottom = 0; // permite escribir bajo el margen sin generar página nueva
      doc.font("Helvetica").fontSize(7.5).fillColor(TENUE)
        .text(`Estado de cuenta generado electrónicamente · Página ${i + 1} de ${rango.count}`,
          L, doc.page.height - 38, { width: W, align: "center", lineBreak: false });
    }

    doc.end();
  });
}

function campo(doc: PDFKit.PDFDocument, label: string, valor: string, x: number, y: number, w: number) {
  doc.font("Helvetica-Bold").fontSize(7).fillColor(TENUE).text(label, x, y, { width: w });
  doc.font("Helvetica-Bold").fontSize(10.5).fillColor("#2b2b2b").text(valor, x, y + 9, { width: w, ellipsis: true, height: 14 });
}

/* ---------------- Enlace público para compartir (WhatsApp) ---------------- */

const DIR_EC = path.join(UPLOAD_DIR, "estados-cuenta");

// El nombre del archivo es un HMAC (no adivinable) de unidad + día: el enlace solo lo
// conoce quien lo recibe. Se regenera con datos frescos en cada envío del mismo día.
function tokenEstadoCuenta(idUnidad: string, dia: string): string {
  const secreto = process.env.JWT_SECRET ?? "dev_secret";
  return createHmac("sha256", secreto).update(`estado-cuenta:${idUnidad}:${dia}`).digest("hex").slice(0, 32);
}

// Genera el PDF del estado de cuenta de la unidad, lo guarda en /uploads/estados-cuenta
// y devuelve su ruta pública relativa más el saldo.
export async function guardarEstadoCuentaPdf(idUnidad: string): Promise<{ url: string; saldo: number } | null> {
  const data = await getEstadoCuentaData(idUnidad);
  if (!data) return null;
  const logoPath = data.logoUrl ? path.join(UPLOAD_DIR, data.logoUrl.replace(/^\/+uploads\/+/, "")) : null;
  const ahora = new Date();
  const pdf = await generarEstadoCuentaPdf(data, logoPath, ahora);
  const nombre = `${tokenEstadoCuenta(idUnidad, ahora.toISOString().slice(0, 10))}.pdf`;
  fs.mkdirSync(DIR_EC, { recursive: true });
  fs.writeFileSync(path.join(DIR_EC, nombre), pdf);
  return { url: `/uploads/estados-cuenta/${nombre}`, saldo: data.saldoFinal };
}

// Borra estados de cuenta compartidos hace más de `dias` días (son datos financieros
// personales: no conviene dejarlos accesibles indefinidamente).
export function limpiarEstadosCuentaAntiguos(dias = 90): void {
  try {
    if (!fs.existsSync(DIR_EC)) return;
    const limite = Date.now() - dias * 24 * 60 * 60 * 1000;
    for (const f of fs.readdirSync(DIR_EC)) {
      const p = path.join(DIR_EC, f);
      if (fs.statSync(p).mtimeMs < limite) fs.unlinkSync(p);
    }
  } catch (e) {
    console.warn("[estado-cuenta] no se pudo limpiar archivos antiguos:", e);
  }
}
