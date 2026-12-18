import { shallowRef } from 'vue'
import type { GalleryInfo } from '@/lib/hitomi'

// 只共享最近一次解析的元数据。图片、临时地址与请求信号由各自的页面管理。
export const currentGallery = shallowRef<GalleryInfo>()
