import path from 'path';
import type {
  ConflictResolution,
  LinkSyncResult,
  ProjectLink,
  ProjectManifest,
} from '../../src/types';
import { mergeLinks } from '../../src/utils/linkMerge';
import { errorMessage, parseJsonText, readJson, readOptional, writeJson } from './files';
import {
  assertShareReachable,
  assertUnchanged,
  getProjectContext,
  type ProjectContext,
} from './projects';

interface LinkState {
  links: ProjectLink[];
  base: ProjectLink[] | null;
}

interface RemoteLinks {
  links: ProjectLink[];
  mtimeMs: number | null;
}

const author = () => process.env.USERNAME || process.env.USER || 'developer';
const linkStateFile = (ctx: ProjectContext) => path.join(ctx.stateDir, 'links.json');

/** This machine's bookmarks plus the last list it agreed on with the server. */
async function readLinkState(ctx: ProjectContext): Promise<LinkState> {
  const state = await readJson<LinkState>(linkStateFile(ctx));
  if (state) return state;
  // Migration: bookmarks used to live in the committed .envsync.json
  const legacy = ctx.manifest as ProjectManifest & {
    links?: ProjectLink[];
    syncedLinks?: ProjectLink[];
  };
  return {
    links: Array.isArray(legacy.links) ? legacy.links : [],
    base: Array.isArray(legacy.syncedLinks) ? legacy.syncedLinks : null,
  };
}

/** Bookmarks from the server's portal.json (falling back to a legacy remote .envsync.json). */
async function readRemoteLinks(ctx: ProjectContext): Promise<RemoteLinks> {
  await assertShareReachable(ctx.config);
  const portalFile = path.join(ctx.remoteProjectRoot, 'portal.json');
  const portal = await readOptional(portalFile);
  const data = portal
    ? parseJsonText<{ links?: ProjectLink[] }>(portal.data.toString('utf-8'), portalFile)
    : await readJson<{ links?: ProjectLink[] }>(path.join(ctx.remoteProjectRoot, '.envsync.json'));
  return { links: Array.isArray(data?.links) ? data.links : [], mtimeMs: portal?.mtimeMs ?? null };
}

/** Save local bookmarks, then 3-way merge with the server and write both sides when there's no conflict. */
async function syncLinks(
  ctx: ProjectContext,
  local: ProjectLink[],
  resolutions?: Record<string, ConflictResolution>,
): Promise<LinkSyncResult> {
  if (!Array.isArray(local)) throw new Error('Invalid bookmark list');
  const state = await readLinkState(ctx);
  // Keep local edits even if the server turns out to be unreachable
  await writeJson(linkStateFile(ctx), { links: local, base: state.base });

  let remote: RemoteLinks;
  try {
    remote = await readRemoteLinks(ctx);
  } catch (err) {
    return { success: true, serverSynced: false, links: local, error: errorMessage(err) };
  }

  const merged = mergeLinks(local, remote.links, state.base ?? [], resolutions);
  if (merged.conflicts.length) {
    return {
      success: false,
      serverSynced: false,
      links: local,
      conflict: true,
      conflicts: merged.conflicts,
    };
  }

  if (JSON.stringify(merged.links) !== JSON.stringify(remote.links)) {
    const portalFile = path.join(ctx.remoteProjectRoot, 'portal.json');
    await assertUnchanged(portalFile, remote.mtimeMs);
    await writeJson(portalFile, {
      projectId: ctx.project.id,
      name: ctx.project.name,
      updatedAt: new Date().toISOString(),
      updatedBy: author(),
      links: merged.links,
    });
  }
  await writeJson(linkStateFile(ctx), { links: merged.links, base: merged.links });
  return { success: true, serverSynced: true, links: merged.links };
}

/** Pull-only read: fold server changes into the local copy without ever writing the server. */
export async function getLinks(
  projectId: string,
): Promise<{ links: ProjectLink[]; serverSynced: boolean }> {
  const ctx = await getProjectContext(projectId);
  const state = await readLinkState(ctx);
  let remote: RemoteLinks;
  try {
    remote = await readRemoteLinks(ctx);
  } catch {
    return { links: state.links, serverSynced: false };
  }
  const merged = mergeLinks(state.links, remote.links, state.base ?? []);
  if (!merged.conflicts.length) {
    await writeJson(linkStateFile(ctx), { links: merged.links, base: remote.links });
  }
  return { links: merged.links, serverSynced: !merged.conflicts.length };
}

/** Save an edited bookmark list and sync it to the server. */
export async function saveLinks(projectId: string, links: ProjectLink[]): Promise<LinkSyncResult> {
  return syncLinks(await getProjectContext(projectId), links);
}

/** Sync the current local bookmarks with the server, optionally applying conflict decisions. */
export async function syncPortal(
  projectId: string,
  resolutions?: Record<string, ConflictResolution>,
): Promise<LinkSyncResult> {
  const ctx = await getProjectContext(projectId);
  return syncLinks(ctx, (await readLinkState(ctx)).links, resolutions);
}
