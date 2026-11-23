/**
 * ANSI colour & terminal formatting utility.
 * Converts ANSI escape sequences into styled HTML matching our brand palette
 * and linkifies URLs for one-click opening in the browser.
 */

// Built from a char code so no raw ESC byte (or control-char regex literal) sits in the source
const ESC = String.fromCharCode(27);
const ANSI_SEQUENCE = new RegExp(`${ESC}\\[[0-9;]*[a-zA-Z]`, 'g');
const BARE_COLOR_CODE = /\[[0-9;]+m/g; // "[32m" remnants whose ESC was lost by the tool
const URL_WITH_ANSI = new RegExp(`https?://(?:[^\\s"'<>]|(?:${ESC})?\\[[0-9;]+m)+`, 'g');
const TRAILING_ANSI = new RegExp(`(?:(?:${ESC})?\\[[0-9;]+m)+$`);
const CONTROL_SEQUENCE = new RegExp(`${ESC}\\[[0-9;]*[A-HJKSTfhilnsu]`, 'g');
const COLOR_SEQUENCE = new RegExp(`(?:${ESC})?\\[([0-9;]+)m`, 'g');

// ANSI colour codes mapped to brand-friendly colours
const ANSI_COLORS: Record<number, string> = {
  // Standard foregrounds
  30: '#64748b', // black / dark slate
  31: '#f87171', // red
  32: '#05E560', // brand green
  33: '#fbbf24', // amber
  34: '#6366f1', // blue / indigo
  35: '#BE02F8', // brand purple
  36: '#38bdf8', // cyan
  37: '#bedae5', // light grey / text

  // High intensity / bright foregrounds
  90: '#64748b', // bright black / gray
  91: '#ef4444', // bright red
  92: '#4ade80', // bright green
  93: '#fde047', // bright amber
  94: '#818cf8', // bright blue
  95: '#e879f9', // bright purple
  96: '#67e8f9', // bright cyan
  97: '#ffffff', // bright white
};

const STYLE_SPANS: Record<number, string> = {
  1: '<span class="font-bold text-white">',
  2: '<span class="opacity-60">',
  4: '<span class="underline">',
};

/** Escape text for safe insertion into HTML. */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/** Remove all ANSI sequences, including bare "[32m" remnants. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_SEQUENCE, '').replace(BARE_COLOR_CODE, '');
}

/** True for blank lines and prefix-only lines like "[VITE]" that carry no content. */
export function isEffectivelyEmpty(rawLine: string): boolean {
  const stripped = stripAnsi(rawLine).trim();
  return !stripped || /^\[[a-zA-Z0-9_\-:]+\]\s*$/.test(stripped);
}

/** Convert one line of terminal output to escaped HTML with colours and clickable URLs. */
export function ansiToHtml(text: string): string {
  if (!text) return '';

  // 1. Swap URLs (which may contain ANSI codes, e.g. Vite bolding the port) for placeholder tokens
  const urlTokens: Array<{ token: string; cleanUrl: string }> = [];
  const processed = text.replace(URL_WITH_ANSI, (fullMatch) => {
    let trailingAnsi = '';
    let urlPart = fullMatch.replace(TRAILING_ANSI, (match) => {
      trailingAnsi = match;
      return '';
    });

    let trailingPunct = '';
    urlPart = urlPart.replace(/[.,;)]+$/, (punct) => {
      trailingPunct = punct;
      return '';
    });

    const token = `___URL_TOKEN_${urlTokens.length}___`;
    urlTokens.push({ token, cleanUrl: stripAnsi(urlPart) });
    return token + trailingPunct + trailingAnsi;
  });

  // 2. Escape HTML before adding any markup of our own
  let html = escapeHtml(processed).replace(CONTROL_SEQUENCE, '');

  // 3. Turn colour/style codes into spans
  let openSpans = 0;
  const closeSpan = () => {
    if (openSpans === 0) return '';
    openSpans--;
    return '</span>';
  };

  html = html.replace(COLOR_SEQUENCE, (_match: string, codeList: string) => {
    let replacement = '';
    for (const code of codeList.split(';').map((c) => parseInt(c, 10))) {
      if (code === 0) {
        while (openSpans > 0) replacement += closeSpan();
      } else if (STYLE_SPANS[code]) {
        replacement += STYLE_SPANS[code];
        openSpans++;
      } else if (code === 22 || code === 24 || code === 39) {
        replacement += closeSpan();
      } else if (ANSI_COLORS[code]) {
        replacement += `<span style="color: ${ANSI_COLORS[code]}">`;
        openSpans++;
      }
    }
    return replacement;
  });
  while (openSpans > 0) html += closeSpan();

  // 4. Restore URL tokens as clickable links (function replacer so `$` in a URL is literal)
  for (const { token, cleanUrl } of urlTokens) {
    const safeUrl = escapeHtml(cleanUrl);
    html = html.replace(
      token,
      () =>
        `<a href="${safeUrl}" data-url="${safeUrl}" class="console-url cursor-pointer font-semibold text-sky-400 underline underline-offset-2 hover:text-white">${safeUrl}</a>`,
    );
  }

  return html;
}
