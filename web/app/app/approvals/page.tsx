import type { Metadata } from "next";
import { accountParam, getAccount, getQueue } from "@/lib/data";
import { AppFrame } from "@/components/app/AppFrame";
import { Inbox } from "@/components/app/Approvals";

export const metadata: Metadata = { title: "Approvals" };
export const dynamic = "force-dynamic";

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const account = accountParam(sp);
  const id = Number(Array.isArray(sp.id) ? sp.id[0] : sp.id);
  const [a, q] = account ? await Promise.all([getAccount(account), getQueue(account)]) : [null, null];
  return (
    <AppFrame eyebrow="Approvals" title="Over a limit," em="it waits for you." lead="Approve and the trade runs now, priced again. Decline and nothing moves. Unanswered, it expires." account={account} missing={!!account && !a?.body} target="/app/approvals">
      {a?.body && <Inbox account={a.body.account} owner={a.body.owner} queue={q!.queue} perTrade={a.body.rules.perTradeUsd} focus={Number.isInteger(id) ? id : null} chainNow={q!.now ?? null} />}
    </AppFrame>
  );
}
