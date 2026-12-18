<script setup lang="ts">
import { computed, h, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'
import {
  type AutoCompleteOption,
  NAutoComplete,
  NButton,
  NCheckbox,
  NDynamicTags,
  NEl,
  NEllipsis,
  NFlex,
  NInput,
  NPopover,
  NRadioButton,
  NRadioGroup,
  NSelect,
  NText,
} from 'naive-ui'
import {
  joinTags,
  keywordError,
  namespaces,
  searchTags,
  splitKeywords,
} from '@/lib/hitomi/search-terms'
import { suggest, type Suggestion } from '@/lib/hitomi/suggest'

const query = defineModel<string>({ required: true })
defineEmits<{ search: [] }>()
const tags = computed({
  get: () => searchTags(query.value),
  set: (items) => {
    query.value = joinTags(items)
  },
})
const canSearch = computed(() => tags.value.some((tag) => !tag.label.startsWith('-')))
const fields = namespaces.map((value) => ({ label: value, value }))
const editor = useTemplateRef('editor')
const show = ref(false)
const isTag = ref(false)
const namespace = ref<string | null>(null)
const content = ref('')
const or = ref(false)
const negative = ref(false)

const canJoin = computed(() => {
  const last = tags.value.at(-1)
  return last && !last.label.startsWith('-') && !negative.value
})
const input = computed(() => {
  if (!isTag.value) return splitKeywords(content.value)
  const text = content.value.trim().replace(/\s+/g, '_')
  return { text, prefix: '', word: text }
})
const error = computed(() => (isTag.value ? '' : keywordError(input.value.text)))
const field = computed(() => (isTag.value ? namespace.value : 'global'))
const term = computed(() => {
  const { text } = input.value
  if (!field.value || !text || error.value) return ''
  return isTag.value ? `${field.value}:${text}` : text
})
const options = shallowRef<AutoCompleteOption[]>([])

function suggestionOptions(suggestions: Suggestion[], prefix: string) {
  const list = suggestions.map(({ content, namespace, count }) => ({
    value: `${prefix}${namespace}:${content.replace(/\s+/g, '_')}`,
    label: content,
    detail: (isTag.value ? '' : namespace + ' · ') + count.toLocaleString(),
  }))
  // NAutoComplete 默认选中首项，按回车时优先保留输入的原词。
  if (!term.value || !list.length) return list
  const exact = list.find((option) => option.value === term.value)
  const first = exact ?? { value: term.value, label: content.value.trim(), detail: '按原词添加' }
  return [first, ...list.filter((option) => option !== exact)]
}

function renderLabel({ label, detail }: AutoCompleteOption) {
  return h(NFlex, { align: 'center', wrap: false, justify: 'space-between', size: 'small' }, () => [
    h(NEllipsis, { tooltip: false }, () => label),
    h(NText, { tag: 'small', depth: 3 }, () => detail),
  ])
}

watch([show, field, input, error], ([visible, ns, { word, prefix }, invalid], _, onCleanup) => {
  options.value = []
  if (!visible || !ns || invalid || (ns === 'global' && !word)) return
  const controller = new AbortController()
  const timer = setTimeout(async () => {
    const results = await suggest(ns, word, controller.signal)
    if (!controller.signal.aborted) options.value = suggestionOptions(results, prefix)
  }, 200)
  onCleanup(() => {
    clearTimeout(timer)
    controller.abort()
  })
})

function focusEditor() {
  nextTick(() => editor.value?.focus())
}

function open() {
  if (show.value) return
  isTag.value = false
  or.value = false
  negative.value = false
  namespace.value = null
  content.value = ''
  show.value = true
  focusEditor()
}

function add(value: string) {
  if (!value) return
  const condition = negative.value ? '-' + value : value
  const prefix = or.value && canJoin.value ? ' OR ' : ' '
  query.value = query.value ? query.value + prefix + condition : condition
  show.value = false
}
</script>

<template>
  <NPopover
    trigger="manual"
    :show="show"
    :animated="false"
    placement="bottom-start"
    :show-arrow="false"
    width="trigger"
    style="max-width: 340px"
    @clickoutside="show = false"
  >
    <template #trigger>
      <NEl class="search-box">
        <NDynamicTags
          v-model:value="tags"
          type="primary"
          align="center"
          :wrap-item="false"
          tag-style="white-space: normal; overflow-wrap: anywhere; height: auto; min-height: 28px"
        >
          <template #trigger>
            <NInput
              readonly
              :bordered="false"
              style="flex: 1 1 10em; min-width: 0"
              placeholder="＋ 添加搜索条件"
              :input-props="{
                'aria-label': '添加搜索条件',
                'aria-haspopup': 'dialog',
                'aria-expanded': show,
              }"
              @focus="open"
              @click="open"
              @keydown.enter.prevent="open"
            />
            <NButton type="primary" :disabled="!canSearch" @click="$emit('search')">搜索</NButton>
          </template>
        </NDynamicTags>
      </NEl>
    </template>
    <form
      aria-label="添加搜索条件"
      role="dialog"
      @submit.prevent="add(term)"
      @keydown.esc="show = false"
    >
      <NFlex vertical>
        <NFlex align="center">
          <NRadioGroup v-model:value="isTag" size="small" @update:value="negative = false">
            <NRadioButton :value="false">关键词</NRadioButton>
            <NRadioButton :value="true">标签</NRadioButton>
          </NRadioGroup>
          <NSelect
            v-model:value="namespace"
            style="flex: 1 1 125px"
            size="small"
            :disabled="!isTag"
            :options="fields"
            :theme-overrides="{ peers: { InternalSelectMenu: { height: '320px' } } }"
            :to="false"
            placeholder="标签属性"
            @update:value="focusEditor"
          />
        </NFlex>
        <NFlex align="center" justify="space-between" :size="4">
          <NCheckbox v-model:checked="or" size="small" :disabled="!canJoin">与前一项 OR</NCheckbox>
          <NCheckbox v-model:checked="negative" size="small" :disabled="!isTag || or">
            负向标签
          </NCheckbox>
          <NButton text @click="show = false">取消</NButton>
        </NFlex>
        <NAutoComplete
          ref="editor"
          :value="content"
          :options="options"
          :render-label="renderLabel"
          :menu-props="{ style: { transition: 'none' } }"
          :to="false"
          :get-show="() => true"
          :disabled="isTag && !namespace"
          :placeholder="isTag ? '输入标签内容' : '输入关键词'"
          :input-props="{ 'aria-label': isTag ? '标签内容' : '关键词', enterkeyhint: 'done' }"
          :status="error ? 'error' : undefined"
          clearable
          @update:value="content = $event ?? ''"
          @select="add"
        >
          <template #suffix>
            <NButton
              text
              type="primary"
              attr-type="submit"
              :disabled="!term"
              style="margin-left: 6px"
            >
              添加
            </NButton>
          </template>
        </NAutoComplete>
        <NText v-if="error" type="error">{{ error }}</NText>
      </NFlex>
    </form>
  </NPopover>
  <NText v-if="tags.length && !canSearch" type="warning">请至少添加一个非负向条件</NText>
</template>

<style scoped>
.search-box {
  padding: 4px;
  border: 1px solid var(--border-color);
  border-radius: var(--border-radius);
}
.search-box:focus-within {
  border-color: var(--primary-color);
}
form :deep(.n-auto-complete-menu .n-base-select-option__content) {
  flex: 1;
}
</style>
