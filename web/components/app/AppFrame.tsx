// Every page of the app: the photo head, the account bar, then the page. Without an account in the address it shows
// the picker; with one the chain does not know, it says so.
import type { ReactNode } from "react";
import { PageHero } from "../PageHero";
import { AppBar } from "./AppBar";
import { AccountPicker } from "./AccountPicker";

export function AppFrame({ eyebrow, title, em, lead, account, missing, target, children }: { eyebrow: string; title: string; em?: string; lead?: ReactNode; account: string | null; missing?: boolean; target?: string; children: ReactNode }) {
  return (
    <>
      <PageHero eyebrow={eyebrow} title={title} em={em} lead={lead} small />
      <div className="wrap page tight">
        <AppBar account={account} />
        {!account ? (
          <AccountPicker target={target} />
        ) : missing ? (
          <div className="card empty-state">
            <b>No Helm account at this address</b>
            The address is not one the Helm factory made on this chain. Check it, or pick one of your own.
          </div>
        ) : (
          children
        )}
      </div>
    </>
  );
}
