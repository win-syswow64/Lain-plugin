import { getQQBotAPIErrorCode } from './APIPolicy.js'

/** 2026-11-27：重复撤回仍为失败，保留错误码并区分消息由谁撤回。 */
export function normalizeRecallError (error, group = true) {
  const code = getQQBotAPIErrorCode(error)
  const reasons = {
    40061001: ['invalid_request', '请求参数无效，请检查群/用户 OpenID 和消息 ID'],
    40061002: ['invalid_message', '消息 ID 无效'],
    40064004: ['expired', '消息已超过 2 分钟撤回时限']
  }
  if (group) Object.assign(reasons, {
    40062003: ['forbidden', '没有撤回权限：机器人需为群管理员，且目标用户须为普通成员；普通机器人仅能撤回自己的消息'],
    40064009: ['recalled_by_other', '消息已被其他成员撤回'],
    40064010: ['recalled_by_self', '消息已由当前机器人撤回，不能重复撤回'],
    50065001: ['server_error', '消息撤回失败，请稍后重试']
  })
  const reason = reasons[code]
  if (!reason) return error
  return Object.assign(new Error(`QQBot 撤回${group ? '群' : '私聊'}消息失败（${code}）：${reason[1]}`, { cause: error }), {
    code, qqbot_recall_status: reason[0]
  })
}
