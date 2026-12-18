<script setup lang="ts">
import {
  computed,
  ref,
  useTemplateRef,
  watchEffect,
  watchPostEffect,
  type ObjectDirective,
} from 'vue'
import { NButton, NCard, NFlex, NImage, NImageGroup, NTabPane, NTabs, NTag, NThing } from 'naive-ui'
import { SourceID, type CatalogEntry, type Comic } from '@/lib/types'

const props = defineProps<{
  comic: Comic
  /** 需要自行请求图片时，在预览项接近可视区时填入对应的 URL。 */
  requestPreview?: (index: number) => void
}>()
const emit = defineEmits<{
  view: []
  selectChapter: [entry: CatalogEntry]
  previewError: [src: string]
}>()

const coverHost = useTemplateRef('coverHost')
const previewObserver = { root: document, rootMargin: '200px' }
const observer =
  props.requestPreview &&
  new IntersectionObserver((entries, self) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue
      self.unobserve(target)
      props.requestPreview?.(Number(target.getAttribute('data-preview-index')))
    }
  }, previewObserver)
const vPreview: ObjectDirective<HTMLElement, number> = {
  mounted(el, { value }) {
    if (!observer) return
    el.dataset.previewIndex = String(value)
    observer.observe(el)
  },
  unmounted(el) {
    observer?.unobserve(el)
  },
}
const reversed = defineModel<boolean>('reversed', { default: false })
const tab = ref('catalog')

const tagGroups = computed(() => {
  const groups = new Map<string, string[]>()
  for (const { group, content } of props.comic.tags) {
    const name = group?.trim() || '标签'
    const tags = groups.get(name)
    if (tags) tags.push(content)
    else groups.set(name, [content])
  }
  return groups
})

const catalog = computed(() => {
  const entries = props.comic.catalog ?? []
  return reversed.value ? [...entries].reverse() : entries
})

// 复用调用方加载好的图片，避免再次请求封面。
watchPostEffect(() => {
  const cover = props.comic.cover
  if (cover) coverHost.value?.replaceChildren(cover)
})

watchEffect(() => {
  if (!props.comic.previews?.length) tab.value = 'catalog'
  else if (!props.comic.catalog?.length) tab.value = 'previews'
})
</script>

<template>
  <NCard style="overflow-wrap: anywhere">
    <NThing
      content-indented
      :title="comic.title || '未命名作品'"
      :description="`${SourceID[comic.sourceId]} · ${comic.comicId}`"
    >
      <template v-if="comic.cover" #avatar>
        <div ref="coverHost" class="cover"></div>
      </template>
      <NFlex vertical size="small">
        <NFlex align="center" size="small">
          作者
          <span v-if="!comic.artists.length">未知</span>
          <NTag v-for="(artist, i) in comic.artists" :key="i" type="info" class="wrap">
            {{ artist }}
          </NTag>
        </NFlex>
        <NFlex v-for="[group, tags] in tagGroups" :key="group" align="center" size="small">
          {{ group }}
          <NTag v-for="(tag, i) in tags" :key="i" class="wrap">{{ tag }}</NTag>
        </NFlex>
        <p v-if="comic.description?.trim()">简介 {{ comic.description }}</p>
      </NFlex>
      <template #action>
        <NButton type="primary" @click="emit('view')">阅读</NButton>
      </template>
    </NThing>

    <NTabs v-if="catalog.length || comic.previews?.length" v-model:value="tab">
      <NTabPane v-if="catalog.length" name="catalog" :tab="`目录 (${catalog.length})`">
        <NFlex vertical align="start">
          <NButton v-if="catalog.length > 1" size="small" @click="reversed = !reversed">
            {{ reversed ? '正序排列' : '倒序排列' }}
          </NButton>
          <NButton
            v-for="entry in catalog"
            :key="entry.comicId"
            text
            class="wrap"
            :aria-current="entry.comicId === comic.comicId"
            @click="emit('selectChapter', entry)"
          >
            第 {{ entry.index }} 章 {{ entry.title }}（{{ entry.comicId }}）
            <NTag v-if="entry.comicId === comic.comicId" type="primary" size="small">当前章节</NTag>
          </NButton>
        </NFlex>
      </NTabPane>
      <NTabPane
        v-if="comic.previews?.length"
        name="previews"
        :tab="`预览 (${comic.previews.length})`"
      >
        <NImageGroup>
          <NFlex>
            <NImage
              v-for="(src, i) in comic.previews"
              :key="i"
              v-preview="i"
              :src="src"
              :preview-disabled="!src"
              :alt="`预览图 ${i + 1}`"
              :width="108"
              :height="144"
              object-fit="contain"
              :lazy="!requestPreview"
              :intersection-observer-options="requestPreview ? undefined : previewObserver"
              @error="emit('previewError', src)"
            />
          </NFlex>
        </NImageGroup>
      </NTabPane>
    </NTabs>
  </NCard>
</template>

<style scoped>
.cover :deep(img) {
  width: 96px;
}

.wrap {
  white-space: normal;
  overflow-wrap: anywhere;
  height: auto;
  line-height: inherit;
  text-align: left;
}
</style>
