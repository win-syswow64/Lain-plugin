import { suggestions } from './Suggestions.js'

/** QQBot 官方 C2C stream_messages 会话。每次 update 传入完整内容快照。 */
export default class C2CStream {
  constructor ({ send, msgId, eventId, throttleMs = 500, logger = null, onClose = null }) {
    if (typeof send !== 'function') throw new TypeError('C2C stream 缺少发送函数')
    if (!msgId && !eventId) throw new Error('C2C stream 需要入站消息 ID')

    this.send = send
    this.msgId = String(msgId || '')
    this.eventId = String(eventId || '')
    this.msgSeq = Math.floor(Math.random() * 0x10000)
    this.throttleMs = Math.max(300, Number(throttleMs) || 500)
    this.logger = logger
    this.pendingText = ''
    this.lastSentText = ''
    this.lastFlushAt = 0
    this.streamMsgId = ''
    this.index = 0
    this.timer = null
    this.flushPromise = null
    this.completed = false
    this.onClose = onClose
  }

  /** 用完整 Markdown 快照替换当前流内容；中间更新按间隔合并。 */
  async update (fullText) {
    if (this.completed) return
    this.pendingText = String(fullText ?? '')

    if (this.flushPromise) return
    const remaining = this.throttleMs - (Date.now() - this.lastFlushAt)
    if (remaining <= 0) return this.flush(1)
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null
        if (!this.completed) this.flush(1).catch(error => this.logError(error))
      }, remaining)
    }
  }

  /** 发送最后一帧并结束 C2C 流。可传入最终完整快照。 */
  async complete (fullText, options = {}) {
    if (this.completed) return undefined
    const prompts = suggestions(Array.isArray(options) ? options : options.suggest_prompt)
    if (fullText !== undefined) this.pendingText = String(fullText ?? '')
    this.completed = true
    clearTimeout(this.timer)
    this.timer = null

    try {
      if (this.flushPromise) await this.flushPromise
      if (!prompts) return await this.flush(10)
      if (!this.streamMsgId || this.pendingText !== this.lastSentText) await this.flush(1)
      if (!this.streamMsgId) throw new Error('QQBot 流式自动建议缺少 stream_msg_id')
      return await this.flush(20, prompts)
    } finally { this.cleanup() }
  }

  /** 取消尚未发送的节流更新。已创建的 QQ 流需要 complete() 才能正常收尾。 */
  cancel () {
    this.completed = true
    clearTimeout(this.timer)
    this.timer = null
    if (this.flushPromise) this.flushPromise.then(() => this.cleanup(), () => this.cleanup())
    else this.cleanup()
  }

  cleanup () {
    const close = this.onClose
    this.onClose = null
    close?.()
  }

  async flush (inputState, prompts) {
    if (this.flushPromise) return this.flushPromise
    if (inputState === 1 && this.index && this.pendingText === this.lastSentText) return undefined

    const payload = {
      input_mode: prompts ? 'append' : 'replace',
      input_state: inputState,
      content_type: 'markdown',
      content_raw: prompts ? '' : this.pendingText,
      ...(this.msgId ? { msg_id: this.msgId } : { event_id: this.eventId }),
      ...(prompts && { suggest_prompt: prompts }),
      msg_seq: this.msgSeq + this.index,
      index: this.index
    }
    if (this.streamMsgId) payload.stream_msg_id = this.streamMsgId

    const request = Promise.resolve().then(() => this.send(payload)).then(response => {
      const data = response?.data || response
      if (!this.streamMsgId && data?.id) this.streamMsgId = String(data.id)
      this.index++
      this.lastSentText = payload.content_raw
      this.lastFlushAt = Date.now()
      return data
    })
    this.flushPromise = request
    try {
      return await request
    } catch (error) {
      this.completed = true
      clearTimeout(this.timer)
      this.timer = null
      this.cleanup()
      throw error
    } finally {
      this.flushPromise = null
      if (!this.completed && this.pendingText !== this.lastSentText && !this.timer) {
        const remaining = Math.max(0, this.throttleMs - (Date.now() - this.lastFlushAt))
        this.timer = setTimeout(() => {
          this.timer = null
          if (!this.completed) this.flush(1).catch(error => this.logError(error))
        }, remaining)
      }
    }
  }

  logError (error) {
    this.logger?.debug?.(`[QQBot C2C stream] ${error?.message || error}`)
  }
}
