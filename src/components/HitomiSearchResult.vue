<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { NButton, NFlex, NSkeleton, NTag, NText, NThing, useMessage } from 'naive-ui'
import type { GalleryInfo } from '@/lib/hitomi'
import { SourceID } from '@/lib/types'
import { currentGallery } from '@/stores/hitomi'
import { getDMBConfigs } from '@/main'
import { requestComic } from '@/components/dmb'

export interface SearchItem {
  id: number
  info?: GalleryInfo
  cover?: string
  error?: string
}

const { item } = defineProps<{ item: SearchItem }>()
defineEmits<{ coverError: [] }>()

const message = useMessage()

const groups = computed(() => {
  const { artists = [], tags = [] } = item.info ?? {}
  const rows = new Map([['作者', artists.length ? artists : ['未知作者']]])
  for (const { group = '标签', content } of tags) {
    const row = rows.get(group)
    if (row) row.push(content)
    else rows.set(group, [content])
  }
  return rows
})

function dmbSubmitButton() {
  requestComic(SourceID.hitomi, item.id.toString()).then(() => message.info(`Hitomi ID ${item.id} 已提交`)).catch((e) => message.error(e instanceof Error ? e.message : String(e)))
}
</script>

<template>
  <NThing content-indented style="overflow-wrap: anywhere">
    <template #avatar>
      <NFlex vertical class="poster" :size="6">
        <NFlex class="cover" align="center" justify="center">
          <NText v-if="item.error" depth="3">加载失败</NText>
          <img v-else-if="item.cover" :src="item.cover" alt="" @error="$emit('coverError')" />
          <NSkeleton v-else height="100%" />
        </NFlex>
        <NFlex justify="space-around" :size="2">
          <NText tag="small" depth="3">#{{ item.id }}</NText>
          <NText v-if="item.info" tag="small" depth="3">{{ item.info.hashes.length }} 页</NText>
        </NFlex>
      </NFlex>
    </template>
    <template #header>
      <NButton v-if="getDMBConfigs().host" @click="dmbSubmitButton">DMB</NButton>
      <RouterLink v-if="item.info" :to="{ name: 'hitomiviewer', query: { id: item.id } }" style="padding: 0"
        @click="currentGallery = item.info">
        {{ item.info.title || '未命名作品' }}
      </RouterLink>
      <NText v-else-if="item.error" type="error">{{ item.error }}</NText>
      <NSkeleton v-else text width="10em" />
    </template>
    <NFlex v-if="item.info" vertical :size="6">
      <NFlex v-for="[name, tags] in groups" :key="name" :wrap="false" size="small">
        <NText depth="3" class="label">{{ name }}</NText>
        <NFlex :size="4">
          <NTag v-for="(tag, i) in tags" :key="i" :type="name === '作者' ? 'info' : 'default'" size="small" class="tag">
            {{ tag }}
          </NTag>
        </NFlex>
      </NFlex>
    </NFlex>
    <NSkeleton v-else-if="!item.error" text :repeat="3" />
  </NThing>
</template>

<style scoped>
.poster {
  width: clamp(80px, 24vw, 164px);
}

.cover {
  aspect-ratio: 3 / 4;
}

.cover img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.label {
  flex: 0 0 3.75em;
  font-size: 13px;
  white-space: nowrap;
}

.tag {
  white-space: normal;
  height: auto;
  line-height: inherit;
}
</style>
