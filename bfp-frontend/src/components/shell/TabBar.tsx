// src/components/shell/TabBar.tsx
//
// Clarity 2.0 bottom navigation: Explore · Plans · Fish · Insights · Camera.
// Camera is an action: it opens capture over the current screen (lib/capture).
// The center Fish control is the established blue orb; it resumes a running
// session (labelled with its water) or opens the lake panel to start one.
// Shown only when the new shell is on (lib/rollout.ts).

import { useLocation, useNavigate } from "react-router-dom";
import { MapOrb } from "@/components/MapOrb";
import { fishAction, tabForPath, TABS, type TabId } from "@/lib/shell-nav";
import { sessionRunning, useSession } from "@/lib/session/useSession";
import { openCapture } from "@/lib/capture";
import { getExploreChosen, openFishSheet } from "@/lib/session/start-flow";

export const TAB_BAR_HEIGHT = 58;   // px, plus the safe-area inset

const BLUE = "#328BDC";
const INK = "#080F17";

function Icon({ id, active }: { id: TabId; active: boolean }) {
  const c = active ? BLUE : "rgba(238,242,247,0.55)";
  const common = { width: 24, height: 24, viewBox: "0 0 24 24", fill: "none", stroke: c, strokeWidth: 1.8,
    strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  switch (id) {
    case "explore":   // compass
      return (<svg {...common}><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5l-2 5-5 2 2-5z" /></svg>);
    case "plans":     // clipboard with lines
      return (<svg {...common}><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4h6v3H9zM8.5 11h7M8.5 15h5" /></svg>);
    case "insights":  // bars
      return (<svg {...common}><path d="M5 20V11M12 20V5M19 20v-6" /></svg>);
    case "camera":
      return (<svg {...common}><path d="M4 8h3.2l1.6-2.5h6.4L16.8 8H20a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z" /><circle cx="12" cy="13" r="3.6" /></svg>);
    default:
      return null;
  }
}

export default function TabBar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const session = useSession();
  const running = sessionRunning(session) && !session.preview;
  const current = tabForPath(pathname);

  const go = (id: TabId) => {
    if (id === "camera") {
      openCapture();
      return;
    }
    if (id === "fish") {
      if (!running) {   // "Where are you fishing?": Explore's selected lake first, never silently
        openFishSheet(pathname === "/explore" || (import.meta.env.DEV && pathname === "/dev/explore") ? getExploreChosen() : null);
        return;
      }
      const a = fishAction(running);
      navigate(a.path, { state: a.state });
      return;
    }
    const tab = TABS.find((t) => t.id === id)!;
    // Second tap on the current tab returns to its root (Explore: the current lake root)
    navigate(tab.path, { state: current === id ? { tabRoot: Date.now() } : undefined });
  };

  return (
    <nav
      aria-label="Main"
      style={{
        position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 2500,
        height: `calc(${TAB_BAR_HEIGHT}px + env(safe-area-inset-bottom, 0px))`,
        paddingBottom: "env(safe-area-inset-bottom, 0px)",
        background: "rgba(8,15,23,0.96)", backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)",
        borderTop: "1px solid rgba(238,242,247,0.08)",
        display: "flex", alignItems: "stretch", justifyContent: "space-around",
      }}
    >
      {TABS.map((t) => {
        const active = t.id === "fish" ? false : current === t.id;
        if (t.id === "fish") {
          return (
            <button
              key={t.id}
              onClick={() => go("fish")}
              aria-label={running ? `Resume fishing on ${session.identity?.lakeName || "your water"}` : "Fish"}
              style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
                gap: 2, background: "none", border: "none", cursor: "pointer", minWidth: 44, position: "relative" }}
            >
              <span style={{ marginTop: -18, width: 52, height: 52, borderRadius: 26, background: INK,
                display: "flex", alignItems: "center", justifyContent: "center",
                border: `1px solid ${running ? "rgba(34,197,94,0.7)" : "rgba(50,139,220,0.45)"}`,
                boxShadow: "0 6px 18px rgba(0,0,0,0.45)" }}>
                <MapOrb size={30} active />
              </span>
              <span style={{ fontSize: 10.5, fontWeight: 700, color: running ? "#4ade80" : "rgba(238,242,247,0.75)",
                letterSpacing: "0.02em" }}>
                {running ? "Resume" : "Fish"}
              </span>
            </button>
          );
        }
        return (
          <button
            key={t.id}
            onClick={() => go(t.id)}
            aria-label={t.id === "camera" ? "Camera: log a catch" : undefined}
            aria-current={active ? "page" : undefined}
            style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
              gap: 3, background: "none", border: "none", cursor: "pointer", minWidth: 44 }}
          >
            <Icon id={t.id} active={active} />
            <span style={{ fontSize: 10.5, fontWeight: active ? 700 : 500, letterSpacing: "0.02em",
              color: active ? BLUE : "rgba(238,242,247,0.55)" }}>{t.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
