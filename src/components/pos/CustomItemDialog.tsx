import { useState } from "react";
import type { CartLine } from "@/types";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CUSTOM_NAME_MAX, CUSTOM_TEXT_MAX, makeCustomCartLine, validateCustomItem } from "@/lib/custom-items";

interface Props {
  open: boolean;
  maxUnitPriceCents: number | undefined;
  onClose: () => void;
  onAdd: (line: CartLine) => void;
}

/** "Add Custom Item": a free-text, staff-priced line (name, price, qty, prep notes). */
export default function CustomItemDialog({ open, maxUnitPriceCents, onClose, onAdd }: Props) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [prep, setPrep] = useState("");
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setName("");
    setDescription("");
    setPrice("");
    setQuantity("1");
    setPrep("");
    setError(null);
  }

  function handleClose() {
    reset();
    onClose();
  }

  function handleAdd() {
    const result = validateCustomItem(
      { name, description, unitPriceRand: price, quantity, prepInstructions: prep },
      maxUnitPriceCents
    );
    if (result.ok === false) {
      setError(result.error);
      return;
    }
    onAdd(makeCustomCartLine(result.value));
    reset();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && handleClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add custom item</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="custom-name">Name</Label>
            <Input id="custom-name" value={name} maxLength={CUSTOM_NAME_MAX} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="custom-desc">Description (optional)</Label>
            <Textarea id="custom-desc" value={description} maxLength={CUSTOM_TEXT_MAX} rows={2} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="custom-price">Unit price (R)</Label>
              <Input id="custom-price" inputMode="decimal" value={price} placeholder="0.00" onChange={(e) => setPrice(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="custom-qty">Quantity</Label>
              <Input id="custom-qty" inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="custom-prep">Prep instructions (optional)</Label>
            <Textarea id="custom-prep" value={prep} maxLength={CUSTOM_TEXT_MAX} rows={2} onChange={(e) => setPrep(e.target.value)} />
          </div>
          {error && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter className="flex-row gap-2">
          <Button variant="outline" className="flex-1" onClick={handleClose}>
            Cancel
          </Button>
          <Button className="flex-1" onClick={handleAdd}>
            Add to order
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
