import type { CatalogEntry, Chapter } from './types.ts'

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('JMComic 返回的数据不是对象')
  }
  return value as Record<string, unknown>
}

function text(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  throw new Error('JMComic 字段应为字符串或数字')
}

function list(value: unknown): unknown[] {
  if (value == null) return []
  if (!Array.isArray(value)) throw new Error('JMComic 列表格式错误')
  return value
}

export function documentId(value: unknown): string {
  const id = text(value)
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id))) {
    throw new Error('JMComic ID 无效')
  }
  return id
}

function parseCatalogEntry(value: unknown): Omit<CatalogEntry, 'getChapter' | 'getCoverUrls'> {
  const raw = record(value)
  return { chapterId: documentId(raw.id), index: text(raw.sort), title: text(raw.name) }
}

function imageName(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value ||
    value === '.' ||
    value === '..' ||
    /[/\\]/.test(value)
  ) {
    throw new Error('JMComic 图片文件名无效')
  }
  return value
}

export function parseAlbum(value: unknown, fallbackId?: string | number) {
  const raw = record(value)
  return {
    id: documentId(text(raw.id) || fallbackId),
    name: text(raw.name),
    authors: list(raw.author).map(text),
    tags: list(raw.tags).map(text),
    catalog: list(raw.series).map(parseCatalogEntry),
    raw,
  }
}

export function parseChapter(
  value: unknown,
  fallbackId?: string | number,
): Omit<Chapter, 'scrambleId' | 'getPages'> {
  const raw = record(value)
  return {
    id: documentId(text(raw.id) || fallbackId),
    name: text(raw.name),
    seriesId: text(raw.series_id),
    addTime: text(raw.addtime),
    images: list(raw.images).map(imageName),
    raw,
  }
}

export function parseScrambleId(template: string): number {
  const match = /var\s+scramble_id\s*=\s*(\d+)/.exec(template)
  const id = Number(match?.[1])
  if (!Number.isSafeInteger(id)) throw new Error('JMComic 章节模板缺少有效的 scramble_id')
  return id
}
