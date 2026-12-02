import { jsPDF } from "jspdf";
import type { ParishBranding } from "../config";
import { proxyImageUrl } from "./imageProxy";

// Faithful digital replica of the parish's printed acknowledgment receipt,
// compacted to a 190x92mm slip so three receipts print on one A4 portrait
// sheet with dashed cut lines — matching how parish receipt booklets work.
// The PDF is a pure render of ReceiptFormData — all editing happens in
// ReceiptPrintDialog.

const PAGE_W = 210; // A4 portrait
const PAGE_H = 297;
const SLIP_X = 8;
const SLIP_W = PAGE_W - SLIP_X * 2;
const SLIP_H = 92;
const SLIP_PITCH = 97; // slot spacing incl. cut-line gap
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

/** Empty form data for a blank (pre-numbered) receipt. */
export function blankReceiptData(receiptNo: string): ReceiptFormData {
  return {
    receiptNo, date: "", receivedFrom: "", amountWords: "", amountTotal: 0,
    paymentKind: "full", paymentOf: "", celebrationDate: "", receivedBy: "",
    particulars: [], paymentForm: null, bank: "", branch: "", checkNo: "", checkDate: "",
  };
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

/** Form line inside the right panel: label then value centered above an underline. */
function formLine(doc: jsPDF, label: string, value: string, x: number, y: number, lineW: number, size = 7.5) {
  doc.setFont("helvetica", "normal");
  doc.setFontSize(size);
  doc.setTextColor(...INK);
  doc.text(label, x, y);
  const labelW = doc.getTextWidth(label);
  const lx = x + labelW + 1.5;
  doc.setDrawColor(60, 60, 60);
  doc.setLineWidth(0.2);
  doc.line(lx, y + 0.7, lx + lineW, y + 0.7);
  if (value) {
    doc.setFont("helvetica", "bold");
    doc.text(value, lx + lineW / 2, y, { align: "center", maxWidth: lineW - 1.5 });
  }
}

function checkbox(doc: jsPDF, x: number, y: number, checked: boolean, label: string) {
  doc.setDrawColor(40, 40, 40);
  doc.setLineWidth(0.25);
  doc.rect(x, y - 2.4, 2.6, 2.6);
  if (checked) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6);
    doc.setTextColor(...INK);
    doc.text("X", x + 1.3, y, { align: "center" });
  }
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.5);
  doc.text(label, x + 4, y);
}

// -- left panel: settlement table --------------------------------------------

const LT_W = 62;
const LT_COL2 = 42; // amount column x-offset within table
const ROW_H = 4.5;
const MAX_PARTICULAR_ROWS = 5;

function settlementTable(doc: jsPDF, data: ReceiptFormData, ox: number, oy: number) {
  const x = ox + 2;
  const top = oy + 2;
  const bottom = oy + SLIP_H - 2;

  doc.setDrawColor(40, 40, 40);
  doc.setLineWidth(0.35);
  doc.rect(x, top, LT_W, bottom - top);
  doc.line(x + LT_COL2, top + ROW_H * 2, x + LT_COL2, bottom);

  // header band + column titles
  doc.setLineWidth(0.2);
  doc.line(x, top + ROW_H, x + LT_W, top + ROW_H);
  doc.line(x, top + ROW_H * 2, x + LT_W, top + ROW_H * 2);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.8);
  doc.setTextColor(...INK);
  doc.text("In settlement of the following", x + LT_W / 2, top + 3.3, { align: "center" });
  doc.setFontSize(6.5);
  doc.text("Particular", x + 1.5, top + ROW_H + 3.3);
  doc.text("Amount", x + LT_COL2 + 1.5, top + ROW_H + 3.3);

  const rowsTop = top + ROW_H * 2;

  // Cap visible particulars; overflow collapses into a "+N more" summary row.
  const visible = data.particulars.slice(0, MAX_PARTICULAR_ROWS);
  const overflow = data.particulars.length - visible.length;
  const displayRows = overflow > 0
    ? [...visible.slice(0, MAX_PARTICULAR_ROWS - 1), { label: `(+${overflow + 1} more)`, amount: null }]
    : visible;

  for (let i = 0; i < MAX_PARTICULAR_ROWS; i++) {
    const ry = rowsTop + ROW_H * (i + 1);
    doc.line(x, ry, x + LT_W, ry);
    const row = displayRows[i];
    if (row) {
      const ty = rowsTop + ROW_H * i + 3.3;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.5);
      doc.text(row.label, x + 1.5, ty, { maxWidth: LT_COL2 - 4 });
      if (row.amount != null) {
        doc.text(fmtPesoAmount(row.amount), x + LT_W - 1.5, ty, { align: "right", maxWidth: LT_W - LT_COL2 - 4 });
      }
    }
  }

  let y = rowsTop + ROW_H * MAX_PARTICULAR_ROWS;
  const total = data.particulars.reduce((s, r) => s + (r.amount ?? 0), 0);
  const line = (label: string, value: string, bold = false) => {
    y += ROW_H;
    doc.line(x, y, x + LT_W, y);
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(6.5);
    doc.setTextColor(...INK);
    doc.text(label, x + 1.5, y - 1.4, { maxWidth: LT_COL2 - 4 });
    if (value) {
      doc.text(value, x + LT_W - 1.5, y - 1.4, { align: "right", maxWidth: LT_W - LT_COL2 - 4 });
    }
  };
  line("Total Due", "");
  line("AMOUNT DUE", total ? fmtPesoAmount(total) : "", true);

  y += ROW_H;
  doc.line(x, y, x + LT_W, y);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.5);
  doc.text("Form of Payment", x + LT_W / 2, y - 1.4, { align: "center" });
  y += ROW_H;
  doc.line(x, y, x + LT_W, y);
  checkbox(doc, x + 2, y - 1.4, data.paymentForm === "cash", "Cash");
  checkbox(doc, x + LT_COL2 + 2, y - 1.4, data.paymentForm === "check", "Check");
  line("BANK", data.bank);
  line("BRANCH", data.branch);
  line("CHECK NO.", data.checkNo);
  line("CHECK DATE", data.checkDate);
  line("TOTAL PHP", total ? fmtPesoAmount(total) : "", true);
}

// -- right panel ---------------------------------------------------------------

function rightPanel(doc: jsPDF, data: ReceiptFormData, parish: ParishBranding, logo: HTMLImageElement | null, ox: number, oy: number) {
  const x = ox + LT_W + 6;
  const w = SLIP_W - LT_W - 10;
  const cx = x + w / 2;

  // header: seal + diocese/parish/address/contact
  if (logo) {
    doc.addImage(logo, "PNG", x + 1, oy + 3, 14, 14);
  }
  const textX = cx + 4;
  let hy = oy + 7;
  doc.setTextColor(...INK);
  if (parish.diocese) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text(parish.diocese, textX, hy, { align: "center", maxWidth: w - 20 });
    hy += 3.6;
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text(parish.name, textX, hy, { align: "center", maxWidth: w - 20 });
  hy += 3.2;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.5);
  doc.setTextColor(...GRAY);
  const addr = parish.address || parish.location;
  if (addr) {
    doc.text(addr, textX, hy, { align: "center", maxWidth: w - 20 });
    hy += 2.8;
  }
  if (parish.contactPhone) {
    doc.text(`Contact Number: ${parish.contactPhone}`, textX, hy, { align: "center", maxWidth: w - 20 });
  }

  // title
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...INK);
  doc.text("ACKNOWLEDGEMENT RECEIPT", cx, oy + 25, { align: "center" });

  // body fill-in lines
  formLine(doc, "Date", data.date, cx + 18, oy + 32.5, w / 2 - 22);
  formLine(doc, "Received from", data.receivedFrom, x + 2, oy + 40, w - 34);
  formLine(doc, "the amount of", data.amountWords, x + 2, oy + 47.5, w - 34);

  // "Pesos (₱____) in full/partial payment of ____"
  const y = oy + 55;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(...INK);
  doc.text("Pesos (₱", x + 2, y);
  const pw = doc.getTextWidth("Pesos (₱");
  doc.setDrawColor(60, 60, 60);
  doc.setLineWidth(0.2);
  doc.line(x + 2 + pw + 1, y + 0.7, x + 2 + pw + 22, y + 0.7);
  if (data.amountTotal) {
    doc.setFont("helvetica", "bold");
    doc.text(fmtPesoAmount(data.amountTotal), x + 2 + pw + 11.5, y, { align: "center", maxWidth: 21 });
  }
  doc.setFont("helvetica", "normal");
  const kindLabel = data.paymentKind === "partial" ? ") in partial payment of" : ") in full payment of";
  const afterAmount = x + 2 + pw + 24;
  doc.text(kindLabel, afterAmount, y);
  const kw = doc.getTextWidth(kindLabel);
  doc.line(afterAmount + kw + 1, y + 0.7, x + w - 2, y + 0.7);
  if (data.paymentOf) {
    doc.text(data.paymentOf, (afterAmount + kw + 1 + x + w - 2) / 2, y, { align: "center", maxWidth: x + w - 2 - afterAmount - kw - 3 });
  }
  // continuation rule + celebration line
  doc.line(x + 2, y + 6.5, x + w - 2, y + 6.5);
  formLine(doc, "Date of Celebration", data.celebrationDate, x + 2, oy + 69, w - 55);

  // red receipt number + small full number
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...RED);
  doc.text("Nº", x + 8, oy + 82);
  doc.setFontSize(12.5);
  doc.text(data.receiptNo.split("-").pop() || data.receiptNo, x + 30, oy + 82, { align: "center" });
  doc.setFontSize(5.5);
  doc.setTextColor(...GRAY);
  doc.text(data.receiptNo, x + 30, oy + 85.5, { align: "center" });

  // received-by signature
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(...INK);
  doc.text("Received by:", x + w - 52, oy + 73);
  doc.setDrawColor(60, 60, 60);
  doc.line(x + w - 52, oy + 85, x + w - 2, oy + 85);
  if (data.receivedBy) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.text(data.receivedBy, x + w - 27, oy + 83.5, { align: "center", maxWidth: 48 });
  }
}

/** Draws one receipt slip inside the box at (ox, oy). */
export function drawReceiptSlip(
  doc: jsPDF,
  data: ReceiptFormData,
  parish: ParishBranding,
  logo: HTMLImageElement | null,
  ox: number,
  oy: number
): void {
  settlementTable(doc, data, ox, oy);
  rightPanel(doc, data, parish, logo, ox, oy);
}

function cutLine(doc: jsPDF, y: number) {
  doc.setDrawColor(170, 170, 170);
  doc.setLineWidth(0.2);
  doc.setLineDashPattern([2.5, 2.5], 0);
  doc.line(6, y, PAGE_W - 6, y);
  doc.setLineDashPattern([], 0);
}

/**
 * Renders up to 3 receipts on one A4 portrait sheet (one slip per slot,
 * dashed cut lines between). Extra receipts overflow to additional pages.
 */
export async function buildReceiptSheetPdf(
  items: ReceiptFormData[],
  parish: ParishBranding
): Promise<jsPDF> {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
  const logo = await loadLogo(parish);
  const slotsPerPage = 3;

  items.forEach((data, i) => {
    const slot = i % slotsPerPage;
    if (i > 0 && slot === 0) doc.addPage();
    const oy = 6 + slot * SLIP_PITCH;
    drawReceiptSlip(doc, data, parish, logo, SLIP_X, oy);
    if (slot < slotsPerPage - 1) cutLine(doc, oy + SLIP_H + 2.5);
  });
  return doc;
}

/** Downloads a batch of 1-3+ receipts as a 3-up A4 portrait sheet. */
export async function downloadReceiptBatch(items: ReceiptFormData[], parish: ParishBranding, filename = "receipts"): Promise<void> {
  if (!items.length) return;
  const doc = await buildReceiptSheetPdf(items, parish);
  const suffix = items.length === 1 ? items[0]?.receiptNo || "receipt" : `${items.length}-batch`;
  doc.save(`${filename}-${suffix}.pdf`);
}

/** Downloads blank (pre-numbered) receipt sheets — all fields empty except the red number. */
export async function downloadBlankReceipts(receiptNumbers: string[], parish: ParishBranding): Promise<void> {
  const items = receiptNumbers.map(blankReceiptData);
  const doc = await buildReceiptSheetPdf(items, parish);
  doc.save(`blank-receipts-${receiptNumbers[0] ?? "sheet"}.pdf`);
}
