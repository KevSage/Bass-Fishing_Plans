// src/lib/session/useSession.ts — React view of the session service.
import { useSyncExternalStore } from "react";
import { getSessionState, subscribeSession, type SessionState } from "./session-service";

export function useSession(): SessionState {
  return useSyncExternalStore(subscribeSession, getSessionState, getSessionState);
}

/** A session the UI should show (running, paused, awaiting resume, or its end summary). */
export function sessionVisible(s: SessionState): boolean {
  return s.status === "active" || s.status === "paused" || s.status === "ended";
}

export function sessionRunning(s: SessionState): boolean {
  return s.status === "active" || s.status === "paused";
}
