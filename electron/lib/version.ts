/**
 * Compare two semver strings (an optional leading `v` is ignored). Returns a negative number when
 * `a` is older, positive when newer, 0 when equal. A prerelease sorts before its release.
 */
export function compareVersions(a: string, b: string): number {
  const parse = (version: string) => {
    const [core, prerelease] = version.trim().replace(/^v/i, '').split('-', 2);
    return { parts: core.split('.').map((n) => Number.parseInt(n, 10) || 0), prerelease };
  };
  const x = parse(a);
  const y = parse(b);

  for (let i = 0; i < 3; i++) {
    const diff = (x.parts[i] ?? 0) - (y.parts[i] ?? 0);
    if (diff) return Math.sign(diff);
  }
  if (x.prerelease === y.prerelease) return 0;
  if (!x.prerelease) return 1;
  if (!y.prerelease) return -1;
  return x.prerelease.localeCompare(y.prerelease, undefined, { numeric: true });
}
