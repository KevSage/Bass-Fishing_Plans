// src/dev/PlansPreview.tsx — development only: the Plans tab for the preview account.
import { useState } from "react";
import TabBar from "@/components/shell/TabBar";
import { Plans } from "@/pages/Plans";
import { setAccount } from "@/lib/account-scope";

export default function PlansPreview() {
  useState(() => {
    setAccount("preview@example.com");
    document.documentElement.classList.add("has-tabbar");
    document.body.classList.add("has-tabbar");
    return true;
  });
  return (<div style={{ paddingBottom: 70 }}><Plans devPro /><TabBar /></div>);
}
