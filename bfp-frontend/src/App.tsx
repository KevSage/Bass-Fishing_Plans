import BackToSession from "@/components/finder/BackToSession";
import React from "react";
import { Routes, Route, Link, Navigate, useLocation } from "react-router-dom";
import { SignedIn, SignedOut } from "./components/PlatformAuth";
import { isNativePlatform, configureStatusBar } from "./lib/platform";
import { usePlatformAuth } from "./hooks/usePlatformAuth";
import { useMemberStatus } from "./hooks/useMemberStatus";
import { useAccountScopeSync } from "./hooks/useAccountScopeSync";
import { useNewShell } from "./hooks/useNewShell";
import TabBar, { TAB_BAR_HEIGHT } from "./components/shell/TabBar";
import CaptureHost from "./components/shell/CaptureHost";
import FishSheet from "./components/shell/FishSheet";
import { applyShellParam } from "./lib/rollout";
import { showTabBar } from "./lib/shell-nav";
import { sessionRunning, sessionVisible, useSession } from "./lib/session/useSession";
import { Plans } from "./pages/Plans";
import { ExploreMap } from "./features/explore/ExploreMap";
import { newShellEnabled, applyDiscoveryParam } from "./lib/rollout";
import { useDiscovery } from "./hooks/useDiscovery";
import { startHighlightQueue } from "./lib/highlights/queue";
import { FishfinderImport } from "./features/depth/FishfinderImport";
import { ScanReview } from "./features/depth/ScanReview";
const ShellPreview = import.meta.env.DEV ? React.lazy(() => import("./dev/ShellPreview")) : null;
const ExplorePreview = import.meta.env.DEV ? React.lazy(() => import("./dev/ExplorePreview")) : null;
const PlanPreview = import.meta.env.DEV ? React.lazy(() => import("./dev/PlanPreview")) : null;
const PlansPreview = import.meta.env.DEV ? React.lazy(() => import("./dev/PlansPreview")) : null;
const CatchFormPreview = import.meta.env.DEV ? React.lazy(() => import("./dev/CatchFormPreview")) : null;
const CatchLogPreview = import.meta.env.DEV ? React.lazy(() => import("./dev/CatchLogPreview")) : null;
const InsightsPreview = import.meta.env.DEV ? React.lazy(() => import("./dev/InsightsPreview")) : null;
const CatchCardPreview = import.meta.env.DEV ? React.lazy(() => import("./dev/CatchCardPreview")) : null;
const AccountPreview = import.meta.env.DEV ? React.lazy(() => import("./dev/AccountPreview")) : null;
const MapCardPreview = import.meta.env.DEV ? React.lazy(() => import("./dev/MapCardPreview")) : null;
const BuilderPreview = import.meta.env.DEV ? React.lazy(() => import("./dev/BuilderPreview")) : null;
const ReviewPreview = import.meta.env.DEV ? React.lazy(() => import("./dev/ReviewPreview")) : null;
const FishPreview = import.meta.env.DEV ? React.lazy(() => import("./dev/FishPreview")) : null;
const HighlightsPreview = import.meta.env.DEV ? React.lazy(() => import("./dev/HighlightsPreview")) : null;
import { Navigation } from "./components/Navigation";
import { Landing } from "./pages/Landing";
import { About } from "./pages/About";
import { Subscribe } from "./pages/Subscribe";
// import { PreviewEnhanced } from "./pages/Preview";
import { Members } from "./pages/Members";
import { InsightsHome } from "./pages/InsightsHome";
// import { HowToUse } from "./pages/HowToUse";
import { FAQ } from "./pages/FAQ";
import SignInPage from "./pages/SignIn";
import SignUpPage from "./pages/SignUp";
import { Admin } from "./pages/Admin";
// import { WhatsIncluded } from "./pages/Features";
import { Success } from "./pages/Success";
import { Account } from "./pages/Account";
import { NotFound } from "./pages/NotFound";
import { VerifyEmail } from "./pages/VerifyEmail";
import "./complete-styles.css";
import "./styles/shell.css";
import "./design/clarity.css";
import { LakeBuilder } from "./pages/LakeBuilder";
import { LureLibrary } from "./pages/LureLibrary";
import { Upgrade } from "./pages/Upgrade";
import { PrivacyPolicyPage } from "./pages/PrivacyPolicy";
import { Terms } from "./pages/Terms";
import { SupportPage } from "./pages/Support";
import { RefundPolicyPage } from "./pages/RefundPolicy";

/**
 * Root route handler - redirects to sign-in on native platforms
 */
function RootRoute() {
  const { isSignedIn, isLoaded } = usePlatformAuth();
  const [timedOut, setTimedOut] = React.useState(false);

  // Timeout for Clerk loading on native (Clerk often fails in WebView)
  React.useEffect(() => {
    if (isNativePlatform() && !isLoaded) {
      const timer = setTimeout(() => {
        console.log("Clerk load timeout - redirecting to sign-in");
        setTimedOut(true);
      }, 3000); // 3 second timeout
      return () => clearTimeout(timer);
    }
  }, [isLoaded]);

  // On native platforms, skip landing and go to sign-in or members
  if (isNativePlatform()) {
    // If Clerk loaded successfully, check auth status
    if (isLoaded) {
      if (isSignedIn) {
        // Clarity 2.0 opens on the home water (Explore); today's app opens the map
        return <Navigate to={newShellEnabled() ? "/explore" : "/members"} replace />;
      }
      return <Navigate to="/sign-in" replace />;
    }
    // If timed out waiting for Clerk, go to sign-in anyway
    if (timedOut) {
      return <Navigate to="/sign-in" replace />;
    }
    // Still waiting for Clerk to load
    return null;
  }

  // On web, show the landing page
  return <Landing />;
}
import { PlanPage } from "./pages/PlanPage";
import { ScrollToTop } from "./components/ScrollToTop";

function TopBar() {
  return (
    <div style={{ borderBottom: "1px solid rgba(238,242,246,0.10)" }}>
      <div
        className="container"
        style={{
          paddingTop: 14,
          paddingBottom: 14,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <Link to="/" style={{ textDecoration: "none", fontWeight: 600 }}>
          BFP
        </Link>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <Link
            to="/about"
            style={{ textDecoration: "none" }}
            className="muted"
          >
            About
          </Link>
          <Link
            to="/members"
            style={{ textDecoration: "none" }}
            className="muted"
          >
            Members
          </Link>
          <Link to="/subscribe" className="btn">
            Subscribe
          </Link>
        </div>
      </div>
    </div>
  );
}

// ?shell=new / ?shell=old switches the Clarity 2.0 layout on this device (lib/rollout.ts)
if (typeof window !== "undefined") {
  applyShellParam(window.location.search);
  applyDiscoveryParam(window.location.search);
}

/** /members without a trip in the 2.0 layout: Explore, focused on ?lat&lng&lake when present. */
function ToExplore() {
  const { search } = useLocation();
  const q = new URLSearchParams(search);
  const lat = Number(q.get("lat")), lng = Number(q.get("lng"));
  const at = q.get("lat") && q.get("lng") && Number.isFinite(lat) && Number.isFinite(lng) ? { focusCatch: { lat, lng, lake: q.get("lake") || "" } } : undefined;
  return <Navigate to="/explore" replace state={at} />;
}

export default function App() {
  // Device storage follows the signed-in account (lib/account-scope.ts)
  useAccountScopeSync();

  // Clarity 2.0 shell (behind a switch; off = today's app)
  const shell = useNewShell();
  const discovery = useDiscovery();
  const { pathname } = useLocation();
  const session = useSession();
  const tabBar = shell && showTabBar(pathname, {
    signedIn: true,
    finderVisible: pathname === "/members" && sessionVisible(session),
  });
  React.useEffect(() => {
    document.body.classList.toggle("has-tabbar", !!tabBar);
    document.documentElement.classList.toggle("has-tabbar", !!tabBar);
  }, [tabBar]);

  // Refresh entitlement status on app launch (ensures Pro stays correct across reinstalls/renewals)
  const { refetch } = useMemberStatus();
  React.useEffect(() => {
    refetch();
  }, []);

  // Configure status bar on native platforms (light text for dark background)
  React.useEffect(() => {
    configureStatusBar();
  }, []);

  // Catch Highlights waiting on the phone upload when the signal returns (iOS app only)
  React.useEffect(() => {
    startHighlightQueue();
  }, []);

  return (
    <>
      <Navigation />
      <ScrollToTop />
      <BackToSession />
      {/* Main content area - padding for fixed nav. Members ignores this (position:fixed) */}
      <main style={{
        paddingTop: "calc(env(safe-area-inset-top, 0px) + 56px)",
        ...(tabBar ? { paddingBottom: `calc(${TAB_BAR_HEIGHT}px + env(safe-area-inset-bottom, 0px))` } : {}),
      }}>
      <Routes>
        <Route path="/" element={<RootRoute />} />
        <Route path="/about" element={<About />} />
        <Route path="/subscribe" element={<Subscribe />} />
        {/* <Route path="/preview" element={<PreviewEnhanced />} /> */}
        <Route path="/sign-in" element={<SignInPage />} />
        <Route path="/sign-up/" element={<SignUpPage />} />
        <Route path="/sign-up/verify-email-address" element={<VerifyEmail />} />
        <Route path="/admin" element={<Admin />} />
        <Route path="/insights" element={<InsightsHome />} />
        <Route path="/insights/all" element={<Navigate to="/insights" replace />} />
        <Route path="/journey" element={<InsightsHome key="journey" />} />

        <Route path="/lake-builder" element={<LakeBuilder />} />
        {/* Discovery: fishfinder import + review passes (shell + discovery switches; server: DISCOVERY_ENABLED) */}
        <Route path="/depth/import" element={shell && discovery
          ? <><SignedIn><FishfinderImport /></SignedIn><SignedOut><Navigate to="/sign-in" replace /></SignedOut></>
          : <Navigate to="/members" replace />} />
        <Route path="/depth/scans/:id/review" element={shell && discovery
          ? <><SignedIn><ScanReview /></SignedIn><SignedOut><Navigate to="/sign-in" replace /></SignedOut></>
          : <Navigate to="/members" replace />} />
        <Route
          path="/explore"
          element={
            shell ? (
              <>
                <SignedIn>
                  <ExploreMap />
                </SignedIn>
                <SignedOut>
                  <Navigate to="/sign-in" replace />
                </SignedOut>
              </>
            ) : (
              <Navigate to="/members" replace />
            )
          }
        />
        <Route
          path="/plans"
          element={
            <>
              <SignedIn>
                <Plans />
              </SignedIn>
              <SignedOut>
                <Navigate to="/sign-in" replace />
              </SignedOut>
            </>
          }
        />
        <Route path="/lure-library" element={<LureLibrary />} />
        <Route path="/upgrade" element={<Upgrade />} />
        <Route
          path="/members"
          element={
            <>
              <SignedIn>
                {/* 2.0 layout: this page is Fish mode only while a trip shows. Otherwise (a trip
                    ended, a preview exited, an old link) go to Explore, at the spot when given. */}
                {shell && !sessionVisible(session) ? <ToExplore /> : <Members />}
              </SignedIn>
              <SignedOut>
                <Navigate to="/sign-in" replace />
              </SignedOut>
            </>
          }
        />
        {/* Old page was removed and rendered blank: send people to the product overview */}
        <Route path="/what-your-plan-includes" element={<Navigate to="/about" replace />} />
        {/* <Route path="/how-to-use" element={<HowToUse />} /> */}
        <Route path="/faq" element={<FAQ />} />
        <Route path="/privacy" element={<PrivacyPolicyPage />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="/support" element={<SupportPage />} />
        <Route path="/refunds" element={<RefundPolicyPage />} />
        <Route path="/plan" element={<PlanPage />} />
        <Route path="/success" element={<Success />} />
        <Route
          path="/account"
          element={
            <>
              <SignedIn>
                <Account />
              </SignedIn>
              <SignedOut>
                <Navigate to="/sign-in" replace />
              </SignedOut>
            </>
          }
        />
        {ReviewPreview && (
          <Route path="/dev/review/:id" element={<React.Suspense fallback={null}><ReviewPreview /></React.Suspense>} />
        )}
        {BuilderPreview && (
          <Route path="/dev/builder" element={<React.Suspense fallback={null}><BuilderPreview /></React.Suspense>} />
        )}
        {MapCardPreview && (
          <Route path="/dev/map-card" element={<React.Suspense fallback={null}><MapCardPreview /></React.Suspense>} />
        )}
        {CatchFormPreview && (
          <Route path="/dev/catchform" element={<React.Suspense fallback={null}><CatchFormPreview /></React.Suspense>} />
        )}
        {CatchLogPreview && (
          <Route path="/dev/catchlog" element={<React.Suspense fallback={null}><CatchLogPreview /></React.Suspense>} />
        )}
        {CatchCardPreview && (
          <Route path="/dev/catchcard" element={<React.Suspense fallback={null}><CatchCardPreview /></React.Suspense>} />
        )}
        {InsightsPreview && (
          <Route path="/dev/insights" element={<React.Suspense fallback={null}><InsightsPreview /></React.Suspense>} />
        )}
        {AccountPreview && (
          <Route path="/dev/account" element={<React.Suspense fallback={null}><AccountPreview /></React.Suspense>} />
        )}
        {PlansPreview && (
          <Route path="/dev/plans" element={<React.Suspense fallback={null}><PlansPreview /></React.Suspense>} />
        )}
        {PlanPreview && (
          <Route path="/dev/plan" element={<React.Suspense fallback={null}><PlanPreview /></React.Suspense>} />
        )}
        {HighlightsPreview && (
          <Route path="/dev/highlights" element={<React.Suspense fallback={null}><HighlightsPreview /></React.Suspense>} />
        )}
        {FishPreview && (
          <Route path="/dev/fish" element={<React.Suspense fallback={null}><FishPreview /></React.Suspense>} />
        )}
        {ExplorePreview && (
          <Route path="/dev/explore" element={<React.Suspense fallback={null}><ExplorePreview /></React.Suspense>} />
        )}
        {ShellPreview && (
          <Route path="/dev/shell" element={<React.Suspense fallback={null}><ShellPreview /></React.Suspense>} />
        )}
        {/* 404 Catch-all */}
        <Route path="*" element={<NotFound />} />
      </Routes>
      </main>
      {tabBar && <TabBar />}
      {/* Also during a session (no tab bar): Fish Mode's dock camera uses it */}
      {(tabBar || (shell && pathname === "/members" && sessionRunning(session))) && <CaptureHost />}
      {tabBar && <FishSheet />}
    </>
  );
}
