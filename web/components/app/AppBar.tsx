"use client";
// The app's own bar under the page head: the account's pages, which account is open, and the wallet.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { APP_NAV } from "@/lib/site";
import { shortAddr } from "@/lib/format";
import { WalletButton } from "../Wallet";

export function AppBar({ account }: { account: string | null }) {
  const path = usePathname();
  const q = account ? "?account=" + account : "";
  return (
    <nav className="appbar" aria-label="Account">
      {APP_NAV.map((n) => (
        <Link key={n.href} href={n.href + q} aria-current={path === n.href ? "page" : undefined}>
          <span className="full">{n.label}</span>
          {"short" in n && <span className="short">{n.short}</span>}
        </Link>
      ))}
      <span className="acct">
        {account && <span title={account}>Account {shortAddr(account)}</span>}
        <WalletButton />
      </span>
    </nav>
  );
}
