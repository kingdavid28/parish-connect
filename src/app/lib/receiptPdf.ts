import { jsPDF } from "jspdf";
import type { ParishBranding } from "../config";
import { proxyImageUrl } from "./imageProxy";

// Acknowledgment receipt for confirmed Balik Pasalamat / donation payments.
// Layout: half-A4 slip (office best practice — two receipts per sheet) with
// parish letterhead, receipt number, amount in figures and words, and a
// signature line for the receiving officer.

const PW = 210;
const CX = PW / 2;
const ACCENT: [number, number, number] = [30, 64, 120];

export interface ReceiptPayment {
  receipt_no: string | null;
  amount: number;
  method: string | null;
  reference?: string | null;
  month?: string | null; // YYYY-MM contribution month
  paid_at?: string | null;
  created_at?: string | null;
}

export interface ReceiptInput {
  payment: ReceiptPayment;
  donorName: string;
  parish: ParishBranding;
  receivedBy?: string | null;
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
    parts.push(o ? `${TENS[t]}-${ONES[o]}` : (TENS[t] ?? ""));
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

function fmtPeso(amount: number): string {
  return `₱${amount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDate(d: Date): string {
  return d.toLocaleDateString("en-PH", { year: "numeric", month: "long", day: "numeric" });
}

function monthLabel(month: string | null | undefined): string {
  if (!month || !/^\d{4}-\d{2}/.test(month)) return "";
  const [y, m] = month.slice(0, 7).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-PH", { year: "numeric", month: "long", timeZone: "UTC" });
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

function writeLine(doc: jsPDF, label: string, value: string, y: number, bold = false) {
  doc.setFont("times", "bold");
  doc.setFontSize(11);
  doc.setTextColor(55, 65, 81);
  doc.text(label, 28, y);
  doc.setFont("times", bold ? "bold" : "normal");
  doc.setFontSize(bold ? 13 : 12);
  doc.setTextColor(17, 24, 39);
  doc.text(value, 78, y, { maxWidth: 104 });
}

/** Generates and downloads the acknowledgment receipt PDF. */
export async function downloadAcknowledgmentReceipt(input: ReceiptInput): Promise<void> {
  const { payment, donorName, parish, receivedBy } = input;
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const logo = await loadLogo(parish);

  // Slip occupies the top half of A4; dashed cut line below.
  const slipBottom = 140;
  doc.setDrawColor(...ACCENT);
  doc.setLineWidth(0.8);
  doc.rect(15, 12, PW - 30, slipBottom - 12);
  doc.setLineWidth(0.25);
  doc.rect(17.5, 14.5, PW - 35, slipBottom - 17);

  // Letterhead
  let nameX = CX;
  if (logo) {
    doc.addImage(logo, "PNG", 24, 20, 18, 18);
    nameX = CX + 8;
  }
  doc.setFont("times", "bold");
  doc.setFontSize(17);
  doc.setTextColor(...ACCENT);
  doc.text(parish.name, nameX, 28, { align: "center", maxWidth: 130 });
  doc.setFont("times", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(75, 85, 99);
  const sub = [parish.address || parish.location, parish.tagline].filter(Boolean).join(" · ");
  if (sub) doc.text(sub, nameX, 34.5, { align: "center", maxWidth: 130 });
  doc.setDrawColor(...ACCENT);
  doc.setLineWidth(0.6);
  doc.line(35, 41, PW - 35, 41);

  // Title + receipt number/date row
  doc.setFont("times", "bold");
  doc.setFontSize(15);
  doc.setTextColor(17, 24, 39);
  doc.text("ACKNOWLEDGMENT RECEIPT", CX, 52, { align: "center" });

  const paidDate = payment.paid_at || payment.created_at;
  const dateStr = paidDate ? fmtDate(new Date(paidDate)) : fmtDate(new Date());
  doc.setFont("times", "normal");
  doc.setFontSize(11);
  doc.setTextColor(55, 65, 81);
  doc.text(`No. ${payment.receipt_no || "—"}`, PW - 28, 62, { align: "right" });
  doc.text(`Date: ${dateStr}`, 28, 62);

  // Body fields
  writeLine(doc, "Received from:", donorName, 74, true);
  writeLine(doc, "The amount of:", amountToWords(payment.amount), 84);
  doc.setFont("times", "bold");
  doc.setFontSize(16);
  doc.setTextColor(...ACCENT);
  doc.text(fmtPeso(payment.amount), 78, 94);
  doc.setDrawColor(200, 200, 200);
  doc.setLineWidth(0.3);
  doc.rect(74, 87, 55, 10);

  const purposeParts = ["Balik Pasalamat sa Diyos contribution"];
  const ml = monthLabel(payment.month);
  if (ml) purposeParts.push(`for the month of ${ml}`);
  writeLine(doc, "As payment of:", purposeParts.join(" "), 106);

  const methodLine = [payment.method?.toUpperCase() || "CASH", payment.reference ? `Ref: ${payment.reference}` : ""]
    .filter(Boolean).join(" · ");
  writeLine(doc, "Payment method:", methodLine, 116);

  // Signature line
  doc.setFont("times", "normal");
  doc.setFontSize(11);
  doc.setTextColor(17, 24, 39);
  doc.line(PW - 95, 128, PW - 28, 128);
  doc.text(receivedBy || "Authorized Signature", PW - 61.5, 133.5, { align: "center", maxWidth: 66 });
  doc.setFontSize(8.5);
  doc.setTextColor(107, 114, 128);
  doc.text("Received by", PW - 61.5, 137.5, { align: "center" });

  // Footer + cut line
  doc.setFont("times", "italic");
  doc.setFontSize(9.5);
  doc.setTextColor(75, 85, 99);
  doc.text("Thank you for your generosity. May God bless you abundantly.", CX, 150, { align: "center" });
  doc.setDrawColor(180, 180, 180);
  doc.setLineWidth(0.3);
  doc.setLineDashPattern([3, 3], 0);
  doc.line(20, 158, PW - 20, 158);
  doc.setLineDashPattern([], 0);

  const no = payment.receipt_no || "receipt";
  doc.save(`acknowledgment-receipt-${no}.pdf`);
}
