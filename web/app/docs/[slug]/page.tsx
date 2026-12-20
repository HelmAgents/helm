import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DOCS, readDoc } from "@/lib/docs";
import { DocsPage } from "@/components/DocsPage";

export function generateStaticParams() {
  return DOCS.filter((d) => d.slug !== "overview").map((d) => ({ slug: d.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: DOCS.find((d) => d.slug === slug)?.title ?? "Docs" };
}

export default async function Doc({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const t = readDoc(slug);
  if (!t) notFound();
  return <DocsPage slug={slug} text={t} />;
}
