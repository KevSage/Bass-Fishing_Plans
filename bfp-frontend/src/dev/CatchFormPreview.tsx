// src/dev/CatchFormPreview.tsx — development only: the Log a catch form for a demo lake.
import { useState } from "react";
import { CatchFormView } from "@/components/CatchLog";
import { setAccount } from "@/lib/account-scope";

export default function CatchFormPreview() {
  useState(() => { setAccount("preview@example.com"); return true; });
  return (
    <div style={{ height: "100vh" }}>
      <CatchFormView entry={null} isEditing={false} activeLake={{ id: "x", name: "Bull Sluice Lake", lat: 34.0, lng: -84.38 }}
        onSave={async () => null} onCancel={() => {}} />
    </div>
  );
}
