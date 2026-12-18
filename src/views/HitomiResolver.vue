<script setup lang="ts">
import { computed, reactive, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NButton, NCard, NFlex, NInput, NInputGroup, NSpin, useMessage } from 'naive-ui'
import ComicPreview from '@/components/ComicPreview.vue'
import { createThumbnailLoader, getGalleryInfo } from '@/lib/hitomi'
import { SourceID, type Comic } from '@/lib/types'
import { currentGallery } from '@/stores/hitomi'

const route = useRoute()
const router = useRouter()
const message = useMessage()
const galleryId = computed(() => route.query.id ?? route.query.hitomi_id)
const search = useTemplateRef('search')
const input = ref('')
const loading = ref(false)
const retry = ref(0)
const comic = shallowRef<Comic>()
const requestPreview = shallowRef<(index: number) => void>()
const previewFailed = ref(false)

function submit() {
  const id = input.value.trim()
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)) || Number(id) <= 0) {
    message.warning('请输入有效的 Hitomi 画廊 ID')
    return
  }
  search.value?.blur()
  if (id === galleryId.value) retry.value++
  else router.replace({ query: { id } })
}

watch(
  [galleryId, retry],
  async ([id, attempt], [, lastAttempt = 0], onCleanup) => {
    input.value = typeof id === 'string' ? id : ''
    comic.value = undefined
    requestPreview.value = undefined
    previewFailed.value = false
    loading.value = false
    if (!input.value) return

    const controller = new AbortController()
    const { signal } = controller
    const urls: string[] = []
    onCleanup(() => {
      controller.abort()
      for (const url of urls) URL.revokeObjectURL(url)
    })

    // 从阅览器返回时复用元数据，手动重新解析同一 ID 时刷新。
    let info = currentGallery.value
    if (!info || String(info.id) !== input.value || attempt !== lastAttempt) {
      loading.value = true
      try {
        info = await getGalleryInfo(input.value, signal)
        if (signal.aborted) return
        currentGallery.value = info
      } catch (cause) {
        if (!signal.aborted) message.error(cause instanceof Error ? cause.message : String(cause))
        return
      } finally {
        if (!signal.aborted) loading.value = false
      }
    }

    const previews = reactive<string[]>(Array(info.hashes.length).fill(''))
    const result = reactive<Comic>({
      comicId: String(info.id),
      sourceId: SourceID.hitomi,
      title: info.title,
      artists: info.artists,
      tags: info.tags,
      description: info.description,
      catalog: [],
      previews,
    })
    const load = createThumbnailLoader(info, () => {
      const notice = message.info('缩略图直连失败，已启用反向代理。请检查 Header Editor 配置。')
      onCleanup(() => notice.destroy())
    })
    async function thumbnail(index: number, size: 'big' | 'small') {
      const blob = await load(index, size, signal)
      signal.throwIfAborted()
      const url = URL.createObjectURL(blob)
      urls.push(url)
      return url
    }

    // 先由封面确定是否需要反代，避免首屏的每张预览图都触发一次跨域错误。
    const cover = thumbnail(0, 'big')
      .then(async (url) => {
        const image = new Image()
        image.alt = '作品封面'
        image.src = url
        await image.decode()
        if (!signal.aborted) result.cover = image
      })
      .catch(() => {
        if (!signal.aborted) message.warning('作品封面加载失败')
      })
    requestPreview.value = async (index) => {
      await cover
      if (signal.aborted) return
      try {
        previews[index] = await thumbnail(index, 'small')
      } catch {
        if (!signal.aborted) previewFailed.value = true
      }
    }
    comic.value = result
  },
  { immediate: true },
)

watch(previewFailed, (failed) => {
  if (failed) message.warning('部分预览图加载失败')
})
</script>

<template>
  <NFlex vertical>
    <NCard title="Hitomi 作品解析" style="overflow-wrap: anywhere">
      <NFlex vertical>
        <form @submit.prevent="submit">
          <NInputGroup>
            <NInput
              ref="search"
              v-model:value="input"
              clearable
              placeholder="输入 Hitomi 画廊 ID"
              :input-props="{
                'aria-label': '画廊 ID',
                inputmode: 'numeric',
                enterkeyhint: 'search',
              }"
            />
            <NButton type="primary" attr-type="submit" :disabled="!input.trim()">解析</NButton>
          </NInputGroup>
        </form>
        <NSpin v-if="loading" size="small" description="正在获取作品信息…" />
      </NFlex>
    </NCard>

    <ComicPreview
      v-if="comic"
      :key="comic.comicId"
      :comic="comic"
      :request-preview="requestPreview"
      @view="router.push({ name: 'hitomiviewer', query: { id: comic.comicId } })"
      @preview-error="previewFailed = true"
    />
  </NFlex>
</template>
