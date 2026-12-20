import { describe, it, expect } from "vitest";
import { Limiter, clientIp } from "../src/api.js";

describe("the public API's limit", () => {
  it("lets a burst through, then 10 a second", () => {
    const l = new Limiter(10, 60);
    let ok = 0;
    for (let i = 0; i < 100; i++) if (l.take("8.8.8.8", 1000)) ok++;
    expect(ok).toBe(60);
    expect(l.take("8.8.8.8", 1000)).toBe(false);
    expect(l.take("8.8.8.8", 1200)).toBe(true);
    expect(l.take("9.9.9.9", 1000)).toBe(true);
  });
  it("never limits the site's own server", () => {
    const l = new Limiter(1, 1);
    for (let i = 0; i < 10; i++) expect(l.take("10.0.0.5", 0)).toBe(true);
    expect(l.take("127.0.0.1", 0)).toBe(true);
  });
  it("trusts a forwarded address only from a private hop", () => {
    const req = (remote: string, xff?: string) => ({ socket: { remoteAddress: remote }, headers: xff ? { "x-forwarded-for": xff } : {} }) as never;
    expect(clientIp(req("10.1.2.3", "8.8.8.8, 10.1.2.3"))).toBe("8.8.8.8");
    expect(clientIp(req("8.8.4.4", "1.1.1.1"))).toBe("8.8.4.4");
  });
});
