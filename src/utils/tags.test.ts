import { describe, expect, it } from 'vitest';
import { MAX_TAG_LENGTH, MAX_TAGS, normalizeTags } from './tags';

describe('normalizeTags', () => {
  it('trims, collapses spaces and drops blanks, non-strings and case-only duplicates', () => {
    expect(normalizeTags(['  Unity ', 'unity', '', 'C#', 3, null, 'game   dev'])).toEqual([
      'Unity',
      'C#',
      'game dev',
    ]);
  });

  it('treats anything but an array as no tags', () => {
    expect(normalizeTags('web')).toEqual([]);
    expect(normalizeTags(undefined)).toEqual([]);
  });

  it('caps tag length and count', () => {
    const many = Array.from({ length: MAX_TAGS + 5 }, (_, i) => `t${i}`);
    expect(normalizeTags(many)).toHaveLength(MAX_TAGS);
    expect(normalizeTags(['x'.repeat(100)])[0]).toHaveLength(MAX_TAG_LENGTH);
    expect(normalizeTags(many, Number.POSITIVE_INFINITY)).toHaveLength(MAX_TAGS + 5);
  });
});
