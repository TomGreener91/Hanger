import { describe, expect, it } from 'vitest';
import type { FileSyncItem, ProjectEntry, SyncStatus } from '../types/index.ts';
import { healthBadge, summariseFiles } from './projectHealth.ts';

const file = (status: SyncStatus): FileSyncItem => ({
  relativePath: `${status}.env`,
  localExists: true,
  remoteExists: true,
  status,
});

const linked: ProjectEntry = { id: 'a', name: 'A', localPath: 'C:\\a' };
const remoteOnly: ProjectEntry = { id: 'b', name: 'B', localPath: '', isRemoteOnly: true };

describe('summariseFiles', () => {
  it('is in sync when every file is', () => {
    expect(summariseFiles([file('IN_SYNC'), file('IN_SYNC')])).toMatchObject({
      health: 'in-sync',
      fileCount: 2,
      outOfSync: 0,
    });
  });

  it('lets the worst file decide: conflict over push over pull', () => {
    expect(summariseFiles([file('REMOTE_AHEAD'), file('LOCAL_ONLY')]).health).toBe('push');
    expect(summariseFiles([file('REMOTE_ONLY')]).health).toBe('pull');
    expect(
      summariseFiles([file('CONFLICT'), file('LOCAL_AHEAD'), file('REMOTE_AHEAD')]),
    ).toMatchObject({ health: 'conflict', conflicts: 1, outOfSync: 3 });
  });

  it('counts an unreadable file as an error, never as in sync or something to push', () => {
    expect(summariseFiles([file('UNREADABLE'), file('IN_SYNC')])).toMatchObject({
      health: 'error',
      unreadable: 1,
      outOfSync: 0,
    });
    expect(summariseFiles([file('UNREADABLE'), file('CONFLICT')])).toMatchObject({
      health: 'error',
      conflicts: 1,
      outOfSync: 1,
    });
  });

  it('treats a project with no tracked files as in sync', () => {
    expect(summariseFiles([])).toMatchObject({ health: 'in-sync', fileCount: 0 });
  });
});

describe('healthBadge', () => {
  it('labels projects not cloned here without needing a scan', () => {
    expect(healthBadge(remoteOnly, null).label).toBe('Not cloned here');
  });

  it('labels a linked project that has not been scanned', () => {
    expect(healthBadge(linked, null).label).toBe('Not checked');
  });

  it('always pairs the colour with a text label', () => {
    const badge = healthBadge(linked, summariseFiles([file('CONFLICT'), file('LOCAL_AHEAD')]));
    expect(badge).toMatchObject({
      signal: 'conflict',
      toneClass: 'text-warning',
      count: 2,
      label: '1 both changed',
    });
  });

  it('says how many files cannot be read', () => {
    expect(healthBadge(linked, summariseFiles([file('UNREADABLE')]))).toMatchObject({
      signal: 'error',
      toneClass: 'text-danger',
      count: 1,
      label: '1 unreadable',
    });
  });

  it('uses one signal for push and pull, and none when in sync', () => {
    expect(healthBadge(linked, summariseFiles([file('LOCAL_AHEAD')])).signal).toBe('sync');
    expect(healthBadge(linked, summariseFiles([file('REMOTE_AHEAD')])).signal).toBe('sync');
    expect(healthBadge(linked, summariseFiles([file('IN_SYNC')])).signal).toBe('none');
    expect(healthBadge(remoteOnly, null).signal).toBe('remote');
  });
});
