import { useEffect, useMemo, useState } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Textarea } from "./ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "./ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "./ui/select";
import { Loader, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { ParishBranding } from "../config";
import { amountToWords, downloadReceiptBatch, type ReceiptFormData } from "../lib/receiptPdf";

export interface ReceiptPaymentInfo {
  receipt_no: string | null;
  amount: number;
  method: string | null;
  reference?: string | null;
  month?: string | null; // contribution month, e.g. "2026-12"
  paid_at?: string | null;
  created_at?: string | null;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payment: ReceiptPaymentInfo | null;
  donorName: string;
  receivedBy?: string | null;
  parish: ParishBranding;
  /** When provided, an "Add to batch sheet" action appears (admin batch printing). */
  onAddToBatch?: (payment: ReceiptPaymentInfo, formData: ReceiptFormData) => void;
  batchFull?: boolean;
}

interface ParticularEdit {
  label: string;
  amount: string; // raw input, parsed at render time
}

function monthLabel(month: string | null | undefined): string {
  if (!month || !/^\d{4}-\d{2}/.test(month)) return "";
  const [y, m] = month.slice(0, 7).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-PH", { year: "numeric", month: "long", timeZone: "UTC" });
}

function isoToDateInput(v: string | null | undefined): string {
  if (!v) return new Date().toISOString().slice(0, 10);
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? new Date().toISOString().slice(0, 10) : d.toISOString().slice(0, 10);
}

function longDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-PH", { year: "numeric", month: "long", day: "numeric" });
}

const pesoNum = (raw: string): number => {
  const n = Number.parseFloat(raw.replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/** Pre-print editable dialog — fill in the receipt like the paper form, then download. */
export default function ReceiptPrintDialog({ open, onOpenChange, payment, donorName, receivedBy, parish, onAddToBatch, batchFull }: Readonly<Props>) {
  const [date, setDate] = useState("");
  const [from, setFrom] = useState("");
  const [amount, setAmount] = useState("");
  const [words, setWords] = useState("");
  const [wordsTouched, setWordsTouched] = useState(false);
  const [kind, setKind] = useState<"full" | "partial">("full");
  const [paymentOf, setPaymentOf] = useState("");
  const [celebration, setCelebration] = useState("");
  const [receiver, setReceiver] = useState("");
  const [rows, setRows] = useState<ParticularEdit[]>([]);
  const [payForm, setPayForm] = useState<"cash" | "check">("cash");
  const [bank, setBank] = useState("");
  const [branch, setBranch] = useState("");
  const [checkNo, setCheckNo] = useState("");
  const [checkDate, setCheckDate] = useState("");
  const [downloading, setDownloading] = useState(false);

  // Prefill everything when a payment is opened.
  useEffect(() => {
    if (!open || !payment) return;
    const ml = monthLabel(payment.month);
    const purpose = `Balik Pasalamat sa Diyos contribution${ml ? ` — ${ml}` : ""}`;
    setDate(isoToDateInput(payment.paid_at || payment.created_at));
    setFrom(donorName);
    setAmount(String(payment.amount));
    setWords(amountToWords(payment.amount));
    setWordsTouched(false);
    setKind("full");
    setPaymentOf(purpose);
    setCelebration("");
    setReceiver(receivedBy || "");
    setRows([{ label: purpose, amount: String(payment.amount) }]);
    const method = (payment.method || "").toLowerCase();
    if (method === "cash") {
      setPayForm("cash");
      setBank(""); setBranch(""); setCheckNo(""); setCheckDate("");
    } else {
      // GCash / bank / other — record the channel in the check-style fields.
      setPayForm("check");
      setBank(method === "gcash" ? "GCash" : method ? method.toUpperCase() : "");
      setBranch("");
      setCheckNo(payment.reference || "");
      setCheckDate("");
    }
  }, [open, payment, donorName, receivedBy]);

  const total = useMemo(() => rows.reduce((s, r) => s + pesoNum(r.amount), 0), [rows]);

  const updateRow = (i: number, patch: Partial<ParticularEdit>) => {
    setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };

  const onAmountChange = (v: string) => {
    setAmount(v);
    if (!wordsTouched) setWords(amountToWords(pesoNum(v)));
  };

  const buildFormData = (): ReceiptFormData | null => {
    if (!payment) return null;
    const filledRows = rows.filter((r) => r.label.trim());
    if (filledRows.length === 0) {
      toast.error("Add at least one particular");
      return null;
    }
    const totalAmount = total || pesoNum(amount);
    if (totalAmount <= 0) {
      toast.error("Enter an amount greater than zero");
      return null;
    }
    return {
      receiptNo: payment.receipt_no || "",
      date: longDate(date),
      receivedFrom: from.trim(),
      amountWords: words.trim() || amountToWords(totalAmount),
      amountTotal: pesoNum(amount) || totalAmount,
      paymentKind: kind,
      paymentOf: paymentOf.trim(),
      celebrationDate: celebration.trim(),
      receivedBy: receiver.trim(),
      particulars: filledRows.map((r) => ({ label: r.label.trim(), amount: pesoNum(r.amount) || null })),
      paymentForm: payForm,
      bank: payForm === "check" ? bank.trim() : "",
      branch: payForm === "check" ? branch.trim() : "",
      checkNo: payForm === "check" ? checkNo.trim() : "",
      checkDate: payForm === "check" ? checkDate.trim() : "",
    };
  };

  const download = async () => {
    const data = buildFormData();
    if (!data) return;
    setDownloading(true);
    try {
      await downloadReceiptBatch([data], parish, "acknowledgment-receipt");
      onOpenChange(false);
    } catch (err) {
      console.error("receipt pdf error", err);
      toast.error("Could not generate the receipt PDF");
    } finally {
      setDownloading(false);
    }
  };

  const addToBatch = () => {
    const data = buildFormData();
    if (!data || !payment || !onAddToBatch) return;
    onAddToBatch(payment, data);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Acknowledgment Receipt {payment?.receipt_no && `— ${payment.receipt_no}`}</DialogTitle>
          <DialogDescription>
            Review and edit the receipt fields, then download the official-format PDF.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="rc-date">Date</Label>
              <Input id="rc-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rc-from">Received from</Label>
              <Input id="rc-from" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="rc-amount">Amount (₱)</Label>
              <Input id="rc-amount" inputMode="decimal" value={amount} onChange={(e) => onAmountChange(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Payment</Label>
              <Select value={kind} onValueChange={(v) => setKind(v as "full" | "partial")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="full">Full payment</SelectItem>
                  <SelectItem value="partial">Partial payment</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rc-words">Amount in words</Label>
            <Textarea id="rc-words" rows={2} value={words}
              onChange={(e) => { setWords(e.target.value); setWordsTouched(true); }} />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rc-paymentof">In payment of</Label>
            <Input id="rc-paymentof" value={paymentOf} onChange={(e) => setPaymentOf(e.target.value)} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="rc-celebration">Date of Celebration <span className="text-gray-400 font-normal">(optional)</span></Label>
              <Input id="rc-celebration" value={celebration} onChange={(e) => setCelebration(e.target.value)}
                placeholder="e.g. December 25, 2026" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rc-receivedby">Received by</Label>
              <Input id="rc-receivedby" value={receiver} onChange={(e) => setReceiver(e.target.value)} />
            </div>
          </div>

          {/* Particulars editor */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>In settlement of the following</Label>
              <Button type="button" variant="outline" size="sm"
                onClick={() => setRows((prev) => [...prev, { label: "", amount: "" }])}>
                <Plus className="h-3.5 w-3.5 mr-1" /> Add row
              </Button>
            </div>
            <div className="space-y-1.5">
              {rows.map((r, i) => (
                <div key={`row-${i}`} className="flex gap-1.5 items-center">
                  <Input className="flex-1" placeholder="Particular" value={r.label}
                    onChange={(e) => updateRow(i, { label: e.target.value })} />
                  <Input className="w-28" placeholder="Amount" inputMode="decimal" value={r.amount}
                    onChange={(e) => updateRow(i, { amount: e.target.value })} />
                  <Button type="button" variant="ghost" size="sm" aria-label="Remove row"
                    disabled={rows.length <= 1}
                    onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}>
                    <Trash2 className="h-4 w-4 text-red-500" />
                  </Button>
                </div>
              ))}
            </div>
            <p className="text-xs text-gray-500 text-right tabular-nums">
              Total: ₱{total.toLocaleString("en-PH", { minimumFractionDigits: 2 })}
            </p>
          </div>

          {/* Form of payment */}
          <div className="space-y-2">
            <Label>Form of payment</Label>
            <div className="flex gap-4">
              <label className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={payForm === "cash"} onChange={() => setPayForm("cash")} /> Cash
              </label>
              <label className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={payForm === "check"} onChange={() => setPayForm("check")} /> Check / GCash / Bank
              </label>
            </div>
            {payForm === "check" && (
              <div className="grid grid-cols-2 gap-2">
                <Input placeholder="Bank / channel" value={bank} onChange={(e) => setBank(e.target.value)} />
                <Input placeholder="Branch" value={branch} onChange={(e) => setBranch(e.target.value)} />
                <Input placeholder="Check / reference no." value={checkNo} onChange={(e) => setCheckNo(e.target.value)} />
                <Input placeholder="Check date" value={checkDate} onChange={(e) => setCheckDate(e.target.value)} />
              </div>
            )}
          </div>

          <div className="flex gap-2">
            <Button className="flex-1" onClick={() => void download()} disabled={downloading}>
              {downloading && <Loader className="h-4 w-4 mr-2 animate-spin" />}
              Download PDF
            </Button>
            {onAddToBatch && (
              <Button type="button" variant="outline" className="flex-1" onClick={addToBatch}
                disabled={batchFull} title={batchFull ? "Batch sheet is full (3/3)" : "Add to the 3-up batch sheet"}>
                {batchFull ? "Batch full (3/3)" : "Add to batch sheet"}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
