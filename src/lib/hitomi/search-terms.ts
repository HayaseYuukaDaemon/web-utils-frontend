export const namespaces = [
  'artist',
  'group',
  'series',
  'character',
  'type',
  'language',
  'female',
  'male',
  'tag',
]

// 同一 OR 组共享 value。删掉组首时，下一项仍属于原组。
export function searchTags(query: string) {
  const groups = query.match(/\S+(?:\s+OR\s+\S+)*/gi) ?? []
  return groups.flatMap((group, i) =>
    group.split(/\s+OR\s+/i).map((term, j) => ({
      value: String(i),
      label: j ? 'OR ' + term : term,
    })),
  )
}

export function joinTags(tags: { value: string; label: string }[]) {
  return tags
    .map(({ value, label }, i) =>
      value === tags[i - 1]?.value ? label : label.replace(/^OR /, ''),
    )
    .join(' ')
}

export function splitKeywords(input: string) {
  // 末尾的空格表示开始输入下一个词，此时不再补全前一个词。
  const text = input.trimStart().replace(/\s+/g, ' ')
  const start = text.lastIndexOf(' ') + 1
  return { text: text.trimEnd(), prefix: text.slice(0, start), word: text.slice(start) }
}

export function keywordError(text: string) {
  for (const word of text.toLowerCase().split(/\s+/)) {
    if (word === 'or' || word.startsWith('-')) return '请用上方选项设置 OR 或排除条件'
    if (namespaces.some((ns) => word.startsWith(ns + ':'))) return '请选择「标签」并指定属性'
  }
  return ''
}
