// Only Lain registrations opt in. Native icqq clients and SDK objects stay untouched.
const clients = new WeakSet()
const contacts = new WeakSet()
export const isAdapter = client => clients.has(client) ||
  (client?.adapter?.id === 'QQBot' && clients.has(client.qqbot_bot))

export function keyOf (map, id) {
  if (map?.has(id)) return id
  if (map?.has(String(id))) return String(id)
  const n = Number(id)
  return Number.isSafeInteger(n) && String(n) === id && map?.has(n) ? n : id
}

// Channel adapters store membership once per guild, while Miao selects by channel.
function membersOf (bot, gid) {
  const direct = bot.gml.get(keyOf(bot.gml, gid))
  if (direct) return direct
  const channel = bot.gl.get(keyOf(bot.gl, gid))
  if (bot.adapter === 'Discord' && channel?.guildId) return bot.gml.get(`dc_${channel.guildId}`)
  if (bot.adapter === 'Kook' && channel?.guild_id) return bot.gml.get(`ko_${channel.guild_id}`)
}

function unsupported (bot, method) {
  throw Object.assign(new Error(`${bot.adapter} 不支持 ${method}`), {
    code: 'ERR_LAIN_UNSUPPORTED', adapter: bot.adapter, method
  })
}

function call (bot, target, method, ...args) {
  if (typeof target?.[method] !== 'function') unsupported(bot, method)
  return target[method](...args)
}

const memberActions = {
  mute: 'muteMember', kick: 'kickMember', poke: 'pokeMember',
  setAdmin: 'setAdmin', setCard: 'setCard', setTitle: 'setTitle',
  setScreenMsg: 'setScreenMemberMsg'
}

const groupActions = {
  sendGroupMsg: 'sendMsg', sendGroupSign: 'sign',
  setGroupName: 'setName', sendGroupNotice: 'announce', setGroupLeave: 'quit',
  setGroupPortrait: 'setAvatar', inviteFriend: 'invite'
}

const userActions = {
  setGroupCard: 'setCard', sendGroupPoke: 'poke', setGroupMemberScreenMsg: 'setScreenMsg'
}

export function contact (bot, value, gid, uid) {
  if (contacts.has(value)) return value
  const target = value || {}
  contacts.add(target)
  const group = uid == null
  const member = !group && gid != null
  const map = group ? bot.gl : member ? membersOf(bot, gid) : bot.fl
  const id = group ? gid : uid
  target.info ??= map?.get(keyOf(map, id)) ?? (group ? { group_id: gid } : { user_id: uid })
  if (!target.client) Object.defineProperty(target, 'client', { value: bot, configurable: true })
  target.dm ??= !group
  if (gid != null) {
    target.group_id ??= gid
    target.gid ??= target.group_id
  }
  if (!group) {
    target.user_id ??= uid
    target.uin ??= target.user_id
    if (!('nickname' in target)) target.nickname = target.info.nickname ?? target.user_name
    target.getAvatarUrl ??= () => target.avatar || target.info.avatar || ''
  }
  target.target ??= group ? target.group_id : target.user_id
  if (group) {
    const selfRole = () => {
      const members = membersOf(bot, gid)
      return members?.get(keyOf(members, bot.uin))?.role
    }
    if (!('is_owner' in target)) Object.defineProperty(target, 'is_owner', { enumerable: true, get () {
      const role = selfRole()
      return role ? role === 'owner' : target.info.owner_id != null && String(target.info.owner_id) === String(bot.uin)
    } })
    if (!('is_admin' in target)) Object.defineProperty(target, 'is_admin', { enumerable: true, get () {
      return target.is_owner || selfRole() === 'admin' || (!selfRole() && target.info.admin_flag === true)
    } })
    if (!('name' in target)) target.name = target.group_name ?? target.info.group_name
    if (target.setWholeBan) target.muteAll ??= target.setWholeBan
    if (target.sendFile) target.uploadFile ??= target.sendFile
    const pick = target.pickMember?.bind(target)
    target.pickMember = (user, strict) => {
      if (!pick || strict) return bot.pickMember(gid, user, strict)
      const uid = keyOf(membersOf(bot, gid), user)
      return contact(bot, pick(uid), gid, uid)
    }
    target.getMemberMap ??= async () => membersOf(bot, gid) ?? new Map()
    if (bot.api?.send_group_notice) target.announce ??= text => bot.api.send_group_notice(gid, text)
    if (bot.api?.set_group_portrait) target.setAvatar ??= file => bot.api.set_group_portrait(gid, file)
  } else if (!member) {
    if (bot.sendLike) target.thumbUp ??= (times = 1) => bot.sendLike(uid, times)
    if (bot.deleteFriend) target.delete ??= block => bot.deleteFriend(uid, block)
  }
  if (member) {
    if (!target.group) Object.defineProperty(target, 'group', { get: () => bot.pickGroup(gid) })
    const role = target.role ?? target.info.role
    if (!('role' in target)) target.role = role
    if (!('card' in target)) Object.defineProperty(target, 'card', {
      enumerable: true, get: () => target.info.card || target.nickname || target.info.nickname || ''
    })
    target.is_owner ??= role === 'owner'
    target.is_admin ??= target.is_owner || role === 'admin'
    target.is_friend ??= bot.fl.has(keyOf(bot.fl, uid))
    for (const [name, action] of Object.entries(memberActions)) {
      target[name] ??= async (...args) => call(bot, target.group, action, uid, ...args)
    }
  }
  if (target.getHistory) target.getChatHistory ??= target.getHistory
  if (bot.getMsg) target.getMsg ??= id => bot.getMsg(id)
  if (bot.getForwardMsg) target.getForwardMsg ??= id => bot.getForwardMsg(id)
  if (bot.makeForwardMsg) target.makeForwardMsg ??= (...args) => bot.makeForwardMsg(...args)
  if (bot.deleteMsg) target.recallMsg ??= msg => bot.deleteMsg(msg?.message_id ?? msg)
  target.renew ??= async () => {
    const info = target.getInfo ? await target.getInfo()
      : group ? await bot.getGroupInfo(gid, true)
        : member ? await bot.getGroupMemberInfo(gid, uid, true) : await bot.getStrangerInfo(uid, true)
    if (info) target.info = info
    return info
  }
  return target
}

export function installClient (bot) {
  if (clients.has(bot)) return bot
  clients.add(bot)
  const group = bot.pickGroup?.bind(bot)
  const friend = (bot.pickFriend || bot.pickUser)?.bind(bot)
  const member = bot.pickMember?.bind(bot)
  bot.getFriendList ??= () => bot.fl
  bot.getGroupList ??= () => bot.gl
  bot.getStrangerList ??= () => (bot.sl ??= new Map())
  bot.pickGroup = (id, strict) => {
    if (!group) unsupported(bot, 'pickGroup')
    id = keyOf(bot.gl, id)
    if (strict && !bot.gl.has(id)) throw new Error(`未加入群 ${id}`)
    return contact(bot, group(id), id)
  }
  bot.pickFriend = (id, strict) => {
    if (!friend) unsupported(bot, 'pickFriend')
    id = keyOf(bot.fl, id)
    if (strict && !bot.fl.has(id)) throw new Error(`好友不存在 ${id}`)
    return contact(bot, friend(id), null, id)
  }
  // Some SDKs expose pickUser as a getter referring to pickFriend.
  if (!Object.getOwnPropertyDescriptor(bot, 'pickUser')?.get) bot.pickUser = bot.pickFriend
  bot.pickMember = (gid, uid, strict) => {
    gid = keyOf(bot.gl, gid)
    const members = membersOf(bot, gid)
    uid = keyOf(members, uid)
    if (strict && !members?.has(uid)) throw new Error(`群员不存在 ${gid}/${uid}`)
    return contact(bot, member?.(gid, uid), gid, uid)
  }
  bot.getGroupInfo ??= async (gid, refresh) => {
    const g = bot.pickGroup(gid)
    return g.getInfo && (refresh || !bot.gl.has(g.group_id)) ? g.getInfo() : g.info
  }
  bot.getStrangerInfo ??= async uid => {
    const f = bot.pickFriend(uid)
    return f.getInfo ? f.getInfo() : f.info
  }
  bot.getGroupMemberInfo ??= async (gid, uid, refresh) => {
    const m = bot.pickMember(gid, uid)
    return m.getInfo && (refresh || !m.info.nickname) ? m.getInfo() : m.info
  }
  bot.getGroupMemberList ??= async (gid, refresh) => {
    const list = await bot.pickGroup(gid).getMemberMap(refresh)
    if (list instanceof Map) return list
    if (Array.isArray(list)) return new Map(list.map(m => [m.user_id, m]))
    return new Map()
  }
  bot.sendPrivateMsg ??= async (uid, ...args) => call(bot, bot.pickFriend(uid), 'sendMsg', ...args)
  bot.sendTempMsg ??= async (gid, uid, ...args) => call(bot, bot.pickMember(gid, uid), 'sendMsg', ...args)
  bot.setGroupAdmin ??= async (gid, uid, enable = true) => bot.pickMember(gid, uid).setAdmin(enable)
  bot.setGroupBan ??= async (gid, uid, seconds = 1800) => bot.pickMember(gid, uid).mute(seconds)
  bot.setGroupSpecialTitle ??= async (gid, uid, title, duration = -1) => bot.pickMember(gid, uid).setTitle(title, duration)
  bot.setGroupWholeBan ??= async (gid, enable = true) => call(bot, bot.pickGroup(gid), 'muteAll', enable)
  bot.setGroupAnonymous ??= async (gid, enable = true) => call(bot, bot.pickGroup(gid), 'allowAnony', enable)
  bot.acquireGfs ??= gid => bot.pickGroup(gid).fs ?? unsupported(bot, 'acquireGfs')
  bot.setGroupKick ??= async (gid, uid, block = false, message) => bot.pickMember(gid, uid).kick(message, block)
  for (const [name, action] of Object.entries(groupActions)) {
    bot[name] ??= async (gid, ...args) => call(bot, bot.pickGroup(gid), action, ...args)
  }
  for (const [name, action] of Object.entries(userActions)) {
    bot[name] ??= async (gid, uid, ...args) => call(bot, bot.pickMember(gid, uid), action, ...args)
  }
  return bot
}
