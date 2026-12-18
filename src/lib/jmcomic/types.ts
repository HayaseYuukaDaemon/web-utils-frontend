export interface Album {
  id: string
  name: string
  authors: string[]
  tags: string[]
  catalog: CatalogEntry[]
  /** 完整的原始数据，包含未映射字段和原始 ID 类型。 */
  raw: Record<string, unknown>
  /** 从图片 CDN 加载 3:4 封面，返回可直接展示的图片元素。 */
  getCover(signal?: AbortSignal): Promise<HTMLImageElement>
  /** 按上游顺序返回目录。单章作品的目录为空时，用作品自身补出一章。 */
  getCatalog(): CatalogEntry[]
}

export interface CatalogEntry {
  chapterId: string
  index: string
  title: string
  /** 按 CDN 优先级返回本章封面地址，供图片组件懒加载，不发起请求。 */
  getCoverUrls(): string[]
  /** 沿用 getAlbum 的请求配置，可按字段覆盖。 */
  getChapter(options?: ApiOptions): Promise<Chapter>
}

export interface Chapter {
  id: string
  name: string
  seriesId: string
  scrambleId: number
  addTime: string
  images: string[]
  raw: Record<string, unknown>
  /** 按章节原始顺序生成页面描述，不下载图片。 */
  getPages(): Page[]
}

export interface Page {
  chapterId: string
  addTime: string
  index: number
  name: string
  hash: string
  contentType: 'image/webp' | 'image/png' | 'image/jpeg'
  segments: number
  /** 下载重排前的原图，失败时依次切换 CDN，取消后停止重试。 */
  getBlob(signal?: AbortSignal): Promise<Blob>
  /** 将已解码的图片同步重排到目标画布，不发起请求。 */
  draw(
    source: HTMLImageElement | HTMLCanvasElement | ImageBitmap,
    canvas: HTMLCanvasElement,
  ): HTMLCanvasElement
  /** 加载并重排图片，省略目标画布时创建新画布。 */
  render(canvas?: HTMLCanvasElement, options?: ImageOptions): Promise<HTMLCanvasElement>
}

export interface RequestOptions {
  signal?: AbortSignal
  /** 单个域名的超时，默认 10 秒。 */
  timeoutMs?: number
}

export interface ApiOptions extends RequestOptions {
  tokenSecret?: string
  imageSecret?: string
  scrambleSecret?: string
  appVersion?: string
  apiDomains?: readonly string[]
  /** 首次尝试反代时通知接口路径，同一次请求切换域名不会重复通知。 */
  onFallback?: (endpoint: string) => void
}

export interface ImageOptions extends RequestOptions {
  imageDomains?: readonly string[]
  /** 需要导出画布时使用，要求 CDN 允许跨域读取。 */
  crossOrigin?: 'anonymous'
}
