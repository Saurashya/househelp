import { describe, expect, it } from 'vitest';
import { redact } from './redact';

const flagged = (s: string) => redact(s).flags.includes('CONTACT_SHARE_SUSPECTED');

describe('redact', () => {
  it('hides Nepali mobile numbers in every common format', () => {
    for (const s of ['9841234567', '+9779841234567', '977 9861234567', '977-9741234567']) {
      const r = redact(`call me on ${s}`);
      expect(r.display).not.toContain('9841234567');
      expect(r.display).not.toContain('9861234567');
      expect(r.display).not.toContain('9741234567');
      expect(r.flags).toEqual(['CONTACT_SHARE_SUSPECTED']);
    }
  });

  it('hides any long digit run, not just phone shapes', () => {
    expect(redact('acct 12345678').display).toBe('acct [number hidden]');
    expect(flagged('acct 12345678')).toBe(true);
  });

  it('flags wallet names', () => {
    for (const w of ['esewa', 'Khalti', 'IMEPay', 'fonepay']) {
      expect(flagged(`pay me on ${w}`)).toBe(true);
      expect(redact(`pay me on ${w}`).display).toContain('[hidden]');
    }
  });

  it('leaves ordinary messages alone', () => {
    const r = redact('I will arrive at 9 am, flat 3B, second gate');
    expect(r.display).toBe('I will arrive at 9 am, flat 3B, second gate');
    expect(r.flags).toEqual([]);
  });

  it('does not flag short numbers like a house number or a time', () => {
    expect(flagged('house 402, 10:30')).toBe(false);
  });
});
