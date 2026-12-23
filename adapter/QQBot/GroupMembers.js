import QQBotIdMap from '../../model/qqbot-id-map.js'
import { profileFields } from './Profiles.js'
import { getQQBotAPIErrorCode, normalizeMemberRemovalError } from './APIPolicy.js'

/** 官方群成员管理与 ICQQ 返回结构之间的转换。 */
export default class GroupMembers {
  constructor (adapter) {
    this.adapter = adapter
    this.cache = new Map()
    this.pending = new Map()
    this.observed = new Map()
    this.reads = new Map()
  }

  async group (groupId) {
    return await this.adapter.resolveOpenid(groupId, 'group')
  }

  async memberId (groupOpenid, userId) {
    if (['all', 'everyone'].includes(this.adapter.stripQQBotId(userId))) throw new Error('QQBot 群成员操作不能以全体成员为目标')
    const numeric = QQBotIdMap.normalizeQQ(this.adapter.stripQQBotId(userId))
    if (numeric) {
      const bound = QQBotIdMap.findUserByQQ(this.adapter.id, numeric, { groupOpenid })
      const groupKey = QQBotIdMap.normalizeOpenid(groupOpenid, this.adapter.id)
      if (!bound?.groups?.[groupKey]) throw new Error('QQBot 群成员 QQ 号尚未绑定当前群 OpenID')
      return this.adapter.stripQQBotId(bound.user_openid)
    }
    return await this.adapter.resolveOpenid(userId, 'user', { message_type: 'group', group_openid: groupOpenid })
  }

  normalize (groupOpenid, user) {
    const id = String(user.member_openid || '').trim()
    if (!id) throw new Error('QQBot 群成员信息缺少 member_openid')
    user = { ...user, ...this.observed.get(`${groupOpenid}:${id}`) }
    QQBotIdMap.load()
    const convert = QQBotIdMap.isMemberListConvertEnabled(this.adapter.id, groupOpenid)
    const groupKey = QQBotIdMap.normalizeOpenid(groupOpenid, this.adapter.id)
    const group = QQBotIdMap.data.groups[this.adapter.id]?.[groupKey]
    const candidate = QQBotIdMap.data.users[this.adapter.id]?.[QQBotIdMap.normalizeOpenid(id, this.adapter.id)]
    const binding = candidate?.groups?.[groupKey] ? candidate : undefined
    const userQQ = binding?.groups?.[groupKey] && QQBotIdMap.normalizeQQ(binding.qq)
    const groupId = convert && QQBotIdMap.normalizeQQ(group?.group_qq)
    const stored = binding?.groups?.[groupKey]
    const currentRole = user.member_role ?? stored?.role
    const role = ['admin', 'owner'].includes(currentRole) ? currentRole : 'member'
    const joined = Math.floor(Date.parse(user.joined_at) / 1000)
    return {
      group_id: groupId || this.adapter.formatQQBotId(groupOpenid),
      user_id: (convert && userQQ) || this.adapter.formatQQBotId(id),
      member_openid: id,
      group_openid: groupOpenid,
      union_openid: user.union_openid || binding?.groups?.[groupKey]?.union_openid || binding?.union_openid || '',
      nickname: String(user.username || binding?.nickname || ''),
      card: user.member_nickname ?? binding?.groups?.[groupKey]?.card ?? '',
      member_nickname: user.member_nickname ?? binding?.groups?.[groupKey]?.card ?? '',
      avatar: user.avatar || binding?.groups?.[groupKey]?.avatar || binding?.avatar || '',
      sex: 'unknown',
      age: 0,
      area: '',
      level: 0,
      role,
      member_role: currentRole,
      is_owner: role === 'owner',
      is_admin: role === 'admin' || role === 'owner',
      joined_at: user.joined_at,
      title: '',
      title_expire_time: 0,
      join_time: Number.isFinite(joined) ? joined : 0,
      last_sent_time: user.last_sent_time || 0,
      shutup_time: 0,
      is_robot: (user.bot ?? stored?.is_robot) === true,
      update_time: Math.floor(Date.now() / 1000)
    }
  }

  /** 事件资料不等于完整成员列表；只用于已知成员的即时资料与头像。 */
  observe (groupOpenid, member, time) {
    groupOpenid = this.adapter.stripQQBotId(groupOpenid)
    const id = this.adapter.stripQQBotId(member.member_openid || member.id)
    if (!groupOpenid || !id) return
    const key = `${groupOpenid}:${id}`
    const value = { ...this.observed.get(key), ...profileFields(member), member_openid: id }
    if (member.joined_at) value.joined_at = member.joined_at
    if (Number.isFinite(time)) value.last_sent_time = time
    this.observed.delete(key)
    this.observed.set(key, value)
    if (this.observed.size > 5000) this.observed.delete(this.observed.keys().next().value)
    QQBotIdMap.updateOfficialProfile(this.adapter.id, id, value, groupOpenid)
    const info = this.normalize(groupOpenid, value)
    const gml = globalThis.Bot?.[this.adapter.id]?.gml
    const groupId = this.adapter.formatQQBotId(groupOpenid)
    if (gml) {
      if (!gml.has(groupId)) gml.set(groupId, new Map())
      gml.get(groupId).set(info.user_id, info)
    }
    if (typeof info.group_id === 'number' && typeof info.user_id === 'number') {
      const group = QQBotIdMap.data.groups[this.adapter.id]?.[QQBotIdMap.normalizeOpenid(groupOpenid, this.adapter.id)]
      const selfId = QQBotIdMap.getBoundBotQQ(this.adapter.id) || group?.qq_self_id
      const converted = globalThis.Bot?.[selfId]?.gml
      if (converted) {
        if (!converted.has(info.group_id)) converted.set(info.group_id, new Map())
        converted.get(info.group_id).set(info.user_id, info)
      }
    }
    return info
  }

  forget (groupOpenid, memberOpenid) {
    groupOpenid = this.adapter.stripQQBotId(groupOpenid)
    this.cache.delete(groupOpenid)
    this.pending.delete(groupOpenid)
    this.reads.delete(groupOpenid)
    const groupKey = QQBotIdMap.normalizeOpenid(groupOpenid, this.adapter.id)
    const binding = QQBotIdMap.data.groups[this.adapter.id]?.[groupKey]
    const selfId = QQBotIdMap.getBoundBotQQ(this.adapter.id) || binding?.qq_self_id
    const caches = new Set([globalThis.Bot?.[this.adapter.id]?.gml, globalThis.Bot?.[selfId]?.gml])
    for (const gml of caches) {
      for (const key of [this.adapter.formatQQBotId(groupOpenid), binding?.group_qq]) {
        const members = gml?.get(key)
        if (!memberOpenid) gml?.delete(key)
        else if (members instanceof Map) for (const [id, info] of members) {
          if (info.member_openid === this.adapter.stripQQBotId(memberOpenid)) members.delete(id)
        }
      }
    }
    if (memberOpenid) this.observed.delete(`${groupOpenid}:${this.adapter.stripQQBotId(memberOpenid)}`)
    else for (const key of this.observed.keys()) if (key.startsWith(`${groupOpenid}:`)) this.observed.delete(key)
  }

  async readMemberData (group, suffix, params) {
    // A removal may arrive while an earlier page or profile request is in flight.
    const reads = this.reads.get(group) || new Set()
    this.reads.set(group, reads)
    const token = {}
    reads.add(token)
    try {
      const result = await this.adapter.sdk.request.get('/v2/groups/' + encodeURIComponent(group) + '/members' + suffix, params)
      if (this.reads.get(group) !== reads) throw new Error('QQBot 群成员已变更，请重新获取')
      return result
    } finally {
      reads.delete(token)
      if (!reads.size && this.reads.get(group) === reads) this.reads.delete(group)
    }
  }

  async page (groupId, { cursor = '' } = {}) {
    const groupOpenid = await this.group(groupId)
    const { data } = await this.readMemberData(groupOpenid, '', {
      params: cursor ? { cursor: String(cursor) } : {}
    })
    if (!Array.isArray(data?.members)) throw new Error('QQBot 获取群成员列表失败：响应缺少 members')
    for (const member of data.members) this.observe(groupOpenid, member)
    return data
  }

  async list (groupId, noCache = false) {
    const groupOpenid = await this.group(groupId)
    const cached = this.cache.get(groupOpenid)
    if (!noCache && cached?.expires > Date.now()) return new Map(cached.members.map(member => {
      const info = this.normalize(groupOpenid, member)
      return [info.user_id, info]
    }))
    if (this.pending.has(groupOpenid)) return await this.pending.get(groupOpenid)
    const pending = (async () => {
      const members = []
      const cursors = new Set()
      let cursor = ''
      do {
        if (cursors.has(cursor)) throw new Error('QQBot 群成员列表返回了重复分页游标')
        cursors.add(cursor)
        const data = await this.page(groupOpenid, { cursor })
        if (this.pending.get(groupOpenid) !== pending) throw new Error('QQBot 群成员已变更，请重新获取')
        members.push(...data.members)
        cursor = String(data.next_cursor || '')
      } while (cursor)
      const result = new Map(members.map(member => {
        const info = this.normalize(groupOpenid, member)
        return [info.user_id, info]
      }))
      this.cache.set(groupOpenid, { members, expires: Date.now() + 30000 })
      globalThis.Bot?.[this.adapter.id]?.gml?.set(this.adapter.formatQQBotId(groupOpenid), result)
      return result
    })()
    this.pending.set(groupOpenid, pending)
    try { return await pending } finally { if (this.pending.get(groupOpenid) === pending) this.pending.delete(groupOpenid) }
  }

  peek (groupId, userId) {
    const groupOpenid = this.adapter.stripQQBotId(QQBotIdMap.resolveGroupOpenid(this.adapter.id, this.adapter.stripQQBotId(groupId)))
    const cached = this.cache.get(groupOpenid)
    const member = cached?.expires > Date.now() && cached.members.find(member => {
      const info = this.normalize(groupOpenid, member)
      return String(info.user_id) === String(userId) || info.member_openid === this.adapter.stripQQBotId(userId)
    })
    if (member) return this.normalize(groupOpenid, member)
    const rawId = this.adapter.stripQQBotId(userId)
    const binding = QQBotIdMap.normalizeQQ(rawId)
      ? QQBotIdMap.findUserByQQ(this.adapter.id, rawId, { groupOpenid })
      : QQBotIdMap.data.users[this.adapter.id]?.[QQBotIdMap.normalizeOpenid(rawId, this.adapter.id)]
    const groupKey = QQBotIdMap.normalizeOpenid(groupOpenid, this.adapter.id)
    const memberId = binding?.groups?.[groupKey] ? this.adapter.stripQQBotId(binding.user_openid) : rawId
    const stored = binding?.groups?.[groupKey]
    const observed = this.observed.get(`${groupOpenid}:${memberId}`) || (stored ? {
      member_openid: memberId, member_role: stored.role,
      member_nickname: stored.card, username: binding.nickname, bot: stored.is_robot
    } : null)
    return observed ? this.normalize(groupOpenid, observed) : null
  }

  async info (groupId, userId, noCache = false) {
    const groupOpenid = await this.group(groupId)
    const memberOpenid = await this.memberId(groupOpenid, userId)
    const cached = this.cache.get(groupOpenid)
    const member = !noCache && cached?.expires > Date.now() && cached.members.find(item => item.member_openid === memberOpenid)
    if (member) return this.normalize(groupOpenid, member)
    const { data } = await this.readMemberData(groupOpenid, '/' + encodeURIComponent(memberOpenid))
    if (data?.member_openid !== memberOpenid) throw new Error('QQBot 返回的群成员 OpenID 不匹配')
    this.observe(groupOpenid, data)
    const info = this.normalize(groupOpenid, data || {})
    if (cached) {
      const index = cached.members.findIndex(item => item.member_openid === memberOpenid)
      if (index < 0) cached.members.push(data)
      else cached.members[index] = data
    }
    return info
  }

  async targets (groupOpenid, users) {
    const values = Array.isArray(users) ? users : [users]
    if (!values.length || values.length > 20) throw new Error('QQBot 群成员操作每次需要 1 至 20 名成员')
    return [...new Set(await Promise.all(values.map(id => this.memberId(groupOpenid, id))))]
  }

  async remove (groupId, users, block = false) {
    if (typeof block !== 'boolean') throw new Error('QQBot 拉黑选项必须是布尔值')
    const groupOpenid = await this.group(groupId)
    const targets = await this.targets(groupOpenid, users)
    let data
    try {
      const response = await this.adapter.sdk.request.post(`/v2/groups/${encodeURIComponent(groupOpenid)}/batch_remove_members`, {
        member_openids: targets
      })
      data = response?.data
      // 保留未经统一 SDK 策略包装的调用中，HTTP 200 携带的业务错误。
      const code = Number(data?.err_code ?? data?.code ?? 0)
      if (code !== 0) throw Object.assign(new Error(data.message || data.msg || '移除群成员接口返回异常'), { code, response })
      if (data?.remove_members_result !== 'success') throw new Error('QQBot 移除群成员失败：接口未返回 success')
    } catch (error) { throw normalizeMemberRemovalError(error) }
    for (const id of targets) this.forget(groupOpenid, id)
    if (block) {
      // 批量移除接口当前只接收 member_openids；黑名单要求目标已不在群中。
      try { await this.setBlacklist(groupOpenid, targets, true) } catch (cause) {
        const knownFailures = Array.isArray(cause.failed_member_openids)
        const code = getQQBotAPIErrorCode(cause)
        const unknown = !knownFailures && !Number.isFinite(code)
        const error = new Error(`QQBot 群成员已移除，但加入黑名单${unknown ? '未能确认成功' : '失败'}：${cause.message || cause}`, { cause })
        Object.assign(error, {
          qqbot_partial_success: true,
          qqbot_operation_stage: 'blacklist',
          qqbot_blacklist_result_unknown: unknown,
          removed_member_openids: targets,
          failed_member_openids: knownFailures ? cause.failed_member_openids : targets
        })
        if (Number.isFinite(code)) error.code = code
        throw error
      }
    }
    return data
  }

  async kick (groupId, userId, message, block = false) {
    // ICQQ 为 (uid, message, block)，兼容旧插件的 (uid, rejectAddRequest)。
    if (typeof message === 'boolean') block = message
    await this.remove(groupId, [userId], block)
    return true
  }

  async blacklistPage (groupId, { cursor = '', limit = 20 } = {}) {
    const groupOpenid = await this.group(groupId)
    if (!Number.isInteger(Number(limit)) || Number(limit) < 1 || Number(limit) > 100) throw new Error('QQBot 黑名单单页数量必须为 1 至 100')
    const { data } = await this.adapter.sdk.request.get(`/v2/groups/${encodeURIComponent(groupOpenid)}/member_blacklist`, {
      params: { ...(cursor ? { cursor: String(cursor) } : {}), limit: Number(limit) }
    })
    if (!Array.isArray(data?.users)) throw new Error('QQBot 查询群黑名单失败：响应缺少 users')
    return data
  }

  async blacklist (groupId) {
    const groupOpenid = await this.group(groupId)
    const users = new Map()
    let cursor = ''
    const cursors = new Set()
    do {
      if (cursors.has(cursor)) throw new Error('QQBot 群黑名单返回了重复分页游标')
      cursors.add(cursor)
      const data = await this.blacklistPage(groupOpenid, { cursor, limit: 100 })
      for (const user of data.users) {
        const info = this.normalize(groupOpenid, user)
        users.set(info.user_id, { ...info, banned_at: user.banned_at || '' })
      }
      cursor = String(data.next_cursor || '')
    } while (cursor)
    return users
  }

  async setBlacklist (groupId, users, enabled = true) {
    if (typeof enabled !== 'boolean') throw new Error('QQBot 黑名单开关必须是布尔值')
    const groupOpenid = await this.group(groupId)
    const targets = await this.targets(groupOpenid, users)
    const { data } = await this.adapter.sdk.request.post(`/v2/groups/${encodeURIComponent(groupOpenid)}/member_blacklist`, {
      op: enabled ? 'add' : 'del', member_openids: targets
    })
    if (!Array.isArray(data?.fail_openids)) throw new Error('QQBot 操作群黑名单失败：响应缺少 fail_openids')
    if (data.fail_openids.length) {
      const error = new Error(`QQBot ${enabled ? '加入' : '移出'}群黑名单失败：${data.fail_openids.length} 名成员操作失败`)
      error.failed_member_openids = data.fail_openids
      throw error
    }
    return true
  }
}
