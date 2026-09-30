/**
 * ANSI Color & Terminal formatting utility
 * Converts ANSI escape sequences into styled HTML matching our brand palette
 * and linkifies URLs for 1-click opening in browser.
 */

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

// Map ANSI color codes to brand theme colors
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
  97: '#ffffff'  // bright white
}

export function stripAnsi(text: string): string {
  return text
    .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '')
    .replace(/\[[0-9;]+m/g, '') // match any unescaped remnant [32m
}

export function isEffectivelyEmpty(rawLine: string): boolean {
  const stripped = stripAnsi(rawLine).trim()
  if (!stripped) return true
  // Match prefix-only lines like "[VITE]", "[API]", "[10636014417_dartengagement]" with no content
  if (/^\[[a-zA-Z0-9_\-:]+\]\s*$/.test(stripped)) return true
  return false
}

export function ansiToHtml(text: string): string {
  if (!text) return ''

  // 1. Extract URLs first, including URLs with internal ANSI formatting (e.g. Vite bolding ports: http://localhost:[1m41399[22m/)
  const urlTokens: Array<{ token: string; cleanUrl: string }> = []
  let tokenCounter = 0

  // Matches http:// or https:// and continues through URL characters OR embedded ANSI codes
  const urlWithAnsiRegex = /https?:\/\/(?:[^\s"'<>]|(?:\x1b|\u001b)?\[[0-9;]+m)+/g

  const processed = text.replace(urlWithAnsiRegex, (fullMatch) => {
    // Separate trailing ANSI codes (e.g. [39m or [0m closing color tags at the end of the URL)
    let trailingAnsi = ''
    let urlPart = fullMatch.replace(/(?:(?:\x1b|\u001b)?\[[0-9;]+m)+$/, (match) => {
      trailingAnsi = match
      return ''
    })

    // Separate trailing punctuation (like comma, dot, parenthesis, semicolon)
    let trailingPunct = ''
    urlPart = urlPart.replace(/[.,;)]+$/, (punct) => {
      trailingPunct = punct
      return ''
    })

    const cleanUrl = stripAnsi(urlPart)
    const token = `___URL_TOKEN_${tokenCounter++}___`
    urlTokens.push({ token, cleanUrl })

    return token + trailingPunct + trailingAnsi
  })

  // 2. Escape HTML to prevent XSS
  let str = escapeHtml(processed)

  // 3. Strip non-color ANSI control sequences (e.g. cursor position, clear line)
  str = str.replace(/(?:\x1b|\u001b)\[[0-9;]*[A-HJKSTfhilmnsu]/g, (match) => {
    if (match.endsWith('m')) return match
    return ''
  })

  // 4. Process color & style sequences
  let openSpanCount = 0
  const colorRegex = /(?:\x1b\[|\u001b\[|\[)([0-9;]+)m/g

  str = str.replace(colorRegex, (_, codesStr) => {
    const codes = codesStr.split(';').map((c: string) => parseInt(c, 10))
    let replacement = ''

    for (const code of codes) {
      if (code === 0) {
        // Reset
        while (openSpanCount > 0) {
          replacement += '</span>'
          openSpanCount--
        }
      } else if (code === 1) {
        replacement += '<span class="font-bold text-white">'
        openSpanCount++
      } else if (code === 2) {
        replacement += '<span class="opacity-60">'
        openSpanCount++
      } else if (code === 4) {
        replacement += '<span class="underline">'
        openSpanCount++
      } else if (code === 22 || code === 24) {
        if (openSpanCount > 0) {
          replacement += '</span>'
          openSpanCount--
        }
      } else if (code === 39) {
        if (openSpanCount > 0) {
          replacement += '</span>'
          openSpanCount--
        }
      } else if (ANSI_COLORS[code]) {
        replacement += `<span style="color: ${ANSI_COLORS[code]}">`
        openSpanCount++
      }
    }

    return replacement
  })

  // Close any unclosed spans
  while (openSpanCount > 0) {
    str += '</span>'
    openSpanCount--
  }

  // 5. Restore URL tokens as full, clickable links
  for (const { token, cleanUrl } of urlTokens) {
    const escapedCleanUrl = escapeHtml(cleanUrl)
    const linkHtml = `<a href="${escapedCleanUrl}" data-url="${escapedCleanUrl}" class="console-url text-[#38bdf8] hover:text-white underline underline-offset-2 cursor-pointer font-semibold">${escapedCleanUrl}</a>`
    str = str.replace(token, linkHtml)
  }

  return str
}
