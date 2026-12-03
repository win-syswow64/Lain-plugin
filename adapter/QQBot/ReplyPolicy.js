import QQBotIdMap from '../../model/qqbot-id-map.js'
import { getQQBotAPIErrorCode } from './APIPolicy.js'

export const GROUP_REPLY_WINDOW_SECONDS = 60 * 60
export const GROUP_REPLY_LIMIT = 5
export const GROUP_REPLY_PRIVILEGED_LIMIT = 50
const groupMessageEvents = new Set(['GROUP_AT_MESSAGE_CREATE', 'GROUP_MESSAGE_CREATE'])

/** 保留官方群消息锚点，不使用 ICQQ 改写后的 message_id 或被引用消息的 ID。 */
export function getGroupReplySource (appid, event = {}) {
  const raw = event.data || event.raw || event
  const sourceAppid = event.appid || event.qqbot_appid || event.qqbot_self_id || event.bot?.config?.appid
  if (sourceAppid && String(sourceAppid) !== String(appid)) throw new Error('QQBot 群消息私聊回复失败：消息属于其他机器人')
  const strip = value => QQBotIdMap.stripSelfId(value, appid)
  const eventType = event.eventType || event.qqbot_event_type || raw.qqbot_event_type
  const messageId = event.qqbot_message_id || event.messageId || raw.id || event.message_id
  const groupOpenid = strip(event.groupOpenid || raw.group_openid || event.group_openid)
  const memberOpenid = strip(event.memberOpenid || raw.author?.member_openid || event.member_openid || raw.author?.id)
  if (!groupMessageEvents.has(eventType) || !messageId || !groupOpenid || !memberOpenid) {
    throw new Error('QQBot 群消息私聊回复需要真实群消息及其发送者上下文，不能使用按钮回调或引用消息代替')
  }
  const timestamp = event.sentAt ?? raw.timestamp ?? event.time
  const numeric = typeof timestamp === 'number' || /^\d+(?:\.\d+)?$/.test(String(timestamp)) ? Number(timestamp) : NaN
  const sentAt = Number.isFinite(numeric) ? numeric * (numeric < 1e12 ? 1000 : 1) : Date.parse(timestamp)
  if (!Number.isFinite(sentAt)) throw new Error('QQBot 群消息私聊回复失败：缺少有效的群消息发送时间')
  return Object.freeze({
    appid: String(appid), eventType, messageId: String(messageId), groupOpenid, memberOpenid,
    userOpenid: strip(event.userOpenid || raw.author?.user_openid || ''), sentAt
  })
}

export function getGroupPrivateReplyTarget (appid, source, now = Date.now()) {
  if (now - source.sentAt >= GROUP_REPLY_WINDOW_SECONDS * 1000) {
    throw new Error('QQBot 群消息私聊回复失败：群消息已超过 60 分钟的被动回复有效期')
  }
  if (source.userOpenid) return source.userOpenid
  QQBotIdMap.load()
  const userKey = QQBotIdMap.normalizeOpenid(source.memberOpenid, appid)
  const groupKey = QQBotIdMap.normalizeOpenid(source.groupOpenid, appid)
  const member = QQBotIdMap.data.users[appid]?.[userKey]
  // 两个 OpenID 不同且存在明确 QQ 绑定时，优先使用该发送者的 C2C OpenID。
  const friend = member?.groups?.[groupKey] && QQBotIdMap.findUserByQQ(appid, member.qq, { preferPrivate: true })
  if (friend) return QQBotIdMap.stripSelfId(friend.user_openid, appid)
  // 新接口允许携带群消息 ID 私聊该消息发送者；好友关系由平台校验，不创建 C2C 身份绑定。
  return source.memberOpenid
}

export function normalizeGroupPrivateReplyError (error) {
  const code = getQQBotAPIErrorCode(error)
  const reasons = {
    40054004: '发送者尚未添加机器人为好友，请先添加好友',
    40184001: '发送者与机器人无好友关系，请先添加好友',
    304103: '群消息的被动回复有效期已结束',
    40034005: '群消息的被动回复有效期已结束',
    40034024: '群消息 ID 无效，或私聊目标不是该群消息的发送者',
    40034128: '已超过 60 分钟有效期，或群内与私聊共用的被动回复次数已用尽',
    40054013: '发送者已拒收机器人消息'
  }
  if (!reasons[code]) return error
  return Object.assign(new Error(`QQBot 群消息私聊回复失败：${reasons[code]}`, { cause: error }), {
    code, qqbot_group_private_reply: true
  })
}
