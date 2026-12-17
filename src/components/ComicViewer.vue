<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowReactive,
  useTemplateRef,
  watch,
} from 'vue'
import {
  NButton,
  NButtonGroup,
  NEmpty,
  NIcon,
  NInputNumber,
  NLayoutFooter,
  NPopover,
  NProgress,
  NResult,
  NScrollbar,
  NSpin,
  NText,
  useThemeVars,
} from 'naive-ui'

/** 一个实例对应一份文档。切换作品或章节时用 :key 更换实例，所有索引从 0 开始。 */
export interface ComicViewerProps {
  pageCount: number
  /** 返回压缩图片数据。抢占预读、超时和卸载都会取消 signal。 */
  loadPage: (index: number, signal: AbortSignal) => Promise<Blob>
  /** 同步绘制到已按原图尺寸初始化的画布。返回后组件会关闭 bitmap。 */
  drawPage?: (index: number, bitmap: ImageBitmap, canvas: HTMLCanvasElement) => void
  /** 每页下载时限，单位毫秒。 */
  timeoutMs?: number
}

export interface ComicViewerProgress {
  total: number
  ready: number
  pending: number
  failed: number
  bytes: number
}

export interface ComicViewerError {
  index: number
  phase: 'load' | 'decode' | 'draw'
  error: Error
}

const props = withDefaults(defineProps<ComicViewerProps>(), { timeoutMs: 30_000 })
/** 可选 v-model:page-index 控制目标页，rendered 表示该页已实际画出。 */
const pageIndex = defineModel<number>('pageIndex', { default: 0 })
const emit = defineEmits<{
  rendered: [index: number]
  progress: [progress: ComicViewerProgress]
  error: [failure: ComicViewerError]
}>()
defineSlots<{ toolbar?: (props: { pageIndex: number }) => unknown }>()

const theme = useThemeVars()
const reader = useTemplateRef('reader')
const viewport = useTemplateRef('viewport')
const canvas = useTemplateRef('canvas')
const count = computed(() =>
  Number.isSafeInteger(props.pageCount) ? Math.max(0, props.pageCount) : 0,
)
const current = computed(() => {
  const index = Number.isSafeInteger(pageIndex.value) ? pageIndex.value : 0
  return Math.max(0, Math.min(index, count.value - 1))
})
const step = ref(1)
const visible = ref(false)
const toolbarVisible = ref(true)
const compactActions = ref(false)
let resizeObserver: ResizeObserver | undefined

// 串行预读一章。只保存压缩 Blob，当前页和后台预读共用同一个请求。
const blobs = shallowReactive(new Map<number, Blob>())
const failures = shallowReactive(new Map<number, Error>())
const queue = new Set<number>()
const bytes = ref(0)
let active: { index: number; controller: AbortController; timer: number } | undefined
const progress = computed<ComicViewerProgress>(() => ({
  total: count.value,
  ready: blobs.size,
  pending: count.value - blobs.size - failures.size,
  failed: failures.size,
  bytes: bytes.value,
}))
const failure = computed(() => failures.get(current.value))
watch(progress, (value) => emit('progress', value), { immediate: true, flush: 'post' })

function fail(index: number, phase: ComicViewerError['phase'], cause: unknown) {
  const error = cause instanceof Error ? cause : new Error(String(cause))
  const blob = blobs.get(index)
  if (blob) {
    bytes.value -= blob.size
    blobs.delete(index)
  }
  failures.set(index, error)
  emit('error', { index, phase, error })
}

function cancelActive() {
  if (!active) return
  const { controller, timer } = active
  active = undefined
  clearTimeout(timer)
  controller.abort()
}

async function preload() {
  if (active || !queue.size) return
  const index = queue.has(current.value) ? current.value : queue.values().next().value
  if (index === undefined) return
  queue.delete(index)
  const controller = new AbortController()
  const timer = window.setTimeout(() => {
    // 即使来源未响应取消信号，超时后也要让下一页继续加载。
    cancelActive()
    fail(index, 'load', new Error('图片加载超时'))
    void preload()
  }, props.timeoutMs)
  active = { index, controller, timer }
  try {
    const blob = await props.loadPage(index, controller.signal)
    if (controller.signal.aborted) return
    if (!blob.size) throw new Error('图片内容为空')
    blobs.set(index, blob)
    bytes.value += blob.size
  } catch (error) {
    if (!controller.signal.aborted) fail(index, 'load', error)
  } finally {
    if (!controller.signal.aborted) {
      clearTimeout(timer)
      active = undefined
      queueMicrotask(preload)
    }
  }
}

function prioritizeCurrent() {
  if (active && queue.has(current.value)) {
    queue.add(active.index)
    cancelActive()
  }
  void preload()
}

function retry(indices: Iterable<number>) {
  for (const index of indices) {
    if (failures.delete(index)) queue.add(index)
  }
  prioritizeCurrent()
}

function clearCache() {
  cancelActive()
  queue.clear()
  blobs.clear()
  failures.clear()
  bytes.value = 0
}

function turn(direction: -1 | 1) {
  if (!count.value) return
  lastTap = undefined
  const delta = Number.isSafeInteger(step.value) && step.value > 0 ? step.value : 1
  pageIndex.value = Math.max(0, Math.min(current.value + direction * delta, count.value - 1))
}

function onKey(event: KeyboardEvent) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  if (
    !count.value ||
    (event.target instanceof Element &&
      event.target !== document.body &&
      !reader.value?.contains(event.target))
  )
    return
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey)
    return
  if (
    event.target instanceof Element &&
    event.target.closest('input, select, textarea, [contenteditable], [role="combobox"]')
  )
    return
  event.preventDefault()
  turn(event.key === 'ArrowLeft' ? -1 : 1)
}

onMounted(() => {
  resizeObserver = new ResizeObserver(([entry]) => {
    if (entry) compactActions.value = entry.contentRect.width <= 640
  })
  resizeObserver.observe(reader.value!)

  watch(
    count,
    (total) => {
      clearCache()
      for (let n = 0; n < total; n++) queue.add((current.value + n) % total)
      void preload()
    },
    { immediate: true },
  )

  watch(
    [pageIndex, count],
    () => {
      if (count.value && current.value !== pageIndex.value) pageIndex.value = current.value
      prioritizeCurrent()
    },
    { immediate: true },
  )

  watch([current, () => blobs.get(current.value)], async ([index, blob], _, onCleanup) => {
    visible.value = false
    resetView()
    if (!blob) return
    let stale = false
    onCleanup(() => {
      stale = true
    })
    let bitmap: ImageBitmap | undefined
    try {
      bitmap = await createImageBitmap(blob)
      const target = canvas.value
      if (stale || !target) return
      target.width = bitmap.width
      target.height = bitmap.height
      if (props.drawPage) {
        props.drawPage(index, bitmap, target)
      } else {
        const ctx = target.getContext('2d')
        if (!ctx) throw new Error('无法创建 Canvas 2D 上下文')
        ctx.drawImage(bitmap, 0, 0)
      }
      visible.value = true
      emit('rendered', index)
    } catch (error) {
      if (!stale) fail(index, bitmap ? 'draw' : 'decode', error)
    } finally {
      bitmap?.close()
    }
  })

  window.addEventListener('keydown', onKey)
  window.addEventListener('resize', resetView)
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  clearCache()
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('resize', resetView)
})

// 用 CSS 变换已绘制的画布。放大时保留指针下的图像位置，平移时限制在图像边缘。
type Point = { x: number; y: number }
const scale = ref(1)
const offset = ref<Point>({ x: 0, y: 0 })
const transform = computed(
  () => `translate(${offset.value.x}px, ${offset.value.y}px) scale(${scale.value})`,
)
const pointers = new Map<number, Point>()
const tapMoveThreshold = 8
let start: (Point & { time: number; moved: boolean }) | undefined
let lastTap: (Point & { time: number }) | undefined

function resetView() {
  scale.value = 1
  offset.value = { x: 0, y: 0 }
  pointers.clear()
  start = lastTap = undefined
}

function zoom(factor: number, from: Point = { x: 0, y: 0 }, to = from) {
  lastTap = undefined
  const view = viewport.value
  const image = canvas.value
  if (!view || !image || !visible.value) return
  const next = Math.min(6, Math.max(1, scale.value * factor))
  const ratio = next / scale.value
  function limit(value: number, size: number, frame: number) {
    const max = Math.max(0, (size * next - frame) / 2)
    return Math.min(max, Math.max(-max, value))
  }
  offset.value = {
    x: limit(to.x + (offset.value.x - from.x) * ratio, image.clientWidth, view.clientWidth),
    y: limit(to.y + (offset.value.y - from.y) * ratio, image.clientHeight, view.clientHeight),
  }
  scale.value = next
}

function point(event: MouseEvent): Point {
  const rect = viewport.value!.getBoundingClientRect()
  return {
    x: event.clientX - rect.left - rect.width / 2,
    y: event.clientY - rect.top - rect.height / 2,
  }
}

function distance(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function center(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function pointerDown(event: PointerEvent) {
  if (event.button !== 0 || pointers.size >= 2) return
  viewport.value!.setPointerCapture(event.pointerId)
  const p = point(event)
  pointers.set(event.pointerId, p)
  start = pointers.size === 1 ? { ...p, time: event.timeStamp, moved: false } : undefined
  if (!start) lastTap = undefined
}

function pointerMove(event: PointerEvent) {
  const prev = pointers.get(event.pointerId)
  if (!prev) return
  const p = point(event)
  pointers.set(event.pointerId, p)
  if (pointers.size === 1) {
    // 记录整个轨迹，划出后回到起点也不算轻点。
    if (start && distance(start, p) >= tapMoveThreshold) start.moved = true
    if (scale.value > 1 && (!start || start.moved)) zoom(1, prev, p)
    return
  }
  for (const [id, other] of pointers) {
    if (id === event.pointerId) continue
    const before = distance(prev, other)
    if (before) zoom(distance(p, other) / before, center(prev, other), center(p, other))
  }
}

function pointerEnd(event: PointerEvent) {
  if (!pointers.delete(event.pointerId)) return
  const origin = start
  const previous = lastTap
  start = undefined
  lastTap = undefined
  if (!origin || event.type !== 'pointerup') return
  const p = point(event)
  const dx = p.x - origin.x
  if (scale.value === 1 && Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(p.y - origin.y) * 1.5) {
    turn(dx > 0 ? -1 : 1)
  } else if (
    !origin.moved &&
    distance(origin, p) < tapMoveThreshold &&
    event.timeStamp - origin.time <= 300
  ) {
    if (previous && event.timeStamp - previous.time <= 320 && distance(previous, p) <= 30) {
      toolbarVisible.value = !toolbarVisible.value
    } else {
      lastTap = { ...p, time: event.timeStamp }
    }
  }
}
</script>

<template>
  <section ref="reader" class="comic-viewer" aria-label="漫画阅览器">
    <div
      ref="viewport"
      class="viewport"
      :class="{ zoomed: scale > 1 }"
      :aria-busy="count > 0 && !visible && !failure"
      @wheel.prevent="$event.deltaY && zoom($event.deltaY < 0 ? 1.2 : 1 / 1.2, point($event))"
      @pointerdown="pointerDown"
      @pointermove="pointerMove"
      @pointerup="pointerEnd"
      @pointercancel="pointerEnd"
      @lostpointercapture="pointerEnd"
    >
      <canvas
        ref="canvas"
        :class="{ visible }"
        :style="{ transform }"
        role="img"
        :aria-label="`第 ${current + 1} 页`"
      />
      <div v-if="!visible" class="state" role="status">
        <NEmpty v-if="!count" description="暂无页面" />
        <NResult
          v-else-if="failure"
          status="error"
          size="small"
          :title="`第 ${current + 1} 页加载失败`"
          @pointerdown.stop
          @wheel.stop
        >
          <!-- 横屏下也为错误标题和重试按钮留出空间。 -->
          <NScrollbar style="max-height: clamp(1.6em, 100cqh - var(--toolbar-height) - 210px, 8em)">
            {{ failure.message }}
          </NScrollbar>
          <template #footer>
            <NButton type="primary" size="small" @click="retry([current])">重试本页</NButton>
          </template>
        </NResult>
        <NSpin v-else :description="`正在加载第 ${current + 1} 页…`" />
      </div>
    </div>

    <NLayoutFooter
      class="toolbar"
      bordered
      :inert="!toolbarVisible"
      @pointerdown="lastTap = undefined"
    >
      <div class="navigation">
        <NButton circle secondary aria-label="上一页" :disabled="!current" @click="turn(-1)">
          <template #icon>
            <NIcon>
              <svg
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                aria-hidden="true"
              >
                <path d="m12 4-6 6 6 6" />
              </svg>
            </NIcon>
          </template>
        </NButton>
        <NText class="pages" aria-live="polite">
          <NText type="primary" strong>{{ count ? current + 1 : 0 }}</NText> / {{ count }}
        </NText>
        <NButton
          circle
          secondary
          aria-label="下一页"
          :disabled="current >= count - 1"
          @click="turn(1)"
        >
          <template #icon>
            <NIcon>
              <svg
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                aria-hidden="true"
              >
                <path d="m8 4 6 6-6 6" />
              </svg>
            </NIcon>
          </template>
        </NButton>
        <NText class="step-label" depth="2">步长</NText>
        <NInputNumber
          class="step"
          :value="step"
          :min="1"
          :precision="0"
          :show-button="false"
          :input-props="{ inputmode: 'numeric', 'aria-label': '翻页步长' }"
          placeholder="1"
          @update:value="step = $event ?? 1"
        />
      </div>

      <div class="cache">
        <div class="summary">
          <NText depth="2">已缓存 {{ progress.ready }} / {{ count }}</NText>
          <NText depth="3">{{ (progress.bytes / 1048576).toFixed(1) }} MiB</NText>
          <NButton
            v-if="progress.failed"
            text
            type="error"
            size="tiny"
            @click="retry(failures.keys())"
          >
            重试失败页 ({{ progress.failed }})
          </NButton>
        </div>
        <NProgress
          class="cache-progress"
          type="line"
          :percentage="count ? (progress.ready / count) * 100 : 0"
          :show-indicator="false"
          :height="4"
          :processing="progress.pending > 0"
          :status="progress.failed ? 'warning' : progress.pending ? 'default' : 'success'"
          aria-label="图片缓存进度"
          :aria-valuetext="`已缓存 ${progress.ready} / ${count} 页`"
        />
      </div>

      <NButtonGroup>
        <NButton
          class="zoom-button"
          aria-label="缩小"
          :disabled="scale <= 1"
          @click="zoom(1 / 1.25)"
        >
          −
        </NButton>
        <NButton class="zoom-reset" aria-label="重置缩放" :disabled="!visible" @click="resetView">
          {{ Math.round(scale * 100) }}%
        </NButton>
        <NButton
          class="zoom-button"
          aria-label="放大"
          :disabled="scale >= 6 || !visible"
          @click="zoom(1.25)"
        >
          +
        </NButton>
      </NButtonGroup>
      <div v-if="$slots.toolbar" class="extra">
        <NPopover
          v-if="compactActions"
          trigger="click"
          placement="top-end"
          display-directive="show"
        >
          <template #trigger>
            <NButton circle secondary aria-label="更多操作">
              <template #icon>
                <NIcon>
                  <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                    <circle v-for="x in [4, 10, 16]" :key="x" :cx="x" cy="10" r="1.6" />
                  </svg>
                </NIcon>
              </template>
            </NButton>
          </template>
          <slot name="toolbar" :page-index="current" />
        </NPopover>
        <slot v-else name="toolbar" :page-index="current" />
      </div>
    </NLayoutFooter>
  </section>
</template>

<style scoped>
.comic-viewer {
  --toolbar-height: calc(60px + env(safe-area-inset-bottom));
  position: relative;
  overflow: clip;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100dvh;
  max-height: 100%;
  min-height: 0;
  background: v-bind('theme.bodyColor');
  color: v-bind('theme.textColor2');
  font-size: v-bind('theme.fontSize');
  font-variant-numeric: tabular-nums;
  container-type: inline-size;
}

.viewport {
  flex: 1;
  min-height: 0;
  container-type: size;
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
  overflow: hidden;
  touch-action: none;
  user-select: none;
}

.zoomed {
  cursor: grab;
}
.zoomed:active {
  cursor: grabbing;
}

canvas {
  grid-area: 1 / 1;
  visibility: hidden;
  max-width: 100%;
  max-height: 100%;
}
.visible {
  visibility: visible;
}

.state {
  grid-area: 1 / 1;
  max-width: min(90%, 460px);
  max-height: calc(100% - var(--toolbar-height));
  margin-bottom: var(--toolbar-height);
  overflow: auto;
  overflow-wrap: anywhere;
  text-align: center;
}

.toolbar {
  /* 浮层不参与画布布局，切换时保留缩放比例和拖动位置。 */
  position: absolute;
  inset: auto 0 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 16px calc(10px + env(safe-area-inset-bottom));
}

.toolbar[inert] {
  transform: translateY(100%);
}

@media (prefers-reduced-motion: no-preference) {
  .toolbar {
    transition: transform 160ms ease-out;
  }
}

.navigation,
.summary {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pages {
  min-width: 4.8em;
  text-align: center;
  white-space: nowrap;
}

.step-label {
  white-space: nowrap;
  margin-left: 4px;
}

.step {
  width: 60px;
}

.cache {
  flex: 1;
  min-width: 0;
  max-width: 520px;
  font-size: v-bind('theme.fontSizeSmall');
}

.summary {
  justify-content: space-between;
  margin-bottom: 5px;
}

.zoom-button {
  width: 36px;
  font-size: 18px;
}

.zoom-reset {
  width: 64px;
}

.extra {
  min-width: 0;
  max-width: 25%;
}

@container (max-width: 860px) {
  .toolbar {
    box-sizing: border-box;
    height: var(--toolbar-height);
    padding: 0 10px env(safe-area-inset-bottom);
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    grid-template-rows: 34px 16px;
    align-content: center;
    gap: 2px 0;
  }
  .cache {
    grid-column: 1 / -1;
    grid-row: 2;
    display: grid;
    grid-auto-flow: column;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    max-width: none;
    font-size: 11px;
    line-height: 16px;
    white-space: nowrap;
  }
  .summary {
    display: contents;
  }
  .cache-progress {
    grid-column: 2;
    grid-row: 1;
  }
  .extra {
    max-width: 100%;
    margin-left: 8px;
  }
}

@container (max-width: 480px) {
  .toolbar {
    padding-inline: 8px;
    font-size: 12px;
  }
  .navigation {
    gap: 4px;
    padding-right: 4px;
  }
  .pages {
    min-width: 4.2em;
  }
  .step {
    width: 42px;
  }
  .step :deep(.n-input-wrapper) {
    padding-inline: 4px;
  }
  .step :deep(input) {
    text-align: center;
  }
  .zoom-button,
  .zoom-reset {
    padding-inline: 0;
  }
  .zoom-button {
    width: 32px;
  }
  .zoom-reset {
    width: 50px;
    font-size: 12px;
  }
  .extra {
    margin-left: 5px;
  }
}

@container (max-width: 384px) {
  .toolbar:has(.extra) .step-label {
    display: none;
  }
}

@container (max-width: 350px) {
  .step-label {
    display: none;
  }
  .toolbar {
    padding-inline: 5px;
  }
  .navigation {
    gap: 2px;
  }
  .pages {
    min-width: 3.5em;
  }
  .step {
    width: 36px;
  }
  .zoom-button {
    width: 28px;
  }
  .zoom-reset {
    width: 44px;
  }
}
</style>
