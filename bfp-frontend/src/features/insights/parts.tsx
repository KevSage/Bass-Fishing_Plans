// src/features/insights/parts.tsx
//
// Shared pieces for the Insights pages (Dec 31 2026, ChatGPT stats boards 01–27): section heads, the
// numbers strip, count · share bars, the catch wall that ends every stats page, and sub-page headers.

import { lbOz } from "@/lib/weight";
import { MediaBadge } from "@/features/highlights/CatchMedia";
import type { ReactNode } from "react";
import type { CatchEntry } from "@/components/CatchLog";
import { localDateKey } from "@/lib/catch-dates";
import { LureImage } from "@/features/lures/LureImage";
import { heroImageUrl } from "@/lib/static-map";
import { weightOf } from "@/lib/insights/engine";
import { Camera, Chevron, ChevronDown, Pin } from "@/design/icons";
import contoursUrl from "@/assets/lake-contours.svg";

export const photoOf = (e: CatchEntry) => e.coverSrc || e.photoUrl || e.imageData || e.videoPoster || null;
export const lureId = (raw?: string | null) => (raw || "").trim().toLowerCase().replace(/[-\s]+/g, "_");
const parts = (e: CatchEntry) => localDateKey(e.caughtAt).split("-").map(Number);
export const dateOf = (key: string) => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d); };
export const shortDate = (e: CatchEntry) => { const [y, m, d] = parts(e); return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" }); };
export const longDate = (e: CatchEntry) => { const [y, m, d] = parts(e); return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); };
export const timeOf = (e: CatchEntry) => {
  const m = /T(\d{2}):(\d{2})/.exec(e.caughtAt);
  if (!m) return null;
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
};
export const pct = (x: number) => `${Math.round(x * 100)}%`;

export function SectionHead({ title, link, onLink }: { title: string; link?: string; onLink?: () => void }) {
  return (
    <div className="c2-ins__sechead">
      <h2>{title}</h2>
      {link && onLink && <button onClick={onLink}>{link} <Chevron size={15} /></button>}
    </div>
  );
}

export function Strip({ items }: { items: { value: string; label: string }[] }) {
  return (
    <div className="c2-ins__numbers" style={{ gridTemplateColumns: `repeat(${items.length}, auto)`, justifyContent: "space-between" }}>
      {items.map((i) => <div key={i.label}><strong>{i.value}</strong><span>{i.label}</span></div>)}
    </div>
  );
}

export function Row({ icon, label, value, onClick }: { icon: ReactNode; label: string; value?: string; onClick?: () => void }) {
  return (
    <button className="c2-acct-row" onClick={onClick} disabled={!onClick}>
      <span className="c2-acct-row__icon">{icon}</span>
      <span className="c2-acct-row__label">{label}</span>
      {value && <span className="c2-acct-row__value">{value}</span>}
      {onClick && <Chevron size={18} color="var(--muted)" />}
    </button>
  );
}

/** Rows of "name  count · share" with a bar, optionally with the lure picture. */
/** The "11 other lures" row: opens the rest instead of selecting. */
export const MORE = "__more";

export function ShareBars({ rows, selected, onSelect, lures, of, onMore }: {
  rows: { key: string; label: string; count: number; share?: number; lure?: string | null }[];
  selected?: string | null; onSelect?: (key: string | null) => void; lures?: boolean;
  /** Draw each bar as its share of this many fish, with "31 fish" beside it (Patterns, board P4). */
  of?: number; onMore?: () => void;
}) {
  const max = of || Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className={`c2-ins__bars${of ? " is-share" : ""}${selected ? " has-pick" : ""}`}>
      {rows.map((r) => {
        const on = selected === r.key;
        const body = (
          <>
            {lures && <span className="c2-ins__barthumb">{r.lure ? <LureImage id={r.lure} size="small" /> : null}</span>}
            <span className="c2-ins__barbody">
              <span className="c2-ins__barlabel"><span>{r.label}</span><strong>{r.count}{of ? " fish" : r.share != null ? ` · ${pct(r.share)}` : ""}{of && r.count > 0 ? <Chevron size={16} color="var(--muted)" /> : null}</strong></span>
              <span className="c2-ins__bartrack">{r.count > 0 && <i style={{ width: `${(r.count / max) * 100}%` }} />}</span>
            </span>
          </>
        );
        return onSelect && r.count > 0 ? (
          <button key={r.key} className={`c2-ins__bar${lures ? " has-thumb" : ""}${on ? " is-on" : ""}`} aria-pressed={r.key === MORE ? undefined : on} onClick={() => (r.key === MORE ? onMore?.() : onSelect(on ? null : r.key))}>{body}</button>
        ) : (
          <div key={r.key} className={`c2-ins__bar${lures ? " has-thumb" : ""}`}>{body}</div>
        );
      })}
    </div>
  );
}

/** The catch wall: photos with date and weight; catches without a photo are text tiles. */
export function CatchWall({ catches, title, limit = 6, onOpen, onJournal, action }: {
  catches: CatchEntry[]; title?: string; limit?: number; onOpen: (e: CatchEntry) => void;
  onJournal?: () => void; action?: { label: string; onClick: () => void };
}) {
  const list = [...catches].sort((a, b) => b.caughtAt.localeCompare(a.caughtAt));
  return (
    <section className="c2-ins__wallsec">
      <SectionHead title={title ?? `${list.length} ${list.length === 1 ? "catch" : "catches"}`}
        link={action?.label ?? (onJournal ? "Journal" : undefined)} onLink={action?.onClick ?? onJournal} />
      {list.length === 0 ? <p className="c2-detail__p">No catches match.</p> : (
        <div className="c2-ins__wall">
          {list.slice(0, limit).map((e) => {
            const w = weightOf(e);
            const p = photoOf(e);
            return (
              <button key={e.id} className={`c2-ins__tile${p ? "" : " is-text"}`} onClick={() => onOpen(e)} aria-label={`${shortDate(e)} catch`}>
                <MediaBadge videos={e.videoCount} photos={(e.extraPhotos || 0) + (e.photoUrl || e.imageData ? 1 : 0)} />
                {p ? (
                  <><img src={p} alt="" loading="lazy" /><span className="c2-ins__tilemeta"><span>{shortDate(e)}</span>{w != null && <strong>{lbOz(w)}</strong>}</span></>
                ) : (
                  <><Camera size={22} /><strong>{w != null ? lbOz(w) : shortDate(e)}</strong><span>{w != null ? shortDate(e) : "No photo"}</span></>
                )}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** A sub-page header: back, kicker, title, then the shared lake and date buttons. */
export function SubHead({ back, onBack, kicker, title, scope }: { back: string; onBack: () => void; kicker: string; title: string; scope?: ReactNode }) {
  return (
    <>
      <header className="c2-lib__head">
        <img className="c2-lib__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
        <button className="c2-detail__back" onClick={onBack}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />{back}</button>
        <div className="c2-lib__kicker">{kicker}</div>
        <h1 className="c2-lib__title">{title}</h1>
      </header>
      {scope}
    </>
  );
}

export function ScopeBar({ lakeName, rangeLabel, onLake, onDates }: { lakeName: string; rangeLabel: string; onLake: () => void; onDates: () => void }) {
  return (
    <div className="c2-ins__scope">
      <button className="c2-ins__lake" onClick={onLake}><Pin size={18} /><span>{lakeName}</span><ChevronDown size={14} /></button>
      <button className="c2-ins__dates" onClick={onDates}>{rangeLabel}<ChevronDown size={14} /></button>
    </div>
  );
}

/** Satellite image of a lake from its catches' position, with the name; text only when there's none. */
export function LakeMap({ name, catches }: { name: string; catches: CatchEntry[] }) {
  const at = catches.find((e) => (e.lakeLat ?? e.catchLat) != null && (e.lakeLng ?? e.catchLng) != null);
  const lat = at ? (at.lakeLat ?? at.catchLat)! : null, lng = at ? (at.lakeLng ?? at.catchLng)! : null;
  const url = lat != null && lng != null ? heroImageUrl({ lat, lng, size: "700x380@2x" }) : null;
  return (
    <div className={`c2-ins__map${url ? "" : " is-text"}`}>
      {url && <img src={url} alt="" />}
      <strong>{name}</strong>
    </div>
  );
}

export const ProNote = ({ title, body, onUpgrade }: { title: string; body: string; onUpgrade: () => void }) => (
  <div className="c2-detail__plan">
    <div className="c2-detail__planlabel">{title}</div>
    <p>{body}</p>
    <button className="c2-btn c2-ins__secondary" style={{ marginTop: 10 }} onClick={onUpgrade}>See Pro</button>
  </div>
);
