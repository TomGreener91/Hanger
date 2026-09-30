export interface ParsedSecret {
  key: string
  localValue?: string
  remoteValue?: string
  status: 'IN_SYNC' | 'DIFFERS' | 'LOCAL_ONLY' | 'REMOTE_ONLY'
  sourceFile: string
}

/**
 * Universal parser supporting:
 * 1. Dotenv (.env, .env.development, .env.local, etc.)
 * 2. JSON (Azure Functions local.settings.json, config.json, etc.)
 */
export function parseVariablesFromFile(
  content: string,
  filePath: string
): Record<string, string> {
  const result: Record<string, string> = {}
  if (!content || !content.trim()) return result

  const isJson = filePath.endsWith('.json')

  if (isJson) {
    try {
      const data = JSON.parse(content)
      // Azure Functions local.settings.json convention
      if (data && typeof data === 'object' && data.Values && typeof data.Values === 'object') {
        for (const [k, v] of Object.entries(data.Values)) {
          result[k] = typeof v === 'object' ? JSON.stringify(v) : String(v)
        }
        if (data.IsEncrypted !== undefined) {
          result['IsEncrypted'] = String(data.IsEncrypted)
        }
      } else if (typeof data === 'object' && data !== null) {
        for (const [k, v] of Object.entries(data)) {
          result[k] = typeof v === 'object' ? JSON.stringify(v) : String(v)
        }
      }
      return result
    } catch {
      // Malformed json fallback
    }
  }

  // Parse .env format
  const lines = content.split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    const equalIndex = trimmed.indexOf('=')
    if (equalIndex === -1) continue

    const key = trimmed.slice(0, equalIndex).trim()
    let val = trimmed.slice(equalIndex + 1).trim()

    // Strip wrapping quotes
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }

    result[key] = val
  }

  return result
}

/**
 * Compare local and remote files and return unified secret list with diff status
 */
export function buildSecretList(
  localContent: string,
  remoteContent: string,
  filePath: string
): ParsedSecret[] {
  const localMap = parseVariablesFromFile(localContent, filePath)
  const remoteMap = parseVariablesFromFile(remoteContent, filePath)

  const allKeys = Array.from(new Set([...Object.keys(localMap), ...Object.keys(remoteMap)])).sort()

  return allKeys.map((key) => {
    const hasLocal = Object.prototype.hasOwnProperty.call(localMap, key)
    const hasRemote = Object.prototype.hasOwnProperty.call(remoteMap, key)

    const localVal = localMap[key]
    const remoteVal = remoteMap[key]

    let status: ParsedSecret['status'] = 'IN_SYNC'
    if (hasLocal && !hasRemote) {
      status = 'LOCAL_ONLY'
    } else if (!hasLocal && hasRemote) {
      status = 'REMOTE_ONLY'
    } else if (localVal !== remoteVal) {
      status = 'DIFFERS'
    }

    return {
      key,
      localValue: localVal,
      remoteValue: remoteVal,
      status,
      sourceFile: filePath
    }
  })
}

/**
 * Add or update a variable inside raw file content
 */
export function setVariableInContent(
  content: string,
  filePath: string,
  key: string,
  value: string
): string {
  const isJson = filePath.endsWith('.json')

  if (isJson) {
    let data: any = {}
    try {
      data = JSON.parse(content || '{}')
    } catch {
      data = {}
    }

    if (data && typeof data === 'object') {
      if (data.Values && typeof data.Values === 'object') {
        data.Values[key] = value
      } else if (key === 'IsEncrypted') {
        data.IsEncrypted = value === 'true'
      } else {
        data[key] = value
      }
    } else {
      data = { Values: { [key]: value } }
    }

    return JSON.stringify(data, null, 2) + '\n'
  }

  // Handle .env
  const lines = (content || '').split(/\r?\n/)
  let updated = false
  const newLines = lines.map((line) => {
    const trimmed = line.trim()
    if (trimmed.startsWith('#') || !trimmed.includes('=')) return line

    const currentKey = trimmed.slice(0, trimmed.indexOf('=')).trim()
    if (currentKey === key) {
      updated = true
      // Preserve wrapping quotes if value has spaces or special chars
      const formattedVal = value.includes(' ') || value.includes('"') ? `"${value}"` : value
      return `${key}=${formattedVal}`
    }
    return line
  })

  if (!updated) {
    const formattedVal = value.includes(' ') || value.includes('"') ? `"${value}"` : value
    newLines.push(`${key}=${formattedVal}`)
  }

  return newLines.join('\n').trim() + '\n'
}

/**
 * Remove a variable from raw file content
 */
export function removeVariableFromContent(
  content: string,
  filePath: string,
  key: string
): string {
  const isJson = filePath.endsWith('.json')

  if (isJson) {
    try {
      const data = JSON.parse(content || '{}')
      if (data && typeof data === 'object') {
        if (data.Values && typeof data.Values === 'object') {
          delete data.Values[key]
        }
        delete data[key]
      }
      return JSON.stringify(data, null, 2) + '\n'
    } catch {
      return content
    }
  }

  // Handle .env
  const lines = (content || '').split(/\r?\n/)
  const filtered = lines.filter((line) => {
    const trimmed = line.trim()
    if (trimmed.startsWith('#') || !trimmed.includes('=')) return true
    const currentKey = trimmed.slice(0, trimmed.indexOf('=')).trim()
    return currentKey !== key
  })

  return filtered.join('\n').trim() + '\n'
}
