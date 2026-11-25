export const MAX_TAGS = 12;
export const MAX_TAG_LENGTH = 32;

/** A tag as stored: trimmed, inner whitespace collapsed, capped in length. Empty means "not a tag". */
export const normalizeTag = (value: string): string =>
  value.trim().replace(/\s+/g, ' ').slice(0, MAX_TAG_LENGTH).trim();

/** Tags compare without case, so "Unity" and "unity" are one tag. */
export const sameTag = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Clean a tag list from any source: strings only, no blanks or duplicates, at most `limit`. */
export function normalizeTags(value: unknown, limit = MAX_TAGS): string[] {
  if (!Array.isArray(value)) return [];
  const tags: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const tag = normalizeTag(item);
    if (tag && !tags.some((t) => sameTag(t, tag))) tags.push(tag);
    if (tags.length >= limit) break;
  }
  return tags;
}
