/**
 * Extracts a clean repository folder name from a Git remote URL.
 * Handles HTTPS, SSH, and Azure DevOps formats.
 * e.g. "https://dev.azure.com/myorg/project/_git/awesome" -> "awesome"
 * e.g. "git@github.com:myorg/awesome.git" -> "awesome"
 */
export function extractGitRepoName(gitRemote?: string | null): string {
  if (!gitRemote) return '';
  try {
    const trimmed = gitRemote.trim().replace(/[/\\]+$/, '');
    const parts = trimmed.split(/[/\\]/).filter(Boolean);
    const last = parts.pop() || '';
    return last.replace(/\.git$/i, '').trim();
  } catch {
    return '';
  }
}

/**
 * Normalizes a Git remote URL to a canonical fingerprint.
 * Strips protocols (https/ssh/git), user credentials, azure devops prefixes, and .git endings.
 * e.g. "https://atkins-global@dev.azure.com/org/proj/_git/repo.git" -> "dev.azure.com/org/proj/repo"
 */
export function normalizeGitRemote(rawUrl?: string | null): string {
  if (!rawUrl) return '';
  let url = rawUrl.trim();
  try {
    url = decodeURIComponent(url);
  } catch {
    // Keep un-decoded URL if malformed
  }
  url = url.replace(/^(https?:\/\/|ssh:\/\/|git:\/\/)+/i, '');
  url = url.replace(/^[^@]+@/i, '');
  url = url.replace(/^(ssh\.|vs-ssh\.)/i, '');
  url = url.replace(/\/v3\//i, '/');
  url = url.replace(/:/g, '/');
  url = url.replace(/\/_git\//i, '/');
  url = url.replace(/\.git$/i, '').replace(/\/+$/, '');
  return url.toLowerCase().trim();
}

/**
 * Compares two Git remote URLs for equality using their normalized fingerprints.
 */
export function areGitRemotesMatching(urlA?: string | null, urlB?: string | null): boolean {
  const normA = normalizeGitRemote(urlA);
  const normB = normalizeGitRemote(urlB);
  if (!normA || !normB) return false;
  return normA === normB;
}
