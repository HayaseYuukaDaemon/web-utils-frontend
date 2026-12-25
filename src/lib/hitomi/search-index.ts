import { sha256 } from '@noble/hashes/sha2.js'
import { createHitomiFetch } from './request.ts'

const base = 'https://ltn.gold-usergeneratedcontent.net/'
const nodeSize = 4096

function nozomiPath(term: string) {
  const colon = term.indexOf(':')
  if (colon < 0) return
  const field = term.slice(0, colon)
  const value = encodeURIComponent(term.slice(colon + 1))
  switch (field) {
    case 'female':
    case 'male':
      // 这两类索引保留完整的 namespace:value，连字符只用于分隔语言后缀。
      return `n/tag/${field}:${value}-all.nozomi`
    case 'language':
      return `n/index-${value}.nozomi`
    case 'artist':
    case 'character':
    case 'series':
    case 'group':
    case 'type':
    case 'tag':
      return `n/${field}/${value}-all.nozomi`
  }
}

// .nozomi 直接存放大端 uint32，.data 片段还带有一个数量字段。
// 在原缓冲区转换、排序、去重，避免为大型语言索引创建数百万个 Set 条目。
function readIds(data: DataView, counted = false) {
  const start = counted ? 4 : 0
  const count = (data.byteLength - start) / 4
  if (!Number.isInteger(count) || count < 0 || (counted && data.getUint32(0) !== count)) {
    throw new Error('作品 ID 列表长度错误')
  }
  const ids = new Uint32Array(data.buffer, start, count)
  for (let i = 0; i < count; i++) ids[i] = data.getUint32(start + 4 * i)
  ids.sort().reverse()
  let n = 0
  for (const id of ids) {
    if (id !== ids[n - 1]) ids[n++] = id
  }
  return ids.subarray(0, n)
}

function offsetAt(data: DataView, pos: number) {
  const n = Number(data.getBigUint64(pos))
  if (!Number.isSafeInteger(n)) throw new Error('索引偏移量超出范围')
  return n
}

// galleries.index 的一个 B 树节点最多有 16 个键和 17 个子节点地址。
function readNode(data: DataView) {
  const invalid = new Error('无法识别 Hitomi 搜索索引节点')
  if (data.byteLength < 4) throw invalid
  const count = data.getUint32(0)
  if (count > 16 || data.byteLength < 8 + count * 20 + 17 * 8) throw invalid
  const keys: number[] = []
  let pos = 4
  for (let i = 0; i < count; i++) {
    // galleries 的键是 SHA-256 前四个字节，按大端无符号整数比较即为字节序。
    if (data.getUint32(pos) !== 4) throw invalid
    keys.push(data.getUint32(pos + 4))
    pos += 8
  }
  if (data.getUint32(pos) !== count) throw invalid
  pos += 4
  const pointers = keys.map((_, i) => ({
    offset: offsetAt(data, pos + i * 12),
    length: data.getUint32(pos + i * 12 + 8),
  }))
  pos += count * 12
  const children = Array.from({ length: 17 }, (_, i) => offsetAt(data, pos + i * 8))
  return { keys, pointers, children }
}

export function createIndexReader(signal: AbortSignal, onFallback?: () => void) {
  const request = createHitomiFetch(onFallback)
  const nodes = new Map<number, Promise<ReturnType<typeof readNode>>>()
  let version: Promise<string> | undefined

  async function read(path: string, offset = 0, length = 0) {
    signal.throwIfAborted()
    const end = offset + length - 1
    if (!Number.isSafeInteger(end)) throw new Error('索引读取范围无效')
    const range = length ? `bytes=${offset}-${end}` : undefined
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
    const res = await request(base + path, timeout, range)
    // 索引文件可能有数 GB。服务端忽略 Range 时必须先停止响应，不能读取整个文件。
    if (res.status !== (length ? 206 : 200)) {
      await res.body?.cancel()
      if (res.status === 404 && path.endsWith('.nozomi')) return new DataView(new ArrayBuffer(0))
      throw new Error(`读取搜索索引失败（HTTP ${res.status}）`)
    }
    if (length) {
      const match = /^bytes (\d+)-(\d+)\//i.exec(res.headers.get('Content-Range') ?? '')
      if (
        !match ||
        Number(match[1]) !== offset ||
        Number(match[2]) < offset ||
        Number(match[2]) > end
      ) {
        await res.body?.cancel()
        throw new Error('索引响应范围错误')
      }
      const buffer = await res.arrayBuffer()
      if (buffer.byteLength !== Number(match[2]) - offset + 1) throw new Error('索引片段长度错误')
      return new DataView(buffer)
    }
    return new DataView(await res.arrayBuffer())
  }

  async function getVersion() {
    const data = await read('galleriesindex/version?_=' + Date.now())
    const value = new TextDecoder().decode(data).trim()
    if (!/^[\w.-]+$/.test(value)) throw new Error('无效的搜索索引版本')
    return value
  }

  return async (term: string) => {
    const path = nozomiPath(term)
    if (path) return readIds(await read(path))

    // 同一次搜索的关键词共享版本和已经请求的节点（包括正在下载的节点）。
    version ??= getVersion()
    const prefix = 'galleriesindex/galleries.' + (await version)
    const hash = sha256(new TextEncoder().encode(term))
    const key = new DataView(hash.buffer, hash.byteOffset).getUint32(0)
    const visited = new Set<number>()
    let address = 0
    while (!visited.has(address)) {
      signal.throwIfAborted()
      visited.add(address)
      let pending = nodes.get(address)
      if (!pending) {
        pending = read(prefix + '.index', address, nodeSize).then(readNode)
        nodes.set(address, pending)
      }
      const { keys, pointers, children } = await pending
      let i = 0
      while (i < keys.length && keys[i]! < key) i++
      if (keys[i] === key) {
        const { offset, length } = pointers[i]!
        if (length < 4 || length % 4) throw new Error('索引数据长度错误')
        const data = await read(prefix + '.data', offset, length)
        if (data.byteLength !== length) throw new Error('索引数据不完整')
        return readIds(data, true)
      }
      address = children[i]!
      if (address === 0) return new Uint32Array()
    }
    throw new Error('索引节点出现循环引用')
  }
}
