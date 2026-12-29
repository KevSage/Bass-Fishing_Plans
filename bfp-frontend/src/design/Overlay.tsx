// src/design/Overlay.tsx — render a sheet at the top of the page. Screens like the Explore map
// are their own layer; a sheet inside one would slide under the tab bar.
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

export function Overlay({ children }: { children: ReactNode }) {
  return createPortal(<div className="c2">{children}</div>, document.body);
}
