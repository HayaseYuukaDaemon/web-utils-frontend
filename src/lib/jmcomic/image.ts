import { md5Hex } from './crypto.ts'
import { orderedDomains, withDomains } from './request.ts'
import type { Album, CatalogEntry, Chapter, ImageOptions, Page } from './types.ts'

const imageDomains = [
  'cdn-msp.jmapiproxy1.cc',
  'cdn-msp.jmapiproxy2.cc',
  'cdn-msp2.jmapiproxy2.cc',
  'cdn-msp3.jmapiproxy2.cc',
  'cdn-msp.jmapinodeudzn.net',
  'cdn-msp3.jmapinodeudzn.net',
] as const

/** filename 为去掉最后一个扩展名的文件名。 */
function segmentationNum(scrambleId: number, aid: number, filename: string): number {
  if (aid < scrambleId) return 0
  if (aid < 268850) return 10
  const x = aid >= 421926 ? 8 : 10
  const digest = md5Hex(String(aid) + filename)
  // Go 取最后一个十六进制字符的 ASCII 码。
  return (digest.charCodeAt(digest.length - 1) % x) * 2 + 2
}

export function resolvePage(chapter: Chapter, name: string, index: number): Page {
  const ext = /\.[^.]*$/.exec(name)?.[0] ?? ''
  const format = ext.toLowerCase()
  return {
    chapterId: chapter.id,
    addTime: chapter.addTime,
    index,
    name,
    hash: md5Hex(`${chapter.id}\0${chapter.addTime}\0${name}`),
    contentType: format === '.webp' ? 'image/webp' : format === '.png' ? 'image/png' : 'image/jpeg',
    segments: segmentationNum(
      chapter.scrambleId,
      Number(chapter.id),
      name.slice(0, name.length - ext.length),
    ),
    getBlob,
    draw,
    render,
  }
}

function pagePath(page: Page): string {
  const path = `/media/photos/${page.chapterId}/${encodeURIComponent(page.name)}`
  return page.addTime ? `${path}?${new URLSearchParams({ v: page.addTime })}` : path
}

function loadFromCDN<T>(
  path: string,
  options: ImageOptions,
  load: (url: URL, signal: AbortSignal, options: ImageOptions) => Promise<T>,
): Promise<T> {
  return withDomains('image', options.imageDomains ?? imageDomains, options, (domain, signal) =>
    load(new URL(path, `https://${domain}`), signal, options),
  )
}

function coverPath(id: string): string {
  return `/media/albums/${id}_3x4.jpg`
}

export function getCover(this: Album, signal?: AbortSignal): Promise<HTMLImageElement> {
  return loadFromCDN(coverPath(this.id), { signal }, loadImage)
}

export function getCoverUrls(this: CatalogEntry): string[] {
  const path = coverPath(this.chapterId)
  return orderedDomains('image', imageDomains).map((domain) => `https://${domain}${path}`)
}

function getBlob(this: Page, signal?: AbortSignal): Promise<Blob> {
  return loadFromCDN(pagePath(this), { signal }, async (url, requestSignal) => {
    const response = await fetch(url, {
      signal: requestSignal,
      credentials: 'omit',
    })
    if (!response.ok) throw new Error(`图片加载失败 HTTP ${response.status}`)
    const blob = await response.blob()
    if (!blob.size) throw new Error('图片内容为空')
    return blob
  })
}

/** 直接在目标画布上绘制各条带，不需要读取跨域图片的像素。 */
function draw(
  this: Page,
  source: HTMLImageElement | HTMLCanvasElement | ImageBitmap,
  canvas: HTMLCanvasElement,
): HTMLCanvasElement {
  const { segments } = this
  if (source === canvas) throw new Error('源图片和目标画布不能相同')
  const width = 'naturalWidth' in source ? source.naturalWidth : source.width
  const height = 'naturalHeight' in source ? source.naturalHeight : source.height
  if (!width || !height) throw new Error('图片尺寸无效')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 Canvas 2D 上下文')
  if (segments <= 1 || segments > height) {
    ctx.drawImage(source, 0, 0)
    return canvas
  }

  const piece = Math.floor(height / segments)
  const remainder = height % segments
  let destY = 0
  for (let i = 0; i < segments; i++) {
    const rows = i === 0 ? piece + remainder : piece
    const sourceY = height - destY - rows
    ctx.drawImage(source, 0, sourceY, width, rows, 0, destY, width, rows)
    destY += rows
  }
  return canvas
}

function loadImage(
  url: URL,
  signal: AbortSignal,
  options: ImageOptions,
): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const image = new Image()
    if (options.crossOrigin) image.crossOrigin = options.crossOrigin
    function cleanup() {
      signal.removeEventListener('abort', abort)
      image.onload = image.onerror = null
    }
    function abort() {
      cleanup()
      image.removeAttribute('src')
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    image.onload = () => {
      cleanup()
      resolve(image)
    }
    image.onerror = () => {
      cleanup()
      reject(new TypeError(`图片加载失败 ${url.pathname}`))
    }
    image.src = url.href
  })
}

async function render(
  this: Page,
  canvas?: HTMLCanvasElement,
  options: ImageOptions = {},
): Promise<HTMLCanvasElement> {
  const image = await loadFromCDN(pagePath(this), options, loadImage)
  options.signal?.throwIfAborted()
  return this.draw(image, canvas ?? document.createElement('canvas'))
}
