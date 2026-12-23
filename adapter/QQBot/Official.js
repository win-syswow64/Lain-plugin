// Official v2 payloads may use Unix seconds, Unix milliseconds or RFC3339.
export function unixTime (value, fallback = Math.floor(Date.now() / 1000)) {
  const n = typeof value === 'number' || /^\d+(\.\d+)?$/.test(value) ? Number(value) : Date.parse(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n < 1e11 ? n : n / 1000) : fallback
}

export function parseInteraction (payload, sdk) {
  const scene = payload.scene || ['guild', 'group', 'c2c'][payload.chat_type]
  const resolved = payload.data?.resolved || {}
  const operator = scene === 'group' ? payload.group_member_openid
    : scene === 'guild' ? resolved.user_id : payload.user_openid
  return {
    ...payload, bot: sdk, scene, notice_type: scene === 'c2c' ? 'friend' : scene,
    notice_id: payload.id, operator_id: operator, group_id: payload.group_openid,
    time: unixTime(payload.timestamp), sub_type: 'action', replied: false,
    async reply (code = 0) {
      if (this.replied || ![11, 12].includes(Number(payload.type ?? payload.data?.type))) return false
      this.replied = true
      return sdk.replyAction(payload.id, code)
    }
  }
}

// Preserve source data separately. Quoted/forwarded content must never become a command.
export function attachment (file) {
  const mime = String(file.content_type || '').split('/')[0]
  const type = file.voice_wav_url || mime === 'audio' ? 'record'
    : ['image', 'video'].includes(mime) ? mime : 'file'
  const link = file.voice_wav_url || file.url || ''
  const url = link && !/^https?:\/\//i.test(link) ? 'https://' + link.replace(/^\/\//, '') : link
  return { ...file, type, name: file.filename || file.name, url, file: url, asr: file.asr_refer_text }
}

export function enrichMessage (e, payload) {
  e.qqbot_message_type = payload.message_type
  e.qqbot_payload = payload
  e.time = unixTime(payload.timestamp ?? e.timestamp)
  const elements = Array.isArray(payload.msg_elements) ? payload.msg_elements : []
  const parts = item => [
    ...(item.content?.trim() ? [{ type: 'text', text: item.content }] : []),
    ...(item.attachments || []).filter(Boolean).map(attachment),
    ...(item.ark_data ? [{ type: 'json', data: JSON.stringify(item.ark_data), ark: item.ark_data }] : [])
  ]
  // SDK strips MIME types, treats text/plain as commands and may prefix protocol-relative URLs twice.
  if (!Array.isArray(payload.message) && Array.isArray(payload.attachments)) {
    const files = payload.attachments.filter(x => x?.url || x?.voice_wav_url)
    const start = e.message.length - files.length
    if (files.length && start >= 0 && e.message.slice(start).every(x => x?.url)) {
      e.message = [...e.message.slice(0, start), ...files.map(attachment)]
    }
  }
  if (payload.ark_data && !e.message.some(x => x.type === 'json')) {
    e.message.push(...parts({ ark_data: payload.ark_data }))
  }
  if (elements.length) {
    e.qqbot_elements = elements.filter(Boolean).map(item => ({ ...item, message: parts(item) }))
    // Only use parallel elements when the SDK did not already supply the body.
    if (Number(payload.message_type) === 101 && !e.message.some(x => x.type !== 'text' || x.text?.trim())) {
      e.message = e.qqbot_elements.flatMap(x => x.message)
    }
    if (Number(payload.message_type) === 102) {
      e.forward_messages = e.qqbot_elements
      if (!e.message.some(x => x.type === 'forward')) e.message.push({ type: 'forward', content: e.forward_messages })
    }
    const ref = e.source?.qqbot_ref_msg_idx
    const quote = ref && (e.qqbot_elements.find(x => x.msg_idx === ref) ||
      (Number(payload.message_type) === 103 && e.qqbot_elements.length === 1 ? e.qqbot_elements[0] : undefined))
    if (quote) e.source = { ...e.source, message: quote.message, raw_message: quote.content || e.source.raw_message }
  }
}

// Keep ICQQ flag resolution within a single application. Never parse a flag into arbitrary IDs.
export class JoinRequests {
  constructor (adapter) {
    this.adapter = adapter
    this.pending = new Map()
  }

  remember (group, data) {
    if (!data.join_request_id || !data.member_openid || !group || data.auto_approved) return
    this.pending.set(String(data.join_request_id), { group, member: data.member_openid })
    if (this.pending.size > 2048) this.pending.delete(this.pending.keys().next().value)
  }

  async approve (flag, approve = true, reason = '', block = false) {
    const key = String(flag)
    const target = this.pending.get(key)
    if (!target || target.busy) throw new Error('QQBot 申请不存在、已处理或处理中，请刷新入群申请列表')
    if (typeof approve !== 'boolean' || typeof block !== 'boolean') throw new TypeError('审批与拉黑选项必须为布尔值')
    target.busy = true
    try {
      const result = await this.adapter.approveGroupJoinRequest(target.group, target.member, approve,
        { join_request_id: key, reject_reason: reason, add_to_member_blacklist: !approve && block })
      if (result === false) return false
      this.pending.delete(key)
      return true
    } finally { target.busy = false }
  }
}

export function management (sdk) {
  const panel = id => {
    if (typeof id !== 'string' || !id.trim() || ['.', '..'].includes(id)) throw new Error('指令面板 ID 无效')
    return '/v2/panels/' + encodeURIComponent(id)
  }
  const body = async response => (await response).data ?? true
  return {
    generateUrlLink: async callback_data => {
      const result = await body(sdk.request.post('/v2/generate_url_link', { callback_data }))
      if (!result?.data?.url) throw new Error('QQBot 分享链接响应缺少 data.url')
      return result.data.url
    },
    getMenu: () => body(sdk.request.get('/v2/menu')),
    setMenu: menu => body(sdk.request.put('/v2/menu', { menu })),
    getPanels: params => body(sdk.request.get('/v2/panels', { params })),
    getPanel: id => body(sdk.request.get(panel(id))),
    createPanel: data => body(sdk.request.post('/v2/panels', data)),
    updatePanel: (id, value) => body(sdk.request.put(panel(id), { panel: value })),
    deletePanel: id => body(sdk.request.delete(panel(id))),
    updatePanelTargets: (id, data) => body(sdk.request.put(panel(id) + '/target', data))
  }
}
