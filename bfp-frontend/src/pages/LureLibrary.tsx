// src/pages/LureLibrary.tsx
//
// The Library (Dec 30 2026 redesign, ChatGPT screens 01–09): Lures and Targets tabs.
//   Lures    search + a Filters sheet (Season, Water clarity, Approach, then Sky & weather and
//            Cover & structure folded away), removable chips for what's applied, a 2-column
//            grid of wet-stone cards that fade into the page, and an empty state.
//   Targets  search and grouped rows with contour icons (features/targets/TargetLibrary).
// A card opens the lure's page over the grid, so closing it returns to the same scroll spot.
// Search and filters are kept per tab. Deep links: ?tab=targets, state.selectedLureId /
// state.selectedTargetId.

import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { LURES_ARRAY, FILTER_OPTIONS, LURE_CATALOG } from "@/data/lures";
import { TARGET_BY_ID } from "@/data/targets";
import { LureImage } from "@/features/lures/LureImage";
import { LureSheet } from "@/features/lures/LureSheet";
import { TargetLibrary } from "@/features/targets/TargetLibrary";
import { useNewShell } from "@/hooks/useNewShell";
import { hideSharedHeader } from "@/lib/shell-nav";
import {
  NO_FILTERS, activeChips, categoryLabel, filterCount, filterLures, toggle, type FilterGroup, type LureFilters,
} from "@/lib/library-filter";
import { Chevron, ChevronDown, Close, Search } from "@/design/icons";
import contoursUrl from "@/assets/lake-contours.svg";

type Tab = "lures" | "targets";

const SlidersIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
    <path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" />
  </svg>
);

function Chips({ group, values, f, set }: { group: FilterGroup; values: string[]; f: LureFilters; set: (f: LureFilters) => void }) {
  return (
    <div className="c2-lib__chips">
      {values.map((v) => {
        const on = (f[group] as string[]).includes(v);
        return <button key={v} className={`c2-lib__chip${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => set(toggle(f, group, v))}>{v}</button>;
      })}
    </div>
  );
}

/** The Filters sheet: works on a draft; Show N lures applies, Cancel restores, Reset all clears. */
function FilterSheet({ initial, query, onApply, onClose }: { initial: LureFilters; query: string; onApply: (f: LureFilters) => void; onClose: () => void }) {
  const [f, setF] = useState<LureFilters>(initial);
  const [openGroup, setOpenGroup] = useState<"conditions" | "cover" | null>(null);
  const n = filterLures(LURES_ARRAY, f, query).length;
  const fold = (g: "conditions" | "cover", label: string, icon: JSX.Element, values: string[]) => (
    <div className="c2-lib__fold">
      <button className="c2-lib__foldhead" aria-expanded={openGroup === g} onClick={() => setOpenGroup(openGroup === g ? null : g)}>
        <span className="c2-lib__foldicon">{icon}</span>
        <span className="c2-lib__foldlabel">{label}</span>
        <span className="c2-lib__foldvalue">{f[g].length ? `${f[g].length} selected` : "Any"}</span>
        <ChevronDown size={18} color="var(--muted)" style={{ transform: openGroup === g ? "rotate(180deg)" : undefined }} />
      </button>
      {openGroup === g && <Chips group={g} values={values} f={f} set={setF} />}
    </div>
  );
  return (
    <div className="c2-sheet-backdrop" role="dialog" aria-label="Filter lures" onClick={onClose}>
      <div className="c2-sheet c2-sheet--tall c2-lib__sheet" onClick={(e) => e.stopPropagation()}>
        <div className="c2-lib__sheethandle" aria-hidden />
        <div className="c2-row-between" style={{ alignItems: "center" }}>
          <h2 className="c2-lib__sheettitle">Filter lures</h2>
          <button className="c2-lib__reset" onClick={() => setF(NO_FILTERS)} disabled={!filterCount(f)}>Reset all</button>
        </div>
        <div className="c2-lib__eyebrow">Season</div>
        <Chips group="season" values={FILTER_OPTIONS.season} f={f} set={setF} />
        <div className="c2-lib__eyebrow">Water clarity</div>
        <Chips group="clarity" values={FILTER_OPTIONS.clarity} f={f} set={setF} />
        <div className="c2-lib__eyebrow">Approach</div>
        <Chips group="approach" values={["Finesse", "Power"]} f={f} set={setF} />
        <div style={{ marginTop: 14 }}>
          {fold("conditions", "Sky & weather", (
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
              <path d="M3 9c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0" /><path d="M3 15c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0" />
            </svg>
          ), FILTER_OPTIONS.conditions)}
          {fold("cover", "Cover & structure", (
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M9 4L3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z" /><path d="M9 4v13.5M15 6.5V20" />
            </svg>
          ), FILTER_OPTIONS.cover)}
        </div>
        <button className="c2-btn c2-btn--primary c2-lib__apply" onClick={() => onApply(f)} disabled={n === 0}>
          {n === 0 ? "No lures match" : `Show ${n} lure${n === 1 ? "" : "s"}`}
        </button>
        <button className="c2-link c2-lib__cancel" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

export function LureLibrary() {
  const location = useLocation();
  const navigate = useNavigate();
  const shell = useNewShell();
  const startState = location.state as { selectedTargetId?: string; selectedLureId?: string } | null;
  const [startTarget] = useState<string | null>(() =>
    startState?.selectedTargetId && TARGET_BY_ID[startState.selectedTargetId] ? startState.selectedTargetId : null);
  const [tab, setTabState] = useState<Tab>(() =>
    startTarget || new URLSearchParams(location.search).get("tab") === "targets" ? "targets" : "lures");
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<LureFilters>(NO_FILTERS);
  const [sheet, setSheet] = useState(false);
  const [lure, setLure] = useState<string | null>(() =>
    startState?.selectedLureId && LURE_CATALOG[startState.selectedLureId] ? startState.selectedLureId : null);

  useEffect(() => (shell ? hideSharedHeader() : undefined), [shell]);

  const setTab = (t: Tab) => {
    setTabState(t);
    const u = new URL(window.location.href);
    if (t === "targets") u.searchParams.set("tab", "targets"); else u.searchParams.delete("tab");
    window.history.replaceState(window.history.state, "", u.pathname + u.search);
  };

  const list = useMemo(() => filterLures(LURES_ARRAY, filters, q), [filters, q]);
  const chips = activeChips(filters);
  const count = filterCount(filters);
  const cameIn = location.key !== "default";

  return (
    <div className={`c2 c2-lib${shell ? " c2-lib--shell" : ""}`}>
      <header className="c2-lib__head">
        <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
        {cameIn && (
          <button className="c2-detail__back" onClick={() => navigate(-1)}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />Back</button>
        )}
        <div className="c2-lib__kicker">Clarity</div>
        <h1 className="c2-lib__title">Library</h1>
      </header>

      <div className="c2-tabs c2-lib__tabs" role="tablist" aria-label="Library">
        <button role="tab" aria-selected={tab === "lures"} className={tab === "lures" ? "is-on" : ""} onClick={() => setTab("lures")}>Lures</button>
        <button role="tab" aria-selected={tab === "targets"} className={tab === "targets" ? "is-on" : ""} onClick={() => setTab("targets")}>Targets</button>
      </div>

      {tab === "targets" ? <TargetLibrary initialId={startTarget} /> : (
        <>
          <div className="c2-lib__bar">
            <label className="c2-lib__search">
              <Search size={20} />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search lures" aria-label="Search lures" />
              {q && <button className="c2-lib__clearq" onClick={() => setQ("")} aria-label="Clear search"><Close size={16} /></button>}
            </label>
            <button className={`c2-lib__filters${count ? " is-on" : ""}`} onClick={() => setSheet(true)} aria-label={`Filters${count ? `, ${count} applied` : ""}`}>
              <SlidersIcon />Filters{count ? ` · ${count}` : ""}
            </button>
          </div>

          {chips.length > 0 && (
            <div className="c2-lib__chips c2-lib__applied">
              {chips.map(({ group, value }) => (
                <button key={`${group}-${value}`} className="c2-lib__chip is-on" onClick={() => setFilters(toggle(filters, group, value))} aria-label={`Remove ${value}`}>
                  {value} <Close size={13} />
                </button>
              ))}
            </div>
          )}

          {list.length > 0 ? (
            <>
              <div className="c2-lib__eyebrow">{list.length} lure{list.length === 1 ? "" : "s"}</div>
              <div className="c2-lib__grid">
                {list.map((l) => (
                  <button key={l.id} className="c2-lib__card" onClick={() => setLure(l.id)} aria-label={`${l.display_name.split(" (")[0]}. Lure details`}>
                    <span className="c2-lib__cardimg"><LureImage id={l.id} loading="lazy" size="small" /></span>
                    <strong>{l.display_name.split(" (")[0]}</strong>
                    <span>{categoryLabel(l.primary_category)}</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="c2-lib__empty">
              <Search size={44} />
              <h2>No matching lures</h2>
              <p>Try removing a filter{q ? <> or clearing your search for “{q}”</> : ""}.</p>
              {count > 0 && <button className="c2-btn c2-btn--primary" onClick={() => setFilters(NO_FILTERS)}>Clear filters</button>}
              {q && <button className="c2-btn c2-btn--secondary" onClick={() => setQ("")}>Clear search</button>}
            </div>
          )}
        </>
      )}

      {sheet && <FilterSheet initial={filters} query={q} onClose={() => setSheet(false)} onApply={(f) => { setFilters(f); setSheet(false); }} />}
      {lure && <LureSheet lureId={lure} onClose={() => setLure(null)} backLabel="Lures" />}
    </div>
  );
}

export default LureLibrary;
