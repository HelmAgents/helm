import type { Metadata } from "next";
import { accountParam, getAccount } from "@/lib/data";
import { toRules } from "@/lib/types";
import { AppFrame } from "@/components/app/AppFrame";
import { AgentsPanel } from "@/components/app/Agents";
import { SITE } from "@/lib/site";

export const metadata: Metadata = { title: "Agents" };
export const dynamic = "force-dynamic";

export default async function AgentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = accountParam(await searchParams);
  const a = account ? (await getAccount(account)).body : null;
  return (
    <AppFrame eyebrow="The crew" title="Connect an agent." em="A wheel, not a key." lead="Claude, ChatGPT, Cursor, Codex, Grok or your own bot. Each one gets its own budget, expiry and token list." account={account} missing={!!account && !a} target="/app/agents">
      {a && <AgentsPanel account={a.account} owner={a.owner} rules={toRules(a.rules)} agents={a.agents} engine={SITE.url.replace(/\/$/, "") + "/api/engine"} />}
    </AppFrame>
  );
}
