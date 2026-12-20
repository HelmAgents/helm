import type { Metadata } from "next";
import { PageHero } from "@/components/PageHero";
import { Practice } from "@/components/Practice";

export const metadata: Metadata = { title: "Practice" };

export default function PracticePage() {
  return (
    <>
      <PageHero eyebrow="Sea trials" title="Practice on real prices" em="with play money." lead="No wallet, no account. Every trade is priced on the real pools and run through the same rule check the account contract makes, so you see what your rules would let through and what they would stop." />
      <div className="wrap page">
        <Practice />
      </div>
    </>
  );
}
