// src/lib/insights/sessions.ts
//
// The angler's Fish sessions for Insights (trips, time on the water, catch rate). Fetched once
// per screen; a failure just hides the trip numbers (never guesses them).

import { useEffect, useState } from "react";
import { getApiBaseUrl } from "@/lib/platform";
import { getAccount } from "@/lib/account-scope";
import type { SessionRow } from "./engine";

export function useFishSessions(): { sessions: SessionRow[]; loaded: boolean } {
  const [state, setState] = useState<{ sessions: SessionRow[]; loaded: boolean }>({ sessions: [], loaded: false });
  useEffect(() => {
    let live = true;
    const email = getAccount();
    const q = new URLSearchParams({ limit: "200", ...(email ? { email } : {}) });
    fetch(`${getApiBaseUrl()}/mobile-auth/sessions?${q}`)
      .then((r) => (r.ok ? r.json() : { sessions: [] }))
      .then((d) => live && setState({ sessions: Array.isArray(d?.sessions) ? d.sessions : [], loaded: true }))
      .catch(() => live && setState({ sessions: [], loaded: true }));
    return () => { live = false; };
  }, []);
  return state;
}
