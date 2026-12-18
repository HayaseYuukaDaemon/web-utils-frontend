<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { NResult, NSpin, useMessage } from 'naive-ui'
import ComicViewer from '@/components/ComicViewer.vue'
import { getChapter, type Page } from '@/lib/jmcomic'
import { currentAlbum } from '@/stores/jmcomic'

const route = useRoute()
const message = useMessage()
const pages = shallowRef<Page[]>()
const globalError = ref('')

function pageAt(index: number): Page {
    const page = pages.value?.[index]
    if (!page) throw new Error('无效的页码')
    return page
}

function loadPage(index: number, signal: AbortSignal): Promise<Blob> {
    return pageAt(index).getBlob(signal)
}

function drawPage(index: number, bitmap: ImageBitmap, canvas: HTMLCanvasElement) {
    pageAt(index).draw(bitmap, canvas)
}

watch(() => route.query.jmid, async (id, _, onCleanup) => {
    const controller = new AbortController()
    const { signal } = controller
    onCleanup(() => controller.abort())
    pages.value = undefined
    globalError.value = ''
    try {
        if (typeof id !== 'string' || !id) throw new Error('无效的 JMID')
        const entry = currentAlbum.value?.getCatalog().find(item => item.chapterId === id)
        // 使用阅览器自己的 signal，避免继承解析页已经取消的请求。
        const options = {
            signal,
            onFallback() {
                const notice = message.info('章节模板直连失败，正在尝试通过反向代理加载')
                onCleanup(() => notice.destroy())
            },
        }
        const chapter = entry ? await entry.getChapter(options) : await getChapter(id, options)
        if (!signal.aborted) pages.value = chapter.getPages()
    } catch (err) {
        if (!signal.aborted)
            globalError.value = err instanceof Error ? err.message : String(err)
    }
}, { immediate: true })
</script>

<template>
    <ComicViewer v-if="pages" :page-count="pages.length" :load-page="loadPage" :draw-page="drawPage" />
    <div v-else-if="!globalError" class="loading" role="status">
        <NSpin size="large" description="正在加载章节…" />
    </div>
    <NResult v-else status="500" title="发生错误" :description="globalError" />
</template>

<style scoped>
.loading {
    display: grid;
    place-items: center;
    height: 100dvh;
}
</style>
