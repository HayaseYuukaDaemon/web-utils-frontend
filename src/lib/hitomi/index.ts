import { getGalleryInfo, type GalleryInfo } from './metadata.ts'
import { resolveImages } from './routing.ts'

export { getGalleryInfo, type GalleryInfo }

const proxy = 'https://reverse.speedtest.hayaseyuuka.date/'

export interface Gallery {
  id: number
  pageCount: number
  loadPage(index: number, signal: AbortSignal): Promise<Blob>
}

function createImageLoader(onFallback?: () => void) {
  let useProxy = false

  async function fetchImage(url: string, pageSignal: AbortSignal) {
    if (!useProxy) {
      try {
        return await fetch(url, { signal: pageSignal, credentials: 'omit' })
      } catch (cause) {
        pageSignal.throwIfAborted()
        // 浏览器将 CORS 拦截和部分网络错误都报告为 TypeError。只在当前画廊内回退。
        if (!(cause instanceof TypeError)) throw cause
        if (!useProxy) {
          useProxy = true
          onFallback?.()
        }
      }
    }
    return fetch(proxy, {
      method: 'POST',
      signal: pageSignal,
      credentials: 'omit',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, headers: { Referer: 'https://hitomi.la/' } }),
    })
  }

  return async (url: string, signal: AbortSignal) => {
    signal.throwIfAborted()
    const image = await fetchImage(url, signal)
    if (!image.ok) throw new Error(`图片加载失败（HTTP ${image.status}）`)
    return image.blob()
  }
}

// AVIF 缩略图按 hash 末三位分目录，与正文 WebP 的 gg.js 路由无关。
export function createThumbnailLoader(info: GalleryInfo, onFallback?: () => void) {
  const load = createImageLoader(onFallback)
  return async (index: number, size: 'big' | 'small', signal: AbortSignal) => {
    const hash = info.hashes[index]
    if (!hash) throw new Error('无效的页码')
    const path = `avif${size}tn/${hash.slice(-1)}/${hash.slice(-3, -1)}/${hash}.avif`
    return load(
      `https://tn.gold-usergeneratedcontent.net/${path}`,
      AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    )
  }
}

export async function getGallery(
  value: string | GalleryInfo,
  signal: AbortSignal,
  onFallback?: () => void,
): Promise<Gallery> {
  const request = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
  const info = typeof value === 'string' ? await getGalleryInfo(value, request) : value
  const urls = await resolveImages(info.hashes, request)
  const load = createImageLoader(onFallback)
  return {
    id: info.id,
    pageCount: urls.length,
    async loadPage(index, pageSignal) {
      const url = urls[index]
      if (!url) throw new Error('无效的页码')
      return load(url, pageSignal)
    },
  }
}
