import assert from 'node:assert/strict'
import test from 'node:test'
import { createThumbnailLoader, getGallery, getGalleryInfo } from '../src/lib/hitomi/index.ts'
import { resolveImages } from '../src/lib/hitomi/routing.ts'
import { mockReverseProxy } from './reverse-proxy.mjs'

const hashes = ['f'.repeat(64), '0'.repeat(64)]
const files = hashes.map((hash) => ({ hash }))
const metadata = `var galleryinfo = ${JSON.stringify({ id: '42', files })};`

// 用消息端口模拟沙箱响应，离线测试不执行外部脚本。
function mockFrame(t, respond) {
  const remove = t.mock.fn()
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'iframe')
      const frame = new EventTarget()
      frame.setAttribute = (name, value) => {
        assert.equal(name, 'sandbox')
        assert.equal(value, 'allow-scripts')
      }
      frame.contentWindow = { postMessage: (data, _, [port]) => respond(data, port) }
      frame.remove = remove
      return frame
    },
    body: { append: (frame) => frame.dispatchEvent(new Event('load')) },
  }
  t.after(() => delete globalThis.document)
  return remove
}

test('无效 ID 和已取消的请求不访问网络', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail())
  const controller = new AbortController()
  for (const id of ['', '0', '-2', '1e3', '42/1', '9007199254740992']) {
    await assert.rejects(getGallery(id, controller.signal), /画廊 ID/)
  }
  controller.abort()
  await assert.rejects(getGallery('42', controller.signal), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 0)
})

test('拒绝额外脚本、错误画廊、空页和无效 hash', async (t) => {
  let text
  t.mock.method(globalThis, 'fetch', async () => new Response(text))
  for (const [raw, pattern] of [
    [metadata + 'alert(1)', /无法识别/],
    ['galleryinfo = {bad}', /解析失败/],
    ['galleryinfo = {"id":43}', /ID 不匹配/],
    ['galleryinfo = {"id":42,"files":[]}', /没有图片/],
    ['galleryinfo = {"id":42,"files":[{"hash":"x"}]}', /第 1 页/],
  ]) {
    text = raw
    await assert.rejects(getGallery('42', new AbortController().signal), pattern)
  }
})

test('单独解析作品信息不请求 gg.js，进入阅览器时复用元数据', async (t) => {
  const raw = {
    id: 42,
    title: '示例',
    artists: [{ artist: '作者甲' }, { artist: '作者乙' }],
    parodys: [{ parody: '原作名' }],
    characters: [{ character: '角色名' }],
    tags: [
      { tag: 'A', male: '1' },
      { tag: 'B', female: 1 },
      { tag: 'C', male: '0' },
    ],
    files,
  }
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    return new Response(`var galleryinfo = ${JSON.stringify(raw)};`)
  })
  const signal = new AbortController().signal
  const info = await getGalleryInfo('42', signal)
  assert.equal(info.title, '示例')
  assert.deepEqual(info.artists, ['作者甲', '作者乙'])
  assert.deepEqual(info.tags, [
    { group: '原作', content: '原作名' },
    { group: '角色', content: '角色名' },
    { group: 'male', content: 'A' },
    { group: 'female', content: 'B' },
    { group: undefined, content: 'C' },
  ])
  assert.deepEqual(info.hashes, hashes)
  mockFrame(t, (data, port) => {
    assert.deepEqual(data, hashes)
    port.postMessage({
      base: '1234/',
      routes: [
        [4095, 1],
        [0, 0],
      ],
    })
  })
  const gallery = await getGallery(info, signal)
  assert.equal(gallery.pageCount, 2)
  assert.equal(fetch.mock.callCount(), 1)
})

test('AVIF 封面和预览按 hash 末三位分目录，直连失败后共用一次回退', async (t) => {
  const proxy = mockReverseProxy(t)
  const hash = '1'.repeat(61) + 'abc'
  const raw = { id: '42', artists: null, tags: null, files: [{ hash }, files[1]] }
  const direct = []
  const proxied = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.includes('/galleries/')) return new Response(`galleryinfo=${JSON.stringify(raw)}`)
    if (init.method !== 'POST') {
      direct.push(url)
      throw new TypeError('Failed to fetch')
    }
    assert.equal(url, proxy)
    const body = JSON.parse(init.body)
    assert.equal(body.headers.Referer, 'https://hitomi.la/')
    proxied.push(body.url)
    return new Response('thumbnail', { headers: { 'Content-Type': 'image/avif' } })
  })
  const signal = new AbortController().signal
  const info = await getGalleryInfo('42', signal)
  assert.deepEqual(info.artists, [])
  assert.deepEqual(info.tags, [])
  const onFallback = t.mock.fn()
  const load = createThumbnailLoader(info, onFallback)
  await assert.rejects(load(0, 'big', AbortSignal.abort()), { name: 'AbortError' })
  assert.equal((await load(0, 'big', signal)).type, 'image/avif')
  await load(1, 'small', signal)
  assert.equal(onFallback.mock.callCount(), 1)
  assert.deepEqual(direct, [proxied[0]])
  assert.deepEqual(proxied, [
    `https://tn.gold-usergeneratedcontent.net/avifbigtn/c/ab/${hash}.avif`,
    `https://tn.gold-usergeneratedcontent.net/avifsmalltn/0/00/${hashes[1]}.avif`,
  ])
})

function mockGallery(t, fetchImage) {
  const remove = mockFrame(t, (data, port) => {
    assert.deepEqual(data, hashes)
    port.postMessage({
      base: '1234/',
      routes: [
        [4095, 1],
        [0, 0],
      ],
    })
  })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.credentials, 'omit')
    if (url === 'https://ltn.gold-usergeneratedcontent.net/galleries/42.js') {
      return new Response(metadata)
    }
    return fetchImage(url, init)
  })
  return remove
}

test('默认按画廊顺序生成地址，直接从 CDN 加载图片', async (t) => {
  const requests = []
  const signal = new AbortController().signal
  const remove = mockGallery(t, (url, init) => {
    assert.equal(init.method ?? 'GET', 'GET')
    assert.equal(init.signal, signal)
    requests.push(url)
    return new Response('image', { headers: { 'Content-Type': 'image/webp' } })
  })
  const gallery = await getGallery('42', new AbortController().signal, () => assert.fail())
  assert.equal(remove.mock.callCount(), 1)
  assert.equal(gallery.pageCount, 2)
  await assert.rejects(gallery.loadPage(2, signal), /无效的页码/)
  await assert.rejects(gallery.loadPage(0, AbortSignal.abort()), { name: 'AbortError' })
  assert.deepEqual(requests, [])
  assert.equal((await gallery.loadPage(1, signal)).type, 'image/webp')
  assert.equal(await (await gallery.loadPage(0, signal)).text(), 'image')
  assert.deepEqual(requests, [
    `https://w1.gold-usergeneratedcontent.net/1234/0/${hashes[1]}.webp`,
    `https://w2.gold-usergeneratedcontent.net/1234/4095/${hashes[0]}.webp`,
  ])
})

test('未配置反代时保留图片直连错误，不提示回退或请求其他地址', async (t) => {
  mockReverseProxy(t, null)
  const failure = new TypeError('Failed to fetch')
  const signal = new AbortController().signal
  const onFallback = t.mock.fn()
  const calls = []
  mockGallery(t, (url, init) => {
    calls.push(init.method ?? 'GET')
    throw failure
  })
  const gallery = await getGallery('42', signal, onFallback)
  await assert.rejects(gallery.loadPage(0, signal), (error) => error === failure)
  assert.deepEqual(calls, ['GET'])
  assert.equal(onFallback.mock.callCount(), 0)
})

test('直连被拒绝时提示一次并用 Worker 重试当前页，重新打开画廊后恢复直连', async (t) => {
  const proxy = mockReverseProxy(t, '  https://custom.test/relay?mode=images  ')
  const direct = []
  const proxied = []
  const signal = new AbortController().signal
  const onFallback = t.mock.fn()
  mockGallery(t, (url, init) => {
    assert.equal(init.signal, signal)
    if (!init.method) {
      direct.push(url)
      if (direct.length === 1) throw new TypeError('Failed to fetch')
      return new Response('direct')
    }
    assert.equal(url, proxy.trim())
    assert.equal(init.method, 'POST')
    assert.equal(init.redirect, 'error')
    assert.equal(onFallback.mock.callCount(), 1)
    const payload = JSON.parse(init.body)
    assert.deepEqual(payload.headers, { Referer: 'https://hitomi.la/' })
    proxied.push(payload.url)
    return new Response('proxied')
  })
  const gallery = await getGallery('42', signal, onFallback)
  assert.equal(await (await gallery.loadPage(0, signal)).text(), 'proxied')
  await gallery.loadPage(1, signal)
  assert.deepEqual(direct, [proxied[0]])
  assert.equal(proxied.length, 2)
  assert.ok(proxied[1].endsWith(`/${hashes[1]}.webp`))
  const reopened = await getGallery('42', signal, onFallback)
  assert.equal(await (await reopened.loadPage(0, signal)).text(), 'direct')
  assert.equal(onFallback.mock.callCount(), 1)
})

test('HTTP 错误和中途取消不会触发回退或改变后续页的直连状态', async (t) => {
  mockReverseProxy(t)
  const controller = new AbortController()
  const signal = new AbortController().signal
  const onFallback = t.mock.fn()
  mockGallery(t, (url, init) => {
    assert.match(url, /^https:\/\/w[12]\./)
    if (init.signal === controller.signal) {
      controller.abort()
      throw new TypeError('Failed to fetch')
    }
    if (url.endsWith(`/${hashes[0]}.webp`)) return new Response(null, { status: 403 })
    return new Response('direct')
  })
  const gallery = await getGallery('42', signal, onFallback)
  await assert.rejects(gallery.loadPage(0, signal), /HTTP 403/)
  await assert.rejects(gallery.loadPage(0, controller.signal), { name: 'AbortError' })
  assert.equal(await (await gallery.loadPage(1, signal)).text(), 'direct')
  assert.equal(onFallback.mock.callCount(), 0)
})

test('沙箱异常和取消都移除 iframe', async (t) => {
  const controller = new AbortController()
  const responses = [null, { base: '../', routes: [[1, 0]] }, { base: '1/', routes: [[1, 5]] }]
  const remove = mockFrame(t, (_, port) => {
    if (responses.length) port.postMessage(responses.shift())
    else controller.abort()
  })
  for (const pattern of [/gg.js/, /gg.js/, /分片无效/, { name: 'AbortError' }]) {
    await assert.rejects(resolveImages([hashes[0]], controller.signal), pattern)
  }
  assert.equal(remove.mock.callCount(), 4)
})
