// src/features/account/YourData.tsx
//
// Account → Your data: download everything, or delete the account (App Store 5.1.1(v)).
// Two rows (Dec 30 2026 Account redesign): DownloadDataRow under "Your data", and
// DeleteAccountRow set apart below Sign out. Both share the download call.
//   Download: a single-use 10-minute link opened in Safari, which saves the ZIP to Files.
//   Delete: explains what goes and what doesn't (an Apple subscription is billed by Apple
//   until cancelled in iOS Settings), asks Apple to confirm when the account uses Sign in
//   with Apple (so that sign-in is revoked too), then deletes and signs out.

import { useEffect, useState } from "react";
import { getApiBaseUrl, isNativePlatform } from "@/lib/platform";
import { Chevron, Close } from "@/design/icons";

type Facts = { apple_signin: boolean; apple_subscription_active: boolean; has_web_subscription: boolean };

async function call(path: string, init: RequestInit, token?: string | null) {
  const headers = new Headers(init.headers || {});
  if (token && !headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`);   // web (Clerk); the app adds its own
  if (init.body) headers.set("Content-Type", "application/json");
  const res = await fetch(`${getApiBaseUrl()}${path}`, { ...init, headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || `HTTP ${res.status}`);
  return body;
}

/** A fresh Apple authorization code (Face ID). Null if the angler cancels. */
async function appleCode(): Promise<string | null> {
  const { AppleSignIn } = await import("@capawesome/capacitor-apple-sign-in");
  try {
    const r: any = await AppleSignIn.signIn({ scopes: [] });
    return r?.authorizationCode || null;
  } catch {
    return null;
  }
}

async function openExport(getToken: () => Promise<string | null>): Promise<string> {
  const { path } = await call("/mobile-auth/export-link", { method: "POST" }, await getToken());
  window.open(`${getApiBaseUrl()}${path}`, "_blank");
  return "Your download opened in Safari. Save the ZIP to Files.";
}

const DownloadIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 3v12" /><path d="M7 10l5 5 5-5" /><path d="M4 17v3h16v-3" />
  </svg>
);

/** "Download my data": a single-use link opened in Safari. */
export function DownloadDataRow({ getToken }: { getToken: () => Promise<string | null> }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const download = async () => {
    setBusy(true);
    setMsg(null);
    try { setMsg(await openExport(getToken)); } catch (e: any) { setMsg(e?.message || "Couldn't prepare your download. Try again."); }
    finally { setBusy(false); }
  };
  return (
    <>
      <button className="c2-acct-row" onClick={download} disabled={busy}>
        <span className="c2-acct-row__icon"><DownloadIcon /></span>
        <span className="c2-acct-row__label">{busy ? "Preparing…" : "Download my data"}</span>
        <Chevron size={18} color="var(--muted)" />
      </button>
      {msg && <p role="status" className="c2-acct-note">{msg}</p>}
    </>
  );
}

/** "Delete account": explains what goes, asks Apple to confirm for Sign in with Apple, then deletes. */
export function DeleteAccountRow({ getToken, onDeleted }: { getToken: () => Promise<string | null>; onDeleted: () => Promise<void> }) {
  const [busy, setBusy] = useState<"export" | "delete" | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [facts, setFacts] = useState<Facts | null>(null);
  const [done, setDone] = useState<{ appleNote: string | null } | null>(null);

  useEffect(() => {
    if (!sheet) return;
    let live = true;
    void getToken().then((t) => call("/mobile-auth/account", { method: "GET" }, t))
      .then((f) => live && setFacts(f)).catch(() => live && setFacts(null));
    return () => { live = false; };
  }, [sheet, getToken]);

  const download = async () => {
    setBusy("export");
    setMsg(null);
    try { setMsg(await openExport(getToken)); } catch (e: any) { setMsg(e?.message || "Couldn't prepare your download. Try again."); }
    finally { setBusy(null); }
  };

  const remove = async () => {
    setBusy("delete");
    setMsg(null);
    try {
      let code: string | null = null;
      if (facts?.apple_signin && isNativePlatform()) {
        code = await appleCode();
        if (!code) { setMsg("Apple needs to confirm before Clarity can remove your Sign in with Apple. Try again."); return; }
      }
      const r = await call("/mobile-auth/delete-account", {
        method: "POST", body: JSON.stringify({ confirm: "DELETE", ...(code ? { apple_authorization_code: code } : {}) }),
      }, await getToken());
      setDone({ appleNote: r.apple_subscription_active ? r.apple_note : null });
    } catch (e: any) {
      setMsg(e?.message || "Couldn't delete your account. Nothing was removed. Try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <button className="c2-acct-group c2-acct-row c2-acct-row--danger" onClick={() => { setSheet(true); setMsg(null); }} disabled={busy !== null}>
        <span className="c2-acct-row__label">Delete account</span>
        <Chevron size={18} color="var(--muted)" />
      </button>

      {sheet && (
        <div role="dialog" aria-label="Delete my account" className="c2-sheet-backdrop" onClick={() => !busy && !done && setSheet(false)}>
          <div className="c2-sheet" onClick={(e) => e.stopPropagation()}>
            {done ? (
              <div className="c2-stack">
                <div className="c2-sheet__title">Your account is deleted</div>
                <p className="c2-muted" style={{ lineHeight: 1.45, margin: 0 }}>Everything stored for it has been removed.</p>
                {done.appleNote && <p style={{ lineHeight: 1.45, margin: 0, color: "var(--amber)" }}>{done.appleNote}</p>}
                <button className="c2-btn c2-btn--primary" onClick={() => void onDeleted()}>Done</button>
              </div>
            ) : (
              <div className="c2-stack">
                <div className="c2-row-between">
                  <div className="c2-sheet__title" style={{ margin: 0 }}>Delete your account?</div>
                  <button className="c2-icon-btn" onClick={() => setSheet(false)} aria-label="Close" disabled={busy !== null}><Close /></button>
                </div>
                <p className="c2-muted" style={{ lineHeight: 1.45, margin: 0 }}>
                  This permanently deletes your account, catches and photos, waypoints, fishing sessions, plans, saved lakes and
                  depth scans. It can't be undone.
                </p>
                {facts?.apple_subscription_active && (
                  <p style={{ lineHeight: 1.45, margin: 0, color: "var(--amber)" }}>
                    Your Clarity Pro subscription is billed by Apple. Deleting your account doesn't stop it: cancel it in
                    Settings › your name › Subscriptions.
                  </p>
                )}
                {facts?.has_web_subscription && (
                  <p className="c2-caption" style={{ margin: 0 }}>Your web subscription will be cancelled.</p>
                )}
                {facts?.apple_signin && (
                  <p className="c2-caption" style={{ margin: 0 }}>Apple will ask you to confirm, so your Sign in with Apple is removed too.</p>
                )}
                <button className="c2-link" style={{ textAlign: "left" }} onClick={download} disabled={busy !== null}>
                  Download my data first
                </button>
                {msg && <p role="status" className="c2-caption" style={{ color: "var(--amber)", margin: 0 }}>{msg}</p>}
                <button className="c2-btn c2-btn--danger" onClick={remove} disabled={busy !== null}>
                  {busy === "delete" ? "Deleting…" : "Delete my account"}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
