// Look-alike tokens. A token imitates a known one when its symbol or name reads the same once case, spacing,
// punctuation, look-alike letters and common decorations are stripped, but its contract address is different. This is
// wider than the contract's own check (contracts/src/libraries/SymbolFold.sol, mirrored by `contractFold` below): the
// SDK and the engine warn about letters from other alphabets and copied names before a trade is even sent.
import { KNOWN_TOKENS, type KnownToken } from "./tokens.js";

export interface TokenMeta {
  token: string;
  symbol: string;
  name: string;
}

export interface LookalikeHit {
  token: string;
  symbol: string;
  imitates: string;
  reason: string;
}

// letters that render like Latin ones (Cyrillic, Greek), and digits used as letters
const CONFUSABLE: Record<string, string> = {
  "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "і": "i", "ј": "j", "ѕ": "s", "ԁ": "d", "ɡ": "g", "һ": "h", "ӏ": "l",
  "А": "a", "В": "b", "Е": "e", "К": "k", "М": "m", "Н": "h", "О": "o", "Р": "p", "С": "c", "Т": "t", "Х": "x", "У": "y", "І": "i",
  "α": "a", "β": "b", "ε": "e", "ι": "i", "κ": "k", "ν": "v", "ο": "o", "ρ": "p", "τ": "t", "υ": "u", "χ": "x",
  "Α": "a", "Β": "b", "Ε": "e", "Ζ": "z", "Η": "h", "Ι": "i", "Κ": "k", "Μ": "m", "Ν": "n", "Ο": "o", "Ρ": "p", "Τ": "t", "Υ": "y", "Χ": "x",
  "0": "o", "1": "i", "$": "s",
};

/** Lowercase Latin letters only, after folding look-alikes. */
export function fold(s: string): string {
  return [...s.normalize("NFKC")]
    .map((ch) => CONFUSABLE[ch] ?? ch)
    .join("")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/0/g, "o");
}

const PREFIX = /^(rh|w|x|s|st)(?=[a-z]{2,})/;
const SUFFIX = /(x|rh|on|token|stock|tokenized|v2|2|new|official|real)$/;
function variants(s: string): Set<string> {
  const p = s.replace(PREFIX, "");
  return new Set([s, p, s.replace(SUFFIX, ""), p.replace(SUFFIX, "")]);
}

const NAME_WORDS = /\b(robinhood|token|tokenized|stock|inc|corp|corporation|the|class a|etf|trust)\b/gi;
function foldName(s: string): string {
  return fold(s.replace(NAME_WORDS, " "));
}

/** The known token a token imitates, or null when it is a known token itself or imitates none. */
export function lookalikeOf(meta: TokenMeta, known: readonly KnownToken[] = KNOWN_TOKENS): LookalikeHit | null {
  const token = meta.token.toLowerCase();
  if (known.some((a) => a.token === token)) return null;
  const sym = fold(meta.symbol);
  const symV = variants(sym);
  const name = foldName(meta.name);
  for (const a of known) {
    const real = fold(a.symbol);
    // WETH's fold is "weth"; ETH itself is not a token here, so only exact or decorated WETH counts
    let reason = "";
    if (sym === real) reason = "same symbol, different contract";
    else if (real.length >= 3 && symV.has(real)) reason = "decorated symbol";
    else if (foldName(a.name).length >= 4 && name === foldName(a.name)) reason = "same name, different contract";
    if (reason) return { token, symbol: meta.symbol, imitates: a.symbol, reason };
  }
  return null;
}

/** The contract's own fold (SymbolFold.sol): lowercase a-z and 0-9, 0 read as o and 1 as i. */
export function contractFold(s: string): string {
  let out = "";
  for (const ch of s) {
    let c = ch.charCodeAt(0);
    if (c > 127) continue;
    if (c >= 65 && c <= 90) c += 32;
    if (c === 48) c = 111;
    else if (c === 49) c = 105;
    if ((c >= 97 && c <= 122) || (c >= 50 && c <= 57)) out += String.fromCharCode(c);
  }
  return out;
}

/** True when the registry contract would call this token fake (FakeToken): its folded symbol, or that symbol without
 *  an "rh" prefix or an x, rh, on, token or stock suffix, is a known token's symbol (or "eth"). */
export function contractSaysFake(token: string, symbol: string, known: readonly KnownToken[] = KNOWN_TOKENS): boolean {
  const t = token.toLowerCase();
  if (known.some((k) => k.token === t)) return false;
  const f = contractFold(symbol);
  if (!f) return false;
  const strip = (x: string) => {
    for (const s of ["token", "stock", "rh", "on", "x"]) if (x.length >= s.length + 2 && x.endsWith(s)) return x.slice(0, -s.length);
    return x;
  };
  const p = f.startsWith("rh") && f.length >= 4 ? f.slice(2) : f;
  const real = new Set([...known.map((k) => contractFold(k.symbol)), "eth"]);
  return [f, p, strip(f), strip(p)].some((v) => real.has(v));
}
