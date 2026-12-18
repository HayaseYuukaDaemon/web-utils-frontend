import type { ComicTag } from '../types.ts'

export interface GalleryInfo {
  id: number
  title: string
  artists: string[]
  tags: ComicTag[]
  description?: string
  hashes: string[]
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

function names(items: unknown, field: string) {
  return Array.isArray(items) ? items.map((item) => text(item?.[field])).filter(Boolean) : []
}

function parseGallery(raw: string, id: number): GalleryInfo {
  // galleries/{id}.js 是一次变量赋值，只读取 JSON，保留 files 原有顺序。
  const match = /^\s*(?:(?:var|let|const)\s+)?galleryinfo\s*=\s*(\{[\s\S]*\})\s*;?\s*$/.exec(raw)
  if (!match?.[1]) throw new Error('无法识别 Hitomi 画廊数据')
  let gallery: Record<string, unknown>
  try {
    gallery = JSON.parse(match[1])
  } catch {
    throw new Error('Hitomi 画廊数据解析失败')
  }
  if (gallery.id !== id && gallery.id !== String(id)) throw new Error('Hitomi 画廊 ID 不匹配')
  if (!Array.isArray(gallery.files) || !gallery.files.length) throw new Error('画廊中没有图片')
  const hashes = gallery.files.map((file, i) => {
    if (typeof file?.hash !== 'string' || !/^[0-9a-f]{64}$/.test(file.hash)) {
      throw new Error(`第 ${i + 1} 页图片信息无效`)
    }
    return file.hash
  })

  const tags: ComicTag[] = []
  function add(group: string, values: string[]) {
    for (const content of values) if (content) tags.push({ group, content })
  }
  add('类型', [text(gallery.type)])
  add('语言', [text(gallery.language_localname) || text(gallery.language)])
  add('社团', names(gallery.groups, 'group'))
  add('原作', names(gallery.parodys, 'parody'))
  add('角色', names(gallery.characters, 'character'))
  if (Array.isArray(gallery.tags)) {
    for (const item of gallery.tags) {
      const content = text(item?.tag)
      if (!content) continue
      // 上游的分组标志既有数字，也有字符串。
      const group = Number(item.male) > 0 ? 'male' : Number(item.female) > 0 ? 'female' : undefined
      tags.push({ group, content })
    }
  }
  return {
    id,
    title: text(gallery.title) || text(gallery.japanese_title),
    artists: names(gallery.artists, 'artist'),
    tags,
    description: text(gallery.description) || undefined,
    hashes,
  }
}

export async function getGalleryInfo(value: string, signal: AbortSignal): Promise<GalleryInfo> {
  const id = Number(value)
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id <= 0) {
    throw new Error('请输入有效的 Hitomi 画廊 ID')
  }
  signal.throwIfAborted()
  const response = await fetch(`https://ltn.gold-usergeneratedcontent.net/galleries/${id}.js`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
  })
  if (!response.ok) throw new Error(`读取画廊失败（HTTP ${response.status}）`)
  return parseGallery(await response.text(), id)
}
