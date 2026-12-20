// A line per agent: each day, the result of every trade it had made by then, against what went in (basis points of
// its volume), with holding ETH over the same days for the yardstick. Server-drawn SVG.
import type { Series } from "@/lib/types";
import { clock, day } from "@/lib/format";

const COLORS = ["var(--sea)", "var(--ink)", "var(--red)", "#8C6D3F", "#5D7B6F"];

export function AgentChart({ series, height = 320, width = 760, className }: { series: Series; height?: number; width?: number; className?: string }) {
  const W = width;
  const H = height;
  const L = 48;
  const R = width < 600 ? 112 : 130;
  const T = 16;
  const B = 30;
  const keys = [...series.agents.map((a) => a.agent), "eth"];
  const vals = series.points.flatMap((p) => keys.map((k) => p.values[k]).filter((v): v is number => v !== undefined));
  const lo = Math.min(-200, ...vals);
  const hi = Math.max(200, ...vals);
  const span = hi - lo;
  const n = Math.max(1, series.points.length - 1);
  const X = (i: number) => L + ((W - L - R) * i) / n;
  const Y = (v: number) => T + (H - T - B) * (1 - (v - lo) / span);
  const step = Math.max(100, Math.ceil(span / 4 / 100) * 100);
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
  const label = (k: string) => (k === "eth" ? "Hold ETH" : series.agents.find((a) => a.agent === k)?.label ?? "Agent");
  const ends = keys
    .map((k, i) => {
      const last = [...series.points].reverse().find((p) => p.values[k] !== undefined);
      return last ? { k, i, v: last.values[k]!, y: Y(last.values[k]!) } : null;
    })
    .filter((x): x is { k: string; i: number; v: number; y: number } => !!x)
    .sort((a, b) => b.y - a.y);
  for (let i = 1; i < ends.length; i++) if (ends[i - 1]!.y - ends[i]!.y < 16) ends[i]!.y = ends[i - 1]!.y - 16;
  // the time axis: first, middle and last point, as a date or, for hourly steps, the hour
  const hourly = (series.step ?? 86400) < 86400;
  const when = (t: number) => (hourly ? day(t) + " " + clock(t) : day(t));
  const n1 = series.points.length - 1;
  const axis = n1 < 1 ? [] : width < 600 ? [0, n1] : [...new Set([0, Math.floor(n1 / 2), n1])];
  return (
    <svg className={className} viewBox={"0 0 " + W + " " + H} role="img" aria-label="Each agent's result against holding ETH, day by day">
      {ticks.map((v) => (
        <g key={v}>
          <line className={v === 0 ? "zero" : "gl"} x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} />
          <text x={L - 10} y={Y(v) + 4} textAnchor="end">
            {(v > 0 ? "+" : "") + (v / 100).toFixed(0) + "%"}
          </text>
        </g>
      ))}
      {keys.map((k, i) => {
        const pts = series.points.map((p, j) => (p.values[k] === undefined ? null : [X(j), Y(p.values[k]!)])).filter((x): x is number[] => !!x);
        if (pts.length < 2) return null;
        return <path key={k} className={k === "eth" ? "hold" : ""} d={pts.map((p, j) => (j ? "L" : "M") + p[0]!.toFixed(1) + " " + p[1]!.toFixed(1)).join("")} stroke={k === "eth" ? "var(--faint)" : COLORS[i % COLORS.length]} style={{ ["--len" as string]: 1400 }} />;
      })}
      {axis.map((j, i) => (
        <text key={"x" + j} x={X(j)} y={H - 6} textAnchor={i === 0 ? "start" : i === axis.length - 1 ? "end" : "middle"}>
          {when(series.points[j]!.day)}
        </text>
      ))}
      {ends.map((e) => (
        <text key={e.k} className="end" x={W - R + 10} y={e.y + 4}>
          {label(e.k) + " " + (e.v >= 0 ? "+" : "") + (e.v / 100).toFixed(1) + "%"}
        </text>
      ))}
    </svg>
  );
}
