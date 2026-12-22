import { keyOf } from './client.js'

export function updateMember (bot, gid, uid, fields) {
  const members = bot.gml.get(keyOf(bot.gml, gid))
  if (!members || uid == null) return
  const key = keyOf(members, uid)
  members.set(key, { group_id: gid, user_id: uid, ...members.get(key), ...fields })
}

export function oneBotMethods (adapter, api) {
  const id = adapter.id
  return {
    sendLike: (uid, times = 1) => api.send_like(id, Number(uid), times),
    deleteFriend: uid => api.delete_friend(id, Number(uid)),
    setFriendAddRequest: (flag, approve = true, remark = '') => api.set_friend_add_request(id, flag, approve, remark),
    getForwardMsg: msgId => api.get_forward_msg(id, msgId),
    getMsg: msgId => api.get_msg(id, msgId),
    deleteMsg: msgId => api.delete_msg(id, msgId),
    getGroupInfo: async (gid, refresh) => {
      gid = Number(gid)
      const bot = Bot[id]
      if (!refresh && bot.gl.has(gid)) return bot.gl.get(gid)
      const info = await api.get_group_info(id, gid, refresh)
      if (info) bot.gl.set(gid, { ...info, uin: id })
      return info
    },
    getGroupMemberInfo: async (gid, uid, refresh) => {
      gid = Number(gid)
      uid = uid === 'stdin' || Number(uid) === 88888 ? id : Number(uid)
      const bot = Bot[id]
      const cached = bot.gml.get(gid)?.get(uid)
      if (cached && !refresh) return cached
      const info = await api.get_group_member_info(id, gid, uid, refresh)
      if (info) updateMember(bot, gid, uid, info)
      return info
    },
    getStrangerInfo: uid => api.get_stranger_info(id, Number(uid)),
    pickMember: (gid, uid) => adapter.pickMember(Number(gid), Number(uid)),
    pickFriend: uid => adapter.pickFriend(Number(uid)),
    pickGroup: gid => adapter.pickGroup(Number(gid))
  }
}

export function pickMember (bot, gid, uid, sender) {
  if (sender) updateMember(bot, gid, uid, sender)
  const members = bot.gml.get(keyOf(bot.gml, gid))
  const info = { ...members?.get(keyOf(members, uid)), ...sender, group_id: gid, user_id: uid }
  return {
    ...info, uin: uid, info, card: info.card || info.nickname || '',
    async renew () {
      const fresh = await bot.getGroupMemberInfo(gid, uid, true)
      if (!fresh) return fresh
      Object.assign(info, fresh)
      Object.assign(this, { nickname: info.nickname, card: info.card || info.nickname || '', avatar: info.avatar,
        role: info.role, is_owner: info.role === 'owner', is_admin: ['owner', 'admin'].includes(info.role) })
      return info
    },
    getAvatarUrl: (size = 0) => info.avatar || `https://q1.qlogo.cn/g?b=qq&s=${size}&nk=${uid}`
  }
}

export async function memberMap (bot, api, gid, refresh) {
  const cached = bot.gml.get(gid)
  if (!refresh && cached?.size) return cached
  const members = await api.get_group_member_list(bot.uin, gid)
  const map = new Map(members.map(user => [user.user_id, user]))
  bot.gml.set(gid, map)
  if (Bot.gml?.get(gid) === cached) Bot.gml?.set(gid, map)
  return map
}

// Forward nodes are a different OneBot payload and cannot contain a reply segment.
export async function sendOneBot (api, self, scene, peer, content, source) {
  const { message, raw_message, node } = content
  const id = source?.message_id ?? source?.seq
  const quote = !node && id != null
  const segments = quote ? [{ type: 'reply', data: { id: String(id) } }, ...message] : message
  const log = quote ? '[回复]' + raw_message : raw_message
  const result = scene === 'group'
    ? await api.send_group_msg(self, peer, segments, log, node)
    : await api.send_private_msg(self, peer, segments, log, node)
  if (result?.message_id == null) return result
  return {
    ...result,
    seq: result.seq ?? result.message_id,
    time: result.time ?? Math.floor(Date.now() / 1000)
  }
}
