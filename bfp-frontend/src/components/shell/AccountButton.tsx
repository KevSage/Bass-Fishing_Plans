// src/components/shell/AccountButton.tsx
//
// The account entry (Clarity 2.0): the signed-in angler's initial, or a person outline,
// opening Account and remembering where it came from. The shared header uses the same
// initial; Explore, which has no header (Dec 30 2026), shows this as a round map control.

import type { CSSProperties } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { usePlatformAuth, usePlatformUser } from "@/hooks/usePlatformAuth";
import { useNativeAuth } from "@/context/NativeAuthContext";

export function useAccountInitial(): string | null {
  const { user } = usePlatformUser();
  const { isSignedIn } = usePlatformAuth();
  const nativeAuth = useNativeAuth();
  if (!isSignedIn) return null;
  return user?.firstName?.charAt(0) || nativeAuth.userEmail?.charAt(0).toUpperCase() || "U";
}

export function AccountButton({ className, style }: { className?: string; style?: CSSProperties }) {
  const navigate = useNavigate();
  const location = useLocation();
  const initial = useAccountInitial();
  return (
    <button className={className} style={style} aria-label="Account"
      onClick={() => navigate("/account", { state: { from: location.pathname } })}>
      {initial ?? (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="12" cy="7" r="4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </button>
  );
}
