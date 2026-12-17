import { ref, shallowRef } from 'vue'
import type { Album } from '@/lib/jmcomic'

// 在解析页与阅览器之间共享最近一次解析的作品和目录顺序，刷新后重置。
export const currentAlbum = shallowRef<Album>()
export const catalogReversed = ref(false)
