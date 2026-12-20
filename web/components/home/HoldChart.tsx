// The yardstick chart: what simply holding ETH and three stock tokens did over the last 30 days, from Chainlink's own
// rounds, with any agent results the engine has. Drawn on the server; the lines draw themselves in when scrolled to.
import type { HoldLine } from "@/lib/types";

const COLORS: Record<string, string> = { ETH: "var(--faint)", NVDA: "var(--sea)", SPY: "var(--ink)", TSLA: "var(--red)" };

export function returns(h: HoldLine): number[] {
  const p0 = Number(h.points[0]?.price ?? 0);
  return h.points.map((p) => (p0 ? ((Number(p.price) - p0) / p0) * 100 : 0));
}

export function HoldChart({ holds, small = false }: { holds: HoldLine[]; small?: boolean }) {
  const W = small ? 330 : 760;
  const H = small ? 270 : 360;
  const L = small ? 36 : 44;
  const R = small ? 92 : 118;
  const T = 18;
  const B = 34;
  const lines = holds.filter((h) => h.points.length > 1).map((h) => ({ h, r: returns(h) }));
  const all = lines.flatMap((l) => l.r);
  const lo = Math.floor(Math.min(-4, ...all) / 4) * 4;
  const hi = Math.ceil(Math.max(4, ...all) / 4) * 4;
  const n = Math.max(1, ...lines.map((l) => l.r.length - 1));
  const X = (i: number) => L + ((W - L - R) * i) / n;
  const Y = (v: number) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const ticks: number[] = [];
  for (let v = lo; v <= hi; v += (hi - lo) / 4 > 4 ? Math.ceil((hi - lo) / 16) * 4 : 4) ticks.push(v);
  const first = lines[0]?.h.points[0]?.t;
  const last = lines[0]?.h.points.at(-1)?.t;
  const fmt = (t: number) => {
    const d = new Date(t * 1000);
    return d.getUTCDate() + " " + ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  };
  // end labels never overlap: nudged apart from the bottom up
  const ends = lines.map((l) => ({ sym: l.h.symbol, v: l.r.at(-1)!, y: Y(l.r.at(-1)!) })).sort((a, b) => b.y - a.y);
  for (let i = 1; i < ends.length; i++) if (ends[i - 1]!.y - ends[i]!.y < 16) ends[i]!.y = ends[i - 1]!.y - 16;
  return (
    <svg viewBox={"0 0 " + W + " " + H} role="img" aria-label="Return of holding ETH, NVDA, SPY and TSLA over the last 30 days">
      {ticks.map((v) => (
        <g key={v}>
          <line className={v === 0 ? "zero" : "gl"} x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} />
          <text x={L - 10} y={Y(v) + 4} textAnchor="end">
            {(v > 0 ? "+" : "") + v + "%"}
          </text>
        </g>
      ))}
      {first && last && (
        <>
          <text x={X(0)} y={H - 8} textAnchor="start">
            {fmt(first)}
          </text>
          <text x={X(n)} y={H - 8} textAnchor="end">
            {fmt(last)}
          </text>
        </>
      )}
      {lines.map((l) => (
        <path
          key={l.h.symbol}
          className={l.h.symbol === "ETH" ? "hold" : ""}
          d={l.r.map((v, i) => (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(v).toFixed(1)).join("")}
          stroke={COLORS[l.h.symbol] ?? "var(--sea)"}
          style={{ ["--len" as string]: 1400 }}
        />
      ))}
      {ends.map((e) => (
        <text key={e.sym} className="end" x={W - R + 10} y={e.y + 4}>
          {(e.sym === "ETH" && !small ? "Hold ETH " : e.sym + " ") + (e.v >= 0 ? "+" : "") + e.v.toFixed(1) + "%"}
        </text>
      ))}
    </svg>
  );
}
