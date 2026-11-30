import { TestBed } from '@angular/core/testing';
import { SecurityService } from './security.service';

/** Throwaway strong password generated per run, so no credential-like literal lives in the repo. */
function testPassphrase(): string {
  return `Aa1!${crypto.randomUUID()}`;
}

describe('SecurityService', () => {
  let s: SecurityService;
  beforeEach(() => (s = TestBed.inject(SecurityService)));

  it('hashes with a random salt and verifies', async () => {
    const phrase = testPassphrase();
    const a = await s.hashPassword(phrase);
    const b = await s.hashPassword(phrase);
    expect(a.hash).not.toEqual(b.hash);
    expect(a.iterations).toBe(SecurityService.PBKDF2_ITERATIONS);
    expect(await s.verifyPassword(phrase, a.hash, a.salt, a.iterations)).toBeTrue();
    expect(await s.verifyPassword(phrase + 'x', a.hash, a.salt, a.iterations)).toBeFalse();
  });

  it('rejects common and weak passwords', () => {
    expect(s.passwordStrength('password123').score).toBe(0);
    expect(s.passwordStrength('abcdefgh').score).toBeLessThan(3);
    expect(s.passwordStrength(testPassphrase()).score).toBeGreaterThanOrEqual(3);
  });

  it('strips control and bidi-override characters and clamps length', () => {
    expect(s.cleanText('  hi\u202Eevil\u0000 ', 100)).toBe('hievil');
    expect(s.cleanText('x'.repeat(50), 10).length).toBe(10);
    expect(s.cleanText({ not: 'a string' }, 10)).toBe('');
  });

  it('blocks prototype-pollution keys', () => {
    expect(s.isSafeKey('__proto__')).toBeFalse();
    expect(s.isSafeKey('constructor')).toBeFalse();
    expect(s.isSafeKey('a1b2')).toBeTrue();
  });

  it('only accepts generated SVG data avatars and encodes their content', () => {
    expect(s.isSafeAvatar('javascript:alert(1)')).toBeFalse();
    expect(s.isSafeAvatar('https://tracker.example/pixel.gif')).toBeFalse();
    const avatar = s.buildAvatar('<s', '"><script>');
    expect(s.isSafeAvatar(avatar)).toBeTrue();
    expect(decodeURIComponent(avatar)).not.toContain('<script>');
  });

  it('generates unique unguessable ids', () => {
    const ids = new Set(Array.from({ length: 200 }, () => s.generateId()));
    expect(ids.size).toBe(200);
  });
});
