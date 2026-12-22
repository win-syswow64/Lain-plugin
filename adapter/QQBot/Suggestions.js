export function suggestions (items) {
  if (items === undefined) return undefined
  if (!Array.isArray(items) || !items.length || items.length > 3) throw new RangeError('自动建议需要 1 至 3 条')
  return items.map(item => {
    const value = typeof item === 'string' ? item : item?.text
    const text = typeof value === 'string' ? value.trim() : ''
    if (!text || Array.from(text).length > 20) throw new RangeError('自动建议不能为空或超过 20 个字符')
    return { text }
  })
}
