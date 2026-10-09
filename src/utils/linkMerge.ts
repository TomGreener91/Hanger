import type { ConflictResolution, LinkConflict, ProjectLink } from '../types';

export function linkKey(link: Pick<ProjectLink, 'id' | 'url'>): string {
  return (link.id || link.url || '').toLowerCase().trim();
}

function toMap(links: ProjectLink[]): Map<string, ProjectLink> {
  const map = new Map<string, ProjectLink>();
  for (const link of links) {
    const key = link && linkKey(link);
    if (key) map.set(key, link);
  }
  return map;
}

function sameLink(a?: ProjectLink, b?: ProjectLink): boolean {
  if (!a || !b) return a === b;
  return (
    (a.title || '').trim() === (b.title || '').trim() &&
    (a.url || '').trim() === (b.url || '').trim() &&
    (a.category || '').trim() === (b.category || '').trim()
  );
}

/**
 * 3-way merge of bookmark lists. `base` is the list both sides last agreed on.
 * A side that still matches the base takes the other side's change (including deletion).
 * When both sides changed differently, the key is a conflict unless `resolutions` decides it.
 * Unresolved conflicts keep the local version in `links` so callers can display it.
 */
export function mergeLinks(
  local: ProjectLink[],
  remote: ProjectLink[],
  base: ProjectLink[],
  resolutions: Record<string, ConflictResolution> = {},
): { links: ProjectLink[]; conflicts: LinkConflict[] } {
  const localMap = toMap(local);
  const remoteMap = toMap(remote);
  const baseMap = toMap(base);
  const links: ProjectLink[] = [];
  const conflicts: LinkConflict[] = [];

  for (const key of new Set([...localMap.keys(), ...remoteMap.keys(), ...baseMap.keys()])) {
    const l = localMap.get(key);
    const r = remoteMap.get(key);
    const b = baseMap.get(key);

    if (sameLink(l, r)) {
      if (r) links.push(r);
    } else if (sameLink(l, b)) {
      if (r) links.push(r);
    } else if (sameLink(r, b)) {
      if (l) links.push(l);
    } else {
      const choice = resolutions[key];
      if (!choice) {
        conflicts.push({ id: key, local: l, remote: r });
        if (l) links.push(l);
      } else if (choice === 'local') {
        if (l) links.push(l);
      } else if (choice === 'remote') {
        if (r) links.push(r);
      } else {
        if (l) links.push(l);
        if (r)
          links.push({
            ...r,
            id: `${r.id || 'link'}_remote_${Date.now()}`,
            title: `${r.title} (Server)`,
          });
      }
    }
  }

  return { links, conflicts };
}
