// The Autopilot key at rest. Each account's key is sealed with AES-256-GCM under a key derived (HKDF-SHA256) from
// HELM_AUTOPILOT_SECRET and the account's address, and the account's address is bound in as authenticated data, so a
// sealed key copied to another account's row does not open. Without the secret nothing here works, on purpose.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

export const MIN_SECRET = 32;

export class Vault {
  private secret: Buffer;

  constructor(secret: string) {
    if (!secret || secret.length < MIN_SECRET) throw new Error(`HELM_AUTOPILOT_SECRET must be at least ${MIN_SECRET} characters`);
    this.secret = Buffer.from(secret, "utf8");
  }

  private key(account: string): Buffer {
    return Buffer.from(hkdfSync("sha256", this.secret, Buffer.from("helm-autopilot-v1"), Buffer.from(account.toLowerCase()), 32));
  }

  /** v1.<iv>.<tag>.<ciphertext>, each part base64url. */
  seal(account: string, privateKey: `0x${string}`): string {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key(account), iv);
    c.setAAD(Buffer.from(account.toLowerCase()));
    const body = Buffer.concat([c.update(Buffer.from(privateKey.slice(2), "hex")), c.final()]);
    return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
  }

  open(account: string, sealed: string): `0x${string}` {
    const [v, iv, tag, body] = sealed.split(".");
    if (v !== "v1" || !iv || !tag || !body) throw new Error("not a sealed Autopilot key");
    const d = createDecipheriv("aes-256-gcm", this.key(account), Buffer.from(iv, "base64url"));
    d.setAAD(Buffer.from(account.toLowerCase()));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    const out = Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]);
    if (out.length !== 32) throw new Error("not a sealed Autopilot key");
    return ("0x" + out.toString("hex")) as `0x${string}`;
  }
}
