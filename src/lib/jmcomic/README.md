# JMComic

独立的浏览器 TypeScript 模块，从 `@/lib/jmcomic` 按需导入。无需初始化客户端，也不依赖 Vue 或 DMB 服务。

## 读取第一章的第一页

库入口提供 `getAlbum(id, options?)` 和 `getChapter(id, options?)`，默认使用 [constants.ts](./constants.ts) 中与 DMB 一致的协议参数。

```ts
import { getAlbum } from '@/lib/jmcomic'

export async function showFirstPage(id: string, canvas?: HTMLCanvasElement) {
  const album = await getAlbum(id)
  const [entry] = album.getCatalog()
  if (!entry) throw new Error('作品没有章节')
  const chapter = await entry.getChapter()
  const [page] = chapter.getPages()
  if (!page) throw new Error('章节没有图片')
  return page.render(canvas)
}
```

- `album.getCover(signal?)` 按 `album.id` 加载 3:4 封面，返回已加载的 `HTMLImageElement`。可用 `container.replaceChildren(await album.getCover())` 直接展示。封面独立于章节加载，不需要重排。
- `album.catalog` 保留上游目录顺序。单章作品的目录为空时，`album.getCatalog()` 会用作品 ID 补出一个条目，原目录保持为空。
- `entry.getCoverUrls()` 按图片 CDN 优先级返回本章封面的候选地址，不发起请求。系列预览直接遍历 `album.catalog`，无需逐章调用 `getAlbum()`。示例见 [JMResolver.vue](../../views/JMResolver.vue)。
- `entry.getChapter(options?)` 加载当前条目对应的章节，沿用 `getAlbum` 的配置，包括取消信号。传入新配置可逐项覆盖。已知章节 ID 时可直接调用 `getChapter(id)`。作品和章节都保留原始数据 `raw`。
- `chapter.getPages()` 按原始顺序生成页面描述，索引从 0 开始，不下载图片。
- `page.render(canvas?, options?)` 加载并重排图片，返回传入的画布，省略画布时自动创建。需要读取像素或导出时，使用 `page.render(canvas, { crossOrigin: 'anonymous' })`，并确保图片服务允许跨域读取。

## 接入 ComicViewer

阅览器负责缓存原始 Blob 和解码图片。取得 `pages` 后，分别将下面的函数传给 `loadPage` 和 `drawPage`，把 `pages.length` 传给 `pageCount`。完整用法见 [JMViewer.vue](../../views/JMViewer.vue)。

```ts
import { getChapter } from '@/lib/jmcomic'

export async function openChapter(id: string) {
  const chapter = await getChapter(id)
  const pages = chapter.getPages()
  return {
    pageCount: pages.length,
    loadPage(index: number, signal: AbortSignal) {
      return pages[index]!.getBlob(signal)
    },
    drawPage(index: number, bitmap: ImageBitmap, canvas: HTMLCanvasElement) {
      pages[index]!.draw(bitmap, canvas)
    },
  }
}
```

`page.getBlob(signal?)` 下载重排前的原始图片文件，返回 `Promise<Blob>`。读取 Blob 需要 CDN 允许跨域。下载失败或响应为空时自动切换到下一个 CDN，取消请求会立即停止重试。`page.draw(source, canvas)` 同步绘制已解码的图片，不重复下载。

## 章节模板的跨域回退

`getChapter()` 优先直连 `/chapter_view_template`。如果浏览器因 CORS 拦截而拒绝请求，库会将完整模板 URL（含章节 ID）和上游请求头 `token`、`tokenparam` 通过 JSON POST 发给 [反代 Worker](https://reverse.speedtest.hayaseyuuka.date/)。Worker 只允许白名单内的目标域名。反代可用时，读取模板无需配置 Header Editor。

浏览器也会把部分网络故障报告为 `TypeError`，因此这类直连失败同样会触发回退。每个域名最多尝试一次反代，与直连共用超时和取消信号。收到 HTTP 错误、解析失败或超时时仍按原有顺序换域名，主动取消会立即停止。作品、章节数据和图片请求均保持直连。

传入 `onFallback(endpoint)` 可以在首次尝试反代前收到通知，当前传入的路径为 `/chapter_view_template`。每次调用 `getChapter()` 最多通知一次，切换域名重试时不会重复通知。

## 请求配置

- 库分别记住 API 和图片 CDN 最近成功的域名。作品、章节和章节模板共享 API 偏好，`album.getCover()`、`page.getBlob()` 和 `page.render()` 共享图片偏好。两者互不影响，刷新页面后重置。
- 请求优先使用当前列表中最近成功的域名，失败后按原顺序尝试其余域名。指定 `apiDomains` 或 `imageDomains` 时，只使用对应列表内的域名。失败或取消不会更新偏好。
- `ApiOptions` 的所有字段都可单独传入。例如 `getAlbum(id, { timeoutMs: 5000 })` 只修改超时。可按需覆盖 `tokenSecret`、`imageSecret`、`scrambleSecret`、`appVersion` 和 `apiDomains`。浏览器端参数对使用者可见，请勿传入需要保密的服务端凭据。
- API 请求和 `page.render()` 都支持 `signal` 和 `timeoutMs`。单个域名默认 10 秒超时，失败后按顺序重试。取消请求会立即停止重试。所有域名失败时，可以从 `AggregateError.errors` 查看各次错误。

在 frontend 根目录使用 `npm run test:jmcomic` 运行离线测试。

移植自 DocumentManagerBackend 的 `internal/sources/jmcomic`，保留原项目的 [MIT 许可](./LICENSE)。
