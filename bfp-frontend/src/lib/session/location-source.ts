// src/lib/session/location-source.ts
//
// Where session fixes come from. The session service only talks to this
// interface, so the native background tracker (iOS) and the foreground
// fallback (web / plugin missing) are interchangeable, and a future watch app
// or external GPS can be added the same way.
//
//  - native_bg: ios/App/App/SessionLocationPlugin.swift. Keeps recording while
//    the phone is locked; buffers fixes natively; JS drains them on return.
//  - foreground: @capacitor/geolocation watch. Stops when the app is in the
//    background (the session marks that time as unrecorded).

import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";

export type Fix = {
  ts: number;            // ms epoch (time of the fix, not of delivery)
  lat: number;
  lng: number;
  acc: number | null;    // horizontal accuracy, m
  speed: number | null;  // m/s (null if unknown)
  course: number | null; // degrees (null if unknown)
};

export type StartResult = { ok: true; precise: boolean } | { ok: false; error: "denied" | "unavailable" };

export interface LocationSource {
  readonly kind: "native_bg" | "foreground";
  start(onFix: (f: Fix) => void): Promise<StartResult>;
  /** Fixes recorded while JS wasn't running (native only; [] otherwise). */
  drain(): Promise<Fix[]>;
  stop(): Promise<Fix[]>;
  setKeepAwake(on: boolean): Promise<void>;
}

type NativeFix = { ts: number; lat: number; lng: number; acc: number; speed: number; course: number };
interface SessionLocationPlugin {
  start(opts: { distanceFilter?: number }): Promise<{ started: boolean; precise: boolean }>;
  stop(): Promise<{ fixes: NativeFix[] }>;
  drain(): Promise<{ fixes: NativeFix[]; running: boolean }>;
  status(): Promise<{ authorization: string; precise: boolean; running: boolean; buffered: number }>;
  setKeepAwake(opts: { enabled: boolean }): Promise<void>;
  addListener(event: "fix", fn: (f: NativeFix) => void): Promise<PluginListenerHandle>;
}

const SessionLocation = registerPlugin<SessionLocationPlugin>("SessionLocation");

const fromNative = (f: NativeFix): Fix => ({
  ts: f.ts,
  lat: f.lat,
  lng: f.lng,
  acc: f.acc >= 0 ? f.acc : null,
  speed: f.speed >= 0 ? f.speed : null,
  course: f.course >= 0 ? f.course : null,
});

class NativeSource implements LocationSource {
  readonly kind = "native_bg" as const;
  private handle: PluginListenerHandle | null = null;

  async start(onFix: (f: Fix) => void): Promise<StartResult> {
    try {
      this.handle?.remove();
      this.handle = await SessionLocation.addListener("fix", (f) => onFix(fromNative(f)));
      const r = await SessionLocation.start({ distanceFilter: 3 });
      return { ok: true, precise: r.precise };
    } catch (e: any) {
      this.handle?.remove();
      this.handle = null;
      return { ok: false, error: e?.code === "DENIED" ? "denied" : "unavailable" };
    }
  }
  async drain(): Promise<Fix[]> {
    try {
      return (await SessionLocation.drain()).fixes.map(fromNative);
    } catch {
      return [];
    }
  }
  async stop(): Promise<Fix[]> {
    this.handle?.remove();
    this.handle = null;
    try {
      return (await SessionLocation.stop()).fixes.map(fromNative);
    } catch {
      return [];
    }
  }
  async setKeepAwake(on: boolean) {
    try {
      await SessionLocation.setKeepAwake({ enabled: on });
    } catch {
      /* optional */
    }
  }
}

class ForegroundSource implements LocationSource {
  readonly kind = "foreground" as const;
  private watchId: string | null = null;

  async start(onFix: (f: Fix) => void): Promise<StartResult> {
    try {
      this.watchId = await Geolocation.watchPosition(
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 2000 },
        (pos) => {
          if (!pos) return;
          onFix({
            ts: pos.timestamp || Date.now(),
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            acc: pos.coords.accuracy ?? null,
            speed: pos.coords.speed != null && pos.coords.speed >= 0 ? pos.coords.speed : null,
            course: pos.coords.heading != null && pos.coords.heading >= 0 ? pos.coords.heading : null,
          });
        },
      );
      return { ok: true, precise: true };
    } catch (e: any) {
      return { ok: false, error: /denied|permission/i.test(String(e?.message)) ? "denied" : "unavailable" };
    }
  }
  async drain() {
    return [];
  }
  async stop() {
    if (this.watchId) await Geolocation.clearWatch({ id: this.watchId }).catch(() => undefined);
    this.watchId = null;
    return [];
  }
  async setKeepAwake() {
    /* web: not available */
  }
}

/** Screen on/off (iOS). Use lib/keep-awake, which combines session + Cast Guide. */
export async function nativeKeepAwake(on: boolean): Promise<void> {
  if (Capacitor.getPlatform() !== "ios" || !Capacitor.isPluginAvailable("SessionLocation")) return;
  try {
    await SessionLocation.setKeepAwake({ enabled: on });
  } catch {
    /* optional */
  }
}

export function createLocationSource(): LocationSource {
  const native = Capacitor.getPlatform() === "ios" && Capacitor.isPluginAvailable("SessionLocation");
  return native ? new NativeSource() : new ForegroundSource();
}
