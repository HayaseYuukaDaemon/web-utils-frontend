import { APP_VERSION, IMAGE_SECRET, SCRAMBLE_SECRET, TOKEN_SECRET } from './constants.ts'
import { decryptPayload, md5Hex } from './crypto.ts'
import { getCover, getCoverUrls, resolvePage } from './image.ts'
import { documentId, parseAlbum, parseChapter, parseScrambleId, record } from './parser.ts'
import { withDomains } from './request.ts'
import type { Album, ApiOptions, CatalogEntry, Chapter } from './types.ts'

const apiDomains = [
  'www.cdnhjk.net',
  'www.cdngwc.cc',
  'www.cdngwc.net',
  'www.cdngwc.club',
  'www.cdnutc.me',
]
const templateProxy = 'https://reverse.speedtest.hayaseyuuka.date/'

function request<T>(
  path: '/album' | '/chapter' | '/chapter_view_template',
  id: string,
  options: ApiOptions,
  parse: (response: Response, timestamp: string) => Promise<T>,
): Promise<T> {
  const template = path === '/chapter_view_template'
  const secret = template
    ? (options.scrambleSecret ?? SCRAMBLE_SECRET)
    : (options.tokenSecret ?? TOKEN_SECRET)
  if (
    !secret ||
    (!template && options.imageSecret === '') ||
    (path === '/chapter' && options.scrambleSecret === '')
  ) {
    throw new Error('JMComic API 参数不完整，请检查 ApiOptions')
  }
  let fallbackNotified = false
  return withDomains('api', options.apiDomains ?? apiDomains, options, async (domain, signal) => {
    const timestamp = String(Math.floor(Date.now() / 1000))
    const url = new URL(path, `https://${domain}`)
    url.searchParams.set('id', id)
    if (template) {
      url.searchParams.set('mode', 'vertical')
      url.searchParams.set('page', '0')
      url.searchParams.set('app_img_shunt', '1')
      url.searchParams.set('express', 'off')
      url.searchParams.set('v', timestamp)
    }

    const headers = {
      token: md5Hex(timestamp + secret),
      tokenparam: `${timestamp},${options.appVersion ?? APP_VERSION}`,
    }
    let response: Response
    try {
      response = await fetch(url, { signal, credentials: 'omit', headers })
    } catch (cause) {
      signal.throwIfAborted()
      // 浏览器用 TypeError 同时表示 CORS 拦截和网络故障。仅模板直连失败时尝试反代。
      if (!template || !(cause instanceof TypeError)) throw cause
      if (!fallbackNotified) {
        fallbackNotified = true
        options.onFallback?.(path)
      }
      response = await fetch(templateProxy, {
        method: 'POST',
        signal,
        credentials: 'omit',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.href, headers }),
      })
      if (!response.ok) throw new Error(`${path} 反代 HTTP ${response.status}`, { cause })
    }
    if (!response.ok) throw new Error(`${path} HTTP ${response.status}`)
    return parse(response, timestamp)
  })
}

async function readData(response: Response, timestamp: string, options: ApiOptions) {
  const { code, errorMsg, data } = record(await response.json())
  if (code !== 200) throw new Error(`JMComic API ${code}: ${errorMsg ?? '请求失败'}`)
  return typeof data === 'string'
    ? decryptPayload(data, timestamp, options.imageSecret ?? IMAGE_SECRET)
    : data
}

export async function getAlbum(id: string | number, options: ApiOptions = {}): Promise<Album> {
  const albumId = documentId(id)
  const album = await request('/album', albumId, options, async (response, timestamp) =>
    parseAlbum(await readData(response, timestamp, options), albumId),
  )

  function loadChapter(this: CatalogEntry, overrides?: ApiOptions) {
    return getChapter(this.chapterId, { ...options, ...overrides })
  }

  return {
    ...album,
    getCover,
    catalog: album.catalog.map((entry) => ({ ...entry, getCoverUrls, getChapter: loadChapter })),
    getCatalog(this: Album) {
      if (this.catalog.length) return this.catalog
      return [
        { chapterId: this.id, index: '1', title: this.name, getCoverUrls, getChapter: loadChapter },
      ]
    },
  }
}

function getScrambleId(id: string, options: ApiOptions): Promise<number> {
  return request('/chapter_view_template', id, options, async (response) =>
    parseScrambleId(await response.text()),
  )
}

export async function getChapter(id: string | number, options: ApiOptions = {}): Promise<Chapter> {
  const chapterId = documentId(id)
  const chapter = await request('/chapter', chapterId, options, async (response, timestamp) =>
    parseChapter(await readData(response, timestamp, options), chapterId),
  )
  return {
    ...chapter,
    scrambleId: await getScrambleId(chapter.id, options),
    getPages(this: Chapter) {
      return this.images.map((name, index) => resolvePage(this, name, index))
    },
  }
}
