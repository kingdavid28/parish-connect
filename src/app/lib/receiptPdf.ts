import { jsPDF } from "jspdf";
import type { ParishBranding } from "../config";
import { proxyImageUrl } from "./imageProxy";

// Faithful digital replica of the parish's printed acknowledgment receipt:
// A4 landscape, left "In settlement of the following" particulars table with
// form-of-payment block, right acknowledgment body with diocese header, red
// receipt number and received-by signature line. The PDF is a pure render of
// ReceiptFormData — all editing happens in ReceiptPrintDialog.

const PAGE_W = 297; // A4 landscape
const PAGE_H = 210;
const RED: [number, number, number] = [180, 30, 30];
const INK: [number, number, number] = [17, 24, 39];
const GRAY: [number, number, number] = [75, 85, 99];

export interface ParticularRow {
  label: string;
  amount: number | null;
}

export interface ReceiptFormData {
  receiptNo: string;
  date: string;
  receivedFrom: string;
  amountWords: string;
  /** Total amount in pesos — rendered in the "Pesos (₱…)" blank and TOTAL PHP. */
  amountTotal: number;
  paymentKind: "full" | "partial";
  paymentOf: string;
  celebrationDate: string;
  receivedBy: string;
  particulars: ParticularRow[];
  paymentForm: "cash" | "check" | null;
  bank: string;
  branch: string;
  checkNo: string;
  checkDate: string;
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
  "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function threeDigits(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) parts.push(`${ONES[h] ?? ""} Hundred`);
  if (rest >= 20) {
    const t = Math.floor(rest / 10);
    const o = rest % 10;
    parts.push(o ? `${TENS[t] ?? ""}-${ONES[o] ?? ""}` : (TENS[t] ?? ""));
  } else if (rest > 0) {
    parts.push(ONES[rest] ?? "");
  }
  return parts.join(" ");
}

/** Converts a peso amount to words, PH receipt style: "One Thousand Two Hundred Pesos". */
export function amountToWords(amount: number): string {
  const pesos = Math.floor(Math.abs(amount));
  const centavos = Math.round((Math.abs(amount) - pesos) * 100);
  if (pesos === 0 && centavos === 0) return "Zero Pesos";
  const groups: [number, string][] = [
    [1_000_000, "Million"],
    [1_000, "Thousand"],
  ];
  let rest = pesos;
  const parts: string[] = [];
  for (const [size, label] of groups) {
    const g = Math.floor(rest / size);
    if (g) parts.push(`${threeDigits(g)} ${label}`);
    rest %= size;
  }
  if (rest) parts.push(threeDigits(rest));
  const pesoWords = (parts.join(" ").trim() || "Zero") + (pesos === 1 ? " Peso" : " Pesos");
  if (!centavos) return pesoWords;
  return `${pesoWords} and ${threeDigits(centavos)} Centavos`;
}

export function fmtPesoAmount(amount: number): string {
  return amount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

async function loadLogo(parish: ParishBranding): Promise<HTMLImageElement | null> {
  const url = (parish.logoUrl ? proxyImageUrl(parish.logoUrl) : null) || "/logo.png";
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("logo load failed"));
      img.src = url;
    });
    return img;
  } catch {
    return null;
  }
}

/** Draws a form line: label at x, then the value centered above an underline. */
function formLine(doc: jsPDF, label: string, value: string, x: number, y: number, lineW: number, opts?: { labelSize?: number; bold?: boolean }) {
  const size = opts?.labelSize ?? 10.5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(size);
  doc.setTextColor(...INK);
  doc.text(label, x, y);
  const labelW = doc.getTextWidth(label);
  const lx = x + labelW + 2;
  doc.setDrawColor(60, 60, 60);
  doc.setLineWidth(0.3);
  doc.line(lx, y + 0.8, lx + lineW, y + 0.8);
  if (value) {
    doc.setFont("helvetica", opts?.bold ? "bold" : "normal");
    doc.text(value, lx + lineW / 2, y, { align: "center", maxWidth: lineW - 2 });
  }
}

function checkbox(doc: jsPDF, x: number, y: number, checked: boolean, label: string) {
  doc.setDrawColor(40, 40, 40);
  doc.setLineWidth(0.35);
  doc.rect(x, y - 3.2, 3.6, 3.6);
  if (checked) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(...INK);
    doc.text("X", x + 1.8, y, { align: "center" });
  }
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(label, x + 5.5, y);
}

// -- left panel: settlement table --------------------------------------------

const LT_X = 8;          // left table x
const LT_W = 92;         // left table width
const LT_COL2 = 62;      // amount column x-offset within table
const ROW_H = 6.4;

function tableRow(doc: jsPDF, y: number, label: string, value: string, opts?: { bold?: boolean; span?: boolean; size?: number }) {
  doc.setFont("helvetica", opts?.bold ? "bold" : "normal");
  doc.setFontSize(opts?.size ?? 9);
  doc.setTextColor(...INK);
  if (opts?.span) {
    doc.text(label, LT_X + LT_W / 2, y, { align: "center", maxWidth: LT_W - 4 });
  } else {
    doc.text(label, LT_X + 2, y, { maxWidth: LT_COL2 - 5 });
    if (value) {
      doc.text(value, LT_X + LT_W - 3, y, { align: "right", maxWidth: LT_W - LT_COL2 - 5 });
    }
  }
}

function settlementTable(doc: jsPDF, data: ReceiptFormData, top: number, bottom: number) {
  const rows = Math.max(data.particulars.length, 8);
  const tableH = bottom - top;
  // outer box + column divider
  doc.setDrawColor(40, 40, 40);
  doc.setLineWidth(0.45);
  doc.rect(LT_X, top, LT_W, tableH);
  doc.line(LT_X + LT_COL2, top + ROW_H * 2, LT_X + LT_COL2, bottom);

  // header: "In settlement of the following" band + column titles
  doc.setLineWidth(0.3);
  doc.line(LT_X, top + ROW_H, LT_X + LT_W, top + ROW_H);
  doc.line(LT_X, top + ROW_H * 2, LT_X + LT_W, top + ROW_H * 2);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(...INK);
  doc.text("In settlement of the following", LT_X + LT_W / 2, top + 4.4, { align: "center" });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text("Particular", LT_X + 2, top + ROW_H + 4.4);
  doc.text("Amount", LT_X + LT_COL2 + 2, top + ROW_H + 4.4);

  // particular rows
  const rowsTop = top + ROW_H * 2;
  const rowCount = rows;
  for (let i = 0; i < rowCount; i++) {
    const y = rowsTop + ROW_H * (i + 1);
    doc.line(LT_X, y, LT_X + LT_W, y);
    const row = data.particulars[i];
    if (row) {
      const ty = rowsTop + ROW_H * i + 4.4;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.text(row.label, LT_X + 2, ty, { maxWidth: LT_COL2 - 5 });
      if (row.amount != null) {
        doc.text(fmtPesoAmount(row.amount), LT_X + LT_W - 3, ty, { align: "right", maxWidth: LT_W - LT_COL2 - 5 });
      }
    }
  }

  // totals + form of payment block
  let y = rowsTop + ROW_H * rowCount;
  const line = (label: string, value: string, bold = false) => {
    y += ROW_H;
    doc.line(LT_X, y, LT_X + LT_W, y);
    tableRow(doc, y - 2, label, value, { bold });
  };
  const total = data.particulars.reduce((s, r) => s + (r.amount ?? 0), 0);
  line("Total Due", "");
  line("AMOUNT DUE", total ? fmtPesoAmount(total) : "", true);

  // form of payment band
  y += ROW_H;
  doc.line(LT_X, y, LT_X + LT_W, y);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text("Form of Payment", LT_X + LT_W / 2, y - 2, { align: "center" });
  y += ROW_H;
  doc.line(LT_X, y, LT_X + LT_W, y);
  checkbox(doc, LT_X + 3, y - 2, data.paymentForm === "cash", "Cash");
  checkbox(doc, LT_X + LT_COL2 + 3, y - 2, data.paymentForm === "check", "Check");
  line("BANK", data.bank);
  line("BRANCH", data.branch);
  line("CHECK NO.", data.checkNo);
  line("CHECK DATE", data.checkDate);
  line("TOTAL PHP", total ? fmtPesoAmount(total) : "", true);
}

// -- right panel --------------------------------------------------------------

function header(doc: jsPDF, parish: ParishBranding, logo: HTMLImageElement | null, x: number, w: number) {
  const cx = x + w / 2;
  if (logo) {
    doc.addImage(logo, "PNG", x + 6, 12, 24, 24);
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.setTextColor(...INK);
  const textX = cx + 8;
  if (parish.diocese) {
    doc.text(parish.diocese, textX, 19, { align: "center", maxWidth: w - 50 });
  }
  doc.setFontSize(17);
  doc.text(parish.name, textX, 27, { align: "center", maxWidth: w - 50 });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...GRAY);
  const addr = parish.address || parish.location;
  if (addr) doc.text(addr, textX, 32.5, { align: "center", maxWidth: w - 50 });
  if (parish.contactPhone) {
    doc.text(`Contact Number: ${parish.contactPhone}`, textX, 37, { align: "center", maxWidth: w - 50 });
  }
}

function body(doc: jsPDF, data: ReceiptFormData, x: number, w: number) {
  const cx = x + w / 2;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(...INK);
  doc.text("ACKNOWLEDGEMENT RECEIPT", cx, 56, { align: "center" });

  formLine(doc, "Date", data.date, cx + 20, 70, 68);
  formLine(doc, "Received from", data.receivedFrom, x + 8, 84, w - 62, { bold: true });
  formLine(doc, "the amount of", data.amountWords, x + 8, 96, w - 62);
  const kindLabel = data.paymentKind === "partial" ? "in partial payment of" : "in full payment of";
  // "Pesos (₱____) in full/partial payment of ____" — two linked blanks
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  doc.setTextColor(...INK);
  const y = 108;
  doc.text("Pesos (₱", x + 8, y);
  const pw = doc.getTextWidth("Pesos (₱");
  doc.setDrawColor(60, 60, 60);
  doc.setLineWidth(0.3);
  doc.line(x + 8 + pw + 1, y + 0.8, x + 8 + pw + 34, y + 0.8);
  doc.setFont("helvetica", "bold");
  doc.text(fmtPesoAmount(data.amountTotal), x + 8 + pw + 17.5, y, { align: "center", maxWidth: 32 });
  doc.setFont("helvetica", "normal");
  const afterAmount = x + 8 + pw + 36;
  doc.text(`) ${kindLabel}`, afterAmount, y);
  const kw = doc.getTextWidth(`) ${kindLabel}`);
  doc.line(afterAmount + kw + 1, y + 0.8, x + w - 8, y + 0.8);
  if (data.paymentOf) {
    doc.text(data.paymentOf, (afterAmount + kw + 1 + x + w - 8) / 2, y, { align: "center", maxWidth: x + w - 8 - afterAmount - kw - 4 });
  }
  // continuation line for long purposes
  doc.line(x + 8, y + 9.8, x + w - 8, y + 9.8);
  formLine(doc, "Date of Celebration", data.celebrationDate, x + 8, 128, w - 95);

  // receipt number in red + received by
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.setTextColor(...RED);
  doc.text("Nº", x + 22, 158);
  doc.setFontSize(19);
  doc.text(data.receiptNo.split("-").pop() || data.receiptNo, x + 52, 158, { align: "center" });
  doc.setFontSize(8.5);
  doc.setTextColor(...GRAY);
  doc.text(data.receiptNo, x + 52, 163.5, { align: "center" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  doc.setTextColor(...INK);
  doc.text("Received by:", x + w - 78, 145);
  doc.setDrawColor(60, 60, 60);
  doc.line(x + w - 78, 166, x + w - 8, 166);
  if (data.receivedBy) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text(data.receivedBy, x + w - 43, 164.5, { align: "center", maxWidth: 66 });
  }
}

/** Builds the official acknowledgment receipt PDF (does not save). */
export async function buildAcknowledgmentReceiptPdf(
  data: ReceiptFormData,
  parish: ParishBranding
): Promise<jsPDF> {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  const logo = await loadLogo(parish);

  const rightX = 106;
  const rightW = PAGE_W - rightX - 6;
  settlementTable(doc, data, 10, PAGE_H - 12);
  header(doc, parish, logo, rightX, rightW);
  body(doc, data, rightX, rightW);
  return doc;
}

/** Builds and downloads the receipt PDF. */
export async function downloadAcknowledgmentReceipt(data: ReceiptFormData, parish: ParishBranding): Promise<void> {
  const doc = await buildAcknowledgmentReceiptPdf(data, parish);
  doc.save(`acknowledgment-receipt-${data.receiptNo || "receipt"}.pdf`);
}
