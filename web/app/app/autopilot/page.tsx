import type { Metadata } from "next";
import { accountParam, getAccount, getAutopilot, getAutopilotRuns } from "@/lib/data";
import { toRules } from "@/lib/types";
import { AppFrame } from "@/components/app/AppFrame";
import { AutopilotPanel } from "@/components/app/Autopilot";

export const metadata: Metadata = { title: "Autopilot" };
export const dynamic = "force-dynamic";

export default async function AutopilotPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = accountParam(await searchParams);
  const [a, view, runs] = account ? await Promise.all([getAccount(account), getAutopilot(account), getAutopilotRuns(account)]) : [null, null, null];
  return (
    <AppFrame eyebrow="Autopilot" title="Set the course." em="It holds it." lead="Built-in strategies that trade inside your rules with no AI of their own. One key, your budgets, revoked whenever you like." account={account} missing={!!account && !a?.body} target="/app/autopilot">
      {a?.body && <AutopilotPanel account={a.body.account} owner={a.body.owner} rules={toRules(a.body.rules)} agents={a.body.agents} view={view!} runs={runs!.runs} />}
    </AppFrame>
  );
}
