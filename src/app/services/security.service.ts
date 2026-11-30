import { Injectable } from '@angular/core';

/**
 * Client-side security primitives.
 *
 * This app has no backend, so everything here runs in the browser. These helpers raise the
 * cost of the realistic attacks against a localStorage app (stolen storage dumps, casual
 * brute force, tampered storage, weak IDs) but cannot replace server-side auth. See SECURITY.md.
 */
@Injectable({ providedIn: 'root' })
export class SecurityService {
  /** OWASP 2023 recommendation for PBKDF2-HMAC-SHA256. */
  static readonly PBKDF2_ITERATIONS = 210_000;

  private readonly encoder = new TextEncoder();

  // ---------- Random values ----------

  /** Cryptographically secure, URL-safe random string (default 32 bytes = 256 bits). */
  randomToken(bytes = 32): string {
    const buf = new Uint8Array(bytes);
    crypto.getRandomValues(buf);
    return this.toBase64Url(buf);
  }

  /** Unguessable unique id (replaces Math.random based ids). */
  generateId(): string {
    if (typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return this.randomToken(16);
  }

  // ---------- Password hashing ----------

  /** Hash a password with PBKDF2-SHA256 and a per-user random salt. */
  async hashPassword(password: string, saltB64?: string): Promise<{ hash: string; salt: string; iterations: number }> {
    const salt = saltB64 ? this.fromBase64Url(saltB64) : crypto.getRandomValues(new Uint8Array(16));
    const key = await crypto.subtle.importKey('raw', this.encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: SecurityService.PBKDF2_ITERATIONS },
      key,
      256
    );
    return {
      hash: this.toBase64Url(new Uint8Array(bits)),
      salt: this.toBase64Url(salt),
      iterations: SecurityService.PBKDF2_ITERATIONS
    };
  }

  async verifyPassword(password: string, hash: string, salt: string, iterations: number): Promise<boolean> {
    const key = await crypto.subtle.importKey('raw', this.encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: this.fromBase64Url(salt) as BufferSource, iterations },
      key,
      256
    );
    return this.constantTimeEqual(this.toBase64Url(new Uint8Array(bits)), hash);
  }

  /** SHA-256 digest, used to store session tokens without keeping the raw token at rest. */
  async sha256(value: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', this.encoder.encode(value));
    return this.toBase64Url(new Uint8Array(digest));
  }

  /** Compare strings without short-circuiting on the first mismatch. */
  constantTimeEqual(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
  }

  // ---------- Password policy ----------

  /** Returns a 0–4 score and the unmet rules. Minimum accepted score is 3. */
  passwordStrength(password: string): { score: number; label: string; issues: string[] } {
    const issues: string[] = [];
    if (password.length < 10) issues.push('At least 10 characters');
    if (!/[a-z]/.test(password) || !/[A-Z]/.test(password)) issues.push('Upper and lower case letters');
    if (!/\d/.test(password)) issues.push('At least one number');
    if (!/[^A-Za-z0-9]/.test(password)) issues.push('At least one symbol');

    let score = 4 - issues.length;
    if (password.length >= 16 && score < 4) score++;
    if (SecurityService.COMMON_PASSWORDS.has(password.toLowerCase())) {
      score = 0;
      issues.unshift('This password is too common');
    }
    const labels = ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'];
    return { score, label: labels[score], issues };
  }

  private static readonly COMMON_PASSWORDS = new Set([
    'password', 'password1', 'password123', '123456', '12345678', '123456789', 'qwerty', 'qwerty123',
    'letmein', 'welcome', 'admin', 'admin123', 'iloveyou', 'abc123', 'demo123', 'passw0rd', 'p@ssw0rd'
  ]);

  // ---------- Input hygiene ----------

  /**
   * Normalise free text before it is stored: strip control characters (incl. bidi overrides
   * used for spoofing), collapse to NFC and clamp the length. Angular already escapes output,
   * so this is defence in depth against tampered storage and UI spoofing, not HTML encoding.
   */
  cleanText(value: unknown, maxLength: number): string {
    if (typeof value !== 'string') return '';
    return value
      .normalize('NFC')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g, '')
      .trim()
      .slice(0, maxLength);
  }

  /** Keys that must never be used as dynamic object keys (prototype pollution). */
  isSafeKey(key: string): boolean {
    return typeof key === 'string' && key.length > 0 && key.length <= 64 &&
      key !== '__proto__' && key !== 'constructor' && key !== 'prototype';
  }

  isValidEmail(email: string): boolean {
    return email.length <= 254 && /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/.test(email);
  }

  /** Only our own generated SVG avatars are allowed as image sources. */
  isSafeAvatar(src: unknown): src is string {
    return typeof src === 'string' && src.length < 2048 && src.startsWith('data:image/svg+xml,');
  }

  /** Build an initials avatar with every interpolated value encoded. */
  buildAvatar(initials: string, color: string): string {
    const safeInitials = initials.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || '?';
    const safeColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#ff6b00';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><rect width="40" height="40" fill="${safeColor}"/><text x="20" y="25" font-family="Arial" font-size="16" fill="white" text-anchor="middle">${safeInitials}</text></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }

  // ---------- Encoding helpers ----------

  private toBase64Url(bytes: Uint8Array): string {
    let bin = '';
    bytes.forEach(b => (bin += String.fromCharCode(b)));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  private fromBase64Url(value: string): Uint8Array {
    const b64 = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
    const bin = atob(b64);
    return Uint8Array.from(bin, c => c.charCodeAt(0));
  }
}
