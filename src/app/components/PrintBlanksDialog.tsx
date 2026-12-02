import { useEffect, useState } from "react";
import { Button } from "./ui/button";
import { Label } from "./ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "./ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "./ui/select";
import { Loader } from "lucide-react";
import { toast } from "sonner";
import { API } from "../config";
import type { ParishBranding } from "../config";
import { downloadBlankReceipts } from "../lib/receiptPdf";

const getToken = () => localStorage.getItem("parish_token") || sessionStorage.getItem("parish_token");

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  parish: ParishBranding;
}

/** Print pre-numbered blank receipt sheets — numbers allocated server-side as stock. */
export default function PrintBlanksDialog({ open, onOpenChange, parish }: Readonly<Props>) {
  const [count, setCount] = useState("3");
  const [unused, setUnused] = useState<number | null>(null);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    if (!open) return;
    fetch(`${API}/finance/receipt-blanks?status=unused`, { headers: { Authorization: `Bearer ${getToken()}` } })
      .then((r) => r.json())
      .then((j) => setUnused(Number(j.data?.unused ?? 0)))
      .catch(() => setUnused(null));
  }, [open]);

  const print = async () => {
    setWorking(true);
    try {
      const res = await fetch(`${API}/finance/receipt-blanks`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ count: Number(count) }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        toast.error(json.message || "Could not allocate receipt numbers");
        return;
      }
      const numbers: string[] = json.data?.receipt_numbers || [];
      await downloadBlankReceipts(numbers, parish);
      toast.success(`${numbers.length} blank receipts allocated and downloaded (${numbers[0]} … ${numbers[numbers.length - 1]})`);
      onOpenChange(false);
    } catch (err) {
      console.error("blank receipts error", err);
      toast.error("Could not print blank receipts");
    } finally {
      setWorking(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Print Blank Receipts</DialogTitle>
          <DialogDescription>
            Pre-numbered blank sheets for manual use at the office — 3 receipts per A4 page.
            Numbers are reserved in the official sequence and tracked as stock.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {unused !== null && (
            <p className="text-sm text-gray-600">
              Current stock: <span className="font-semibold">{unused}</span> unused blank{unused === 1 ? "" : "s"}
            </p>
          )}
          <div className="space-y-1.5">
            <Label>How many receipts?</Label>
            <Select value={count} onValueChange={setCount}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="3">3 (one page)</SelectItem>
                <SelectItem value="6">6 (two pages)</SelectItem>
                <SelectItem value="9">9 (three pages)</SelectItem>
                <SelectItem value="12">12 (four pages)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button className="w-full" onClick={() => void print()} disabled={working}>
            {working && <Loader className="h-4 w-4 mr-2 animate-spin" />}
            Allocate numbers &amp; download PDF
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
