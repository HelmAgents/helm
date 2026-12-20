// The live event stream (server-sent events): every trade, queued trade, approval, freeze and new block the engine
// reads goes out to everyone listening. Listeners that fall behind are dropped rather than buffered without end.
import type { ServerResponse } from "node:http";
import { json } from "./db.js";

export class Feed {
  private clients = new Set<ServerResponse>();
  private seq = 0;
  sent = 0;

  get listeners(): number {
    return this.clients.size;
  }

  attach(res: ServerResponse): void {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no", "access-control-allow-origin": "*" });
    res.write(": helm live feed\n\n");
    this.clients.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    res.on("close", () => {
      clearInterval(ping);
      this.clients.delete(res);
    });
  }

  publish(kind: string, data: unknown): void {
    const line = `id: ${++this.seq}\nevent: ${kind}\ndata: ${json(data)}\n\n`;
    for (const c of this.clients) {
      if (c.writableLength > 1 << 20) {
        c.destroy();
        this.clients.delete(c);
        continue;
      }
      c.write(line);
      this.sent++;
    }
  }
}
