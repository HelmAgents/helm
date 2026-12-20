import type { Metadata } from "next";
import { accountParam, getAccount } from "@/lib/data";
import { toRules } from "@/lib/types";
import { AppFrame } from "@/components/app/AppFrame";
import { RulesSafety } from "@/components/app/RulesSafety";

export const metadata: Metadata = { title: "Rules and safety" };
export const dynamic = "force-dynamic";

export default async function RulesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = accountParam(await searchParams);
  const a = account ? (await getAccount(account)).body : null;
  return (
    <AppFrame eyebrow="Rules and safety" title="You hold the helm." em="Always." lead="Freeze, withdraw, change the rules, set a guardian. Only your wallet can do any of it, and withdrawals only ever go back to it." account={account} missing={!!account && !a} target="/app/rules">
      {a && <RulesSafety account={a.account} owner={a.owner} guardian={a.guardian} frozen={a.frozen} frozenReason={a.frozenReason} rules={toRules(a.rules)} balances={a.balances} />}
    </AppFrame>
  );
}
