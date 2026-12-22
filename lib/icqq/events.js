import { contact, isAdapter, keyOf } from './client.js'

export function prepareEvent(event, type, host = Bot) {
  const bot = event.bot ?? host[event.self_id ?? event.uin]
  if (!isAdapter(bot)) return event // e.g. QQBotIdMap's composite client
  event.bot = bot
  event.self_id ??= bot.uin
  event.post_type ??= type
  const gid = event.group_id
  const uid = event.user_id ?? event.sender?.user_id
  const group = event.message_type === 'group' || (!event.message_type && gid != null)
  if (type === 'message') {
    event.message_type ??= group ? 'group' : 'private'
    event.sub_type ||= group ? 'normal' : 'friend'
    event.user_id ??= uid
    event.sender ??= { user_id: uid }
    const time = Number(event.time) || Date.parse(event.time) / 1000 || Date.now() / 1000
    event.time = Math.floor(time > 1e12 ? time / 1000 : time)
    event.message_id ??= event.id ?? event.seq
    event.seq ??= event.message_id
    if (typeof event.message === 'string') event.message = [{ type: 'text', text: event.message }]
    if (!Array.isArray(event.message)) event.message = event.message ? [event.message] : []
    event.raw_message ??= event.message.map(m => m.text ?? `[${m.type}]`).join('')
    if (event.toString === Object.prototype.toString) event.toString = () => event.raw_message
    event.atme ??= event.message.some(m => m.type === 'at' && String(m.qq) === String(bot.uin))
    event.atall ??= event.message.some(m => m.type === 'at' && m.qq === 'all')
    // Only learn peers from messages. Leave/removal notices must not reinsert them.
    const list = group ? bot.gl : bot.fl
    const id = group ? gid : uid
    if (id != null && !list.has(keyOf(list, id))) {
      list.set(id, group ? { group_id: gid, group_name: event.group_name } : { ...event.sender, user_id: uid })
    }
  }
  if (group && gid != null) {
    event.group = event.group ? contact(bot, event.group, gid) : bot.pickGroup(gid)
    if (uid != null) {
      event.member = event.member ? contact(bot, event.member, gid, uid) : bot.pickMember(gid, uid)
    }
  } else if (uid != null && type === 'message') {
    event.friend = event.friend ? contact(bot, event.friend, null, uid) : bot.pickFriend(uid)
  }
  if (type === 'message') {
    const contact = group ? event.member : event.friend
    event.getAvatarUrl ??= size => event.sender.avatar || contact?.getAvatarUrl?.(size) || ''
    const peer = group ? event.group : event.friend
    if (peer?.sendMsg) event.reply ??= (msg, quote) => peer.sendMsg(msg, quote ? event : undefined)
    if (peer?.recallMsg) event.recall ??= () => peer.recallMsg(event.message_id)
  }
  return event
}

// icqq emits the most specific event first, then each parent once.
export async function emitEvent(name, event, host = Bot) {
  if (!event) return
  const [type, scene, sub] = name.split('.')
  prepareEvent(event, type, host)
  const parts = [type, scene || event[type + '_type'], sub || event.sub_type].filter(Boolean)
  while (parts.length) {
    await host.emit(parts.join('.'), event)
    parts.pop()
  }
}
