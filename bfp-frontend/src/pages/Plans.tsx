// src/pages/Plans.tsx
//
// Plans tab (Clarity 2.0 shell). Slice 1: your plan history (moved here from
// Account, same component and the same 10-at-a-time listing) and a way to plan
// a trip from a lake. The full plan shell (Strategy / Primary / Pivot /
// Timeline) replaces this in Slice 5.
//
// Access is unchanged: history shows for accounts that see it in Account today.
// Plan generation keeps its existing server rules; opening this tab never
// generates or charges anything.

import { useNavigate } from "react-router-dom";
import { PlanHistory } from "@/components/PlanHistory";
import { useMemberStatus } from "@/hooks/useMemberStatus";

const INK = "#080F17";
const SURFACE = "#101A24";
const BLUE = "#328BDC";

export function Plans() {
  const navigate = useNavigate();
  const { status, loading } = useMemberStatus();
  const hasHistory = !!status?.has_subscription;

  return (
    <div style={{ minHeight: "100%", background: INK, color: "#eef2f7", padding: "20px 16px 32px" }}>
      <div style={{ maxWidth: 640, margin: "0 auto" }}>
        <h1 style={{ fontSize: 28, fontWeight: 800, margin: "4px 0 4px", letterSpacing: "-0.01em" }}>Plans</h1>
        <p style={{ margin: "0 0 18px", color: "rgba(238,242,247,0.6)", fontSize: 14.5 }}>
          Your fishing plans by lake and date.
        </p>

        <button
          onClick={() => navigate("/members", { state: { openLakePanel: Date.now() } })}
          style={{
            width: "100%", minHeight: 48, borderRadius: 12, border: "none", cursor: "pointer",
            background: BLUE, color: "#fff", fontSize: 15.5, fontWeight: 700, marginBottom: 22,
          }}
        >
          Plan a trip
        </button>

        {loading ? null : hasHistory ? (
          <PlanHistory />
        ) : (
          <div style={{ background: SURFACE, borderRadius: 14, padding: 18, border: "1px solid rgba(238,242,247,0.08)" }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Plan history</div>
            <div style={{ color: "rgba(238,242,247,0.6)", fontSize: 14, lineHeight: 1.5 }}>
              Saved plans and share links are part of Clarity Pro.
            </div>
            <button
              onClick={() => navigate("/upgrade")}
              style={{ marginTop: 12, minHeight: 44, padding: "0 16px", borderRadius: 10, cursor: "pointer",
                border: `1px solid ${BLUE}`, background: "transparent", color: BLUE, fontWeight: 700 }}
            >
              See Pro
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
