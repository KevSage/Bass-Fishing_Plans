// src/pages/Account.tsx
//
// Account (Clarity 2.0 redesign, Dec 30 2026, built to ChatGPT's screens 10–12):
//   member card · Restore Purchases / billing · Preferences (Home layout, Map style) ·
//   More (Library, Help, Labs) · Your data · Sign out · Delete account (set apart).
// Map style is the one value Explore and Fish mode use (lib/map-style); only an explicit
// pick saves. Home layout and Map style open as subpages with option cards.

import { useEffect, useState } from "react";
import { getPreset, PRESETS, setPreset, type Preset } from "@/lib/home-preset";
import { useNewShell } from "@/hooks/useNewShell";
import { discoveryEnabled, newShellEnabled, setDiscovery, setNewShell } from "@/lib/rollout";
import { DeleteAccountRow, DownloadDataRow } from "@/features/account/YourData";
import { confirmSignOut, forgetAccountOnDevice, getAccount } from "@/lib/account-scope";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { PlanHistory } from "../components/PlanHistory";
import { usePlatformAuth, usePlatformUser } from "@/hooks/usePlatformAuth";
import { useNativeAuth } from "@/context/NativeAuthContext";
import { isNativePlatform, getApiBaseUrl } from "@/lib/platform";
import { useStoreKitPurchases } from "@/hooks/useStoreKitPurchases";
import { MAP_STYLES, mapStyleIndex, saveMapStyle } from "@/lib/map-style";
import { hideSharedHeader } from "@/lib/shell-nav";
import { Book, Camera, Chevron } from "@/design/icons";
import contoursUrl from "@/assets/lake-contours.svg";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";

type View = "main" | "map" | "home" | "labs";

interface SubscriptionData {
  status: "active" | "inactive" | "cancelled" | "expired";
  nextBillingDate?: string;
  plan: string;
  price: string;
}

interface MemberStatus {
  email: string;
  is_member: boolean;
  has_subscription: boolean;
  rate_limit_allowed: boolean;
  rate_limit_seconds: number;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  subscription_status: string | null;
  next_billing_date: number | null;
  cancel_at_period_end: boolean | null;
  plan_interval: string | null;
  plan_amount: number | null;
}

// --- icons (line, 22 px, like the mocks) ---
const I = ({ d, children }: { d?: string; children?: React.ReactNode }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {d ? <path d={d} /> : children}
  </svg>
);
const RestoreIcon = () => <I><path d="M12 3v12" /><path d="M7 10l5 5 5-5" /><path d="M4 17v3h16v-3" /></I>;
const GridIcon = () => <I><rect x="4" y="4" width="6.5" height="6.5" rx="1" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1" /></I>;
const MapFoldIcon = () => <I><path d="M9 4L3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z" /><path d="M9 4v13.5M15 6.5V20" /></I>;
const WavesIcon = () => <I><path d="M3 9c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0" /><path d="M3 15c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0" /></I>;
const PinIcon = () => <I><path d="M12 21s-7-6.2-7-11.5a7 7 0 0114 0C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></I>;
const CompassIcon = () => <I><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5l-2 5-5 2 2-5z" /></I>;
const HelpIcon = () => <I><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 015 .5c0 1.7-2.5 2-2.5 3.5" /><path d="M12 17h.01" /></I>;
const FlaskIcon = () => <I><path d="M9 3h6M10 3v6L4.5 18.5A1.7 1.7 0 006 21h12a1.7 1.7 0 001.5-2.5L14 9V3" /><path d="M7.5 15h9" /></I>;
const SupportIcon = () => <I><path d="M4 6h16v10H8l-4 4z" /></I>;
const DocIcon = () => <I><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4M10 12h5M10 16h5" /></I>;
const BillIcon = () => <I><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18" /></I>;
const Check = () => <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="var(--acct-accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;

const STYLE_ICONS = [WavesIcon, MapFoldIcon, PinIcon];
const PRESET_ICONS: Record<Preset, () => JSX.Element> = { immersive: CompassIcon, technical: GridIcon, personal: () => <Camera size={22} /> };

function initials(nameOrEmail: string): string {
  const base = nameOrEmail.includes("@") ? nameOrEmail.split("@")[0] : nameOrEmail;
  const parts = base.split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || parts[0]?.[1] || "")).toUpperCase() || "C";
}

/** A row in a grouped card: icon, label, optional value, chevron. */
function Row({ icon, label, value, onClick, to, href, danger }: {
  icon?: React.ReactNode; label: string; value?: string; onClick?: () => void; to?: string; href?: string; danger?: boolean;
}) {
  const inner = (
    <>
      {icon && <span className="c2-acct-row__icon">{icon}</span>}
      <span className={`c2-acct-row__label${danger ? " is-danger" : ""}`}>{label}</span>
      {value && <span className="c2-acct-row__value">{value}</span>}
      <Chevron size={18} color="var(--muted)" />
    </>
  );
  if (to) return <Link className="c2-acct-row" to={to}>{inner}</Link>;
  if (href) return <a className="c2-acct-row" href={href}>{inner}</a>;
  return <button className="c2-acct-row" onClick={onClick}>{inner}</button>;
}

function PageHead({ eyebrow, title, back, onBack }: { eyebrow: string; title: string; back?: string; onBack?: () => void }) {
  return (
    <header className="c2-acct__head">
      <img className="c2-acct__contours" src={contoursUrl} alt="" aria-hidden draggable={false} />
      {back && <button className="c2-acct__back" onClick={onBack}><Chevron size={20} style={{ transform: "rotate(180deg)" }} />{back}</button>}
      <div className="c2-acct__eyebrow">{eyebrow}</div>
      <h1 className="c2-acct__title">{title}</h1>
    </header>
  );
}

/** One choice card (Map style, Home layout). */
function Option({ icon, title, description, on, onClick }: { icon: React.ReactNode; title: string; description: string; on: boolean; onClick: () => void }) {
  return (
    <button className={`c2-acct-option${on ? " is-on" : ""}`} role="radio" aria-checked={on} onClick={onClick}>
      <span className="c2-acct-option__icon">{icon}</span>
      <span className="c2-acct-option__body"><strong>{title}</strong><span>{description}</span></span>
      {on && <Check />}
    </button>
  );
}

/** devPreview: development only (/dev/account), a signed-in Pro account without a server. */
export function Account({ devPreview = false }: { devPreview?: boolean } = {}) {
  const { user, isLoaded } = usePlatformUser();
  const { signOut, getToken } = usePlatformAuth();
  const shell = useNewShell();
  const shellRows = shell || devPreview;   // 2.0-only rows (Home layout, Fishfinder review)
  const [shellPref, setShellPref] = useState(newShellEnabled);
  const [discoveryPref, setDiscoveryPref] = useState(discoveryEnabled);
  const [homePreset, setHomePreset] = useState<Preset>(getPreset);
  const nativeAuth = useNativeAuth();
  const navigate = useNavigate();
  const [subscription, setSubscription] = useState<SubscriptionData | null>(
    null,
  );
  const [memberStatus, setMemberStatus] = useState<MemberStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // StoreKit for iOS restore purchases
  const { restorePurchases } = useStoreKitPurchases();
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreMessage, setRestoreMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Subpages (Map style, Home layout, Labs) open in place with a back row, like the mocks.
  const [view, setView] = useState<View>("main");
  const [mapIdx, setMapIdx] = useState(mapStyleIndex);   // reading never writes (lib/map-style)
  const [mapSaveFailed, setMapSaveFailed] = useState(false);
  const location = useLocation();
  // The 2.0 shell's shared header gives way to the page's own title, as on the plan page.
  useEffect(() => (shell ? hideSharedHeader() : undefined), [shell]);
  useEffect(() => { window.scrollTo(0, 0); }, [view]);

  useEffect(() => {
    const fetchSubscription = async () => {
      if (devPreview) {
        setSubscription({ status: "active", plan: "Monthly", price: "$10/mo" });
        setLoading(false);
        return;
      }
      // For native platform, check nativeAuth instead of user
      if (isNativePlatform()) {
        if (!nativeAuth.isSignedIn || !nativeAuth.userEmail || !nativeAuth.userId) {
          setLoading(false);
          return;
        }
      } else {
        if (!isLoaded || !user) return;
      }

      try {
        let data: MemberStatus;

        if (isNativePlatform() && nativeAuth.userEmail && nativeAuth.userId) {
          // Use mobile endpoint for native platforms
          console.log('[Account] Fetching member status via mobile endpoint');
          const response = await fetch(`${getApiBaseUrl()}/mobile-auth/status`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: nativeAuth.userEmail,
              user_id: nativeAuth.userId,
            }),
          });

          if (!response.ok) {
            throw new Error("Failed to fetch subscription status");
          }

          data = await response.json();
        } else {
          // Web platform: use JWT token
          const token = await getToken();
          const response = await fetch(`${API_BASE}/members/status`, {
            headers: { Authorization: `Bearer ${token}` },
          });

          if (!response.ok)
            throw new Error("Failed to fetch subscription status");

          data = await response.json();
        }

        setMemberStatus(data);

        if (data.is_member) {
          let mappedStatus: "active" | "inactive" | "cancelled" | "expired" =
            "active";
          if (data.subscription_status) {
            switch (data.subscription_status.toLowerCase()) {
              case "active":
              case "trialing":
                mappedStatus = "active";
                break;
              case "past_due":
              case "unpaid":
                mappedStatus = "inactive";
                break;
              case "canceled":
                mappedStatus = "cancelled";
                break;
              case "incomplete":
              case "incomplete_expired":
                mappedStatus = "expired";
                break;
              default:
                // Default to active for FREE_MODE (no subscription_status)
                mappedStatus = "active";
            }
          }

          setSubscription({
            status: mappedStatus,
            nextBillingDate: data.next_billing_date
              ? new Date(data.next_billing_date * 1000).toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })
              : undefined,
            plan: data.plan_interval === "year" ? "Annual" : "Monthly",
            price: `$${data.plan_amount || 10}/${data.plan_interval || "mo"}`,
          });
        } else if (data.has_subscription) {
          setSubscription({
            status: "inactive",
            plan: data.plan_interval === "year" ? "Annual" : "Monthly",
            price: `$${data.plan_amount || 10}/${data.plan_interval || "mo"}`,
          });
        }
      } catch (err) {
        console.error("Failed to fetch subscription:", err);
        setError("Unable to sync subscription data");
      } finally {
        setLoading(false);
      }
    };

    fetchSubscription();
  }, [isLoaded, user?.id, nativeAuth.isSignedIn, nativeAuth.userEmail]); // getToken removed from deps to prevent loop

  const handleManageSubscription = async () => {
    try {
      const token = await getToken();
      const response = await fetch(`${API_BASE}/billing/portal`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!response.ok) throw new Error("Failed to create portal session");

      const data = await response.json();
      window.location.href = data.portal_url;
    } catch (err) {
      console.error("Failed to open portal:", err);
      setError("Subscription portal unavailable");
    }
  };

  const handleSignOut = async () => {
    if (!confirmSignOut()) return;   // unsent catches stay on the phone; this only tells the angler
    await signOut();
    navigate("/");
  };

  // Restore purchases for iOS (Apple requires this)
  const handleRestorePurchases = async () => {
    if (!isNativePlatform()) return;

    setIsRestoring(true);
    setRestoreMessage(null);

    try {
      const result = await restorePurchases();

      if (result.success) {
        // Check with backend if subscription is now active
        // The restore operation syncs with Apple's servers, so backend should reflect the status
        if (nativeAuth.userEmail && nativeAuth.userId) {
          const response = await fetch(`${getApiBaseUrl()}/mobile-auth/status`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: nativeAuth.userEmail,
              user_id: nativeAuth.userId,
            }),
          });

          const data = await response.json();

          if (data.is_member) {
            setRestoreMessage({ type: 'success', text: 'Subscription restored successfully!' });
            // Refresh the page to update UI
            setTimeout(() => window.location.reload(), 1500);
          } else {
            setRestoreMessage({ type: 'error', text: 'No active subscription found' });
          }
        }
      } else {
        setRestoreMessage({ type: 'error', text: 'No purchases to restore' });
      }
    } catch (err) {
      console.error('[Account] Restore failed:', err);
      setRestoreMessage({ type: 'error', text: 'Failed to restore purchases' });
    } finally {
      setIsRestoring(false);
    }
  };


  // On native, use nativeAuth.isLoaded; on web, use Clerk's isLoaded
  const authLoaded = devPreview || (isNativePlatform() ? nativeAuth.isLoaded : isLoaded);
  const pageClass = `c2 c2-acct${shell ? " c2-acct--shell" : ""}`;

  if (!authLoaded || loading) {
    return <div className={pageClass}><p className="c2-acct__loading" role="status">Loading your account…</p></div>;
  }

  const isPro = subscription && subscription.status === "active";
  const email = (devPreview ? "angler@example.com" : isNativePlatform() ? nativeAuth.userEmail : user?.primaryEmailAddress?.emailAddress) || "";
  const name = (!isNativePlatform() && (user as any)?.fullName) || "";
  const statusLine = isPro ? "Membership active"
    : subscription?.status === "cancelled" ? "Membership cancelled"
    : subscription?.status === "expired" ? "Membership expired"
    : subscription?.status === "inactive" ? "Membership inactive"
    : "Free plan";
  const presetLabel = PRESETS.find((p) => p.id === homePreset)?.label;
  const back = () => setView("main");
  const goBack = () => (location.key !== "default" ? navigate(-1) : navigate("/"));

  if (view === "map") {
    return (
      <div className={pageClass}>
        <PageHead eyebrow="Preferences" title="Map style" back="Account" onBack={back} />
        <p className="c2-acct__lead">This choice also applies in Explore and while you fish. Change it in either place.</p>
        <div role="radiogroup" aria-label="Map style" className="c2-acct-options">
          {MAP_STYLES.map((st, i) => {
            const Icon = STYLE_ICONS[i];
            return <Option key={st.id} icon={<Icon />} title={st.label} description={st.description} on={i === mapIdx}
              onClick={() => { const ok = saveMapStyle(i); setMapSaveFailed(!ok); if (ok) setMapIdx(i); }} />;
          })}
        </div>
        {mapSaveFailed && <p role="alert" className="c2-acct-note is-error">This device couldn't save your choice. Try again.</p>}
      </div>
    );
  }

  if (view === "home") {
    return (
      <div className={pageClass}>
        <PageHead eyebrow="Preferences" title="Home layout" back="Account" onBack={back} />
        <p className="c2-acct__lead">Choose how your lake opens in Explore. Your map style stays the same.</p>
        <div role="radiogroup" aria-label="Home layout" className="c2-acct-options">
          {PRESETS.map((p) => {
            const Icon = PRESET_ICONS[p.id];
            return <Option key={p.id} icon={<Icon />} title={p.label} description={p.description} on={p.id === homePreset}
              onClick={() => { setPreset(p.id); setHomePreset(p.id); }} />;
          })}
        </div>
      </div>
    );
  }

  if (view === "labs") {
    const Toggle = ({ label, sub, on, set }: { label: string; sub: string; on: boolean; set: (v: boolean) => void }) => (
      <button className="c2-acct-row" role="switch" aria-checked={on} onClick={() => set(!on)}>
        <span className="c2-acct-row__label c2-acct-row__label--stack"><span>{label}</span><small>{sub}</small></span>
        <span className={`c2-switch${on ? " is-on" : ""}`} aria-hidden><span /></span>
      </button>
    );
    return (
      <div className={pageClass}>
        <PageHead eyebrow="Account" title="Labs" back="Account" onBack={back} />
        <p className="c2-acct__lead">Previews we're still testing. They may change or go away.</p>
        <div className="c2-acct-group">
          <Toggle label="Clarity 2.0 layout" sub="Map-first Explore with Plans, Fish, Insights and Camera tabs" on={shellPref}
            set={(v) => { setNewShell(v); setShellPref(v); }} />
          {shellRows && (
            <Toggle label="Fishfinder review" sub="Import Deeper scans and review passes worth revisiting" on={discoveryPref}
              set={(v) => { setDiscovery(v); setDiscoveryPref(v); }} />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={pageClass}>
      <PageHead eyebrow="Clarity" title="Account" back={shell || devPreview ? undefined : "Back"} onBack={goBack} />

      {error && <p role="alert" className="c2-acct-note is-error">{error}</p>}

      <section className="c2-acct-member" aria-label="Membership">
        <span className="c2-acct-member__avatar" aria-hidden>{initials(name || email)}</span>
        <span className="c2-acct-member__body">
          <strong>{name || email || "Your account"}</strong>
          <span className={isPro ? "is-active" : ""}>{statusLine}</span>
        </span>
        {isPro && <span className="c2-acct-member__pro">PRO</span>}
      </section>

      {!isPro && (
        <Link to="/upgrade" className="c2-btn c2-btn--primary c2-acct__upgrade">Upgrade to Pro</Link>
      )}
      {isPro && subscription?.nextBillingDate && (
        <p className="c2-acct-note">{subscription.plan} · {subscription.price} · renews {subscription.nextBillingDate}</p>
      )}

      <div className="c2-acct-flat">
        {isNativePlatform() && (
          <button className="c2-acct-row" onClick={handleRestorePurchases} disabled={isRestoring}>
            <span className="c2-acct-row__icon"><RestoreIcon /></span>
            <span className="c2-acct-row__label">{isRestoring ? "Restoring…" : "Restore Purchases"}</span>
            <Chevron size={18} color="var(--muted)" />
          </button>
        )}
        {isPro && !isNativePlatform() && <Row icon={<BillIcon />} label="Manage subscription" onClick={handleManageSubscription} />}
        {isPro && isNativePlatform() && <Row icon={<BillIcon />} label="Billing support" href="mailto:bassclarity@gmail.com?subject=Subscription%20Support" />}
      </div>
      {restoreMessage && <p role="status" className={`c2-acct-note${restoreMessage.type === "error" ? " is-error" : " is-ok"}`}>{restoreMessage.text}</p>}

      {/* In the 1.0 layout, plan history still lives here (2.0: the Plans tab). */}
      {memberStatus?.has_subscription && !shell && <PlanHistory />}

      <div className="c2-acct__section">Preferences</div>
      <div className="c2-acct-group">
        {shellRows && <Row icon={<GridIcon />} label="Home layout" value={presetLabel} onClick={() => setView("home")} />}
        <Row icon={<MapFoldIcon />} label="Map style" value={MAP_STYLES[mapIdx].label} onClick={() => setView("map")} />
      </div>

      <div className="c2-acct__section">More</div>
      <div className="c2-acct-group">
        <Row icon={<Book size={22} />} label="Library" value="Lures & targets" to="/lure-library" />
        <Row icon={<HelpIcon />} label="Help & FAQ" to="/faq" />
        <Row icon={<SupportIcon />} label="Contact support" to="/support" />
        <Row icon={<FlaskIcon />} label="Labs" value="Previews" onClick={() => setView("labs")} />
      </div>

      <div className="c2-acct__section">Legal</div>
      <div className="c2-acct-group">
        <Row icon={<DocIcon />} label="Privacy Policy" to="/privacy" />
        <Row icon={<DocIcon />} label="Terms of Use" to="/terms" />
      </div>

      <div className="c2-acct__section">Your data</div>
      <div className="c2-acct-group"><DownloadDataRow getToken={getToken} /></div>

      <button className="c2-acct__signout" onClick={handleSignOut}>Sign out</button>

      <DeleteAccountRow getToken={getToken} onDeleted={async () => {
        const acct = getAccount();
        await signOut();
        forgetAccountOnDevice(acct);
        navigate("/");
      }} />

      <p className="c2-acct__foot">Bass Clarity © 2026 · <a href="mailto:bassclarity@gmail.com">Contact support</a></p>
    </div>
  );
}
