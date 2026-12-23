import { GROUP_REPLY_WINDOW_SECONDS } from '../../adapter/QQBot/ReplyPolicy.js'
import { check, field } from './settings.js'

const protocol = (b) => String(b.adapter?.id || b.adapter || 'icqq')
const cdns = [
  'qlogo.cn',
  'qpic.cn',
  'multimedia.nt.qq.com',
  'multimedia.nt.qq.com.cn',
  'qqbot.ugcimg.cn',
  'qun.qq.com',
  'qqchannel.qq.com',
  'qqguild.cn'
]
export const imageSources = cdns.flatMap((h) => ['https://' + h, 'https://*.' + h]).join(' ')
function imageUrl(src) {
  try {
    if (typeof src !== 'string' || src.length > 4096 || !/^https?:\/\//i.test(src)) return
    const url = new URL(src)
    if (
      url.port ||
      url.username ||
      url.password ||
      !cdns.some((h) => url.hostname === h || url.hostname.endsWith('.' + h))
    )
      return
    url.protocol = 'https:'
    return url.href
  } catch {}
}
function avatar(bot, type, uid, src) {
  const url = imageUrl(src)
  if (url) return url
  if (protocol(bot) === 'QQGuild') return
  if (/^\d{5,11}$/.test(uid)) {
    if (type === 'group') return 'https://p.qlogo.cn/gh/' + uid + '/' + uid + '/100'
    if (type === 'friend' || protocol(bot) !== 'QQBot') return 'https://q1.qlogo.cn/g?b=qq&s=100&nk=' + uid
  }
  if (type === 'friend' && protocol(bot) === 'QQBot' && bot.uin) {
    const raw = String(uid).replace(new RegExp('^' + Number(bot.uin) + '-'), '')
    if (/^[a-z0-9_]{16,80}$/i.test(raw)) return 'https://q.qlogo.cn/qqapp/' + bot.uin + '/' + raw + '/100'
  }
}
function contactInfo(bot, type, peer, info = {}, last = {}) {
  const group = type === 'group'
  const number = group ? info.group_id : info.user_id
  const label = String(number || peer)
  const names = group ? [info.group_name, info.name] : [info.remark, info.nickname, info.username]
  const name = names.find((x) => x && String(x) !== peer && String(x) !== label) || last.peerName || label
  const count = info.member_count || info.group_member_num
  const role =
    info.bot_role || (info.is_owner ? 'owner' : info.is_admin || info.admin_flag ? 'admin' : undefined)
  return {
    peer,
    type,
    label,
    name: String(name),
    avatar: avatar(
      bot,
      type,
      label,
      group ? info.group_avatar || info.avatar || info.icon : info.avatar || last.avatar
    ),
    count: group && Number(count) > 0 ? Number(count) : undefined,
    role: group ? role : undefined,
    memo: group ? info.group_memo || info.group_finger_memo : undefined,
    nickname: group ? undefined : info.nickname || info.username
  }
}
// Adapters may serialize an image as \<image,...,url=https\://...,width=...>.
// Parse the envelope before truncating previews. Never expose its signed URL in text.
function messageContent(e) {
  const parts = Array.isArray(e.message) ? e.message : []
  const raw = String(e.raw_message || e.msg || (typeof e.message === 'string' ? e.message : ''))
  const images = []
  const offsets = []
  let text = ''
  function addImage(...sources) {
    if (images.length < 6 && text.length <= 2044) {
      for (const source of sources) {
        if (typeof source !== 'string') continue
        const url = imageUrl(source.replace(/\\([:/=&?,])/g, '$1').replace(/&amp;/g, '&'))
        if (!url) continue
        offsets.push(text.length)
        images.push(url)
        break
      }
    }
    text += '[图片]'
  }
  function append(value) {
    const str = String(value)
    let start = 0
    for (const m of str.matchAll(/\\?<image,([^<>]*)>/gi)) {
      text += str.slice(start, m.index)
      const url = /(?:^|,)\s*url=([\s\S]*?)(?=,\s*[\w-]+=|$)/i.exec(m[1])?.[1]
      addImage(url?.trim())
      start = m.index + m[0].length
    }
    text += str.slice(start)
  }
  const labels = {
    image: '图片',
    face: '表情',
    record: '语音',
    video: '视频',
    file: '文件',
    keyboard: '按钮',
    card: '卡片',
    markdown: 'Markdown',
    audio: '语音',
    forward: '聊天记录',
    reply: '回复'
  }
  if (parts.length) {
    for (const x of parts) {
      if (x?.type === 'image') addImage(x.url, x.data?.url, x.file, x.data?.file)
      else if (x?.type === 'markdown')
        append(x.content || x.params?.flatMap((p) => p.values || []).join('\n') || '[Markdown]')
      else if (x?.type === 'keyboard') {
        const buttons =
          x.content?.rows?.flatMap?.(
            (row) => row.buttons?.map?.((b) => b.render_data?.label).filter(Boolean) || []
          ) || []
        append(
          (text ? '\n' : '') +
            (buttons.length ? buttons.map((label) => '[' + label + ']').join(' ') : '[按钮]')
        )
      } else if (x?.type === 'card') append(x.card?.content?.title || '[卡片]')
      else
        append(
          typeof x === 'string'
            ? x
            : x?.text ||
                x?.data?.text ||
                (x?.type === 'at'
                  ? '@' + (x.qq || x.data?.qq || '')
                  : '[' + (labels[x?.type] || '消息') + ']')
        )
    }
  }
  // A structured image can carry only a file ID while raw_message holds the URL.
  if (!images.length && raw) {
    text = ''
    append(raw)
  }
  return { text: (text || '[非文本消息]').slice(0, 2048), images, offsets }
}
function messageInfo(bot, id, e) {
  const s = e.sender || {},
    uid = String(e.user_id ?? s.user_id ?? '')
  const own =
    uid === id || uid === String(bot.tiny_id ?? id) || (!!bot.tiny_id && uid === id + '-' + bot.tiny_id)
  const t = Number(e.time) || Date.parse(e.time)
  return {
    own,
    uid,
    name: String(
      s.card || s.member_nickname || s.nickname || s.username || (own && bot.nickname) || uid || '未知用户'
    ),
    avatar: avatar(bot, own ? 'self' : 'friend', uid, s.avatar || (own && bot.avatar)),
    role: s.role || s.member_role,
    level: s.level || undefined,
    title: s.title || undefined,
    ...messageContent(e),
    mid: e.message_id != null ? String(e.message_id) : undefined,
    time: t > 0 && t < 1e14 ? (t < 1e11 ? t * 1000 : t) : Date.now()
  }
}
function native(bot, type, uid) {
  return type === 'group' ? (bot.__qqbotIdMapPickGroup || bot.pickGroup).call(bot, uid) : bot.pickFriend(uid)
}
async function bounded(fn) {
  let timer
  try {
    return await Promise.race([
      Promise.resolve().then(fn),
      new Promise((resolve) => {
        timer = setTimeout(resolve, 4500)
      })
    ])
  } catch {
  } finally {
    clearTimeout(timer)
  }
}
export function online(host) {
  const ids = new Set(
    [
      ...Object.keys(host),
      host.uin,
      ...(Array.isArray(host.adapter) ? host.adapter : []),
      ...(Array.isArray(host.uin) ? host.uin : [])
    ].map(String)
  )
  const result = []
  for (const id of ids) {
    if (!/^(?:\d+|qg_\d+)$/.test(id)) continue
    const bot = host[id]
    if (
      !bot ||
      bot.ws?.readyState > 1 ||
      bot.qqbot_bot ||
      (!bot.pickGroup && !bot.pickFriend) ||
      bot.isOnline === false ||
      (typeof bot.isOnline === 'function' && !bot.isOnline())
    )
      continue
    if (!/^(icqq|QQBot|QQGuild|Milky|Shamrock|LLOneBot|OneBotV11|LagrangeCore|oicq|QQ)$/i.test(protocol(bot)))
      continue
    result.push({
      id,
      adapter: protocol(bot),
      avatar: avatar(bot, 'self', id, bot.avatar || bot.info?.avatar),
      name: String(bot.nickname || bot.info?.nickname || bot.username || id),
      groups: bot.gl?.size || 0,
      friends: bot.fl?.size || 0
    })
  }
  return result
}
export function chat(host) {
  const history = new Map()
  const key = (id, type, peer) => JSON.stringify([id, type, peer])
  // Keep reply credentials server-side and bound to the lifetime of this conversation.
  const anchors = new WeakMap()
  function remember(id, type, peer, message, stream = false) {
    const k = key(id, type, peer)
    const items = history.get(k) || []
    const match = message.mid && items.find((x) => x.mid === message.mid && x.own === message.own)
    if (match) {
      if (stream) Object.assign(match, message)
      return items
    }
    const previous = items.at(-1)
    items.push({ time: Date.now(), ...message, peerName: message.peerName || previous?.peerName })
    if (items.length > 80) items.shift()
    history.delete(k)
    history.set(k, items)
    if (history.size > 200) history.delete(history.keys().next().value)
    return items
  }
  function peerKey(bot, id, type, peer) {
    const map = type === 'group' ? bot.gl : bot.fl
    const raw = String(peer)
    if (protocol(bot) !== 'QQBot') return raw
    const bare = raw.startsWith(id + '-') ? raw.slice(id.length + 1) : raw
    if (map?.has(id + '-' + bare)) return id + '-' + bare
    if (map?.has(bare) || map?.has(Number(bare)) || history.has(key(id, type, bare))) return bare
    return raw
  }
  function sent({ id, type, peer, mid, message, stream }) {
    const bot = host[id]
    if (!bot || !peer || !mid) return
    const body = messageContent({ message: Array.isArray(message) ? message : [message] })
    remember(
      id,
      type,
      peerKey(bot, id, type, peer),
      {
        ...body,
        mid: String(mid),
        name: bot.nickname || id,
        own: true,
        avatar: avatar(bot, 'self', id, bot.avatar)
      },
      stream
    )
  }
  // For protocols without QQBot's send receipts, observe successful e.reply results.
  const observed = new WeakSet()
  function observeReply(e, id, type, peer) {
    if (
      observed.has(e) ||
      !Object.getOwnPropertyDescriptor(e, 'reply')?.writable ||
      typeof e.reply !== 'function'
    )
      return
    const reply = e.reply
    e.reply = function (...args) {
      const result = reply.apply(this, args)
      const record = (value) => {
        const mid = value?.message_id ?? value?.data?.message_id ?? value?.id
        if (mid && !value.error && !Number(value.retcode) && value.status !== 'failed')
          sent({ id, type, peer, mid, message: args[0] })
      }
      Promise.resolve(result)
        .then(record)
        .catch(() => {})
      return result
    }
    observed.add(e)
  }
  function receive(e) {
    const id = String(e.qqbot_self_id || e.self_id || e.bot?.uin || '')
    if (!host[id] || !/^(?:\d+|qg_\d+)$/.test(id)) return
    const type = e.message_type !== 'private' && e.group_id != null ? 'group' : 'friend'
    const peer = type === 'group' ? (e.openid_group_id ?? e.group_id) : (e.openid_user_id ?? e.user_id)
    if (peer == null) return
    const bot = host[id]
    const uid = peerKey(bot, id, type, peer)
    const msg = messageInfo(bot, id, e)
    const items = remember(id, type, uid, { ...msg, peerName: type === 'group' ? e.group_name : msg.name })
    if (protocol(bot) !== 'QQBot') {
      if (
        !msg.own &&
        /^(icqq|QQGuild|Milky|Shamrock|LLOneBot|OneBotV11|LagrangeCore|oicq|QQ)$/i.test(protocol(bot))
      )
        observeReply(e, id, type, uid)
      return
    }
    if (
      type !== 'group' ||
      msg.own ||
      e.author?.bot ||
      e.data?.author?.bot ||
      e.sender?.bot ||
      e.sub_type === 'callback'
    )
      return
    const event = e.qqbot_event_type || e.data?.qqbot_event_type
    if (event && !['GROUP_MESSAGE_CREATE', 'GROUP_AT_MESSAGE_CREATE'].includes(event)) return
    const mapped = e.qqbot_self_id && String(e.self_id) !== id
    const mid = String(
      e.qqbot_message_id || e.data?.id || e.data?.message_id || (!mapped && e.message_id) || e.id || ''
    ).trim()
    if (!mid || mid.startsWith('event_')) return
    const stamp = e.data?.timestamp ?? e.time
    const time = Number(stamp)
      ? Number(stamp) < 1e11
        ? Number(stamp) * 1000
        : Number(stamp)
      : Date.parse(stamp) || msg.time
    if (time >= (anchors.get(items)?.time || 0)) anchors.set(items, { mid, time })
  }
  function select(id) {
    check(
      online(host).some((a) => a.id === id),
      '账号未连接，请切换账号'
    )
    return host[id]
  }
  function contacts({ id }) {
    const bot = select(id)
    const result = new Map()
    for (const [type, map] of [
      ['group', bot.gl],
      ['friend', bot.fl]
    ]) {
      if (!(map instanceof Map)) continue
      for (const [uid, info] of map) {
        const peer = String(uid)
        let cached
        if (protocol(bot) === 'QQBot') {
          try {
            cached = native(bot, type, uid).info
          } catch {}
        }
        result.set(
          key(id, type, peer),
          contactInfo(bot, type, peer, {
            ...info,
            ...cached,
            group_name: cached?.group_name || info?.group_name,
            nickname: cached?.nickname || info?.nickname,
            avatar: cached?.avatar || info?.avatar
          })
        )
      }
    }
    for (const [k, items] of history) {
      const [self, type, peer] = JSON.parse(k)
      if (self !== id) continue
      const last = items.at(-1)
      const old = result.get(k) || contactInfo(select(id), type, peer, {}, last)
      result.set(k, {
        ...old,
        name: old.name === peer && last.peerName ? last.peerName : old.name,
        time: last.time,
        preview: last.text.slice(0, 60)
      })
    }
    return [...result.values()].sort((a, b) => (b.time || 0) - (a.time || 0))
  }
  function messages({ id, type, peer }) {
    select(id)
    return history.get(key(id, type, peer)) || []
  }
  function resolve({ id, type, peer }) {
    const bot = select(id)
    check(['group', 'friend'].includes(type))
    const map = type === 'group' ? bot.gl : bot.fl
    const uid = map?.has(peer)
      ? peer
      : String(Number(peer)) === peer && map?.has(Number(peer))
        ? Number(peer)
        : peer
    check(map?.has(uid) || history.has(key(id, type, peer)), '当前账号无此会话')
    return { bot, uid, info: map?.get(uid) || {} }
  }
  async function detail({ id, type, peer }) {
    const { bot, uid, info } = resolve({ id, type, peer })
    const group = type === 'group'
    const target = await bounded(() => native(bot, type, uid))
    const [fresh, state, older] = await Promise.all([
      bounded(() =>
        group
          ? (bot.getGroupInfo?.(uid) ?? target?.getInfo?.())
          : (bot.getFriendInfo?.(uid) ?? target?.getInfo?.())
      ),
      bounded(() => (group ? bot.getGroupBotState?.(uid, { required: false }) : undefined)),
      bounded(() =>
        !['QQBot', 'QQGuild'].includes(protocol(bot)) ? target?.getChatHistory?.(0, 30) : undefined
      )
    ])
    const cached = await bounded(() => target?.info)
    const data = { ...info, ...cached, ...fresh }
    if (state?.member_role) data.bot_role = state.member_role
    if (group && !data.bot_role && protocol(bot) !== 'QQBot') {
      data.bot_role = bot.gml?.get(uid)?.get?.(bot.uin)?.role
      if (!data.bot_role && target?.is_owner === true) data.bot_role = 'owner'
      if (!data.bot_role && target?.is_admin === true) data.bot_role = 'admin'
    }
    const contact = contactInfo(bot, type, peer, data, history.get(key(id, type, peer))?.at(-1))
    contact.avatar =
      imageUrl(data.avatar || data.group_avatar) ||
      imageUrl(await bounded(() => target?.getAvatarUrl?.(100))) ||
      contact.avatar
    return {
      contact,
      older: Array.isArray(older)
        ? older
            .slice(-30)
            .filter((x) => x && typeof x === 'object')
            .map((x) => messageInfo(bot, id, x))
        : []
    }
  }
  async function send({ id, type, peer, text }) {
    const { bot, uid } = resolve({ id, type, peer })
    text = field(text, 2000)
    const source =
      type === 'group' && protocol(bot) === 'QQBot' ? anchors.get(history.get(key(id, type, peer))) : null
    const reply = source && Date.now() - source.time < GROUP_REPLY_WINDOW_SECONDS * 1000
    let result
    try {
      // The QQBot mapping bridge can override the native selector for this group.
      // WebQQ always uses the account selected by the operator.
      result = reply
        ? await bot.replyGroupMsg(uid, text, source.mid)
        : await native(bot, type, uid).sendMsg(text)
    } catch {
      check(
        false,
        reply
          ? '群回复失败，请检查消息有效期和回复次数，未重试主动发送'
          : '发送失败，请检查连接状态和主动发言权限'
      )
    }
    check(
      result !== false && result?.status !== 'failed' && !result?.error && !Number(result?.retcode),
      '协议拒绝发送'
    )
    remember(id, type, peer, {
      text,
      name: bot.nickname || id,
      own: true,
      avatar: avatar(bot, 'self', id, bot.avatar),
      mid: result?.message_id != null ? String(result.message_id) : undefined
    })
  }
  return { receive, sent, contacts, detail, messages, send }
}
