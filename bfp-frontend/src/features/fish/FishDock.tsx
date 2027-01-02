// src/features/fish/FishDock.tsx
//
// Fish mode's own navigation while a trip or preview runs (Jan 1 2027, ChatGPT Fish and Waters
// boards): Now · Spots · [Camera] · Catches · Tools in place of the app's tabs. Each tab is a view
// of the one drawer (FishDrawer); Camera is an action and comes back to where you were. This file
// also holds the Catches and Tools views, the map styles and the plan. Spots lives with the
// waypoints (components/waypoints/WaypointsPanel).

import { lbOzDash } from "@/lib/weight";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type mapboxgl from "mapbox-gl";
import { useSession } from "@/lib/session/useSession";
import { setFishLayer, useFishLayers } from "@/lib/fish-layers";
import { bandLabel, setDepthBand, useDepthBand } from "@/lib/depth-band";
import { MAP_STYLES, mapStyleIndex, saveMapStyle } from "@/lib/map-style";
import { raiseAlert } from "@/lib/alerts";
import { amount, BAG_COUNTS, BAG_MINIMUMS, bagOf, bestBag, lengthOf, setBagRules, sizeText, useBagRules, type BagBy } from "@/lib/bag";
import { weightOf } from "@/lib/insights/engine";
import { Camera, Chevron, FishIcon, Flag, Frame, Heading, Layers, Pin, Plus, Ruler, Sliders } from "@/design/icons";
import { LureImage } from "@/features/lures/LureImage";
import { LURE_CATALOG } from "@/data/lures";
import { cap, lureId } from "@/features/plans/plan-view";
import type { CatchEntry } from "@/components/CatchLog";
import { setFishSheet, setFishTab, topFrame, useFishUi, type FishTab } from "./fish-ui";
import { FishSheetFrame } from "./FishSheets";
import { FishPlanSheet } from "./FishPlanSheet";
import { fitLake } from "./fish-map";

export { MAP_STYLES } from "@/lib/map-style";

type Props = {
  map: mapboxgl.Map | null;
  onCamera: () => void;
  /** Every catch on the phone; the trip's are picked by session. */
  catches: CatchEntry[];
  onOpenCatch: (e: CatchEntry) => void;
  onCatchLog: () => void;
  /** Development preview only (/dev/fish): show the Pro plan signed out. */
  devPro?: boolean;
};

const TABS: { id: FishTab; label: string; icon: ReactNode }[] = [
  { id: "now", label: "Now", icon: <Heading /> },
  { id: "spots", label: "Spots", icon: <Pin size={24} /> },
  { id: "catches", label: "Catches", icon: <FishIcon /> },
  { id: "tools", label: "Tools", icon: <Sliders /> },
];

export function FishDock({ map, onCamera, catches, onOpenCatch, onCatchLog, devPro = false }: Props) {
  const ui = useFishUi();
  const s = useSession();

  // Mapbox's own zoom/locate buttons hide while Fish mode is up
  useEffect(() => {
    document.body.classList.add("c2-fishing");
    return () => document.body.classList.remove("c2-fishing");
  }, []);

  const active = topFrame(ui.frames)?.tab ?? ui.tab;
  const tab = (t: (typeof TABS)[number]) => (
    <button key={t.id} className={`c2-fish-dock__btn${active === t.id ? " is-on" : ""}`} aria-current={active === t.id ? "page" : undefined}
      onClick={() => setFishTab(t.id)}>{t.icon}<span>{t.label}</span></button>
  );
  return (
    <div className="c2 c2-fish">
      <nav className="c2-fish-dock" aria-label="Fishing">
        {TABS.slice(0, 2).map(tab)}
        <button className="c2-fish-dock__shutter" aria-label="Camera: log a catch"
          onClick={() => (s.preview ? raiseAlert({ id: "preview", kind: "blocked", title: "Preview can't log catches", sub: "Start a trip to log a fish." }) : onCamera())}>
          <i><Camera size={28} /></i><span>Camera</span>
        </button>
        {TABS.slice(2).map(tab)}
      </nav>

      {ui.tab === "catches" && <CatchesView catches={catches} onCamera={onCamera} onOpen={onOpenCatch} onAll={onCatchLog} />}
      {ui.tab === "tools" && <ToolsView onFit={() => { setFishTab("now"); const t = fitLake(map); if (t) raiseAlert({ id: "fit", kind: "blocked", title: t }); }} />}
      {ui.sheet === "style" && <StyleSheet map={map} />}
      {ui.sheet === "bag" && <BagRulesSheet />}
      {ui.sheet === "plan" && <FishPlanSheet onClose={() => setFishSheet(null)} devPro={devPro} />}
    </div>
  );
}

// ---------------------------------------------------------------- catches (06, 25a–c): this trip only

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Middle: the bag and the latest fish. Pulled up: the whole trip and a big Log a catch. */
function CatchesView({ catches, onCamera, onOpen, onAll }: { catches: CatchEntry[]; onCamera: () => void; onOpen: (e: CatchEntry) => void; onAll: () => void }) {
  const s = useSession();
  const mine = s.preview ? [] : catches.filter((e) => e.session?.session_id === s.id).sort((a, b) => b.caughtAt.localeCompare(a.caughtAt));
  const rules = useBagRules();
  const counting = useMemo(() => new Set(bagOf(mine, rules).fish.map((f) => f.entry.id)), [catches, rules, s.id]);
  const row = (e: CatchEntry) => {
    const id = lureId(e.lure);
    const photo = e.coverSrc || e.photoUrl || e.imageData || e.videoPoster;
    const unmeasured = rules.by === "weight" && rules.minIn > 0 && weightOf(e) != null && lengthOf(e) == null;
    return (
      <button key={e.id} className="c2-fsheet__row c2-fcatch" onClick={() => onOpen(e)}>
        <span className="c2-fcatch__pic">{photo ? <img src={photo} alt="" /> : LURE_CATALOG[id] ? <LureImage id={id} finish={e.color} size="small" tagClassName="c2-lure-example c2-fnow__luretag" /> : <FishIcon size={28} color="var(--muted)" />}</span>
        <span className="c2-fsheet__rowtext"><strong>{e.lure ? (LURE_CATALOG[id]?.display_name || cap(e.lure)).split(" (")[0] : "Bass"}</strong><span>{clock(e.caughtAt)}</span></span>
        <span className="c2-fcatch__wt"><strong>{sizeText(e, rules.by) ?? "Add size"}</strong>{unmeasured && <span>{counting.has(e.id) ? "Counts · Not measured" : "Not measured"}</span>}</span>
        <Chevron size={20} color="var(--f-accent)" />
      </button>
    );
  };
  return (
    <FishSheetFrame root title="Catches" onClose={() => setFishTab("now")}
      extra={s.preview ? undefined : (
        <div className="c2-fseg" role="radiogroup" aria-label="Score by">
          {(["weight", "length"] as BagBy[]).map((by) => (
            <button key={by} role="radio" aria-checked={rules.by === by} className={rules.by === by ? "is-on" : ""} onClick={() => setBagRules({ by })}>{by === "weight" ? "Weight" : "Length"}</button>
          ))}
        </div>
      )}>
      <div data-fd-middle>
        {s.preview ? <p className="c2-fsheet__note">A preview doesn't record. Start a trip to log catches.</p> : <BagCard mine={mine} all={catches} tripId={s.id} />}
        {mine.length > 0 && (
          <>
            <div className="c2-lib__eyebrow c2-fcatch__all">This trip · {mine.length} fish</div>
            <div className="c2-fsheet__rows c2-fcatch__rows">{row(mine[0])}</div>
            <div className="c2-fcatch__links"><button onClick={onCamera}>Log a catch</button><button onClick={onAll}>All catches ›</button></div>
          </>
        )}
        {!s.preview && mine.length === 0 && (
          <><p className="c2-fsheet__note">No fish yet. Your next one goes here, with the time, spot and conditions.</p>
            <div className="c2-fcatch__links is-kept"><button onClick={onCamera}>Log a catch</button><button onClick={onAll}>All catches ›</button></div></>
        )}
      </div>
      {mine.length > 0 && (
        <div className="c2-fcatch__more">
          {mine.length > 1 && <div className="c2-fsheet__rows c2-fcatch__rows">{mine.slice(1).map(row)}</div>}
          <button className="c2-btn c2-ins__primary" onClick={onCamera}>Log a catch</button>
          <button className="c2-fd__link is-center" onClick={onAll}>All catches ›</button>
        </div>
      )}
    </FishSheetFrame>
  );
}

/** The trip's bag (Kevin, Jan 1; boards 25a–b): your best five by weight or by inches, and what the next
 *  fish has to beat. Practice under tournament rules; the unit, count and minimum are remembered. */
function BagCard({ mine, all, tripId }: { mine: CatchEntry[]; all: CatchEntry[]; tripId: string | null }) {
  const rules = useBagRules();
  const bag = bagOf(mine, rules);
  const best = useMemo(() => bestBag(all, rules, (e) => e.session?.session_id === tripId), [all, rules, tripId]);
  const word = rules.by === "length" ? "length" : "weight";
  const left = rules.count - bag.fish.length;
  const next = bag.full ? `The next fish helps if it's over ${amount(bag.toBeat!, rules.by).replace(/ /g, "\u00a0")}.`
    : mine.length ? `${left} more to fill your bag` : `Your best ${rules.count} fish fill this bag`;
  const out = [bag.unmeasured ? `${bag.unmeasured} not measured (counts)` : null,
    bag.short ? `${bag.short} under ${rules.minIn} in` : null, bag.unsized ? `${bag.unsized} without a ${word}` : null].filter(Boolean).join(" · ");
  const notes = out || (mine.length > 1 ? `All ${mine.length} catches ${rules.by === "length" ? "measured" : "weighed"}` : null);
  const beat = !!best && bag.fish.length > 1 && bag.total > best.total + 1e-9;
  return (
    <section className="c2-fbag" aria-label="Your bag">
      <div className="c2-fbag__head">
        <strong className={bag.fish.length ? "" : "is-none"}>{bag.fish.length ? amount(bag.total, rules.by) : `No ${word}s yet`}</strong>
        <button onClick={() => setFishSheet("bag")} aria-label={`Best ${rules.count}${rules.minIn ? `, ${rules.minIn} inch minimum` : ""}. Bag rules`}>Best {rules.count}{rules.minIn ? ` · ${rules.minIn} in min` : ""}<Chevron size={18} /></button>
      </div>
      <ol className="c2-fbag__slots" style={{ gridTemplateColumns: `repeat(${rules.count}, minmax(0, 1fr))` }}>
        {Array.from({ length: rules.count }, (_, i) => bag.fish[i]).map((f, i) => (
          <li key={i} className={f ? "" : "is-open"} aria-label={f ? amount(f.size, rules.by) : "Open"}>{f ? rules.by === "length" ? amount(f.size, "length").replace(/ in$/, "") : lbOzDash(f.size) : "—"}</li>
        ))}
      </ol>
      <p>{next}</p>
      <div className="c2-fd__yield">
        {best && <p className={beat ? "is-best" : "is-quiet is-strong"}>{beat ? `New best · Previous best was ${amount(best.total, rules.by)}` : `Best bag · ${amount(best.total, rules.by)}${best.lake ? ` at ${best.lake}` : ""}`}</p>}
        {notes && <p className="is-quiet">{notes}</p>}
      </div>
    </section>
  );
}

function BagRulesSheet() {
  const rules = useBagRules();
  const pick = (label: string, list: number[], on: number, text: (n: number) => string, set: (n: number) => void) => (
    <>
      <div className="c2-lib__eyebrow">{label}</div>
      <div className="c2-frule" role="radiogroup" aria-label={label} style={{ gridTemplateColumns: `repeat(${list.length}, minmax(0, 1fr))` }}>
        {list.map((n) => <button key={n} role="radio" aria-checked={n === on} className={n === on ? "is-on" : ""} onClick={() => set(n)}>{text(n)}</button>)}
      </div>
    </>
  );
  return (
    <FishSheetFrame title="Bag rules" sub="Practice scoring for this trip" tab="catches" stop="expanded" onClose={() => setFishSheet(null)}>
      {pick("Fish that count", BAG_COUNTS, rules.count, (n) => `Best ${n}`, (count) => setBagRules({ count }))}
      {pick("Minimum length", BAG_MINIMUMS, rules.minIn, (n) => (n ? `${n} in` : "None"), (minIn) => setBagRules({ minIn }))}
      <div className="c2-fruler">
        <strong><Ruler size={22} />Round down to ¼ inch</strong>
        <p>18.4 in scores as 18¼ in.</p>
        <span>The original measurement stays in your log. Check your event's rules.</span>
        {rules.minIn > 0 && <span>By weight, a fish you didn't measure still counts. It's marked "not measured".</span>}
      </div>
      <button className="c2-btn c2-ins__primary" onClick={() => setFishSheet(null)}>Done</button>
    </FishSheetFrame>
  );
}

// ---------------------------------------------------------------- tools (07)

function ToolsView({ onFit }: { onFit: () => void }) {
  const s = useSession();
  const layers = useFishLayers();
  const band = useDepthBand();
  const style = mapStyleIndex();
  const chart = s.depthLake;
  const src = chart ? (chart.personal ? "Your scans" : "Public chart") : "No chart here";
  return (
    <FishSheetFrame root stop="expanded" title="Tools" onClose={() => setFishTab("now")}>
      <div className="c2-lib__eyebrow">{chart ? `Chart · ${src}` : "No depth chart for this water"}</div>
      <div className="c2-fpair">
        <Card label="Depth map" sub={src} on={!!chart && layers.depth} disabled={!chart} onChange={(v) => setFishLayer("depth", v)} />
        <Card label="Depth band" sub={chart ? bandLabel(band) : "Needs a chart"} on={!!chart && band.on} disabled={!chart} onChange={(v) => setDepthBand({ on: v })} />
      </div>
      <div className="c2-fsheet__rows">
        {chart && <Row icon={<Sliders size={22} />} label="Set band" value={bandLabel(band)} onClick={() => setFishSheet("band")} />}
        <Toggle icon={<Flag />} label="Show spots" on={layers.waypoints} onChange={(v) => setFishLayer("waypoints", v)} />
        <Toggle icon={<Pin size={22} />} label="Point out saved spots" sub="When you come within 60 yards" on={layers.nearby} onChange={(v) => setFishLayer("nearby", v)} />
        <Toggle icon={<FishIcon size={22} />} label="Show catches" on={layers.catches} onChange={(v) => setFishLayer("catches", v)} />
      </div>
      <div className="c2-lib__eyebrow c2-ftools__map">Map</div>
      <div className="c2-fsheet__rows">
        <Row icon={<Layers size={22} />} label="Map style" value={MAP_STYLES[style]?.label} onClick={() => setFishSheet("style")} />
        <Row icon={<Frame size={22} />} label="Fit lake" onClick={onFit} />
        {chart && !s.preview && <Row icon={<Plus size={22} />} label="Log a depth check" onClick={() => setFishSheet("check")} />}
      </div>
      {chart && <p className="c2-fsheet__meta">Depths come from {chart.personal ? "your saved scans" : "a public survey"} {chart.level_basis === "full_pool" ? "at full pool: this lake has no level gauge" : "at today's lake level where it's known"}. Gaps stay blank. This isn't sonar.</p>}
    </FishSheetFrame>
  );
}

function StyleSheet({ map }: { map: mapboxgl.Map | null }) {
  const [style, setStyle] = useState(mapStyleIndex);
  const pick = (i: number) => {
    if (i !== style) {
      setStyle(i);
      saveMapStyle(i);
      map?.setStyle(MAP_STYLES[i].url);   // overlays redraw themselves on style.load
    }
    setFishSheet(null);
  };
  return (
    <FishSheetFrame title="Map style" onClose={() => setFishSheet(null)}>
      <div className="c2-fsheet__rows" role="radiogroup" aria-label="Map style">
        {MAP_STYLES.map((x, i) => (
          <button key={x.label} role="radio" aria-checked={i === style} className="c2-fsheet__row" onClick={() => pick(i)}>
            <span className="c2-fsheet__rowtext"><strong>{x.label}</strong></span>{i === style && <span className="c2-fstyle__on">✓</span>}
          </button>
        ))}
      </div>
    </FishSheetFrame>
  );
}

const Switch = ({ on }: { on: boolean }) => <span className={`c2-switch${on ? " is-on" : ""}`} aria-hidden><span /></span>;

function Card({ label, sub, on, disabled, onChange }: { label: string; sub: string; on: boolean; disabled: boolean; onChange: (v: boolean) => void }) {
  return (
    <button role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}>
      <strong>{label}</strong><Switch on={on} /><span>{sub}</span>
    </button>
  );
}
function Row({ icon, label, value, onClick }: { icon: ReactNode; label: string; value?: string; onClick: () => void }) {
  return (
    <button className="c2-fsheet__row" onClick={onClick}>
      <span className="c2-frow__ico">{icon}</span><span className="c2-fsheet__rowtext"><strong>{label}</strong></span>
      {value && <span className="c2-fsheet__value">{value}</span>}<Chevron size={18} color="var(--muted)" />
    </button>
  );
}
function Toggle({ icon, label, sub, on, onChange }: { icon: ReactNode; label: string; sub?: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button className="c2-fsheet__row" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span className="c2-frow__ico">{icon}</span><span className="c2-fsheet__rowtext"><strong>{label}</strong>{sub && <span>{sub}</span>}</span><Switch on={on} />
    </button>
  );
}
