import { describe, expect, it } from 'vitest';
import { formatTimeAgo } from './time';

describe('formatTimeAgo', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it('uses the largest whole unit', () => {
    expect(formatTimeAgo(ago(30_000), now)).toBe('just now');
    expect(formatTimeAgo(ago(5 * 60_000), now)).toBe('5 minutes ago');
    expect(formatTimeAgo(ago(3 * 3_600_000 + 1), now)).toBe('3 hours ago');
    expect(formatTimeAgo(ago(26 * 3_600_000), now)).toBe('yesterday');
  });

  it('copes with an unreadable timestamp', () => {
    expect(formatTimeAgo('not a date', now)).toBe('unknown');
  });
});
