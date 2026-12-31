// src/hooks/useNewShell.ts
/** Is the Clarity 2.0 shell on for this signed-in user? (lib/rollout.ts) */
import { useEffect, useState } from "react";
import { newShellEnabled, onRolloutChange } from "@/lib/rollout";
import { usePlatformAuth } from "@/hooks/usePlatformAuth";

export function useNewShell(): boolean {
  const { isSignedIn } = usePlatformAuth();
  const [on, setOn] = useState(newShellEnabled);
  useEffect(() => onRolloutChange(() => setOn(newShellEnabled())), []);
  // Development only: ?devshell=1 previews 2.0 layout pages signed out (never in production builds)
  if (import.meta.env.DEV && typeof window !== "undefined" && window.location.search.includes("devshell=1")) return true;
  return on && !!isSignedIn;
}
