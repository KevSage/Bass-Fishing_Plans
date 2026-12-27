// src/lib/keep-awake.ts
//
// Screen-on is shared: a Finder session (if "Keep screen on" is set) and Cast
// Guide while guiding both want it. Each holds a reason; the screen stays on
// while any reason is on, so ending one never lets the other's screen sleep.
// iOS only (SessionLocation plugin: UIApplication.isIdleTimerDisabled).

import { nativeKeepAwake } from "./session/location-source";

export type AwakeReason = "session" | "guiding";
const reasons = new Set<AwakeReason>();

export function setAwakeReason(reason: AwakeReason, on: boolean): Promise<void> {
  if (on) reasons.add(reason);
  else reasons.delete(reason);
  return nativeKeepAwake(reasons.size > 0);
}

export function awakeReasons(): AwakeReason[] {
  return [...reasons];
}
