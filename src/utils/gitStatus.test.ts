import { describe, expect, it } from 'vitest';
import { describeGitStatus, gitNeedsAttention, parseGitStatus } from './gitStatus';

const record = (...parts: string[]) => parts.join('\0') + '\0';

describe('parseGitStatus', () => {
  it('reads branch, upstream and ahead/behind from the headers', () => {
    const status = parseGitStatus(
      record(
        '# branch.oid 1234567890abcdef',
        '# branch.head feature/x',
        '# branch.upstream origin/feature/x',
        '# branch.ab +2 -3',
      ),
    );
    expect(status).toMatchObject({
      branch: 'feature/x',
      upstream: 'origin/feature/x',
      ahead: 2,
      behind: 3,
      isClean: true,
      modifiedCount: 0,
      changes: [],
    });
  });

  it('has no upstream and zero counts for a local-only branch', () => {
    const status = parseGitStatus(record('# branch.oid abc', '# branch.head main'));
    expect(status).toMatchObject({ branch: 'main', upstream: null, ahead: 0, behind: 0 });
  });

  it('names a detached HEAD', () => {
    expect(parseGitStatus(record('# branch.head (detached)')).branch).toBe('Detached HEAD');
  });

  it('splits a staged-then-edited file into both areas but counts it once', () => {
    const status = parseGitStatus(
      record(
        '# branch.head main',
        '1 MM N... 100644 100644 100644 aaa bbb src/app file.ts',
        '1 .D N... 100644 100644 000000 aaa aaa old.ts',
        '? notes/new file.md',
      ),
    );
    expect(status.changes).toEqual([
      { path: 'src/app file.ts', area: 'staged', code: 'M' },
      { path: 'src/app file.ts', area: 'unstaged', code: 'M' },
      { path: 'old.ts', area: 'unstaged', code: 'D' },
      { path: 'notes/new file.md', area: 'untracked', code: '?' },
    ]);
    expect(status.modifiedCount).toBe(3);
    expect(status.isClean).toBe(false);
  });

  it('keeps the original path of a rename, which -z puts in the next record', () => {
    const status = parseGitStatus(
      record('2 R. N... 100644 100644 100644 aaa aaa R100 src/new.ts', 'src/old.ts', '? x.txt'),
    );
    expect(status.changes).toEqual([
      { path: 'src/new.ts', fromPath: 'src/old.ts', area: 'staged', code: 'R' },
      { path: 'x.txt', area: 'untracked', code: '?' },
    ]);
  });

  it('marks unmerged paths as conflicted', () => {
    const status = parseGitStatus(
      record('u UU N... 100644 100644 100644 100644 aaa bbb ccc src/merge me.ts'),
    );
    expect(status.changes).toEqual([{ path: 'src/merge me.ts', area: 'conflicted', code: 'U' }]);
  });
});

describe('gitNeedsAttention', () => {
  const base = { branch: 'main', isClean: true, modifiedCount: 0 };

  it('flags uncommitted work or commits to pull, not commits to push', () => {
    expect(gitNeedsAttention(base)).toBe(false);
    expect(gitNeedsAttention({ ...base, ahead: 2 })).toBe(false);
    expect(gitNeedsAttention({ ...base, behind: 1 })).toBe(true);
    expect(gitNeedsAttention({ ...base, isClean: false, modifiedCount: 1 })).toBe(true);
    expect(gitNeedsAttention(null)).toBe(false);
  });
});

describe('describeGitStatus', () => {
  it('summarises changes and upstream drift', () => {
    expect(
      describeGitStatus({
        branch: 'main',
        isClean: false,
        modifiedCount: 3,
        upstream: 'origin/main',
        ahead: 1,
        behind: 2,
      }),
    ).toBe('3 uncommitted files on main, 1 ahead, 2 behind origin/main');
    expect(describeGitStatus({ branch: 'dev', isClean: true, modifiedCount: 0 })).toBe(
      'Clean on dev',
    );
  });
});
