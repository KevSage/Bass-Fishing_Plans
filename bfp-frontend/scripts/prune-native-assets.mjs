// scripts/prune-native-assets.mjs
//
// Runs after `npx cap copy` / `npx cap sync` (package.json "capacitor:copy:after"). The phone app
// bundles every web asset, but the website's marketing page (Landing.tsx) never shows in the app:
// native opens on sign-in or Explore. So its videos and screenshots are removed from the native
// copy only; the website keeps them. (Dec 30 2026: the iOS bundle was ~210 MB.)
import { existsSync, rmSync, statSync, readdirSync } from "fs";
import { join } from "path";

const WEB_ONLY = [
  "video",                          // Landing hero videos
  "images/ProductionScreenshots",   // Landing feature screenshots
  "images/appstore",                // App Store badges on the Landing page
  "og",                             // social share images
];

const platform = process.env.CAPACITOR_PLATFORM_NAME;
const root = process.env.CAPACITOR_ROOT_DIR || process.cwd();
const target = platform === "ios" ? join(root, "ios/App/App/public")
  : platform === "android" ? join(root, "android/app/src/main/assets/public") : null;

function size(p) {
  const s = statSync(p);
  return s.isDirectory() ? readdirSync(p).reduce((n, f) => n + size(join(p, f)), 0) : s.size;
}

if (!target || !existsSync(target)) {
  console.log(`[prune-native-assets] nothing to do (platform ${platform || "?"})`);
} else {
  let freed = 0;
  for (const rel of WEB_ONLY) {
    const p = join(target, rel);
    if (existsSync(p)) { freed += size(p); rmSync(p, { recursive: true, force: true }); }
  }
  console.log(`[prune-native-assets] ${platform}: removed web-only assets, ${(freed / 1048576).toFixed(1)} MB`);
}
