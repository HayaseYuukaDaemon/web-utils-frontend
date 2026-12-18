<script setup lang="ts">
import { computed, ref, shallowReactive, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
    NAlert,
    NButton,
    NCard,
    NEmpty,
    NFlex,
    NPagination,
    NSpin,
    NText,
    useMessage,
} from 'naive-ui'
import HitomiSearchInput from '@/components/HitomiSearchInput.vue'
import HitomiSearchResult, { type SearchItem } from '@/components/HitomiSearchResult.vue'
import { createThumbnailBatch, getGalleryInfo } from '@/lib/hitomi'
import { searchIds } from '@/lib/hitomi/search'

const route = useRoute()
const router = useRouter()
const message = useMessage()
const query = computed(() => (typeof route.query.q === 'string' ? route.query.q.trim() : ''))
const input = ref('')
const retry = ref(0)
const progress = ref('')
const error = ref('')
const pageSize = 10
const result = shallowRef<{
    ids: Uint32Array
    loadCover: ReturnType<typeof createThumbnailBatch>
}>()
const total = computed(() => result.value?.ids.length ?? 0)
const pageCount = computed(() => Math.ceil(total.value / pageSize))
const page = computed(() => {
    const n = Number(route.query.page)
    return Number.isSafeInteger(n) && n > 0 ? Math.min(n, pageCount.value || 1) : 1
})

const pagination = computed(() => ({
    page: page.value,
    pageCount: pageCount.value,
    pageSlot: 5,
    simple: pageCount.value > 99,
    themeOverrides: { inputWidthMedium: '80px' },
    onUpdatePage: turn,
}))

function submit() {
    const q = input.value
    if (q === query.value && page.value === 1) retry.value++
    else router.replace({ query: { q } })
}

function turn(n: number) {
    router.replace({ query: { q: query.value, page: n > 1 ? String(n) : undefined } })
    window.scrollTo(0, 0)
}

function displayError(cause: unknown) {
    if (cause instanceof DOMException && cause.name === 'TimeoutError') return '请求超时，请重试'
    return cause instanceof Error ? cause.message : String(cause)
}

watch(
    [query, retry],
    async ([q], _, onCleanup) => {
        input.value = q
        result.value = undefined
        error.value = ''
        progress.value = ''
        if (!q) return
        const controller = new AbortController()
        const { signal } = controller
        onCleanup(() => controller.abort())
        let notified = false
        function onFallback() {
            if (notified || signal.aborted) return
            notified = true
            const notice = message.info('直连失败，已启用反向代理。请检查 Header Editor 配置。')
            onCleanup(() => notice.destroy())
        }
        progress.value = '正在查询索引…'
        try {
            const ids = await searchIds(q, {
                signal,
                onFallback,
                onProgress(done, total) {
                    progress.value = `已查询 ${done} / ${total} 个搜索词`
                },
            })
            if (!signal.aborted) result.value = { ids, loadCover: createThumbnailBatch(onFallback) }
        } catch (cause) {
            if (!signal.aborted) error.value = displayError(cause)
        } finally {
            if (!signal.aborted) progress.value = ''
        }
    },
    { immediate: true },
)

const items = shallowRef<SearchItem[]>([])
const reload = ref(0)
const failed = computed(() => items.value.some((item) => item.error))

// 索引只返回 ID。切页时保留检索结果，只取消当前页的元数据与封面请求。
watch([result, page, reload], ([current, n], _, onCleanup) => {
    items.value = []
    if (!current?.ids.length) return
    const { ids, loadCover } = current
    const controller = new AbortController()
    const { signal } = controller
    const rows = Array.from(ids.subarray((n - 1) * pageSize, n * pageSize), (id) =>
        shallowReactive<SearchItem>({ id }),
    )
    items.value = rows
    onCleanup(() => {
        controller.abort()
        for (const row of rows) if (row.cover) URL.revokeObjectURL(row.cover)
    })
    const queue = rows.values()
    async function worker() {
        for (const row of queue) {
            if (signal.aborted) return
            try {
                const info = await getGalleryInfo(String(row.id), signal)
                if (signal.aborted) return
                row.info = info
                const blob = await loadCover(info, 0, 'big', signal)
                if (!signal.aborted) row.cover = URL.createObjectURL(blob)
            } catch (cause) {
                if (signal.aborted) return
                row.error = displayError(cause)
            }
        }
    }
    for (let i = 0; i < Math.min(3, rows.length); i++) void worker()
})
</script>

<template>
    <NFlex vertical class="search" role="main">
        <NCard title="Hitomi 搜索" size="small">
            <NFlex vertical size="large">
                <HitomiSearchInput v-model="input" @search="submit" />
                <NSpin v-if="progress" size="small" role="status" :description="progress" />
                <NAlert v-else-if="error" type="error" role="alert">
                    {{ error }} <NButton text @click="retry++">重试</NButton>
                </NAlert>
                <NEmpty v-else-if="result && !total" description="没有匹配的作品，请调整搜索条件" />
                <NFlex v-else-if="total" justify="space-between" align="center">
                    <NText depth="2" aria-live="polite">共 {{ total.toLocaleString() }} 部 · ID 降序</NText>
                    <NButton v-if="failed" text type="primary" @click="reload++">重新加载本页</NButton>
                    <NPagination v-if="pageCount > 1" v-bind="pagination" />
                </NFlex>
            </NFlex>
        </NCard>

        <NCard v-for="item in items" :key="item.id" tag="article" size="small">
            <HitomiSearchResult :item="item" @cover-error="item.error = '封面解码失败'" />
        </NCard>
        <NFlex v-if="pageCount > 1" justify="center">
            <NPagination v-bind="pagination" />
        </NFlex>
    </NFlex>
</template>

<style scoped>
.search {
    max-width: 1160px;
    margin: auto;
    padding: 12px;
}
</style>
