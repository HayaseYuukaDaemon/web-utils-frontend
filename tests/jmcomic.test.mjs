import assert from 'node:assert/strict'
import { createCipheriv, createHash } from 'node:crypto'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { IMAGE_SECRET, SCRAMBLE_SECRET, TOKEN_SECRET } from '../src/lib/jmcomic/constants.ts'
import * as jmcomic from '../src/lib/jmcomic/index.ts'
import { mockReverseProxy } from './reverse-proxy.mjs'

const { getAlbum, getChapter } = jmcomic
const options = {
  apiDomains: ['one.test', 'two.test'],
  tokenSecret: 'test-token',
  imageSecret: 'test-payload',
  scrambleSecret: 'test-template',
}

function md5(text) {
  return createHash('md5').update(text).digest('hex')
}

function encryptedResponse(timestamp, secret, payload) {
  const key = Buffer.from(md5(timestamp + secret))
  const cipher = createCipheriv('aes-256-ecb', key, null)
  const data = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()]).toString(
    'base64',
  )
  return Response.json({ code: 200, data })
}

test('库入口只导出作品和章节两个函数', () => {
  assert.deepEqual(Object.keys(jmcomic), ['getAlbum', 'getChapter'])
})

test('只传 ID 时，作品、章节和模板请求都使用内置协议参数', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, { headers }) => {
    const [timestamp, version] = headers.tokenparam.split(',')
    assert.equal(version, '2.0.26')
    if (url.pathname === '/chapter_view_template') {
      assert.equal(headers.token, md5(timestamp + SCRAMBLE_SECRET))
      return new Response('var scramble_id = 99;')
    }
    assert.equal(headers.token, md5(timestamp + TOKEN_SECRET))
    return encryptedResponse(timestamp, IMAGE_SECRET, { name: '示例', images: ['01.webp'] })
  })
  assert.equal((await getAlbum(42)).name, '示例')
  const chapter = await getChapter(67)
  assert.deepEqual(chapter.images, ['01.webp'])
  assert.equal(chapter.scrambleId, 99)
})

test('部分覆盖配置时，章节和模板请求沿用其余默认值', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, { headers }) => {
    const [timestamp, version] = headers.tokenparam.split(',')
    assert.equal(version, 'test-version')
    if (url.pathname === '/chapter_view_template') {
      assert.equal(headers.token, md5(timestamp + SCRAMBLE_SECRET))
      return new Response('var scramble_id = 123;')
    }
    assert.equal(headers.token, md5(timestamp + options.tokenSecret))
    return encryptedResponse(timestamp, IMAGE_SECRET, { images: [] })
  })
  const chapter = await getChapter(67, {
    appVersion: 'test-version',
    tokenSecret: options.tokenSecret,
  })
  assert.equal(chapter.scrambleId, 123)
  assert.deepEqual(chapter.getPages(), [])
})

test('单章目录补出作品自身，章节请求沿用作品配置并支持覆盖', async (t) => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, { headers }) => {
    requests.push([
      url.hostname,
      url.pathname,
      url.searchParams.get('id'),
      headers.tokenparam.split(',')[1],
    ])
    if (url.pathname === '/album')
      return Response.json({ code: 200, data: { id: 42, name: '单章' } })
    if (url.pathname === '/chapter')
      return Response.json({ code: 200, data: { images: ['01.webp'] } })
    return new Response('var scramble_id = 99;')
  })
  const controller = new AbortController()
  const single = await getAlbum(42, { ...options, appVersion: 'album', signal: controller.signal })
  const [entry] = single.getCatalog()
  assert.partialDeepStrictEqual(entry, { chapterId: '42', index: '1', title: '单章' })
  assert.equal(new URL(entry.getCoverUrls()[0]).pathname, '/media/albums/42_3x4.jpg')
  assert.deepEqual(single.catalog, [])
  assert.equal((await entry.getChapter()).id, '42')
  controller.abort()
  await assert.rejects(entry.getChapter(), { name: 'AbortError' })
  const chapter = await entry.getChapter({
    appVersion: 'chapter',
    signal: new AbortController().signal,
  })
  assert.equal(chapter.getPages()[0].name, '01.webp')
  assert.deepEqual(requests, [
    ['one.test', '/album', '42', 'album'],
    ['one.test', '/chapter', '42', 'album'],
    ['one.test', '/chapter_view_template', '42', 'album'],
    ['one.test', '/chapter', '42', 'chapter'],
    ['one.test', '/chapter_view_template', '42', 'chapter'],
  ])
})

test('多章目录保留原始顺序和未映射字段，按条目 ID 加载章节', async (t) => {
  const raw = {
    author: ['A'],
    tags: ['T'],
    series: [
      { id: '24', sort: 2, name: '下' },
      { id: 23, sort: '1', name: '上' },
    ],
    extra: true,
  }
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.pathname === '/album') return Response.json({ code: 200, data: raw })
    assert.equal(url.searchParams.get('id'), '23')
    if (url.pathname === '/chapter') return Response.json({ code: 200, data: { images: [] } })
    return new Response('var scramble_id = 99;')
  })
  const album = await getAlbum(22, options)
  assert.equal(album.id, '22')
  assert.deepEqual(album.authors, ['A'])
  assert.deepEqual(album.tags, ['T'])
  const catalog = album.getCatalog()
  assert.deepEqual(catalog, album.catalog)
  assert.deepEqual(
    catalog.map(({ chapterId, index, title }) => ({ chapterId, index, title })),
    [
      { chapterId: '24', index: '2', title: '下' },
      { chapterId: '23', index: '1', title: '上' },
    ],
  )
  assert.equal(album.raw.series[1].id, 23)
  assert.equal(album.raw.extra, true)
  assert.equal((await catalog[1].getChapter()).id, '23')
})

test('作品请求遇到损坏的密文后切换域名，按当前请求时间戳读取加密响应', async (t) => {
  const apiDomains = ['broken.test', 'valid.test']
  const hosts = []
  t.mock.method(globalThis, 'fetch', async (url, { headers }) => {
    hosts.push(url.hostname)
    assert.equal(url.pathname + url.search, '/album?id=42')
    const [timestamp, version] = headers.tokenparam.split(',')
    assert.equal(version, '2.0.26')
    assert.equal(headers.token, md5(timestamp + options.tokenSecret))
    if (url.hostname === apiDomains[0]) return Response.json({ code: 200, data: 'AAAA' })
    return encryptedResponse(timestamp, options.imageSecret, { name: '作品' })
  })
  const album = await getAlbum(42, { ...options, apiDomains })
  assert.equal(album.id, '42')
  assert.equal(album.name, '作品')
  assert.deepEqual(hosts, apiDomains)
})

test('使用实际章节 ID 获取模板，缺少 scramble_id 时只重试模板', async (t) => {
  const apiDomains = ['missing-template.test', 'valid-template.test']
  const paths = []
  const raw = { id: 67, series_id: 42, addtime: 123, images: ['01.webp'], extra: 'ok' }
  t.mock.method(globalThis, 'fetch', async (url, { headers }) => {
    paths.push(url.pathname)
    if (url.pathname === '/chapter') return Response.json({ code: 200, data: raw })
    assert.equal(url.searchParams.get('id'), '67')
    assert.equal(headers.token, md5(url.searchParams.get('v') + options.scrambleSecret))
    return new Response(url.hostname === apiDomains[0] ? '' : 'var  scramble_id = 99;')
  })
  const chapter = await getChapter('66', { ...options, apiDomains })
  assert.deepEqual(paths, ['/chapter', '/chapter_view_template', '/chapter_view_template'])
  assert.equal(chapter.id, '67')
  assert.equal(chapter.seriesId, '42')
  assert.equal(chapter.addTime, '123')
  assert.equal(chapter.scrambleId, 99)
  assert.deepEqual(chapter.raw, raw)
})

test('未配置反代时，章节模板只尝试直连且不通知回退', async (t) => {
  mockReverseProxy(t, '')
  const onFallback = t.mock.fn()
  const failure = new TypeError('Failed to fetch')
  const fetch = t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.pathname === '/chapter') return Response.json({ code: 200, data: {} })
    throw failure
  })
  await assert.rejects(getChapter(42, { ...options, onFallback }), (error) => {
    assert.ok(error instanceof AggregateError)
    assert.ok(error.errors.every(({ cause }) => cause === failure))
    return true
  })
  assert.deepEqual(
    fetch.mock.calls.map(({ arguments: [url] }) => url.pathname),
    ['/chapter', '/chapter_view_template', '/chapter_view_template'],
  )
  assert.equal(onFallback.mock.callCount(), 0)
})

test('模板直连被拦截后，Worker 复用完整 URL、上游请求头和取消信号', async (t) => {
  const address = mockReverseProxy(t)
  const fetch = t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.pathname === '/chapter') return Response.json({ code: 200, data: { id: 67 } })
    if (url.pathname === '/chapter_view_template') throw new TypeError('Failed to fetch')
    return new Response('var scramble_id = 123;')
  })
  const chapter = await getChapter(66, { ...options, appVersion: 'test-version' })
  assert.equal(chapter.scrambleId, 123)
  assert.equal(fetch.mock.callCount(), 3)
  const [url, direct] = fetch.mock.calls[1].arguments
  const [worker, proxy] = fetch.mock.calls[2].arguments
  assert.equal(url.searchParams.get('id'), '67')
  assert.equal(String(worker), address)
  assert.equal(proxy.method, 'POST')
  assert.equal(proxy.credentials, 'omit')
  assert.equal(proxy.redirect, 'error')
  assert.equal(proxy.signal, direct.signal)
  assert.deepEqual(proxy.headers, { 'Content-Type': 'application/json' })
  assert.deepEqual(JSON.parse(proxy.body), { url: url.href, headers: direct.headers })
})

test('onFallback 在第一次反代前通知，多域名重试去重，下一章独立通知', async (t) => {
  mockReverseProxy(t)
  const events = []
  const api = {
    ...options,
    apiDomains: ['first-fallback.test', 'second-fallback.test'],
    onFallback: (endpoint) => events.push(endpoint),
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (init.method === 'POST') {
      events.push('proxy')
      const target = new URL(JSON.parse(init.body).url)
      if (target.hostname === api.apiDomains[0]) return new Response(null, { status: 502 })
      return new Response('var scramble_id = 98;')
    }
    if (url.pathname === '/chapter_view_template') throw new TypeError('Failed to fetch')
    return Response.json({ code: 200, data: {} })
  })

  const album = await getAlbum(42, api)
  await album.getCatalog()[0].getChapter()
  assert.deepEqual(events, ['/chapter_view_template', 'proxy', 'proxy'])
  events.length = 0
  await getChapter(43, api)
  assert.deepEqual(events, ['/chapter_view_template', 'proxy'])
})

test('模板反代失败后直连下一域名，后续 API 请求优先使用成功域名', async (t) => {
  mockReverseProxy(t)
  const api = { ...options, apiDomains: ['blocked.test', 'direct.test'] }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (init.method === 'POST') {
      calls.push('proxy')
      return new Response('Domain not allowed', { status: 403 })
    }
    calls.push(url.hostname + url.pathname)
    if (url.pathname !== '/chapter_view_template') return Response.json({ code: 200, data: {} })
    if (url.hostname === 'blocked.test') throw new TypeError('NetworkError')
    return new Response('var scramble_id = 98;')
  })
  assert.equal((await getChapter(42, api)).scrambleId, 98)
  await getAlbum(42, api)
  assert.deepEqual(calls, [
    'blocked.test/chapter',
    'blocked.test/chapter_view_template',
    'proxy',
    'direct.test/chapter_view_template',
    'direct.test/album',
  ])
})

test('模板直连收到 HTTP 错误或读取响应体失败时不反代', async (t) => {
  mockReverseProxy(t)
  const onFallback = t.mock.fn()
  const fetch = t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.pathname === '/chapter') return Response.json({ code: 200, data: {} })
    if (url.hostname === 'one.test') return new Response(null, { status: 503 })
    return {
      ok: true,
      text: async () => {
        throw new TypeError('response interrupted')
      },
    }
  })
  await assert.rejects(getChapter(42, { ...options, onFallback }), AggregateError)
  assert.equal(fetch.mock.callCount(), 3)
  assert.equal(onFallback.mock.callCount(), 0)
})

test('模板直连取消时即使 fetch 抛出 TypeError 也不会请求 Worker', async (t) => {
  mockReverseProxy(t)
  const controller = new AbortController()
  const onFallback = t.mock.fn()
  const fetch = t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.pathname === '/chapter') return Response.json({ code: 200, data: {} })
    controller.abort()
    throw new TypeError('Failed to fetch')
  })
  await assert.rejects(getChapter(42, { ...options, signal: controller.signal, onFallback }), {
    name: 'AbortError',
  })
  assert.equal(fetch.mock.callCount(), 2)
  assert.equal(onFallback.mock.callCount(), 0)
})

test('所有域名失败时保留各域名的 HTTP 或业务错误', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) =>
    url.hostname === 'one.test'
      ? new Response(null, { status: 503 })
      : Response.json({ code: 404, errorMsg: 'not found' }),
  )
  await assert.rejects(getAlbum(42, options), (error) => {
    assert.ok(error instanceof AggregateError)
    assert.match(error.errors[0].message, /one.test.*503/)
    assert.match(error.errors[1].message, /two.test.*404.*not found/)
    assert.doesNotMatch(error.message, /Header Editor/)
    return true
  })
})

test('单个 API 域名超时后改用备用域名，下一次请求跳过超时域名', async (t) => {
  const api = { ...options, apiDomains: ['slow.test', 'fast.test'], timeoutMs: 20 }
  const fetch = t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (url.hostname === 'slow.test') await delay(1000, undefined, { signal })
    return Response.json({ code: 200, data: { name: url.hostname } })
  })
  assert.equal((await getAlbum(42, api)).name, 'fast.test')
  assert.equal((await getAlbum(43, api)).name, 'fast.test')
  assert.deepEqual(
    fetch.mock.calls.map(({ arguments: [url] }) => url.hostname),
    ['slow.test', 'fast.test', 'fast.test'],
  )
})

test('作品、章节和模板共享 API 偏好，图片请求和失败请求不覆盖它', async (t) => {
  const api = { ...options, apiDomains: Object.freeze(['primary.test', 'backup.test']) }
  const requests = []
  let available = 'backup.test'
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.pathname.startsWith('/media/photos/')) return new Response(new Uint8Array([1]))
    requests.push(url.hostname + url.pathname)
    if (url.hostname !== available) return new Response(null, { status: 503 })
    if (url.pathname === '/chapter_view_template') return new Response('var scramble_id = 100;')
    return Response.json({ code: 200, data: { images: ['01.webp'] } })
  })
  const album = await getAlbum(42, api)
  const chapter = await album.getCatalog()[0].getChapter()
  await chapter.getPages()[0].getBlob()
  available = ''
  await assert.rejects(getAlbum(43, api), AggregateError)
  available = 'primary.test'
  await getChapter(44, api)
  await getAlbum(45, api)
  assert.deepEqual(requests, [
    'primary.test/album',
    'backup.test/album',
    'backup.test/chapter',
    'backup.test/chapter_view_template',
    'backup.test/album',
    'primary.test/album',
    'backup.test/chapter',
    'primary.test/chapter',
    'primary.test/chapter_view_template',
    'primary.test/album',
  ])
})

test('网络失败才提示检查 Header Editor，错误参数在请求前被拒绝', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('Failed to fetch')
  })
  await assert.rejects(getAlbum(42, { tokenSecret: '' }), /ApiOptions/)
  await assert.rejects(getAlbum(42, { imageSecret: '' }), /ApiOptions/)
  await assert.rejects(getChapter(42, { scrambleSecret: '' }), /ApiOptions/)
  await assert.rejects(getChapter('bad-id', options), /ID/)
  assert.equal(fetch.mock.callCount(), 0)
  await assert.rejects(getAlbum(42, options), /Header Editor/)
  await assert.rejects(getChapter(42, options), /Header Editor/)
  assert.equal(fetch.mock.callCount(), 4)
})

test('调用方取消后停止重试，已经取消的请求不访问网络', async (t) => {
  const controller = new AbortController()
  const api = { ...options, signal: controller.signal }
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    controller.abort()
    throw controller.signal.reason
  })
  await assert.rejects(getChapter(42, api), { name: 'AbortError' })
  await assert.rejects(getAlbum(42, api), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 1)
})

function mockChapterApi(t, images, fetchImage) {
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.pathname.startsWith('/media/photos/')) return fetchImage(url, init)
    if (url.pathname === '/chapter_view_template') return new Response('var scramble_id = 100;')
    assert.equal(url.pathname, '/chapter')
    return Response.json({ code: 200, data: { addtime: 123, images } })
  })
}

test('拒绝无效的图片文件名', async (t) => {
  mockChapterApi(t, [null])
  await assert.rejects(getChapter(42, options), /文件名/)
})

test('分段数与 Go 版的阈值、文件名和摘要字符取值一致', async (t) => {
  mockChapterApi(t, ['00001.webp'])
  for (const [id, expected] of [
    [99, 0],
    [100, 10],
    [268849, 10],
    [268850, 6],
    [421925, 18],
    [421926, 14],
  ]) {
    const chapter = await getChapter(id, options)
    assert.equal(chapter.getPages()[0].segments, expected)
  }
})

test('chapter.getPages() 保留原始顺序、扩展名、缓存时间和 DMB 哈希', async (t) => {
  mockChapterApi(t, ['00001.WEBP', '02.png', '03.jpg'])
  const chapter = await getChapter(421926, options)
  const pages = chapter.getPages()
  assert.partialDeepStrictEqual(pages[0], {
    chapterId: '421926',
    addTime: '123',
    index: 0,
    name: '00001.WEBP',
    hash: md5(['421926', '123', '00001.WEBP'].join('\0')),
    contentType: 'image/webp',
    segments: 14,
  })
  assert.deepEqual(
    pages.map((page) => page.contentType),
    ['image/webp', 'image/png', 'image/jpeg'],
  )
})

test('page.getBlob() 返回原始图片，编码文件名并按需附加缓存时间', async (t) => {
  const urls = []
  const bytes = new Uint8Array([0, 1, 2, 255])
  mockChapterApi(t, ['01 #好.webp'], (url) => {
    urls.push(url.href)
    return new Response(bytes, { headers: { 'Content-Type': 'image/webp' } })
  })
  const chapter = await getChapter(42, options)
  const [page] = chapter.getPages()
  const blob = await page.getBlob()
  assert.ok(blob instanceof Blob)
  assert.equal(blob.type, 'image/webp')
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), bytes)
  chapter.addTime = ''
  const [noTime] = chapter.getPages()
  await noTime.getBlob()
  assert.deepEqual(urls, [
    'https://cdn-msp.jmapiproxy1.cc/media/photos/42/01%20%23%E5%A5%BD.webp?v=123',
    'https://cdn-msp.jmapiproxy1.cc/media/photos/42/01%20%23%E5%A5%BD.webp',
  ])
})

test('page.getBlob() 遇到网络、HTTP 或空响应错误时按顺序切换 CDN，成功后停止', async (t) => {
  const hosts = []
  mockChapterApi(t, ['01.webp'], (url) => {
    hosts.push(url.hostname)
    if (hosts.length === 1) throw new TypeError('Failed to fetch')
    if (hosts.length === 2) return new Response(null, { status: 503 })
    if (hosts.length === 3) return new Response(null)
    return new Response(new Uint8Array([42]))
  })
  const [page] = (await getChapter(42, options)).getPages()
  assert.equal((await page.getBlob()).size, 1)
  assert.deepEqual(hosts, [
    'cdn-msp.jmapiproxy1.cc',
    'cdn-msp.jmapiproxy2.cc',
    'cdn-msp2.jmapiproxy2.cc',
    'cdn-msp3.jmapiproxy2.cc',
  ])
})

test('后续页面和其他章节优先使用最近成功的 CDN，首选失效后更新偏好', async (t) => {
  const primary = 'cdn-msp.jmapiproxy1.cc'
  const backup = 'cdn-msp.jmapiproxy2.cc'
  const hosts = []
  let available = primary
  mockChapterApi(t, ['01.webp', '02.webp', '03.webp'], (url) => {
    hosts.push(url.hostname)
    if (url.hostname !== available) return new Response(null, { status: 503 })
    return new Response(new Uint8Array([42]))
  })
  const [first, second, third] = (await getChapter(42, options)).getPages()
  await first.getBlob()
  hosts.length = 0

  available = backup
  await second.getBlob()
  await third.getBlob()
  const [next] = (await getChapter(43, options)).getPages()
  await next.getBlob()
  assert.deepEqual(hosts, [primary, backup, backup, backup])

  available = primary
  hosts.length = 0
  await second.getBlob()
  await third.getBlob()
  assert.deepEqual(hosts, [backup, primary, primary])
})

test('page.getBlob(signal) 支持预先取消和下载中取消，取消后不再切换 CDN', async (t) => {
  const controller = new AbortController()
  let attempts = 0
  let requestSignal
  mockChapterApi(t, ['01.webp'], (_url, { signal }) => {
    attempts++
    requestSignal = signal
    controller.abort()
    signal.throwIfAborted()
  })
  const [page] = (await getChapter(42, options)).getPages()
  await assert.rejects(page.getBlob(AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(attempts, 0)
  await assert.rejects(page.getBlob(controller.signal), { name: 'AbortError' })
  assert.equal(requestSignal.aborted, true)
  assert.equal(attempts, 1)
})

test('page.draw() 将图片余行随底部第一块绘制，重排后无缺行或重叠', async (t) => {
  mockChapterApi(t, ['01.webp'])
  const [page] = (await getChapter(42, options)).getPages()
  function rows(height, segments) {
    const calls = []
    const ctx = { drawImage: (_image, ...args) => calls.push(args) }
    const target = { getContext: () => ctx }
    page.segments = segments
    assert.equal(page.draw({ width: 2, height }, target), target)
    assert.equal(target.width, 2)
    assert.equal(target.height, height)
    return calls
  }
  assert.deepEqual(rows(11, 3), [
    [0, 6, 2, 5, 0, 0, 2, 5],
    [0, 3, 2, 3, 0, 5, 2, 3],
    [0, 0, 2, 3, 0, 8, 2, 3],
  ])
  assert.deepEqual(rows(2, 2), [
    [0, 1, 2, 1, 0, 0, 2, 1],
    [0, 0, 2, 1, 0, 1, 2, 1],
  ])
  assert.deepEqual(rows(4, 0), [[0, 0]])
})

test('page.render() 重试备用 CDN，复用指定画布或创建新画布', async (t) => {
  mockChapterApi(t, ['01.webp'])
  const [page] = (await getChapter(100, options)).getPages()
  const urls = []
  const draws = []
  const canvas = () => ({ getContext: () => ({ drawImage: (...args) => draws.push(args) }) })
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas')
      return canvas()
    },
  }
  globalThis.Image = class {
    naturalWidth = 2
    naturalHeight = 20
    set src(url) {
      urls.push(url)
      queueMicrotask(() => (new URL(url).hostname === 'bad.test' ? this.onerror() : this.onload()))
    }
  }
  t.after(() => {
    delete globalThis.Image
    delete globalThis.document
  })
  const target = canvas()
  const imageDomains = Object.freeze(['bad.test', 'good.test'])
  assert.equal(await page.render(target, { imageDomains, crossOrigin: 'anonymous' }), target)
  assert.deepEqual(urls, [
    'https://bad.test/media/photos/100/01.webp?v=123',
    'https://good.test/media/photos/100/01.webp?v=123',
  ])
  assert.equal(draws.length, page.segments)
  assert.equal(draws[0][0].crossOrigin, 'anonymous')
  const created = await page.render(undefined, { imageDomains })
  assert.deepEqual(urls.slice(2), ['https://good.test/media/photos/100/01.webp?v=123'])
  assert.notEqual(created, target)
  assert.equal(created.width, 2)
  assert.equal(created.height, 20)
  assert.equal(draws.length, page.segments * 2)
  await page.render()
  assert.equal(new URL(urls[3]).hostname, 'cdn-msp.jmapiproxy1.cc')
  await assert.rejects(page.render(target, { signal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.equal(urls.length, 4)
})

test('album.getCover() 按返回的作品 ID 直接加载封面，与正文图片共享 CDN 偏好', async (t) => {
  const images = []
  globalThis.Image = class {
    set src(url) {
      images.push({ image: this, url: new URL(url) })
      queueMicrotask(() => (images.length === 1 ? this.onerror() : this.onload()))
    }
  }
  t.after(() => delete globalThis.Image)
  const fetch = t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.pathname === '/album') {
      return Response.json({ code: 200, data: { id: 43, series: [{ id: 42 }, { id: 43 }] } })
    }
    if (url.pathname === '/chapter')
      return Response.json({ code: 200, data: { images: ['1.jpg'] } })
    if (url.pathname === '/chapter_view_template') return new Response('var scramble_id = 100;')
    return new Response(new Uint8Array([42]))
  })
  const album = await getAlbum(42, options)
  assert.equal(images.length, 0)
  const cover = await album.getCover()
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(cover, images[1].image)
  assert.equal(cover.crossOrigin, undefined)
  assert.deepEqual(
    images.map(({ url }) => url.pathname),
    ['/media/albums/43_3x4.jpg', '/media/albums/43_3x4.jpg'],
  )
  assert.notEqual(images[0].url.hostname, images[1].url.hostname)
  const [page] = (await getChapter(43, options)).getPages()
  await page.getBlob()
  assert.equal(fetch.mock.calls.at(-1).arguments[0].hostname, images[1].url.hostname)
})

test('系列预览按目录生成各章封面地址，优先使用已成功的 CDN，不额外加载章节或图片', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ code: 200, data: { id: 43, series: [{ id: 42 }, { id: 43 }, { id: 47 }] } }),
  )
  const album = await getAlbum(43, options)
  const original = album.catalog[0].getCoverUrls()
  let attempts = 0
  globalThis.Image = class {
    set src(url) {
      this.url = new URL(url)
      queueMicrotask(() => (++attempts === 1 ? this.onerror() : this.onload()))
    }
  }
  t.after(() => delete globalThis.Image)
  const cover = await album.getCover()
  const previews = album.catalog.map((entry) => entry.getCoverUrls())
  assert.notEqual(new URL(original[0]).hostname, cover.url.hostname)
  assert.deepEqual(
    previews.map(([url]) => url),
    [
      `${cover.url.origin}/media/albums/42_3x4.jpg`,
      `${cover.url.origin}/media/albums/43_3x4.jpg`,
      `${cover.url.origin}/media/albums/47_3x4.jpg`,
    ],
  )
  assert.deepEqual(new Set(previews[0]), new Set(original))
  assert.equal(attempts, 2)
  assert.equal(fetch.mock.callCount(), 1)
})

test('album.getCover(signal) 取消时移除图片地址并停止切换 CDN', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ code: 200, data: {} }))
  const images = []
  globalThis.Image = class {
    constructor() {
      images.push(this)
    }
    removeAttribute(name) {
      delete this[name]
    }
  }
  t.after(() => delete globalThis.Image)
  const album = await getAlbum(42, options)
  await assert.rejects(album.getCover(AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(images.length, 0)
  const controller = new AbortController()
  const pending = album.getCover(controller.signal)
  assert.ok(images[0].src)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(images.length, 1)
  assert.equal(images[0].src, undefined)
  assert.equal(images[0].onload, null)
  assert.equal(images[0].onerror, null)
})
