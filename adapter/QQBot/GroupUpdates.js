export const groupEvents = {
  GROUP_BOT_PROACTIVE_MSG_CHANGE: 'notice.group.proactive_msg_change',
  GROUP_BOT_RECV_SCOPE_CHANGE: 'notice.group.recv_scope_change',
  GROUP_MEMBER_ROLE_CHANGE: 'notice.group.admin',
  GROUP_BOT_PERMISSION_CHANGE: 'notice.group.permission_change'
}

export function registerGroupEvents ({ QQEvent, EventParserMap }) {
  for (const [type, name] of Object.entries(groupEvents)) {
    QQEvent[type] = name
    EventParserMap.set(name, function (event, payload) {
      const result = {
        ...payload, bot: this, qqbot_event_type: type, post_type: 'notice',
        notice_type: 'group', sub_type: name.split('.')[2],
        group_id: payload.group_openid, operator_id: payload.op_member_openid,
        time: Number(payload.timestamp) || Math.floor(Date.now() / 1000)
      }
      if (type === 'GROUP_MEMBER_ROLE_CHANGE') result.set = ['owner', 'admin'].includes(payload.member_role)
      return result
    })
  }
}

export async function getAnnouncements (adapter, groupId, { cursor = '', limit = 10 } = {}) {
  if (typeof cursor !== 'string' || !Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new RangeError('群公告 cursor 应为字符串，limit 应为 1 至 50 的整数')
  }
  const id = await adapter.resolveOpenid(groupId, 'group')
  const { data } = await adapter.sdk.request.get(`/v2/groups/${encodeURIComponent(id)}/announces`, { params: { cursor, limit } })
  if (!Array.isArray(data?.announces)) throw new Error('群公告响应缺少 announces 列表')
  return { ...data, next_cursor: data.next_cursor || '' }
}
