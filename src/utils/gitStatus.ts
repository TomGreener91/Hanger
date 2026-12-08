import type { GitChange, GitStatus } from '../types';

/** Text after the first `count` space-separated fields, so paths containing spaces survive. */
function afterFields(record: string, count: number): string {
  let index = -1;
  for (let i = 0; i < count; i++) {
    index = record.indexOf(' ', index + 1);
    if (index === -1) return '';
  }
  return record.slice(index + 1);
}

/**
 * Parse `git status --porcelain=v2 --branch -z`: one command gives the branch, its upstream,
 * ahead/behind as of the last fetch, and every changed path.
 */
export function parseGitStatus(output: string): Omit<GitStatus, 'remoteUrl' | 'lastFetchedAt'> {
  let branch = '';
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;
  const changes: GitChange[] = [];

  const records = output.split('\0');
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (!record) continue;

    if (record.startsWith('# branch.head ')) {
      const head = record.slice('# branch.head '.length);
      branch = head === '(detached)' ? 'Detached HEAD' : head;
    } else if (record.startsWith('# branch.upstream ')) {
      upstream = record.slice('# branch.upstream '.length);
    } else if (record.startsWith('# branch.ab ')) {
      const match = /\+(\d+) -(\d+)/.exec(record);
      if (match) {
        ahead = Number(match[1]);
        behind = Number(match[2]);
      }
    } else if (record.startsWith('1 ') || record.startsWith('2 ')) {
      const isRename = record.startsWith('2 ');
      const [indexCode, worktreeCode] = record.slice(2, 4);
      // Ordinary entries have 8 fields before the path; renames add a similarity score
      const path = afterFields(record, isRename ? 9 : 8);
      // With -z a rename's original path is the next record
      const fromPath = isRename ? records[++i] : undefined;
      if (indexCode !== '.') changes.push({ path, fromPath, area: 'staged', code: indexCode });
      if (worktreeCode !== '.') {
        changes.push({ path, fromPath, area: 'unstaged', code: worktreeCode });
      }
    } else if (record.startsWith('u ')) {
      changes.push({ path: afterFields(record, 10), area: 'conflicted', code: 'U' });
    } else if (record.startsWith('? ')) {
      changes.push({ path: record.slice(2), area: 'untracked', code: '?' });
    }
  }

  const modifiedCount = new Set(changes.map((c) => c.path)).size;
  return {
    branch,
    upstream,
    ahead,
    behind,
    changes,
    modifiedCount,
    isClean: modifiedCount === 0,
  };
}

/** True when a clone has something worth flagging: uncommitted work or commits to pull. */
export function gitNeedsAttention(status: GitStatus | null | undefined): boolean {
  return !!status && (!status.isClean || (status.behind ?? 0) > 0);
}

/** One-line summary for tooltips, e.g. "3 uncommitted files on main, 2 behind origin/main". */
export function describeGitStatus(status: GitStatus): string {
  const parts: string[] = [];
  parts.push(
    status.isClean
      ? `Clean on ${status.branch}`
      : `${status.modifiedCount} uncommitted ${status.modifiedCount === 1 ? 'file' : 'files'} on ${status.branch}`,
  );
  if (status.upstream) {
    if (status.ahead) parts.push(`${status.ahead} ahead`);
    if (status.behind) parts.push(`${status.behind} behind ${status.upstream}`);
  }
  return parts.join(', ');
}
