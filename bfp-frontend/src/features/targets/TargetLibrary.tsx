// src/features/targets/TargetLibrary.tsx
//
// The Library's Targets tab (Dec 30 2026 redesign, ChatGPT screen 07): search, then the 18
// targets grouped Structure / Cover / Banks & current, each row with its contour icon (never
// the photo: that's for the target's own page). A row opens the target's page.

import { useMemo, useState } from "react";
import { TARGETS, TARGET_GROUP, TARGET_GROUPS, iconFor } from "@/data/targets";
import { Chevron, Search } from "@/design/icons";
import { TargetSheet } from "./TargetSheet";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function TargetLibrary({ initialId }: { initialId?: string | null }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(initialId ?? null);
  const list = useMemo(() => {
    const query = norm(q);
    return TARGETS.filter((t) => !query || query.split(" ").every((w) => norm(`${t.name} ${t.what}`).includes(w)));
  }, [q]);
  return (
    <div className="c2-lib__targets">
      <label className="c2-lib__search">
        <Search size={20} />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${TARGETS.length} targets`} aria-label="Search targets" />
      </label>
      {TARGET_GROUPS.map((g) => {
        const rows = list.filter((t) => TARGET_GROUP[t.id] === g);
        if (!rows.length) return null;
        return (
          <section key={g} aria-label={g}>
            <div className="c2-lib__eyebrow">{g}</div>
            {rows.map((t) => (
              <button key={t.id} className="c2-lib__trow" onClick={() => setOpen(t.id)} aria-label={`${t.name}. Target details`}>
                {iconFor(t.id) ? <img className="c2-lib__ticon" src={iconFor(t.id)!} alt="" /> : <span className="c2-lib__ticon" />}
                <span className="c2-lib__tname">{t.name}</span>
                <Chevron size={20} color="var(--muted)" />
              </button>
            ))}
          </section>
        );
      })}
      {list.length === 0 && (
        <div className="c2-lib__empty">
          <Search size={44} />
          <h2>No matching targets</h2>
          <p>Nothing matches “{q}”.</p>
          <button className="c2-btn c2-btn--secondary" onClick={() => setQ("")}>Clear search</button>
        </div>
      )}
      {open && <TargetSheet targetId={open} onClose={() => setOpen(null)} backLabel="Targets" />}
    </div>
  );
}
