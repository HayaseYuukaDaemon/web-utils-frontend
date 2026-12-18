import { createIndexReader } from './search-index.ts'

function parseQuery(query: string) {
  const terms = query.toLowerCase().match(/\S+/g) ?? []
  const groups: string[][] = []
  const negative: string[] = []
  for (let i = 0; i < terms.length; i++) {
    const term = terms[i]!
    if (term === 'or' || term === '-') throw new Error(`无效的搜索词「${term}」`)
    if (term.startsWith('-')) {
      negative.push(term.slice(1).replaceAll('_', ' '))
      continue
    }
    const group = [term.replaceAll('_', ' ')]
    while (terms[i + 1] === 'or') {
      const next = terms[i + 2]
      if (!next || next === 'or' || next.startsWith('-')) {
        throw new Error('OR 两侧都需要包含搜索词，不能使用排除词')
      }
      group.push(next.replaceAll('_', ' '))
      i += 2
    }
    groups.push(group)
  }
  return { groups, negative }
}

// 所有列表均已去重并按 ID 降序排列，合并时保持这个顺序。
function merge(a: Uint32Array, b: Uint32Array, op: 'or' | 'and' | 'exclude') {
  const capacity = op === 'and' ? Math.min(a.length, b.length) : a.length
  const out = new Uint32Array(op === 'or' ? a.length + b.length : capacity)
  let i = 0
  let j = 0
  let n = 0
  while (i < a.length && j < b.length) {
    const left = a[i]!
    const right = b[j]!
    if (left === right) {
      if (op !== 'exclude') out[n++] = left
      i++
      j++
    } else if (left > right) {
      if (op !== 'and') out[n++] = left
      i++
    } else {
      if (op === 'or') out[n++] = right
      j++
    }
  }
  if (op !== 'and' && i < a.length) {
    out.set(a.subarray(i), n)
    n += a.length - i
  }
  if (op === 'or' && j < b.length) {
    out.set(b.subarray(j), n)
    n += b.length - j
  }
  return out.subarray(0, n)
}

interface SearchOptions {
  signal: AbortSignal
  onProgress?: (done: number, total: number) => void
  onFallback?: () => void
}

/** 与 downloader 的 SearchIDs 一致，组内 OR、组间 AND，最后排除负向词。 */
export async function searchIds(query: string, options: SearchOptions): Promise<Uint32Array> {
  options.signal.throwIfAborted()
  const { groups, negative } = parseQuery(query)
  if (!groups.length) return new Uint32Array()

  const terms = new Set([...groups.flat(), ...negative])
  const controller = new AbortController()
  const signal = AbortSignal.any([options.signal, controller.signal])
  const lookup = createIndexReader(signal, options.onFallback)
  const results = new Map<string, Uint32Array>()
  const queue = terms.values()
  async function worker() {
    for (const term of queue) {
      signal.throwIfAborted()
      const ids = await lookup(term)
      signal.throwIfAborted()
      results.set(term, ids)
      options.onProgress?.(results.size, terms.size)
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(3, terms.size) }, worker))
  } catch (err) {
    controller.abort()
    throw err
  }

  const unions = groups.map((group) =>
    group.map((term) => results.get(term)!).reduce((a, b) => merge(a, b, 'or')),
  )
  let ids = unions.reduce((a, b) => merge(a, b, 'and'))
  for (const term of negative) ids = merge(ids, results.get(term)!, 'exclude')
  return ids
}
