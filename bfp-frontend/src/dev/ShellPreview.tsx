// src/dev/ShellPreview.tsx — development only (not routed in production builds).
// Renders the Clarity 2.0 tab bar over a stand-in screen so the layout can be
// checked at phone sizes without signing in.
import TabBar from "@/components/shell/TabBar";

export default function ShellPreview() {
  return (
    <div style={{ position: "fixed", inset: 0, background: "linear-gradient(#1b2a38, #0b141d)", color: "#eef2f7" }}>
      <div style={{ padding: "calc(env(safe-area-inset-top, 0px) + 72px) 16px", fontSize: 15, opacity: 0.7 }}>
        Stand-in screen (map or page content)
      </div>
      <TabBar />
    </div>
  );
}
