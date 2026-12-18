<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NButton, NInput, NInputGroup, NSpin, NText, useMessage } from 'naive-ui'
import ComicViewer from '@/components/ComicViewer.vue'
import { getGallery, type Gallery } from '@/lib/hitomi'
import { currentGallery } from '@/stores/hitomi'

const route = useRoute()
const router = useRouter()
const message = useMessage()
const galleryId = computed(() => route.query.id ?? route.query.hitomi_id)
const gallery = shallowRef<Gallery>()
const input = ref('')
const loading = ref(false)
const error = ref('')
const retry = ref(0)

function openGallery() {
  const id = input.value.trim()
  if (!id) return
  if (id === galleryId.value) retry.value++
  else router.push({ name: 'hitomiviewer', query: { id } })
}

watch(
  [galleryId, retry],
  async ([id], _, onCleanup) => {
    gallery.value = undefined
    error.value = ''
    input.value = typeof id === 'string' ? id : ''
    loading.value = false
    if (id == null) return

    const controller = new AbortController()
    const { signal } = controller
    onCleanup(() => controller.abort())
    loading.value = true
    try {
      const cached = currentGallery.value
      const source = cached && String(cached.id) === input.value ? cached : input.value
      const result = await getGallery(source, signal, () => {
        if (signal.aborted) return
        const notice = message.info(
          '图片直连失败，已为本画廊启用反向代理。请检查 Header Editor 配置。',
        )
        onCleanup(() => notice.destroy())
      })
      if (!signal.aborted) gallery.value = result
    } catch (cause) {
      if (signal.aborted) return
      if (cause instanceof DOMException && cause.name === 'TimeoutError') {
        error.value = '加载画廊超时，请重试'
      } else {
        error.value = cause instanceof Error ? cause.message : String(cause)
      }
    } finally {
      if (!signal.aborted) loading.value = false
    }
  },
  { immediate: true },
)
</script>

<template>
  <ComicViewer
    v-if="gallery"
    :key="gallery.id"
    :page-count="gallery.pageCount"
    :load-page="gallery.loadPage"
  >
    <template #toolbar>
      <NButton
        tag="a"
        :href="`https://hitomi.la/galleries/${gallery.id}.html`"
        target="_blank"
        rel="noopener noreferrer"
        secondary
      >
        作品详情
      </NButton>
    </template>
  </ComicViewer>
  <main v-else class="state">
    <NSpin v-if="loading" role="status" size="large" description="正在加载 Hitomi 画廊…" />
    <form v-else @submit.prevent="openGallery">
      <h1>Hitomi 阅览器</h1>
      <NInputGroup>
        <NInput
          v-model:value="input"
          clearable
          placeholder="输入画廊 ID"
          :input-props="{ 'aria-label': '画廊 ID', inputmode: 'numeric', enterkeyhint: 'go' }"
        />
        <NButton type="primary" attr-type="submit" :disabled="!input.trim()">
          {{ error && input.trim() === galleryId ? '重试' : '阅读' }}
        </NButton>
      </NInputGroup>
      <NText v-if="error" role="alert" type="error">{{ error }}</NText>
    </form>
  </main>
</template>

<style scoped>
.state {
  display: grid;
  place-items: center;
  min-height: 100dvh;
  padding: 20px;
}

form {
  display: grid;
  gap: 16px;
  width: min(100%, 380px);
}

h1 {
  font-size: 24px;
  font-weight: 600;
}
</style>
