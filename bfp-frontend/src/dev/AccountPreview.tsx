// src/dev/AccountPreview.tsx — development only: the Account page for a preview Pro account.
import { useState } from "react";
import TabBar from "@/components/shell/TabBar";
import { Account } from "@/pages/Account";
import { setAccount } from "@/lib/account-scope";

export default function AccountPreview() {
  useState(() => {
    setAccount("preview@example.com");
    document.documentElement.classList.add("has-tabbar");
    document.body.classList.add("has-tabbar");
    return true;
  });
  return (<div><Account devPreview /><TabBar /></div>);
}
