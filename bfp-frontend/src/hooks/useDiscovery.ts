// src/hooks/useDiscovery.ts — Discovery (fishfinder import + review passes) switch, live.
import { useEffect, useState } from "react";
import { discoveryEnabled, onRolloutChange } from "@/lib/rollout";

export function useDiscovery(): boolean {
  const [on, setOn] = useState(discoveryEnabled);
  useEffect(() => onRolloutChange(() => setOn(discoveryEnabled())), []);
  return on;
}
