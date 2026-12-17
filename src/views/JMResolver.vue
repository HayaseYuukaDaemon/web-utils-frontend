<script setup lang="ts">
import { computed, ref, useTemplateRef, watch, watchPostEffect } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { NAlert, NButton, NCard, NFlex, NInput, NInputGroup, NSpin, NTag, NThing } from 'naive-ui'
import { getAlbum } from '@/lib/jmcomic'
import { currentAlbum as album, catalogReversed as reversed } from '@/stores/jmcomic'

const route = useRoute()
const router = useRouter()
const search = useTemplateRef('search')
const coverHost = useTemplateRef('coverHost')
const input = ref('')
const error = ref('')
const loading = ref(false)
const retry = ref(0)
const tagStyle = 'white-space: normal; height: auto; line-height: inherit'

const catalog = computed(() => {
  const entries =
    album.value?.getCatalog().map(({ chapterId, index, title }, i) => ({
      chapterId,
      number: index || String(i + 1),
      title: title.trim(),
    })) ?? []
  return reversed.value ? entries.reverse() : entries
})
const matchedChapter = computed(() =>
  catalog.value.find((entry) => entry.chapterId === album.value?.id),
)

function viewerRoute(jmid: string) {
  return { name: 'jmviewer', query: { jmid } }
}

function submit() {
  const id = input.value.trim().replace(/^jm\s*/i, '')
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id))) {
    error.value = '请输入数字编号，可带 JM 前缀。'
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
    error.value = ''
    // 从阅览器返回时直接恢复目录，保留浏览器的滚动位置。
    if (album.value && id === album.value.id && !retry.value) return
    reversed.value = false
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
      if (!signal.aborted) error.value = err instanceof Error ? err.message : String(err)
    } finally {
      if (!signal.aborted) loading.value = false
    }
  },
  { immediate: true },
)

watchPostEffect(async (onCleanup) => {
  const host = coverHost.value
  const current = album.value
  if (!host || !current) return

  const controller = new AbortController()
  const { signal } = controller
  onCleanup(() => controller.abort())
  host.textContent = '加载中…'
  try {
    const image = await current.getCover(signal)
    if (signal.aborted) return
    image.alt = '作品封面'
    image.style.width = '100%'
    host.replaceChildren(image)
  } catch {
    if (!signal.aborted) host.textContent = '暂无封面'
  }
})
</script>

<template>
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
            @update:value="error = ''"
          />
          <NButton type="primary" attr-type="submit" :disabled="!input.trim()">解析</NButton>
        </NInputGroup>
      </form>

      <NAlert v-if="error" type="error" role="alert">{{ error }}</NAlert>
      <NSpin v-else-if="loading" size="small" description="正在获取作品信息…" />
      <p v-else-if="!album">阅读章节前，请先配置 Header Editor</p>

      <template v-if="album">
        <NThing content-indented :title="album.name || '未命名作品'" :description="'JM' + album.id">
          <template #avatar>
            <div ref="coverHost" style="width: 96px; min-height: 128px"></div>
          </template>
          <NFlex vertical size="small">
            <NFlex align="center" size="small">
              作者
              <span v-if="!album.authors.length">未知</span>
              <NTag v-for="(author, i) in album.authors" :key="i" type="info" :style="tagStyle">
                {{ author }}
              </NTag>
            </NFlex>
            <NFlex v-if="album.tags.length" align="center" size="small">
              标签
              <NTag v-for="(tag, i) in album.tags" :key="i" :style="tagStyle">{{ tag }}</NTag>
            </NFlex>
          </NFlex>
          <p v-if="typeof album.raw.description === 'string' && album.raw.description.trim()">
            简介 {{ album.raw.description }}
          </p>
          <RouterLink
            v-if="matchedChapter && catalog.length > 1"
            :to="viewerRoute(matchedChapter.chapterId)"
          >
            阅读第 {{ matchedChapter.number }} 章
          </RouterLink>
        </NThing>

        <NFlex align="center">
          章节目录（共 {{ catalog.length }} 章）
          <NButton v-if="catalog.length > 1" size="small" @click="reversed = !reversed">
            {{ reversed ? '正序排列' : '倒序排列' }}
          </NButton>
        </NFlex>
        <RouterLink
          v-for="entry in catalog"
          :key="entry.chapterId"
          :to="viewerRoute(entry.chapterId)"
        >
          第 {{ entry.number }} 章 {{ entry.title }}（JM{{ entry.chapterId }}）
        </RouterLink>
      </template>
    </NFlex>
  </NCard>
</template>
