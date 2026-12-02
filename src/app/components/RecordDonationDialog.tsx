import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "./ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "./ui/select";
import { Loader, Search, X } from "lucide-react";
import { toast } from "sonner";
import { API } from "../config";
import type { ReceiptPaymentInfo } from "./ReceiptPrintDialog";

const getToken = () => localStorage.getItem("parish_token") || sessionStorage.getItem("parish_token");

const METHODS = [
  { value: "cash", label: "Cash" },
  { value: "gcash", label: "GCash" },
  { value: "bank", label: "Bank Transfer" },
  { value: "other", label: "Other" },
];

const MONTHS_FULL = ["January","February","March","April","May","June",
  "July","August","September","October","November","December"];

interface DonorHit {
  id: string; name: string; bec_name: string | null;
}

interface BlankStock {
  receipt_no: string;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a successful save — receiptInfo present when "print after saving" was on. */
  onSaved: (payment: ReceiptPaymentInfo | null, donorName: string) => void;
}

/** Search-as-you-type donor picker with walk-in free-text fallback. */
function DonorCombobox({ donorId, donorName, onPick, onClear }: Readonly<{
  donorId: string;
  donorName: string;
  onPick: (id: string, name: string) => void;
  onClear: () => void;
}>) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<DonorHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [openList, setOpenList] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const search = useCallback((q: string) => {
    if (debounce.current) clearTimeout(debounce.current);
    if (!q.trim()) { setHits([]); setOpenList(false); return; }
    debounce.current = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`${API}/finance/donors?search=${encodeURIComponent(q)}&limit=6`, {
          headers: { Authorization: `Bearer ${getToken()}` },
        });
        const json = await res.json();
        setHits((json.data?.items || []).map((d: DonorHit) => ({ id: d.id, name: d.name, bec_name: d.bec_name })));
        setOpenList(true);
      } catch {
        setHits([]);
      } finally {
        setSearching(false);
      }
    }, 300);
  }, []);

  useEffect(() => () => { if (debounce.current) clearTimeout(debounce.current); }, []);

  if (donorId) {
    return (
      <div className="flex items-center justify-between rounded-md border px-3 py-2 bg-emerald-50/50">
        <span className="text-sm font-medium">{donorName}</span>
        <button type="button" onClick={onClear} className="text-gray-400 hover:text-gray-600" aria-label="Clear donor">
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="relative">
        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
        <Input className="pl-8" placeholder="Search donor name…" value={query}
          onChange={(e) => { setQuery(e.target.value); search(e.target.value); }}
          onFocus={() => hits.length > 0 && setOpenList(true)} />
        {searching && <Loader className="absolute right-2.5 top-2.5 h-4 w-4 animate-spin text-gray-400" />}
      </div>
      {openList && hits.length > 0 && (
        <ul className="absolute z-10 mt-1 w-full rounded-md border bg-white shadow-lg max-h-48 overflow-y-auto">
          {hits.map((h) => (
            <li key={h.id}>
              <button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50"
                onClick={() => { onPick(h.id, h.name); setOpenList(false); setQuery(""); }}>
                <span className="font-medium">{h.name}</span>
                {h.bec_name && <span className="text-xs text-gray-500"> · {h.bec_name}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Quick-entry donation form: existing donor or walk-in, any method, optional blank-stock receipt number. */
export default function RecordDonationDialog({ open, onOpenChange, onSaved }: Readonly<Props>) {
  const now = new Date();
  const [donorId, setDonorId] = useState("");
  const [donorName, setDonorName] = useState("");
  const [walkIn, setWalkIn] = useState(false);
  const [walkInName, setWalkInName] = useState("");
  const [amount, setAmount] = useState("");
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [method, setMethod] = useState("cash");
  const [reference, setReference] = useState("");
  const [receiptNo, setReceiptNo] = useState("");
  const [blanks, setBlanks] = useState<BlankStock[]>([]);
  const [printAfter, setPrintAfter] = useState(true);
  const [saving, setSaving] = useState(false);

  // Reset + load blank stock when opened.
  useEffect(() => {
    if (!open) return;
    setDonorId(""); setDonorName(""); setWalkIn(false); setWalkInName("");
    setAmount(""); setMethod("cash"); setReference(""); setReceiptNo(""); setPrintAfter(true);
    setYear(now.getFullYear()); setMonth(now.getMonth() + 1);
    fetch(`${API}/finance/receipt-blanks?status=unused`, { headers: { Authorization: `Bearer ${getToken()}` } })
      .then((r) => r.json())
      .then((j) => setBlanks((j.data?.items || []).map((b: BlankStock) => ({ receipt_no: b.receipt_no }))))
      .catch(() => setBlanks([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const save = async () => {
    const amt = Number.parseFloat(amount);
    if (!donorId && !(walkIn && walkInName.trim())) {
      toast.error("Pick a donor or enter a walk-in name");
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error("Enter an amount greater than zero");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`${API}/finance/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({
          donor_id: donorId || undefined,
          new_donor_name: donorId ? undefined : walkInName.trim(),
          year, month, amount: amt, method,
          reference: reference.trim() || undefined,
          receipt_no: receiptNo || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        toast.error(json.message || "Could not record the donation");
        return;
      }
      toast.success(`Donation recorded — receipt ${json.data?.receipt_no || "pending"}`);
      const name = donorId ? donorName : walkInName.trim();
      if (printAfter) {
        onSaved({
          receipt_no: json.data?.receipt_no || null,
          amount: amt, method, reference: reference.trim() || null,
          month: `${year}-${String(month).padStart(2, "0")}`,
          created_at: new Date().toISOString(),
        }, name);
      } else {
        onSaved(null, name);
      }
      onOpenChange(false);
    } catch {
      toast.error("Network error — could not record the donation");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Record Donation</DialogTitle>
          <DialogDescription>Quick-entry for walk-ins and counter payments — confirmed immediately.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label>Donor</Label>
              <button type="button" className="text-xs text-primary hover:underline"
                onClick={() => { setWalkIn((v) => !v); setDonorId(""); setDonorName(""); }}>
                {walkIn ? "Search existing donor instead" : "Walk-in / new donor"}
              </button>
            </div>
            {walkIn ? (
              <Input placeholder="Full name (a donor record will be created)" value={walkInName}
                onChange={(e) => setWalkInName(e.target.value)} />
            ) : (
              <DonorCombobox donorId={donorId} donorName={donorName}
                onPick={(id, name) => { setDonorId(id); setDonorName(name); }}
                onClear={() => { setDonorId(""); setDonorName(""); }} />
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="rd-amount">Amount (₱)</Label>
              <Input id="rd-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
            </div>
            <div className="space-y-1.5">
              <Label>Method</Label>
              <Select value={method} onValueChange={setMethod}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {METHODS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>For month</Label>
              <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {MONTHS_FULL.map((m, i) => <SelectItem key={m} value={String(i + 1)}>{m}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rd-year">Year</Label>
              <Input id="rd-year" inputMode="numeric" value={year} onChange={(e) => setYear(Number(e.target.value) || now.getFullYear())} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rd-ref">Reference <span className="text-gray-400 font-normal">(optional)</span></Label>
            <Input id="rd-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="GCash ref no., check no…" />
          </div>

          <div className="space-y-1.5">
            <Label>Physical receipt no. <span className="text-gray-400 font-normal">(optional — from blank stock)</span></Label>
            <Select value={receiptNo || "auto"} onValueChange={(v) => setReceiptNo(v === "auto" ? "" : v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Auto-assign next number</SelectItem>
                {blanks.map((b) => <SelectItem key={b.receipt_no} value={b.receipt_no}>{b.receipt_no}</SelectItem>)}
              </SelectContent>
            </Select>
            {blanks.length === 0 && (
              <p className="text-[11px] text-gray-400">No unused blank stock — print blank sheets first, or leave on auto-assign.</p>
            )}
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={printAfter} onChange={(e) => setPrintAfter(e.target.checked)} />
            Open receipt printing after saving
          </label>

          <Button className="w-full" onClick={() => void save()} disabled={saving}>
            {saving && <Loader className="h-4 w-4 mr-2 animate-spin" />}
            Record donation
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
