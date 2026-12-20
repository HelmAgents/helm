import type { Metadata } from "next";
import { getDeployment } from "@/lib/data";
import { PageHero } from "@/components/PageHero";
import { AppBar } from "@/components/app/AppBar";
import { CreateAccount } from "@/components/app/CreateAccount";

export const metadata: Metadata = { title: "Create your account" };
export const dynamic = "force-dynamic";

export default async function Create() {
  const d = await getDeployment();
  return (
    <>
      <PageHero eyebrow="New account" title="An account in" em="under a minute." lead="One transaction from your own wallet. The account belongs to you, holds your money, and only ever pays it back to you." small />
      <div className="wrap page tight">
        <AppBar account={null} />
        <CreateAccount factory={d.factory} />
      </div>
    </>
  );
}
