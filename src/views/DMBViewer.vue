<script setup lang="ts">
import { getComic, type DMBPage } from '@/components/dmb';
import { NResult, NSpin } from 'naive-ui';
import { useRoute } from 'vue-router';
import { ref, shallowRef, watch } from 'vue';
import ComicViewer from '@/components/ComicViewer.vue'

const pages = shallowRef<DMBPage[]>()
const globalError = ref()
const route = useRoute()

function pageAt(index: number): DMBPage {
    const page = pages.value?.[index]
    if (!page) throw new Error('无效的页码')
    return page
}

watch(() => route.query.id, async (id, _, onCleanup) => {
    const controller = new AbortController()
    const { signal } = controller
    onCleanup(() => controller.abort())
    pages.value = undefined
    globalError.value = ''
    try {
        if (typeof id !== 'string' || !id) throw new Error('无效的 ID')
        const dmbId = parseInt(id)
        if (Number.isNaN(dmbId)) {
            throw Error('无效 ID')
        }
        const comic = await getComic(dmbId)
        pages.value = comic.pages
    } catch (err) {
        if (!signal.aborted)
            globalError.value = err instanceof Error ? err.message : String(err)
    }
}, { immediate: true })

async function loadPage(index: number, signal: AbortSignal): Promise<Blob> {
    return pageAt(index).getBlob(signal)
}

</script>
<template>
    <ComicViewer v-if="pages" :page-count="pages.length" :load-page="loadPage" />
    <div v-else-if="!globalError" class="loading" role="status">
        <NSpin size="large" description="正在加载章节…" />
    </div>
    <NResult v-else status="500" title="发生错误" :description="globalError" />
</template>