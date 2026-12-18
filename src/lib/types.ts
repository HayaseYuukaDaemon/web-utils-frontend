export enum SourceID {
  jmcomic = "jmcomic",
  hitomi = "hitomi",
  nhentai = "nhentai",
}

export interface ComicTag {
  /** 未分组的条目统一显示在“标签”下。 */
  group?: string
  content: string
}

export interface CatalogEntry {
  /** 从 1 开始的章节序号，倒序展示时保持不变。 */
  index: number
  comicId: string
  title?: string
}

export interface Comic {
  title: string
  /** 当前展示的作品或章节 ID，用于匹配目录中的当前章节。 */
  comicId: string
  sourceId: SourceID
  artists: string[]
  tags: ComicTag[]
  description?: string
  /** 由调用方加载，组件直接挂载此图片元素。 */
  cover?: HTMLImageElement
  catalog?: CatalogEntry[]
  /** 按展示顺序排列的预览图 URL。使用 Blob URL 时由调用方负责释放。 */
  previews?: string[]
}
