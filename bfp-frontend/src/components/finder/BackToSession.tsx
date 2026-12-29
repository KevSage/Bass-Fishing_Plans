// src/components/finder/BackToSession.tsx
//
// While a Finder session is running, every screen except the map offers a way
// back to it. The session itself never stopped (it lives in session-service),
// so returning restores Finder mode where the angler left off.

import { useLocation, useNavigate } from "react-router-dom";
import { sessionRunning, useSession } from "@/lib/session/useSession";

const HIDDEN_ON = ["/members", "/lake-builder", "/sign-in", "/sign-up", "/dev/fish"];

export default function BackToSession() {
  const s = useSession();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  if (!sessionRunning(s) || s.preview || HIDDEN_ON.some((p) => pathname.startsWith(p))) return null;
  return (
    <button
      onClick={() => navigate("/members")}
      style={{
        position: "fixed", left: "50%", transform: "translateX(-50%)", top: "calc(env(safe-area-inset-top, 0px) + 8px)",
        zIndex: 3000, display: "flex", alignItems: "center", gap: 8, padding: "8px 14px", borderRadius: 999,
        background: "rgba(16,20,28,0.95)", color: "#eef2f7", border: "1px solid rgba(34,197,94,0.5)",
        fontSize: 13.5, fontWeight: 700, boxShadow: "0 6px 20px rgba(0,0,0,0.4)",
      }}
    >
      <span style={{ width: 8, height: 8, borderRadius: 4, background: s.status === "paused" ? "#fbbf24" : "#22c55e" }} />
      Back to session · {s.identity?.lakeName || "Finder"}
    </button>
  );
}
