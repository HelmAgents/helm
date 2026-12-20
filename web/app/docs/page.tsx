import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { readDoc } from "@/lib/docs";
import { DocsPage } from "@/components/DocsPage";

export const metadata: Metadata = { title: "Docs" };

export default function Docs() {
  const t = readDoc("overview");
  if (!t) notFound();
  return <DocsPage slug="overview" text={t} />;
}
