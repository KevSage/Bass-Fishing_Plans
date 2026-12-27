// src/components/waypoints/useKeyboardInset.ts
//
// Height of the iOS keyboard (0 when closed). capacitor.config sets
// Keyboard.resize = 'none', so the WebView doesn't shrink: sheets with text
// fields lift themselves above the keyboard using this value.

import { useEffect, useState } from "react";
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { Keyboard } from "@capacitor/keyboard";

export function useKeyboardInset(): number {
  const [h, setH] = useState(0);
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const subs: Promise<PluginListenerHandle>[] = [
      Keyboard.addListener("keyboardWillShow", (info) => setH(info.keyboardHeight || 0)),
      Keyboard.addListener("keyboardWillHide", () => setH(0)),
    ];
    return () => {
      subs.forEach((p) => void p.then((s) => s.remove()));
    };
  }, []);
  return h;
}
