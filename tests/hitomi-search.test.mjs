import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { searchIds } from '../src/lib/hitomi/search.ts'
import {
  joinTags,
  keywordError,
  searchTags,
  splitKeywords,
} from '../src/lib/hitomi/search-terms.ts'
import { suggest } from '../src/lib/hitomi/suggest.ts'
import { mockReverseProxy } from './reverse-proxy.mjs'

const signal = new AbortController().signal

test('搜索条件能从链接还原，删除条件不会串联不同的 OR 组', () => {
  const tags = searchTags('summer  artist:a or series:b_c OR group:d -type:manga')
  assert.deepEqual(
    tags.map(({ label }) => label),
    ['summer', 'artist:a', 'OR series:b_c', 'OR group:d', '-type:manga'],
  )
  assert.equal(joinTags(tags), 'summer artist:a OR series:b_c OR group:d -type:manga')
  assert.equal(joinTags(tags.toSpliced(1, 1)), 'summer series:b_c OR group:d -type:manga')
  assert.equal(joinTags(tags.toSpliced(2, 1)), 'summer artist:a OR group:d -type:manga')
  assert.equal(joinTags(tags.slice(3)), 'group:d -type:manga')
  assert.equal(joinTags(searchTags('')), '')
})

test('关键词按空白分词，保留下划线，补全只替换最后一个词', () => {
  const { text, prefix, word } = splitKeywords('  summer   blue_archive\tfull')
  assert.equal(text, 'summer blue_archive full')
  assert.equal(word, 'full')
  assert.equal(prefix + 'tag:full_color', 'summer blue_archive tag:full_color')
  assert.deepEqual(searchTags('winter OR ' + text), [
    { value: '0', label: 'winter' },
    { value: '0', label: 'OR summer' },
    { value: '1', label: 'blue_archive' },
    { value: '2', label: 'full' },
  ])
  assert.deepEqual(splitKeywords('  blue archive  '), {
    text: 'blue archive',
    prefix: 'blue archive ',
    word: '',
  })
  assert.deepEqual(splitKeywords('   '), { text: '', prefix: '', word: '' })
})

test('关键词输入不能直接指定标签属性、OR 或排除词', () => {
  for (const term of [
    'artist:a',
    'Language:chinese',
    'tag:color',
    'OR',
    'or',
    '-type:manga',
    '-a',
  ]) {
    assert.ok(keywordError(term))
    assert.ok(keywordError('summer ' + term + ' winter'))
  }
  for (const term of ['summer', 'orange', 'blue_archive', 'a-b', 'summer blue_archive']) {
    assert.equal(keywordError(term), '')
  }
})

test('全局补全按字符编码，保留源站排序和不同属性下的同名候选', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://tagindex.hitomi.la/global/a/_/b/dot/slash/%E4%B8%AD/%23/%3F.json')
    assert.equal(init.credentials, 'omit')
    assert.ok(init.signal instanceof AbortSignal)
    return Response.json([
      ['blue archive', 132, 'series'],
      ['blue archive', 17, 'group'],
      ['full color', 89, 'tag'],
      ['sort by', 9, 'orderby'],
      [' ', 32, 'type'],
      ['bad', -1, 'artist'],
      null,
    ])
  })
  assert.deepEqual(await suggest('global', ' A B./中#? ', signal), [
    { content: 'blue archive', namespace: 'series', count: 132 },
    { content: 'blue archive', namespace: 'group', count: 17 },
    { content: 'full color', namespace: 'tag', count: 89 },
  ])
})

test('标签补全支持空内容和下划线，只接受当前属性的候选', async (t) => {
  const paths = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    paths.push(new URL(url).pathname)
    return Response.json([
      ['full color', 18, 'tag'],
      ['full house', 5, 'series'],
    ])
  })
  for (const text of ['', 'full_c', 'Full C']) {
    assert.deepEqual(await suggest('tag', text, signal), [
      { content: 'full color', namespace: 'tag', count: 18 },
    ])
  }
  assert.deepEqual(paths, ['/tag.json', '/tag/f/u/l/l/_/c.json', '/tag/f/u/l/l/_/c.json'])
})

test('补全无匹配、跨域失败和异常响应静默返回空列表，不触发反代', async (t) => {
  mockReverseProxy(t)
  const replies = [
    new Response(null, { status: 404 }),
    new TypeError('Failed to fetch'),
    new Response('not json'),
    Response.json({}),
  ]
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    const reply = replies.shift()
    if (reply instanceof Error) throw reply
    return reply
  })
  for (let i = 0; i < 4; i++) assert.deepEqual(await suggest('global', 'x', signal), [])
  assert.deepEqual(await suggest('../', 'x', signal), [])
  assert.deepEqual(
    fetch.mock.calls.map((call) => call.arguments[0]),
    Array(4).fill('https://tagindex.hitomi.la/global/x.json'),
  )
})

function words(...values) {
  const data = Buffer.alloc(4 * values.length)
  values.forEach((v, i) => data.writeUInt32BE(v, 4 * i))
  return data
}

function node(key, offset, length, left = 0, right = 0) {
  const buf = Buffer.alloc(4096)
  words(1, 4, key, 1).copy(buf)
  buf.writeBigUInt64BE(BigInt(offset), 16)
  buf.writeUInt32BE(length, 24)
  buf.writeBigUInt64BE(BigInt(left), 28)
  buf.writeBigUInt64BE(BigInt(right), 36)
  return buf
}

function partial(offset, data) {
  return new Response(data, {
    status: 206,
    headers: { 'Content-Range': `bytes ${offset}-${offset + data.length - 1}/*` },
  })
}

test('空查询、纯排除、非法 OR 和已取消的检索不访问网络', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail())
  for (const q of ['  ', '-type:example -abc']) {
    assert.equal((await searchIds(q, { signal })).length, 0)
  }
  for (const q of ['-', 'or a', 'a OR', 'a OR or b', 'a OR -b', '-a or b']) {
    await assert.rejects(searchIds(q, { signal }), /搜索词|OR/)
  }
  await assert.rejects(searchIds('x', { signal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 0)
})

test('female 和 male 标签在索引文件名中保留冒号，下划线对应空格', async (t) => {
  const files = new Map([
    ['/n/tag/female:sole%20female-all.nozomi', words(5, 7, 9)],
    ['/n/tag/male:sole%20male-all.nozomi', words(7)],
  ])
  t.mock.method(globalThis, 'fetch', async (url) => {
    const data = files.get(new URL(url).pathname)
    return data ? new Response(data) : new Response(null, { status: 404 })
  })
  const ids = await searchIds('female:sole_female', { signal })
  assert.deepEqual([...ids], [9, 7, 5])
  const filtered = await searchIds('female:sole_female -male:sole_male', { signal })
  assert.deepEqual([...filtered], [9, 5])
})

test('普通 tag 使用独立的 nozomi 路径，与带性别的标签组合检索', async (t) => {
  const paths = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    const path = new URL(url).pathname
    paths.push(path)
    return new Response(path.includes('/male:') ? words(7) : words(5, 7, 9))
  })
  const ids = await searchIds('tag:full_color -male:example', { signal })
  assert.deepEqual([...ids], [9, 5])
  assert.deepEqual(paths.sort(), [
    '/n/tag/full%20color-all.nozomi',
    '/n/tag/male:example-all.nozomi',
  ])
})

test('字段路径编码、词项去重、组内并集、组间交集、排除及降序', async (t) => {
  const files = new Map([
    ['/n/artist/a%20b-all.nozomi', [4, 7, 4, 2]],
    ['/n/group/c%23%3F-all.nozomi', [8, 11, 7, 1]],
    ['/n/index-chinese.nozomi', [2, 9, 8, 11, 7, 4]],
    ['/n/type/manga-all.nozomi', [1, 7, 8]],
  ])
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    const { pathname, search } = new URL(url)
    assert.equal(search, '')
    requests.push(pathname)
    assert.ok(files.has(pathname))
    return new Response(words(...files.get(pathname)))
  })
  const onProgress = t.mock.fn()
  const result = await searchIds(
    'ARTIST:A_B or group:c#? language:chinese -type:manga language:chinese',
    { signal, onProgress },
  )
  assert.deepEqual([...result], [11, 4, 2])
  assert.deepEqual(requests.sort(), [...files.keys()].sort())
  assert.deepEqual(
    onProgress.mock.calls.map((c) => c.arguments),
    [
      [1, 4],
      [2, 4],
      [3, 4],
      [4, 4],
    ],
  )
})

test('字段索引不存在按空集处理，其他 HTTP 错误不触发回退', async (t) => {
  const paths = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    const path = new URL(url).pathname
    paths.push(path)
    if (path.includes('error')) return new Response(null, { status: 503 })
    return path.includes('character')
      ? new Response(words(4294967295, 1, 1))
      : new Response(null, { status: 404 })
  })
  const result = await searchIds('female:a OR male:b OR character:c -series:test', { signal })
  assert.deepEqual([...result], [4294967295, 1])
  assert.deepEqual(paths.sort(), [
    '/n/character/c-all.nozomi',
    '/n/series/test-all.nozomi',
    '/n/tag/female:a-all.nozomi',
    '/n/tag/male:b-all.nozomi',
  ])
  await assert.rejects(
    searchIds('artist:error', { signal, onFallback: () => assert.fail() }),
    /503/,
  )
})

test('反代地址只有空白时，搜索索引直连失败不发起反代请求', async (t) => {
  mockReverseProxy(t, '   ')
  const failure = new TypeError('Failed to fetch')
  const onFallback = t.mock.fn()
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw failure
  })
  await assert.rejects(
    searchIds('tag:example', { signal, onFallback }),
    (error) => error === failure,
  )
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(onFallback.mock.callCount(), 0)
})

test('关键词按 SHA-256 查找，共享版本和根节点，反代保留 64 位 Range 及 Referer', async (t) => {
  const proxy = mockReverseProxy(t)
  const key = createHash('sha256').update('hello world').digest().readUInt32BE()
  const offset = 2 ** 32 + 345
  const ranges = []
  let versions = 0
  const onFallback = t.mock.fn()
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.includes('galleriesindex/version?')) {
      versions++
      return new Response('1001\n')
    }
    if (!init.method) {
      assert.equal(init.headers.Range, 'bytes=0-4095')
      throw new TypeError('Failed to fetch')
    }
    assert.equal(url, proxy)
    const body = JSON.parse(init.body)
    assert.equal(body.headers.Referer, 'https://hitomi.la/')
    ranges.push(body.headers.Range)
    if (body.url.endsWith('.1001.index')) {
      if (body.headers.Range === 'bytes=0-4095') return partial(0, node(0, 0, 4, 0, 4096))
      return partial(4096, node(key, offset, 16))
    }
    assert.ok(body.url.endsWith('.1001.data'))
    return partial(offset, words(3, 1, 6, 3))
  })
  const result = await searchIds('Hello_World OR other', { signal, onFallback })
  assert.deepEqual([...result], [6, 3, 1])
  assert.equal(versions, 1)
  assert.equal(onFallback.mock.callCount(), 1)
  assert.deepEqual(ranges, ['bytes=0-4095', 'bytes=4096-8191', `bytes=${offset}-${offset + 15}`])
})

test('拒绝忽略 Range 的整包、偏移错误、损坏的数据和循环节点', async (t) => {
  let reply
  t.mock.method(globalThis, 'fetch', async (url) =>
    url.includes('/version?') ? new Response('123') : reply(url),
  )
  let cancelled = false
  reply = () =>
    new Response(
      new ReadableStream({
        cancel() {
          cancelled = true
        },
      }),
    )
  await assert.rejects(searchIds('hello', { signal }), /HTTP 200/)
  assert.equal(cancelled, true)
  reply = () => partial(1, words(2))
  await assert.rejects(searchIds('hello', { signal }), /范围/)
  reply = () => partial(0, words(80))
  await assert.rejects(searchIds('hello', { signal }), /节点/)
  const key = createHash('sha256').update('hello').digest().readUInt32BE()
  reply = (url) =>
    url.endsWith('.index') ? partial(0, node(key, 32, 8)) : partial(32, words(5, 2))
  await assert.rejects(searchIds('hello', { signal }), /列表长度/)
  let count = 0
  reply = () => partial(count++ * 4096, node(0, 0, 4, 0, 4096))
  await assert.rejects(searchIds('hello', { signal }), /循环/)
  assert.equal(count, 2)
})
