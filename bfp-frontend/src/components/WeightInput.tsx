// src/components/WeightInput.tsx — pounds and ounces, typed as two numbers (lib/weight). The value is decimal
// pounds as text, and only changes when someone types: opening an old catch never alters its weight.
import { useEffect, useRef, useState } from "react";
import { fromTyped, lbOz, toTyped } from "@/lib/weight";

export function WeightInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [t, setT] = useState(() => toTyped(value));
  const sent = useRef(value);
  useEffect(() => { if (value !== sent.current) { sent.current = value; setT(toTyped(value)); } }, [value]);
  const type = (next: { lb: string; oz: string }) => { setT(next); sent.current = fromTyped(next.lb, next.oz); onChange(sent.current); };
  const only = (s: string, point: boolean) => s.replace(point ? /[^0-9.]/g : /[^0-9]/g, "").slice(0, 5);
  const decimal = t.lb.includes(".");
  return (
    <span className="c2-cform__weight">
      <span><input inputMode="decimal" value={t.lb} className={decimal ? "is-decimal" : undefined} onChange={(e) => type({ ...t, lb: only(e.target.value, true) })} placeholder="–" aria-label="Pounds" /><i>lb</i></span>
      {decimal ? <span className="is-read" role="status">{sent.current ? `= ${lbOz(Number(sent.current))}` : ""}</span>
        : <span><input inputMode="numeric" value={t.oz} onChange={(e) => type({ ...t, oz: only(e.target.value, false).slice(0, 2) })} placeholder="–" aria-label="Ounces" /><i>oz</i></span>}
    </span>
  );
}
