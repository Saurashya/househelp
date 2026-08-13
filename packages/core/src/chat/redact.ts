/**
 * §14.4. This catches careless sharing, not determined evasion — anyone writing
 * "nine eight four one…" gets through, and that is acceptable. The goal is
 * friction plus a signal for the leakage queue, not a wall.
 */
const NP_PHONE = /(?:\+?977[-\s]?)?9[678]\d{8}/g;
const ANY_LONG_DIGITS = /\b\d{7,}\b/g;
const WALLET_HINT = /\b(esewa|khalti|imepay|fonepay)\b/gi;

export interface Redacted {
  readonly display: string;
  readonly flags: readonly string[];
}

export function redact(body: string): Redacted {
  let flagged = false;
  const display = body
    .replace(NP_PHONE, () => {
      flagged = true;
      return '[contact hidden]';
    })
    .replace(ANY_LONG_DIGITS, () => {
      flagged = true;
      return '[number hidden]';
    })
    .replace(WALLET_HINT, () => {
      flagged = true;
      return '[hidden]';
    });

  return { display, flags: flagged ? ['CONTACT_SHARE_SUSPECTED'] : [] };
}
