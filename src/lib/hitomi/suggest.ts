import { namespaces } from './search-terms.ts'

export interface Suggestion {
  content: string
  namespace: string
  count: number
}

function encodeChar(char: string) {
  if (char === ' ') return '_'
  if (char === '/') return 'slash'
  if (char === '.') return 'dot'
  return encodeURIComponent(char)
}

export async function suggest(
  field: string,
  text: string,
  signal: AbortSignal,
): Promise<Suggestion[]> {
  if (field !== 'global' && !namespaces.includes(field)) return []
  try {
    const path = [field, ...Array.from(text.trim().toLowerCase(), encodeChar)].join('/')
    const response = await fetch(`https://tagindex.hitomi.la/${path}.json`, {
      credentials: 'omit',
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    })
    if (!response.ok) return []
    const rows: unknown = await response.json()
    if (!Array.isArray(rows)) return []

    const results: Suggestion[] = []
    for (const row of rows) {
      if (!Array.isArray(row)) continue
      const [content, count, namespace] = row
      if (
        typeof content !== 'string' ||
        !content.trim() ||
        !Number.isSafeInteger(count) ||
        count < 0 ||
        !namespaces.includes(namespace) ||
        (field !== 'global' && field !== namespace)
      )
        continue
      results.push({ content: content.trim(), count, namespace })
    }
    return results
  } catch {
    // 候选不存在时，源站的 404 也可能被浏览器拦成 CORS 错误。补全失败不触发检索反代。
    return []
  }
}
