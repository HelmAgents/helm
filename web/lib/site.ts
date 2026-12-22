// The site's own settings and its menus, shared by server and client (a plain module neither side owns).
export const SITE = {
  name: "Helm",
  title: "Helm. Put your AI at the wheel. Keep the helm.",
  description:
    "Helm is a trading account on Robinhood Chain for AI agents. You set the rules, the contract enforces them on every trade, and the money can only ever come back to you.",
  url: process.env.NEXT_PUBLIC_SITE_URL || "http://127.0.0.1:3600",
  domain: "helmprotocol.fun",
  github: process.env.NEXT_PUBLIC_GITHUB_URL || "https://github.com/HelmAgents/helm",
  x: process.env.NEXT_PUBLIC_X_URL || "https://x.com/helmprotocol",
  buy: process.env.NEXT_PUBLIC_BUY_URL || "/token",
};

export const NAV = [
  { href: "/app", label: "App" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/feed", label: "Live feed" },
  { href: "/practice", label: "Practice" },
  { href: "/compare", label: "Compare" },
  { href: "/docs", label: "Builders" },
  { href: "/token", label: "$HELM" },
];

export const APP_NAV = [
  { href: "/app", label: "Overview" },
  { href: "/app/agents", label: "Agents" },
  { href: "/app/autopilot", label: "Autopilot" },
  { href: "/app/feed", label: "Trades" },
  { href: "/app/approvals", label: "Approvals" },
  { href: "/app/rules", label: "Rules and safety", short: "Rules" },
  { href: "/app/portfolio", label: "Portfolio" },
];

export const FOOTER = [
  { href: "/docs", label: "Docs" },
  { href: "/status", label: "Status" },
  { href: "/own-risk", label: "Own risk" },
  { href: "/terms", label: "Terms" },
  { href: "/privacy", label: "Privacy" },
];
