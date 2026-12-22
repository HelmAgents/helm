// The docs: Markdown files in content/docs, in this order.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export const DOCS = [
  { slug: "overview", title: "Overview" },
  { slug: "account", title: "The account" },
  { slug: "rules", title: "Rules" },
  { slug: "approvals", title: "Approvals" },
  { slug: "freeze", title: "Freeze" },
  { slug: "safety", title: "Safety" },
  { slug: "autopilot", title: "Autopilot" },
  { slug: "mcp", title: "MCP server" },
  { slug: "sdk", title: "TypeScript SDK" },
  { slug: "python", title: "Python" },
  { slug: "adapters", title: "Other trading MCPs" },
  { slug: "api", title: "Public API" },
  { slug: "contracts", title: "Contracts" },
  { slug: "token", title: "$HELM" },
];

export function readDoc(slug: string): string | null {
  if (!DOCS.some((d) => d.slug === slug)) return null;
  const p = join(process.cwd(), "content", "docs", slug + ".md");
  return existsSync(p) ? readFileSync(p, "utf8") : null;
}
