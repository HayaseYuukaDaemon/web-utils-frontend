<script setup lang="ts">
import { computed, reactive, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NButton, NCard, NFlex, NInput, NInputGroup, NSpin, useMessage } from 'naive-ui'
import ComicPreview from '@/components/ComicPreview.vue'
import { getAlbum } from '@/lib/jmcomic'
import { SourceID, type CatalogEntry, type Comic } from '@/lib/types'
import { currentAlbum as album, catalogReversed } from '@/stores/jmcomic'

const route = useRoute()
const router = useRouter()
const message = useMessage()
const search = useTemplateRef('search')
const input = ref('')
const loading = ref(false)
const retry = ref(0)
const cover = shallowRef<HTMLImageElement>()
const failedPreviews = reactive(new Set<string>())

const comic = computed<Comic | undefined>(() => {
  const current = album.value
  if (!current) return undefined
  return {
    comicId: current.id,
    sourceId: SourceID.jmcomic,
    title: current.name,
    artists: current.authors,
    tags: current.tags.map((content) => ({ content })),
    description: typeof current.raw.description === 'string' ? current.raw.description : undefined,
    cover: cover.value,
    // getCatalog() 会为单篇补一章，只有原始目录能区分系列和单篇。
    catalog: current.catalog.map(({ chapterId, index, title }, i) => ({
      comicId: chapterId,
      index: Number(index) || i + 1,
      title: title.trim(),
    })),
    previews: current.catalog.map(
      (entry) => entry.getCoverUrls().find((url) => !failedPreviews.has(url)) ?? '',
    ),
  }
})

function selectChapter(entry: CatalogEntry) {
  router.push({ name: 'jmresolver', query: { jmid: entry.comicId } })
}

function submit() {
  const id = input.value.trim().replace(/^jm\s*/i, '')
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id))) {
    message.warning('请输入数字编号，可带 JM 前缀。')
    return
  }
  search.value?.blur()
  if (id === route.query.jmid) retry.value++
  else router.replace({ query: { jmid: id } })
}

watch(
  [() => route.query.jmid, retry],
  async ([id], _, onCleanup) => {
    input.value = typeof id === 'string' ? id : ''
    // 从阅览器返回时直接恢复作品，保留浏览器的滚动位置。
    if (album.value && id === album.value.id && !retry.value) return
    if (!album.value?.catalog.some((entry) => entry.chapterId === id)) catalogReversed.value = false
    album.value = undefined
    loading.value = false
    if (!input.value) return

    const controller = new AbortController()
    const { signal } = controller
    onCleanup(() => controller.abort())
    loading.value = true
    try {
      const result = await getAlbum(input.value, { signal })
      if (!signal.aborted) album.value = result
    } catch (err) {
      if (!signal.aborted) message.error(err instanceof Error ? err.message : String(err))
    } finally {
      if (!signal.aborted) loading.value = false
    }
  },
  { immediate: true },
)

watch(
  album,
  async (current, _, onCleanup) => {
    cover.value = undefined
    failedPreviews.clear()
    if (!current) return

    const controller = new AbortController()
    const { signal } = controller
    onCleanup(() => controller.abort())
    try {
      const image = await current.getCover(signal)
      if (signal.aborted) return
      image.alt = '作品封面'
      cover.value = image
    } catch {
      if (!signal.aborted) message.warning('作品封面加载失败')
    }
  },
  { immediate: true },
)

// 预览地址为空表示已试完所有 CDN，同一次解析只提示一次。
watch(
  () => comic.value?.previews?.includes(''),
  (failed) => {
    if (failed) message.warning('部分预览图加载失败')
  },
)
</script>

<template>
  <NFlex vertical>
    <NCard title="JMComic 作品解析" style="overflow-wrap: anywhere">
      <NFlex vertical>
        <form @submit.prevent="submit">
          <NInputGroup>
            <NInput
              ref="search"
              v-model:value="input"
              clearable
              placeholder="输入 JM 号或纯数字 ID"
              :input-props="{ 'aria-label': 'JM 号', inputmode: 'numeric', enterkeyhint: 'search' }"
            />
            <NButton type="primary" attr-type="submit" :disabled="!input.trim()">解析</NButton>
          </NInputGroup>
        </form>

        <NSpin v-if="loading" size="small" description="正在获取作品信息…" />
        <p v-else-if="!route.query.jmid">阅读章节前，请先配置 Header Editor</p>
      </NFlex>
    </NCard>

    <ComicPreview v-if="comic" v-model:reversed="catalogReversed" :comic="comic"
      @view="router.push({ name: 'jmviewer', query: { jmid: comic.comicId } })" @select-chapter="selectChapter"
      @preview-error="failedPreviews.add($event)" />
  </NFlex>
</template>
