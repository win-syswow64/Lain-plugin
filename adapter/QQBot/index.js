import { unixTime, enrichMessage, JoinRequests, management } from './Official.js'
import { groupEvents, getAnnouncements } from './GroupUpdates.js'
import { suggestions } from './Suggestions.js'
import { Sender } from 'qq-group-bot/lib/entries/sender.js'
import { installClient } from '../../lib/icqq/client.js'
import { emitEvent } from '../../lib/icqq/events.js'
import crypto from 'crypto'
import fs from 'fs'
import lodash from 'lodash'
import fetch from 'node-fetch'
import path from 'path'
import Yaml from 'yaml'
import MiaoCfg from '../../../../lib/config/config.js'
import loader from '../../../../lib/plugins/loader.js'
import common from '../../lib/common/common.js'
import Cfg from '../../lib/config/config.js'
import Button from './plugins.js'
import QQBotButton from './Button.js'
import C2CStream from './C2CStream.js'
import { prepareAudioUpload } from './Audio.js'
import QQBotIdMap from '../../model/qqbot-id-map.js'
import { installQQBotAPIPolicy, normalizeRestrictedAPIError, withQQBotAPIContext, reportQQBotAPIError, getQQBotAPIErrorCode } from './APIPolicy.js'
import ImageMaterials, { IMAGE_MATERIAL_LIMIT, isMaterialURL } from './ImageMaterials.js'
import { normalizeImageHostResult } from './ImageHost.js'
import { convertImageToWebP, withImageScope, createImageScope, clearImageScope, getImageScope } from './ImageConversion.js'
import GroupMembers from './GroupMembers.js'
import QQBotProfiles, { profileFields } from './Profiles.js'
import { GROUP_REPLY_WINDOW_SECONDS, getGroupReplySource, getGroupPrivateReplyTarget, normalizeGroupPrivateReplyError } from './ReplyPolicy.js'
import { normalizeRecallError } from './Recall.js'
import { atTarget, isAtAll, normalizeMentions, hasAllMention, normalizeAllMentions } from './Mentions.js'
import { withGroupAtAllLimit, sendWithAtAllLimit } from './AtAll.js'
import QQBotCards, { isCardMessage } from './Card.js'
import { getMessagePolicy, getMessageVariants, getSmallSetting, withMicroKeyboard, isQQImageHostEnabled } from './MessagePolicy.js'
import { recordQQBotCount, readQQBotCount } from '../../model/qqbot-dau.js'
import { DIRECT_UPLOAD_LIMIT, HARD_UPLOAD_LIMIT, getUploadFileType, downloadUploadFile } from './UploadPolicy.js'

lain.DAU = {}

const MESSAGE_CACHE_TTL = 12 * 60 * 60
const nextQQBotMessageSeq = () => ((Date.now() % 100000000) ^ Math.floor(Math.random() * 65536)) % 65536

export default class adapterQQBot {
  /** 传入基本配置 */
  constructor(sdk, start) {
    /** 开发者id */
    this.id = String(sdk.config.appid)
    /** sdk */
    this.sdk = sdk
    installQQBotAPIPolicy(sdk)
    /** 基本配置 */
    this.config = sdk.config
    /** bot_state 30 QPS；短时间内复用同一群的查询结果。 */
    this.groupBotStateCache = new Map()
    this.joinRequests = new JoinRequests(this)

    /** 监听事件 */
    if (!start) this.StartBot()
  }

  registerMessageListeners () {
    /** 群消息 */
    this.sdk.on('message.group', async (data) => {
      if (Number(data.qqbot_payload?.message_type ?? data.message_type) === 104) return this.handlePoke(data, true)
      if (this.config.groupAllMsg === false && data.qqbot_event_type === 'GROUP_MESSAGE_CREATE') {
        const probe = { ...data, message: [...(data.message || [])] }
        this.normalizeIncomingMessage(probe, data.self_id)
        if (!probe.atme) return
      }
      if (await this.isDuplicateMessage(data, 'group')) return
      data = await this.message(data, true)
      if (data) {
        await QQBotIdMap.handleQQBotGroupMessage(data, async e => {
          await withQQBotAPIContext(e, async () => {
            QQBotIdMap.logDebug(this.id, 'QQBot传入云崽message.group', e)
            await emitEvent('message.group', e)
          })
        })
      }
    })
    /** 私聊消息 */
    this.sdk.on('message.private.friend', async (data) => {
      if (Number(data.qqbot_payload?.message_type ?? data.message_type) === 104) return this.handlePoke(data, false)
      if (await this.isDuplicateMessage(data, 'private')) return
      data = await this.message(data)
      if (data) {
        await QQBotIdMap.handleQQBotPrivateMessage(data, async e => {
          await withQQBotAPIContext(e, async () => {
            await emitEvent('message.private', e)
          })
        })
      }
    })
  }

  async StartBot() {
    this.registerMessageListeners()
    /** 用户申请加入机器人所在群，转换为 YunZai/icqq request.group.add 事件。 */
    this.sdk.on('request.group.add', async data => {
      await this.handleGroupJoinRequest(data)
    })

    /** 按钮交互事件（回调/表单） */
    this.sdk.on('interaction', async (event) => {
      await this.handleInteraction(event)
    })

    this.sdk.on('notice.subscription', async data => {
      const group = !!data.group_openid
      if (!group && !data.openid) return
      await this.handleNotice(group ? 'notice.group.subscription' : 'notice.friend.subscription', data)
    })

    /** 群/好友通知：SDK 仅产生日志，适配器需要转发给 YunZai 和 OneBot */
    for (const event of [
      'notice.group.increase',
      'notice.group.decrease',
      ...Object.values(groupEvents),
      'notice.friend.increase',
      'notice.friend.decrease',
      'notice.friend.receive_open',
      'notice.friend.receive_close',
    ]) {
      this.sdk.on(event, async data => {
        await this.handleNotice(event, data)
      })
    }

    // 有点怪 先简单处理下
    let id, avatar, username, info
    try {
      info = await this.sdk.getSelfInfo()
      id = info.id
      avatar = info.avatar
      username = info.username
    } catch {
      id = this.id
      avatar = 'https://cdn.jsdelivr.net/gh/Zyy955/imgs/img/202402020757587.gif'
      username = 'QQBot'
    }

    /** miao-plugin 风格 Button API */
    if (!Bot.Button.create) {
      Bot.Button.create = QQBotButton.create
      Bot.Button.nav = QQBotButton.nav
      Bot.Button.isButton = QQBotButton.isButton
      Bot.Button.extract = QQBotButton.extract
    }

    if (this.sdk.lainStopped) return
    Bot[this.id] = {
      sdk: this.sdk,
      config: this.config,
      bkn: 0,
      avatar,
      adapter: 'QQBot',
      uin: this.id,
      tiny_id: id,
      info: { ...info, nickname: username, avatar, user_id: this.id },
      union_openid: info?.union_openid,
      union_user_account: info?.union_user_account,
      ...management(this.sdk),
      fl: new Map(),
      gl: new Map(),
      tl: new Map(),
      gml: new Map(),
      guilds: new Map(),
      nickname: username,
      stat: { start_time: Date.now() / 1000, recv_msg_cnt: 0 },
      apk: Bot.lain.adapter.QQBot.apk,
      version: Bot.lain.adapter.QQBot.version,
      getFriendMap: () => Bot[this.id].fl,
      getGroupList: () => Bot[this.id].gl,
      getGuildList: () => Bot[this.id].tl,
      // 与 OneBotV11 适配器保持一致：此入口始终是主动私聊发送。
      sendPrivateMsg: (userId, msg, options = {}) => this.sendFriendMsg(userId, msg, { suggest_prompt: options?.suggest_prompt }),
      // 被动群回复只传官方 msg_id，不改变原 sendGroupMsg 主动消息语义。
      replyGroupMsg: (groupId, msg, messageId) => this.sendGroupMsg(groupId, msg, { messageId }),
      replyGroupPrivate: (event, msg) => this.replyGroupPrivate(event, msg),
      sendGroupCard: (groupId, card, source) => this.sendCard('group', groupId, card, source),
      sendPrivateCard: (userId, card, source) => this.sendCard('user', userId, card, source),
      /** 从 QQBot 半天消息缓存中读取消息，兼容 ICQQ 的 getMsg。 */
      getMsg: async (messageId) => await this.getCachedMessageById(messageId),
      readMsg: async () => common.recvMsg(this.id, 'QQBot', true),
      MsgTotal: async (type) => common.MsgTotal(this.id, 'QQBot', type, true),
      pickGroup: (groupID) => this.pickGroup(groupID),
      pickMember: (groupId, userId) => this.pickMember(groupId, userId),
      pickUser: (userId) => this.pickFriend(userId),
      pickFriend: (userId) => this.pickFriend(userId),
      makeForwardMsg: async (data) => await common.makeForwardMsg(data),
      getGroupMemberList: (groupId, noCache) => this.membersAPI.list(groupId, noCache),
      getGroupMemberInfo: (groupId, userId, noCache) => this.membersAPI.info(groupId, userId, noCache),
      getGroupInfo: (groupId, noCache) => this.profilesAPI.query('group', groupId, noCache),
      getUserInfo: (userId, noCache) => this.profilesAPI.query('user', userId, noCache),
      getFriendInfo: (userId, noCache) => this.profilesAPI.query('user', userId, noCache),
      getStrangerInfo: (userId, noCache) => this.profilesAPI.query('user', userId, noCache),
      setGroupKick: (groupId, userId, rejectAddRequest = false, message) => this.membersAPI.kick(groupId, userId, message, rejectAddRequest),
      getGroupMemberPage: (groupId, options) => this.membersAPI.page(groupId, options),
      removeGroupMembers: (groupId, users, block) => this.membersAPI.remove(groupId, users, block),
      getGroupBlacklist: groupId => this.membersAPI.blacklist(groupId),
      getGroupBlacklistPage: (groupId, options) => this.membersAPI.blacklistPage(groupId, options),
      setGroupMemberBlacklist: (groupId, users, enabled) => this.membersAPI.setBlacklist(groupId, users, enabled),
      /** QQ Bot v2 群管理：群禁言与入群自动审批策略。 */
      getGroupMuteStatus: async groupId => await this.getGroupMuteStatus(groupId),
      getGroupAnnouncements: (gid, options) => getAnnouncements(this, gid, options),
      getGroupBotState: async (groupId, options) => await this.getGroupBotState(groupId, options),
      setGroupMemberMute: async (groupId, userId, duration) => await this.setGroupMemberMute(groupId, userId, duration),
      setGroupMemberMutes: async (groupId, members) => await this.setGroupMemberMutes(groupId, members),
      getGroupJoinRequests: async (groupId, options) => await this.getGroupJoinRequests(groupId, options),
      approveGroupJoinRequest: async (groupId, memberId, approve, options) => await this.approveGroupJoinRequest(groupId, memberId, approve, options),
      setGroupAddRequest: (flag, approve, reason, block, options) => {
        if (approve === undefined || typeof approve === 'boolean') return this.joinRequests.approve(flag, approve, reason, block)
        // 旧接口参数依次为群、成员、审批动作、理由、选项。
        return this.approveGroupJoinRequest(flag, approve, reason, { ...options, reject_reason: block })
      },
      getJoinApprovalStrategies: async options => await this.getJoinApprovalStrategies(options),
      createJoinApprovalStrategy: async strategy => await this.createJoinApprovalStrategy(strategy),
      updateJoinApprovalStrategy: async (strategyId, strategy) => await this.updateJoinApprovalStrategy(strategyId, strategy),
      deleteJoinApprovalStrategy: async strategyId => await this.deleteJoinApprovalStrategy(strategyId),
      executeJoinApprovalStrategy: async strategyId => await this.executeJoinApprovalStrategy(strategyId),
      updateJoinApprovalWhitelist: async (strategyId, op, users) => await this.updateJoinApprovalWhitelist(strategyId, op, users)
    }
    installClient(Bot[this.id])
    /** 加载缓存中的群列表 */
    this.gmlList('gl')
    /** 加载缓存中的好友列表 */
    this.gmlList('fl')
    /** 保存id到adapter */
    if (!Bot.adapter.includes(String(this.id))) Bot.adapter.push(String(this.id))
    /** 初始化dau统计 */
    if (Cfg.Other.QQBotdau) lain.DAU[this.id] = await this.getDAU()
    /** 重启 */
    await common.init('Lain:restart:QQBot')
    return `QQBot：[${username}(${this.id})] 连接成功!`
  }

  /** ICQQ 群戳一戳的 user_id 是目标。私聊中 user_id 始终是会话好友。 */
  async handlePoke (data, group) {
    const raw = data.qqbot_payload || data
    const { nudge, group_openid: gid, id: messageId } = raw
    const { from, to } = nudge || {}
    const key = group ? 'member_openid' : 'user_openid'
    const readId = user => String(user?.[key] || user?.id || '').trim()
    const source = readId(from) || readId(raw.author)
    const target = readId(to)
    if (!source || !target || !messageId || (group && !gid)) return false

    const state = group && this.groupBotStateCache.get(gid)
    const selfMember = state?.expires > Date.now() && state.value?.member_openid
    const isSelf = (user, id) => user?.is_you != null
      ? user.is_you === true || user.is_you === 'true'
      : id === selfMember || id === this.id || id === String(Bot[this.id]?.tiny_id ?? '')
    const fromSelf = isSelf(from, source)
    // C2C 只有两方，官方示例不提供 is_you，author 是发起消息的好友。
    const toSelf = group ? isSelf(to, target) : !fromSelf && source !== target
    if (group && this.config.groupAllMsg === false && raw.qqbot_event_type === 'GROUP_MESSAGE_CREATE' && !toSelf) return false
    const scene = group ? 'group' : 'friend'
    const peer = fromSelf ? target : source
    if (await this.isDuplicateMessage({ id: messageId, group_openid: gid, author: { user_openid: peer } }, 'poke.' + scene)) return false

    const fromProfile = { ...(readId(raw.author) === source ? raw.author : {}), ...from, [key]: source }
    const toProfile = { ...to, [key]: target }
    const user = group ? target : peer
    const notice = {
      post_type: 'notice', notice_type: scene, sub_type: 'poke', adapter: 'QQBot',
      bot: Bot[this.id], self_id: this.id, uin: this.id, time: unixTime(raw.timestamp),
      user_id: group && toSelf ? this.id : this.formatQQBotId(user),
      operator_id: fromSelf ? this.id : this.formatQQBotId(source),
      operator_openid: source, target_openid: target,
      action: nudge.action || '戳一戳', suffix: nudge.suffix || '', nudge,
      message_id: messageId, event_id: data.event_id, qqbot_event_type: raw.qqbot_event_type,
      qqbot_message_type: 104, raw, qqbot_payload: raw
    }
    if (group) {
      this.profilesAPI.observeGroup(gid, raw)
      this.membersAPI.observe(gid, fromProfile)
      this.membersAPI.observe(gid, toProfile)
      notice.group_openid = gid
      notice.union_group_openid = raw.union_group_openid
      notice.member_openid = target
      notice.group_id = this.formatQQBotId(gid)
      notice.group = this.pickGroup(gid, { messageId })
      notice.reply = msg => this.sendGroupMsg(gid, msg, { messageId })
      QQBotIdMap.applyQQBotGroupNoticeMapping(notice)
      if (fromSelf) notice.operator_id = notice.self_id
      if (toSelf) notice.user_id = notice.self_id
      notice.target_id = notice.user_id
      notice.member = this.pickMember(gid, target)
      notice.member.group_id = notice.group_id
      notice.member.user_id = notice.user_id
      notice.member.info = { ...notice.member.info, group_id: notice.group_id, user_id: notice.user_id }
    } else {
      this.profilesAPI.observeUser(peer, fromSelf ? toProfile : fromProfile)
      notice.user_openid = peer
      notice.friend = this.pickFriend(peer, { messageId })
      notice.reply = msg => this.sendFriendMsg(peer, msg, { messageId })
      QQBotIdMap.applyPrivateNoticeMapping(notice)
      notice.operator_id = fromSelf ? notice.self_id : notice.user_id
      notice.target_id = toSelf ? notice.self_id : notice.user_id
    }
    await Bot.emit('notice.' + scene + '.poke', notice)
    await Bot.emit('notice.' + scene, notice)
    await Bot.emit('notice', notice)
    return notice
  }

  /** 将 QQBot 群/C2C 通知转换为 YunZai/OneBot 通知事件 */
  async handleNotice (event, data = {}) {
    const [, scene = '', subType = ''] = String(event).split('.')
    const isGroup = scene === 'group'
    const rawGroupId = data.group_openid || data.group_id
    const stateChange = isGroup && ['proactive_msg_change', 'recv_scope_change', 'admin', 'permission_change'].includes(subType)
    const isRobotChange = stateChange || isGroup && ['increase', 'decrease'].includes(subType) &&
      (['GROUP_ADD_ROBOT', 'GROUP_DEL_ROBOT'].includes(data.qqbot_event_type) ||
        (!data.member_openid && !['GROUP_MEMBER_ADD', 'GROUP_MEMBER_REMOVE'].includes(data.qqbot_event_type)))
    const rawUserId = isGroup
      ? (isRobotChange ? undefined : data.member_openid || data.user_id)
      : data.user_id || data.openid || data.operator_id
    const rawOperatorId = data.operator_id || data.op_member_openid
    const groupId = isGroup ? this.formatQQBotId(rawGroupId) : undefined
    if (isGroup && (!groupId || (!isRobotChange &&
      ['increase', 'decrease'].includes(subType) && !rawUserId))) {
      lain.warn(this.id, '[QQBot] 忽略缺少群或成员身份的群通知')
      return false
    }
    const userId = isRobotChange ? this.id : this.formatQQBotId(rawUserId)
    const operatorId = this.formatQQBotId(rawOperatorId)
    const time = Number(data.timestamp || data.time) || Date.parse(data.timestamp) || Date.now()
    const notice = {
      ...data,
      raw: data,
      post_type: 'notice',
      notice_type: scene,
      sub_type: subType,
      self_id: this.id,
      uin: this.id,
      bot: Bot[this.id],
      time: time > 1e12 ? Math.floor(time / 1000) : time,
      group_id: groupId,
      user_id: userId,
      operator_id: operatorId,
      group_openid: rawGroupId || '',
      user_openid: isGroup ? (data.user_openid ?? '') : rawUserId || '',
      member_openid: data.member_openid || '',
      operator_openid: rawOperatorId || '',
      qqbot_is_robot_change: isRobotChange,
      adapter: 'QQBot',
    }

    if (isGroup && groupId) {
      if (stateChange) {
        this.groupBotStateCache.delete(this.stripQQBotId(rawGroupId))
        if (subType === 'admin') {
          this.membersAPI.forget(rawGroupId, data.member_openid)
          // 通知仅携带身份，不能将其当作完整的 bot_state 返回。
          if (['admin', 'owner', 'member'].includes(data.member_role)) {
            this.groupBotStateCache.set(this.stripQQBotId(rawGroupId), {
              value: { member_role: data.member_role, member_openid: data.member_openid, admin_permissions: data.admin_permissions }, partial: true, expires: Date.now() + 15000
            })
          }
        }
      }
      this.profilesAPI.observeGroup(rawGroupId, data)
      if (['increase', 'decrease'].includes(subType)) this.membersAPI.forget(rawGroupId, isRobotChange ? '' : rawUserId)
      if (isRobotChange && subType === 'decrease') {
        Bot[this.id]?.gl.delete(groupId)
        try { await redis.del(`lain:gl:${this.id}:${groupId}`) } catch {}
        Bot[this.id]?.gml.delete(groupId)
        this.groupBotStateCache?.delete(this.stripQQBotId(rawGroupId))
        this.profilesAPI.groups.delete(this.stripQQBotId(rawGroupId))
      }
      notice.group = this.pickGroup(rawGroupId)
      notice.group.group_id = groupId
      notice.nickname = data.username || data.nickname || ''
      if (subType === 'decrease') notice.dismiss = false
      if (rawUserId) {
        notice.member = {
          ...this.pickMember(rawGroupId, rawUserId),
          group_id: groupId,
          user_id: userId,
          nickname: notice.nickname
        }
        if (subType === 'decrease') Bot[this.id]?.gml.get(groupId)?.delete(userId)
      }
      const passive = data.event_id && (subType === 'recv_scope_change' || (isRobotChange && subType === 'increase'))
      notice.reply = passive
        ? msg => this.sendGroupMsg(rawGroupId, msg, { eventId: data.event_id, recvMsgSetting: data.recv_msg_setting })
        : msg => notice.group.sendMsg(msg)
      QQBotIdMap.applyQQBotGroupNoticeMapping(notice)
    } else if (!isGroup && userId) {
      notice.nickname = data.username || data.nickname || Bot[this.id]?.fl?.get(userId)?.nickname || ''
      if (subType === 'decrease') {
        Bot[this.id]?.fl.delete(userId)
        try { await redis.del(`lain:fl:${this.id}:${userId}`) } catch {}
        this.profilesAPI.users.delete(this.stripQQBotId(rawUserId))
      } else if (['increase', 'receive_open', 'receive_close'].includes(subType)) {
        const permission = subType === 'receive_open' ? true : subType === 'receive_close' ? false : undefined
        this.profilesAPI.observeUser(rawUserId, { ...data, allow_proactive_msg: permission })
      }
      const canReplyToEvent = subType === 'increase' || subType === 'receive_open'
      notice.friend = this.pickFriend(rawUserId, {
        messageId: '',
        eventId: canReplyToEvent ? data.event_id || '' : ''
      })
      QQBotIdMap.applyPrivateNoticeMapping(notice)
      if (data.event_id && canReplyToEvent) {
        notice.reply = async msg => await this.sendFriendMsg(rawUserId, msg, { eventId: data.event_id })
      }
    }

    lain.info(this.id, `${isGroup ? '群' : '好友'}通知 ${subType}: ${rawGroupId || rawUserId || ''}`)
    await Bot.emit(event, notice)
    if (subType) await Bot.emit(`notice.${scene}`, notice)
    await Bot.emit('notice', notice)
  }

  /**
   * 将 GROUP_JOIN_REQUEST 适配为 icqq/YunZai 的 request.group.add。
   * flag 保留官方 join_request_id，方便第三方插件直接调用 e.approve()。
   */
  async handleGroupJoinRequest (data = {}) {
    const groupOpenid = String(data.group_openid || data.group_id || '').trim()
    const memberOpenid = String(data.member_openid || data.user_id || '').trim()
    if (!groupOpenid || !memberOpenid) {
      lain.warn(this.id, '[QQBot] 忽略不完整的 GROUP_JOIN_REQUEST 事件')
      return false
    }

    const time = unixTime(data.apply_at ?? data.timestamp)
    const verifyInfo = data.verify_info || {}
    const comment = verifyInfo.verify_message || data.comment ||
      verifyInfo.review_qa_list?.map(qa => [qa.question, qa.answer].filter(Boolean).join('：')).join('；') || ''
    this.joinRequests.remember(groupOpenid, data)
    this.profilesAPI.observeGroup(groupOpenid, data)
    const request = {
      ...data,
      raw: data,
      post_type: 'request',
      request_type: 'group',
      sub_type: 'add',
      self_id: this.id,
      uin: this.id,
      bot: Bot[this.id],
      adapter: 'QQBot',
      time,
      group_id: this.formatQQBotId(groupOpenid),
      user_id: this.formatQQBotId(memberOpenid),
      group_openid: groupOpenid,
      member_openid: memberOpenid,
      user_openid: data.user_openid || '',
      nickname: data.username || '',
      group_name: this.profilesAPI.groupInfo(groupOpenid).group_name,
      inviter_id: this.formatQQBotId(data.invited_by),
      flag: data.join_request_id,
      join_request_id: data.join_request_id,
      comment,
      tips: data.risk_tips || comment,
      group: this.pickGroup(groupOpenid),
      member: this.member(groupOpenid, memberOpenid)
    }
    QQBotIdMap.applyQQBotGroupNoticeMapping(request)
    if (!data.auto_approved && data.join_request_id) {
      request.approve = (approve, reason, block) => this.joinRequests.approve(request.flag, approve, reason, block)
    }

    lain.info(this.id, `用户申请入群: ${data.username || memberOpenid}(${memberOpenid}) -> ${groupOpenid}`)
    await Bot.emit('request.group.add', request)
    await Bot.emit('request.group', request)
    await Bot.emit('request', request)
    return request
  }

  /**
   * 官方可能重复投递相同 msg_id；使用 Redis 跨重启去重，并在 Redis 不可用时
   * 回退到进程内缓存。保留 60 分钟，覆盖群聊/私聊被动回复的有效窗口。
   */
  async isDuplicateMessage (data, type) {
    const messageId = data?.id || data?.message_id
    if (!messageId) return false

    const now = Date.now()
    this.messageDedup ??= new Map()
    for (const [id, expiresAt] of this.messageDedup) {
      // 所有条目按接收顺序插入且 TTL 相同，只清理已过期前缀。
      if (expiresAt > now) break
      this.messageDedup.delete(id)
    }

    const scene = data.group_openid || data.group_id || data.author?.user_openid || ''
    const idx = data.message_scene?.ext?.find?.(x => typeof x === 'string' && x.startsWith('msg_idx=')) || ''
    const memoryKey = JSON.stringify([type, scene, messageId, idx])
    if (this.messageDedup.has(memoryKey)) {
      lain.debug(this.id, `[QQBot] 忽略重复 ${type} 消息: ${messageId}`)
      return true
    }
    this.messageDedup.set(memoryKey, now + GROUP_REPLY_WINDOW_SECONDS * 1000)

    try {
      const key = `lain:qqbot:dedup:${this.id}:${memoryKey}`
      const result = await redis.set(key, '1', { NX: true, EX: GROUP_REPLY_WINDOW_SECONDS })
      if (result === null) {
        lain.debug(this.id, `[QQBot] 忽略重复 ${type} 消息: ${messageId}`)
        return true
      }
    } catch {
      // Redis 异常时保留内存去重，不影响消息收发。
    }
    return false
  }

  /** 加载缓存中的群、好友列表 */
  async gmlList(type = 'gl') {
    try {
      const List = await redis.keys(`lain:${type}:${this.id}:*`)
      await Promise.all(List.map(async i => {
        const info = JSON.parse(await redis.get(i))
        if (!info || (type === 'fl' && info.group_openid)) return
        info.uin = this.id
        const id = type === 'gl' ? info.group_id : info.user_id
        if (id) Bot[this.id][type].set(id, info)
      }))
    } catch { }
  }

  /** 群对象 */
  get membersAPI () {
    return this.groupMembersAPI ||= new GroupMembers(this)
  }

  get profilesAPI () {
    return this.officialProfiles ||= new QQBotProfiles(this)
  }

  get materialsAPI () {
    return this.imageMaterials ||= new ImageMaterials(this)
  }

  get cardsAPI () {
    return this.cardMessages ||= new QQBotCards(this)
  }

  pickGroup(groupID, source = {}) {
    const cardSource = typeof source === 'string' ? { messageId: source } : (source || {})
    const profiles = this.profilesAPI
    return {
      group_id: this.formatQQBotId(groupID),
      get info () { return profiles.groupInfo(groupID) },
      get name () { return profiles.groupInfo(groupID).group_name },
      get group_name () { return profiles.groupInfo(groupID).group_name },
      get member_count () { return profiles.groupInfo(groupID).member_count },
      get owner_id () { return profiles.groupInfo(groupID).owner_id },
      get owner_openid () { return profiles.groupInfo(groupID).owner_openid },
      get owner_union_openid () { return profiles.groupInfo(groupID).owner_union_openid },
      getAnnouncements: options => getAnnouncements(this, groupID, options),
      get union_group_openid () { return profiles.groupInfo(groupID).union_group_openid },
      getInfo: noCache => profiles.query('group', groupID, noCache),
      renew: () => profiles.query('group', groupID, true),
      get is_admin () { return profiles.groupInfo(groupID).admin_flag === true },
      get is_owner () { return profiles.groupInfo(groupID).bot_role === 'owner' },
      isAdmin: async () => {
        const state = await this.getGroupBotState(groupID)
        return ['admin', 'owner'].includes(state.member_role)
      },
      /** 查询机器人在群内是否为群主。 */
      isOwner: async () => {
        const state = await this.getGroupBotState(groupID)
        return state.member_role === 'owner'
      },
      recallMsg: async (msg_id) => await this.recallGroupMsg(groupID, msg_id),
      sendMsg: async (msg) => await this.sendGroupMsg(groupID, msg),
      sendCard: (card, options = {}) => this.sendCard('group', groupID, card, { ...cardSource, ...options }),
      shareUrl: content => this.sendCard('group', groupID, { type: 'share', data: content }, cardSource),
      shareMusic: (platform, id, details) => this.sendMusicCard('group', groupID, platform, id, details, cardSource),
      makeForwardMsg: async (data) => await common.makeForwardMsg(data),
      getMsg: async (msg_id) => await this.getCachedMessage('group', groupID, msg_id),
      getChatHistory: async (msg_id, num = 1) => await this.getCachedChatHistory('group', groupID, msg_id, num),
      getMemberMap: noCache => this.membersAPI.list(groupID, noCache),
      getMemberList: async noCache => Array.from((await this.membersAPI.list(groupID, noCache)).values()),
      getMemberInfo: (userId, noCache) => this.membersAPI.info(groupID, userId, noCache),
      getMemberPage: options => this.membersAPI.page(groupID, options),
      getBlacklist: () => this.membersAPI.blacklist(groupID),
      getBlacklistPage: options => this.membersAPI.blacklistPage(groupID, options),
      setMemberBlacklist: (users, enabled = true) => this.membersAPI.setBlacklist(groupID, users, enabled),
      addToBlacklist: users => this.membersAPI.setBlacklist(groupID, users, true),
      removeFromBlacklist: users => this.membersAPI.setBlacklist(groupID, users, false),
      removeMembers: (users, block = false) => this.membersAPI.remove(groupID, users, block),
      /** OneBot upload_group_file 兼容；QQ群 Bot 不支持目录，folder 参数会被忽略。 */
      fs: {
        upload: async (file, folder = '/', name) => await this.sendGroupFile(groupID, file, name)
      },
      sendFile: async (file, name) => await this.sendGroupFile(groupID, file, name),
      pickMember: (userID) => this.pickMember(groupID, userID),
      /** 戳一戳 */
      pokeMember: async () => false,
      /** 禁言。time 为秒数，传 0 可解除禁言。 */
      muteMember: async (userId, time) => await this.setGroupMemberMute(groupID, userId, time),
      /** 查询群禁言状态（含当前被禁言成员）。 */
      getMuteStatus: async () => await this.getGroupMuteStatus(groupID),
      getBotState: async options => await this.getGroupBotState(groupID, options),
      /** 拉取待处理的入群申请列表。 */
      getJoinRequests: async options => await this.getGroupJoinRequests(groupID, options),
      /** 审批入群申请；approve=false 时可通过 options.reject_reason 填写拒绝理由。 */
      approveJoinRequest: async (memberId, approve = true, options) => await this.approveGroupJoinRequest(groupID, memberId, approve, options),
      /** 全体禁言 */
      muteAll: async (type) => Promise.reject(new Error('QQBot未支持')),
      /** 退群 */
      quit: async () => Promise.reject(new Error('QQBot未支持')),
      /** 设置管理 */
      setAdmin: async (qq, type) => Promise.reject(new Error('QQBot未支持')),
      /** 踢 */
      kickMember: (userId, message, block = false) => this.membersAPI.kick(groupID, userId, message, block),
      /** 头衔 **/
      setTitle: async (qq, title, duration) => Promise.reject(new Error('QQBot未支持')),
      /** 修改群名片 **/
      setCard: async (qq, card) => Promise.reject(new Error('QQBot未支持'))
    }
  }

  /** 好友对象 */
  pickFriend(userId, source = {}) {
    const sourceMessageId = source.messageId || source.msgId || source.id || ''
    const sourceEventId = source.eventId || ''
    const profiles = this.profilesAPI
    return {
      user_id: profiles.userInfo(userId).user_id,
      get info () { return profiles.userInfo(userId) },
      get nickname () { return profiles.userInfo(userId).nickname },
      get avatar () { return profiles.userInfo(userId).avatar },
      get union_openid () { return profiles.userInfo(userId).union_openid },
      get allow_proactive_msg () { return profiles.userInfo(userId).allow_proactive_msg },
      getInfo: noCache => profiles.query('user', userId, noCache),
      getSimpleInfo: () => profiles.query('user', userId),
      renew: () => profiles.query('user', userId, true),
      sendMsg: (msg, options) => this.sendFriendMsg(userId, msg, { messageId: sourceMessageId, eventId: sourceEventId,
        ...(options?.suggest_prompt !== undefined && { suggest_prompt: options.suggest_prompt }) }),
      sendWithSuggestions: (msg, prompts) => this.sendFriendMsg(userId, msg, {
        messageId: sourceMessageId, eventId: sourceEventId, suggest_prompt: prompts
      }),
      sendCard: (card, options = {}) => this.sendCard('user', userId, card, { messageId: sourceMessageId, eventId: sourceEventId, ...options }),
      shareUrl: content => this.sendCard('user', userId, { type: 'share', data: content }, { messageId: sourceMessageId, eventId: sourceEventId }),
      shareMusic: (platform, id, details) => this.sendMusicCard('user', userId, platform, id, details, { messageId: sourceMessageId, eventId: sourceEventId }),
      recallMsg: async (msg_id) => await this.recallPrivateMsg(userId, msg_id),
      makeForwardMsg: async (data) => await common.makeForwardMsg(data),
      getMsg: async (msg_id) => await this.getCachedMessage('user', userId, msg_id),
      getChatHistory: async (msg_id, num = 1) => await this.getCachedChatHistory('user', userId, msg_id, num),
      /** OneBot upload_private_file 兼容。 */
      sendFile: async (file, name) => await this.sendFriendFile(userId, file, name, { messageId: sourceMessageId, eventId: sourceEventId }),
      /** 通过官方 C2C stream_messages 接口发送/更新 Markdown 流。 */
      openStream: (options = {}) => this.openC2CStream(userId, {
        messageId: sourceMessageId,
        ...options
      }),
      /** 通知客户端机器人正在输入；需要来自 C2C 消息的被动回复上下文。 */
      sendInputNotify: (options = {}) => this.sendInputNotify(userId, {
        messageId: sourceMessageId,
        ...options
      }),
      getAvatarUrl: (size = 0) => this.getAvatarUrl(size, userId)
    }
  }

  pickMember(groupID, userID) {
    const member = this.member(groupID, userID)
    // 保留旧版 .member 入口，同时支持 ICQQ 的 pickMember(...).renew()/kick()/mute()。
    const picked = { ...member, member }
    for (const key of ['info', 'is_owner', 'is_admin', 'group_id', 'user_id', 'nickname', 'card', 'avatar', 'union_openid']) {
      Object.defineProperty(picked, key, {
        enumerable: true,
        get: () => member[key],
        set: value => {
          if (['nickname', 'card', 'avatar', 'union_openid'].includes(key)) member.info[key] = value
          else member[key] = value
        }
      })
    }
    return picked
  }

  getBoundGroupMemberMap (groupID) {
    const numeric = QQBotIdMap.normalizeQQ(groupID)
    return QQBotIdMap.getCachedGroupMemberMap({
      self_id: this.id,
      group_openid: numeric ? '' : this.stripQQBotId(groupID),
      group_qq: numeric || '',
      qq_self_id: QQBotIdMap.getBoundBotQQ(this.id)
    })
  }

  member(groupId, userId) {
    const cached = this.membersAPI.peek(groupId, userId)
    const update = async noCache => {
      member.info = await this.membersAPI.info(groupId, userId, noCache)
      member.group_id = member.info.group_id
      member.user_id = member.info.user_id
      member.is_owner = member.info.role === 'owner'
      member.is_admin = member.is_owner || member.info.role === 'admin'
      return member.info
    }
    const member = {
      info: cached || {
        group_id: this.formatQQBotId(groupId),
        user_id: this.formatQQBotId(userId),
        nickname: '',
        last_sent_time: ''
      },
      group_id: cached?.group_id || QQBotIdMap.normalizeQQ(groupId) || this.formatQQBotId(groupId),
      user_id: cached?.user_id || QQBotIdMap.normalizeQQ(userId) || this.formatQQBotId(userId),
      is_admin: ['admin', 'owner'].includes(cached?.role),
      is_owner: cached?.role === 'owner',
      /** 获取头像 */
      getAvatarUrl: (size = 0) => member.info.avatar || this.getAvatarUrl(size, userId, groupId),
      /** 禁言当前成员；time 为秒数，传 0 可解除禁言。 */
      mute: async (time) => await this.setGroupMemberMute(groupId, userId, time),
      renew: () => update(true),
      getInfo: () => update(false),
      kick: (message, block = false) => this.membersAPI.kick(groupId, userId, message, block),
      setBlacklist: (enabled = true) => this.membersAPI.setBlacklist(groupId, [userId], enabled)
    }
    for (const key of ['nickname', 'card', 'avatar', 'union_openid']) {
      Object.defineProperty(member, key, { enumerable: true, get: () => member.info[key] || (key === 'card' ? member.info.nickname : '') || '' })
    }
    return member
  }

  getAvatarUrl(size = 0, id, groupId) {
    const userId = String(id ?? '').trim()
    const avatar = groupId ? this.membersAPI.peek(groupId, userId)?.avatar : this.profilesAPI.peekUser(userId).avatar
    if (avatar) return avatar
    if (Number(userId)) return `https://q1.qlogo.cn/g?b=qq&s=${size}&nk=${userId}`
    return `https://q.qlogo.cn/qqapp/${this.id}/${this.stripQQBotId(userId)}/${size}`
  }

  stripQQBotId (id) {
    const text = String(id ?? '').trim()
    const prefix = `${this.id}-`
    return text.startsWith(prefix) ? text.slice(prefix.length) : text
  }

  /** 官方 /bot_state：主动推送、接收范围及机器人在群内的身份。 */
  async getGroupBotState (groupId, { fresh = false, required = true } = {}) {
    const groupOpenid = await this.resolveOpenid(groupId, 'group')
    const key = String(groupOpenid)
    const cached = this.groupBotStateCache.get(key)
    if (!fresh && cached && !cached.partial && !cached.pending && cached.expires > Date.now()) {
      if (cached.error) {
        if (required) { await reportQQBotAPIError(cached.error); throw cached.error }
        return null
      }
      return cached.value
    }
    if (cached?.pending) {
      try { return await cached.pending } catch (error) {
        if (required) { await reportQQBotAPIError(error); throw error }
        return null
      }
    }
    const pending = this.sdk.request.get(`/v2/groups/${encodeURIComponent(groupOpenid)}/bot_state`, { qqbotOptional: !required })
      .then(({ data, qqbot_api_error: error }) => {
        if (error) throw error
        if (!data || typeof data.allow_proactive_msg !== 'boolean' || !data.recv_msg_setting || !data.member_role) {
          throw new Error('QQ群状态接口返回字段不完整，无法验证群权限')
        }
        if (this.groupBotStateCache.get(key)?.pending === pending) this.groupBotStateCache.set(key, { value: data, expires: Date.now() + 15000 })
        return data
      })
      .catch(error => {
        const wrapped = normalizeRestrictedAPIError(this.sdk, error, {
          method: 'GET', path: `/v2/groups/${encodeURIComponent(groupOpenid)}/bot_state`
        })
        if (this.groupBotStateCache.get(key)?.pending === pending) this.groupBotStateCache.set(key, { error: wrapped, expires: Date.now() + 10000 })
        throw wrapped
      })
    this.groupBotStateCache.set(key, { pending, value: cached?.value, expires: cached?.expires })
    try { return await pending } catch (error) {
      if (required) { await reportQQBotAPIError(error); throw error }
      return null
    }
  }

  /**
   * 查询群禁言状态。
   * https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_restrict_chat_setting.get.html
   */
  async getGroupMuteStatus (groupId) {
    const groupOpenid = await this.resolveOpenid(groupId, 'group')
    const state = await this.getGroupBotState(groupOpenid)
    if (!['admin', 'owner'].includes(state.member_role)) {
      throw new Error(`QQBot 查询群禁言失败：机器人在群内身份为 ${state.member_role}，需要群管理员权限`)
    }
    const { data } = await this.sdk.request.get(
      `/v2/groups/${encodeURIComponent(groupOpenid)}/restrict_chat_setting`
    )
    return data
  }

  /**
   * 设置一名群成员禁言。duration 为秒数、Date 或 RFC3339 时间；0 表示解除禁言。
   * QQ 官方接口要求机器人是群管理员，且仅能操作普通成员。
   */
  async setGroupMemberMute (groupId, userId, duration) {
    // 以兼容 ICQQ/OneBot 的输入形式交给批量入口，避免在 bot_state、
    // QQ 号映射等网络/异步操作之前就计算 mute_expire_at。
    return await this.setGroupMemberMutes(groupId, [{ user_id: userId, duration }])
  }

  /**
   * 批量设置群成员禁言。members 的元素为 { member_openid, op, mute_expire_at }；
   * 也兼容 { user_id, duration }，方便适配 OneBot 的禁言调用。
   * 不调用官方尚在内邀阶段的群成员详情接口做前置校验，成员权限由禁言接口判定。
   */
  async setGroupMemberMutes (groupId, members) {
    if (!Array.isArray(members) || !members.length) {
      throw new Error('QQBot 设置群成员禁言失败：members 不能为空')
    }
    if (members.length > 20) {
      throw new Error('QQBot 设置群成员禁言失败：单次最多操作 20 名成员')
    }

    const groupOpenid = await this.resolveOpenid(groupId, 'group')
    const state = await this.getGroupBotState(groupOpenid, { fresh: true })
    if (!['admin', 'owner'].includes(state.member_role)) {
      throw new Error(`QQBot 设置群成员禁言失败：机器人在群内身份为 ${state.member_role}，需要群管理员权限`)
    }
    // 禁言兼容 ICQQ/OneBot 的数字 QQ 号。把当前群上下文传给映射表，
    // 同一个 QQ 号在多个群存在不同 OpenID 时也能选中当前群成员。
    const memberResolveContext = {
      self_id: this.id,
      qqbot_self_id: this.id,
      qqbot_appid: this.id,
      bot: Bot[this.id],
      group_id: groupId,
      group_openid: groupOpenid,
      openid_group_id: groupOpenid,
      message_type: 'group'
    }
    const resolvedMembers = await Promise.all(members.map(async member => {
      let operation
      let memberId
      let duration
      if (member?.member_openid && member?.op) {
        operation = {
          op: this.normalizeMemberMuteOp(member.op),
          member_openid: member.member_openid,
          mute_expire_at: member.mute_expire_at ?? ''
        }
        memberId = operation.member_openid
      } else {
        memberId = member?.user_id ?? member?.userId
        duration = member?.duration ?? member?.time
      }
      const memberOpenid = await this.resolveOpenid(memberId, 'user', memberResolveContext)
      return {
        memberOpenid,
        operation,
        duration
      }
    }))

    // 所有权限检查和 ID 映射完成后再计算相对时长，避免网络耗时被计入禁言时间。
    const normalized = resolvedMembers.map(({ memberOpenid, operation, duration }) => operation
      ? { ...operation, member_openid: memberOpenid }
      : {
          ...this.createMemberMuteOperation(memberOpenid, duration),
          member_openid: memberOpenid
        })

    const { data } = await this.sdk.request.post(
      `/v2/groups/${encodeURIComponent(groupOpenid)}/restrict_chat_setting`,
      { members: normalized }
    )
    return data ?? true
  }

  createMemberMuteOperation (userId, duration) {
    const memberOpenid = String(userId ?? '').trim()
    if (!memberOpenid) throw new Error('QQBot 设置群成员禁言失败：缺少成员 OpenID')

    if (duration === 0 || duration === '0' || duration === false || duration == null) {
      return { op: 'del', member_openid: memberOpenid, mute_expire_at: '' }
    }
    return {
      op: 'add',
      member_openid: memberOpenid,
      mute_expire_at: this.normalizeMuteExpireAt(duration)
    }
  }

  normalizeMemberMuteOp (op) {
    if (!['add', 'update', 'del'].includes(op)) {
      throw new Error('QQBot 设置群成员禁言失败：op 只能是 add、update 或 del')
    }
    return op
  }

  normalizeMuteExpireAt (duration) {
    let expiresAt
    if (duration instanceof Date) {
      expiresAt = duration
    } else if (typeof duration === 'number' || /^\d+(?:\.\d+)?$/.test(String(duration))) {
      const seconds = Number(duration)
      if (!Number.isFinite(seconds) || seconds <= 0) {
        throw new Error('QQBot 设置群成员禁言失败：禁言时长必须大于 0 秒')
      }
      expiresAt = new Date(Date.now() + seconds * 1000)
    } else {
      expiresAt = new Date(duration)
    }
    if (Number.isNaN(expiresAt.getTime())) {
      throw new Error('QQBot 设置群成员禁言失败：禁言到期时间必须是有效的 RFC3339 时间或秒数')
    }
    if (expiresAt.getTime() <= Date.now()) {
      throw new Error('QQBot 设置群成员禁言失败：禁言到期时间必须晚于当前时间')
    }
    if (expiresAt.getTime() > Date.now() + 30 * 24 * 60 * 60 * 1000) {
      throw new Error('QQBot 设置群成员禁言失败：最大禁言时长为 30 天')
    }
    return expiresAt.toISOString()
  }

  /**
   * 拉取群入群申请列表，options 支持 cursor、limit（默认 20，最大 100）。
   * https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_join_request_list.get.html
   */
  async getGroupJoinRequests (groupId, options = {}) {
    const groupOpenid = await this.resolveOpenid(groupId, 'group')
    const limit = options.limit === undefined ? undefined : Number(options.limit)
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
      throw new Error('QQBot 拉取入群申请失败：limit 必须是 1 至 100 的整数')
    }
    const { data } = await this.sdk.request.get(
      `/v2/groups/${encodeURIComponent(groupOpenid)}/join_request_list`,
      { params: { cursor: options.cursor, limit } }
    )
    if (!Array.isArray(data?.list)) throw new Error('QQBot 入群申请列表缺少 list')
    for (const item of data.list) this.joinRequests.remember(groupOpenid, item)
    return data
  }

  /**
   * 审批群入群申请。approve=true 通过，false 拒绝；options 可传 join_request_id、
   * reject_reason 与 add_to_member_blacklist。
   */
  async approveGroupJoinRequest (groupId, memberId, approve = true, options = {}) {
    const groupOpenid = await this.resolveOpenid(groupId, 'group')
    const memberOpenid = await this.membersAPI.memberId(groupOpenid, memberId)
    const op = typeof approve === 'string' ? approve : (approve ? 'approve' : 'decline')
    if (!['approve', 'decline'].includes(op)) {
      throw new Error('QQBot 审批入群申请失败：审批动作只能是 approve 或 decline')
    }
    if (options.add_to_member_blacklist && op !== 'decline') {
      throw new Error('QQBot 审批入群申请失败：仅拒绝申请时可加入群黑名单')
    }

    const { data } = await this.sdk.request.post(
      `/v2/groups/${encodeURIComponent(groupOpenid)}/approval_join_request/${encodeURIComponent(memberOpenid)}`,
      {
        op,
        join_request_id: options.join_request_id ?? options.request_id ?? options.flag,
        reject_reason: op === 'decline' ? options.reject_reason : undefined,
        add_to_member_blacklist: op === 'decline' ? options.add_to_member_blacklist : undefined
      }
    )
    return data ?? true
  }

  /** 查询入群自动审批策略，options 支持 cursor、limit。 */
  async getJoinApprovalStrategies (options = {}) {
    const { data } = await this.sdk.request.get('/v2/groups/join_approval_strategy', {
      params: { cursor: options.cursor, limit: options.limit }
    })
    return data
  }

  /** 创建入群自动审批策略。group_openids 与 group_ids 必须二选一。 */
  async createJoinApprovalStrategy (strategy = {}) {
    this.validateJoinApprovalStrategyGroups(strategy)
    const { data } = await this.sdk.request.post('/v2/groups/join_approval_strategy', strategy)
    return data
  }

  /** 修改入群自动审批策略的状态、失效时间或关联群。 */
  async updateJoinApprovalStrategy (strategyId, strategy = {}) {
    const id = this.requireStrategyId(strategyId)
    const { data } = await this.sdk.request.patch(
      `/v2/groups/join_approval_strategy/${encodeURIComponent(id)}`,
      strategy
    )
    return data ?? true
  }

  /** 删除入群自动审批策略。 */
  async deleteJoinApprovalStrategy (strategyId) {
    const id = this.requireStrategyId(strategyId)
    const { data } = await this.sdk.request.delete(
      `/v2/groups/join_approval_strategy/${encodeURIComponent(id)}`
    )
    return data ?? true
  }

  /** 执行策略，对关联群扫描并审批白名单成员的入群申请。 */
  async executeJoinApprovalStrategy (strategyId) {
    const id = this.requireStrategyId(strategyId)
    const { data } = await this.sdk.request.post(
      `/v2/groups/join_approval_strategy/${encodeURIComponent(id)}/execute`,
      {}
    )
    return data ?? true
  }

  /** 批量新增或删除自动审批策略的 QQ 号白名单。 */
  async updateJoinApprovalWhitelist (strategyId, op, users) {
    const id = this.requireStrategyId(strategyId)
    if (!['add', 'del'].includes(op)) throw new Error('QQBot 修改自动审批白名单失败：op 只能是 add 或 del')
    if (!Array.isArray(users) || !users.length || users.length > 10000) {
      throw new Error('QQBot 修改自动审批白名单失败：单次需提供 1 至 10000 个 QQ 号')
    }
    const whitelistUsers = users.map(user => String(user).trim())
    if (whitelistUsers.some(user => !/^\d+$/.test(user))) {
      throw new Error('QQBot 修改自动审批白名单失败：白名单成员必须是 QQ 号字符串')
    }
    const { data } = await this.sdk.request.post(
      `/v2/groups/join_approval_strategy/${encodeURIComponent(id)}/whitelist_users`,
      { op, whitelist_users: whitelistUsers }
    )
    return data
  }

  requireStrategyId (strategyId) {
    const id = String(strategyId ?? '').trim()
    if (!id) throw new Error('QQBot 入群自动审批策略操作失败：缺少 strategy_id')
    return id
  }

  validateJoinApprovalStrategyGroups (strategy) {
    const hasOpenids = Array.isArray(strategy.group_openids) && strategy.group_openids.length > 0
    const hasGroupIds = Array.isArray(strategy.group_ids) && strategy.group_ids.length > 0
    if (hasOpenids === hasGroupIds) {
      throw new Error('QQBot 创建自动审批策略失败：group_openids 与 group_ids 必须二选一')
    }
    const groups = hasOpenids ? strategy.group_openids : strategy.group_ids
    if (groups.length > 100) throw new Error('QQBot 创建自动审批策略失败：关联群最多 100 个')
  }

  /**
   * 将云崽/OneBot 使用的 ID 还原为 QQ 官方接口所需的 OpenID。
   * 数字 QQ 号会通过映射表查询；官方 OpenID 仅移除本机器人添加的前缀，
   * 避免错误截断 OpenID 中可能存在的连字符。
   */
  async resolveOpenid (id, type, context = {}) {
    let openid = String(id ?? '').trim()
    if (!openid) throw new Error(`QQBot 缺少${type === 'group' ? '群' : '用户'} OpenID`)

    const prefix = `${this.id}-`
    if (openid.startsWith(prefix)) {
      const unprefixed = openid.slice(prefix.length)
      if (!unprefixed) throw new Error('QQBot OpenID 不能为空')
      openid = unprefixed
    }

    // 非纯数字 ID 已是官方 OpenID，不应交由 QQ 号映射表再次转换。
    if (/^\d+$/.test(openid)) {
      const resolveEvent = {
        ...context,
        bot: context.bot || Bot[this.id],
        self_id: context.self_id || this.id,
        qqbot_self_id: context.qqbot_self_id || this.id,
        qqbot_appid: context.qqbot_appid || this.id
      }
      let resolved = ''
      try {
        if (type === 'group') {
          resolved = QQBotIdMap.findGroupByQQ(this.id, openid)?.group_openid || ''
        } else {
          const groupOpenid = resolveEvent.group_openid || resolveEvent.openid_group_id || ''
          const groupQQ = /^\d+$/.test(String(resolveEvent.group_id || ''))
            ? resolveEvent.group_id
            : ''
          resolved = QQBotIdMap.findUserByQQ(this.id, openid, {
            groupOpenid,
            groupQQ,
            preferPrivate: type === 'private'
          })?.user_openid || ''
        }
      } catch {
        // 映射表不可用时继续尝试全局转换函数。
      }
      if (!resolved && Bot.QQToOpenid) {
        try {
          resolved = await Bot.QQToOpenid(openid, resolveEvent, type)
        } catch {
          // 映射不存在时保留原始 ID，后续给出明确错误。
        }
      }
      if (resolved) openid = String(resolved).trim()
    }

    if (type === 'group' && /^\d+$/.test(openid)) throw new Error('QQBot 群号尚未绑定当前应用的群 OpenID')
    if (type === 'private' && /^\d+$/.test(openid)) {
      throw new Error('QQBot 私聊 QQ 号尚未绑定 C2C 用户 OpenID')
    }
    if (type === 'user' && context.message_type === 'group' && /^\d+$/.test(openid)) {
      throw new Error('QQBot 群成员 QQ 号尚未绑定当前群 OpenID')
    }

    return openid.startsWith(prefix) ? openid.slice(prefix.length) : openid
  }

  /** QQBot 消息缓存键；同时按 msg_idx 与 message_id 建索引，保存 12 小时。 */
  getMessageCacheKey (type, targetId, keyType, value) {
    return `lain:qqbot:message:${this.id}:${type}:${targetId}:${keyType}:${value}`
  }

  async getMessageCacheTarget (type, targetId) {
    try {
      return await this.resolveOpenid(targetId, type === 'group' ? 'group' : 'private')
    } catch {
      return String(targetId ?? '').trim()
    }
  }

  getMessageSceneIndex (data = {}) {
    const ext = Array.isArray(data.message_scene?.ext) ? data.message_scene.ext : []
    const prefix = 'msg_idx='
    return ext.find(item => typeof item === 'string' && item.startsWith(prefix))?.slice(prefix.length)
  }

  async getCachedMessage (type, targetId, identifier) {
    const id = String(identifier ?? '').trim()
    if (!id) return undefined

    const target = await this.getMessageCacheTarget(type, targetId)
    try {
      const byIndex = await redis.get(this.getMessageCacheKey(type, target, 'idx', id))
      const byId = byIndex || await redis.get(this.getMessageCacheKey(type, target, 'id', id))
      return byId ? JSON.parse(byId) : undefined
    } catch {
      return undefined
    }
  }

  async getCachedMessageById (messageId) {
    const id = String(messageId ?? '').trim()
    if (!id) return undefined

    try {
      const data = await redis.get(`lain:qqbot:message:${this.id}:id:${id}`)
      return data ? JSON.parse(data) : undefined
    } catch {
      return undefined
    }
  }

  async getCachedChatHistory (type, targetId, messageId, num = 1) {
    const message = await this.getCachedMessage(type, targetId, messageId)
    // QQ 官方暂未提供历史消息接口；此处返回缓存命中的锚点消息，
    // 兼容依赖 getChatHistory(messageId, 1) 的 ICQQ 插件。
    return message && Number(num) > 0 ? [message] : []
  }

  async cacheIncomingMessage (e, data, isGroup) {
    const msgIdx = this.getMessageSceneIndex(data)
    const messageId = String(data?.message_id || data?.id || e?.message_id || '').trim()
    if (!messageId) return

    const type = isGroup ? 'group' : 'user'
    const rawTargetId = isGroup
      ? data.group_openid || data.group_id
      : this.getMessageUserOpenid(data)
    const targetId = await this.getMessageCacheTarget(type, rawTargetId)
    if (!targetId) return

    const record = {
      id: messageId,
      message_id: messageId,
      msg_idx: msgIdx,
      time: e.time,
      seq: messageId,
      message: e.message,
      raw_message: e.raw_message,
      content: data.content || '',
      user_id: e.user_id,
      group_id: e.group_id,
      group_openid: data.group_openid || data.group_id || '',
      user_openid: e.user_openid,
      member_openid: e.member_openid,
      self_id: this.id,
      qqbot_message_type: e.qqbot_message_type,
      message_type: isGroup ? 'group' : 'private',
      sender: e.sender
    }
    const value = JSON.stringify(record)

    try {
      await Promise.all([
        msgIdx && redis.set(this.getMessageCacheKey(type, targetId, 'idx', msgIdx), value, { EX: MESSAGE_CACHE_TTL }),
        redis.set(this.getMessageCacheKey(type, targetId, 'id', messageId), value, { EX: MESSAGE_CACHE_TTL }),
        redis.set(`lain:qqbot:message:${this.id}:id:${messageId}`, value, { EX: MESSAGE_CACHE_TTL })
      ])
    } catch {
      // Redis 不可用时不影响正常收发；引用消息将无法跨进程恢复。
    }
  }

  async hydrateReferenceMessage (e, data, isGroup) {
    const refIdx = e.source?.qqbot_ref_msg_idx
    if (!refIdx) return

    const type = isGroup ? 'group' : 'user'
    const rawTargetId = isGroup
      ? data.group_openid || data.group_id
      : this.getMessageUserOpenid(data)
    const cached = await this.getCachedMessage(type, rawTargetId, refIdx)
    if (!cached) return

    e.source = {
      ...e.source,
      ...cached,
      id: cached.message_id,
      message_id: cached.message_id,
      qqbot_ref_msg_idx: refIdx
    }
    for (const message of e.message || []) {
      if (message?.type === 'reply' && (message.id === refIdx || message.data?.id === refIdx)) {
        message.id = cached.message_id
        if (message.data?.id !== undefined) message.data.id = cached.message_id
      }
    }
  }

  // 与收到的 message 分开通知，避免机器人回复再次触发插件。
  notifySent (type, target, id, message, stream = false) {
    try {
      Bot.emit('lain.webqq.sent', {
        id: String(this.id), type: type === 'group' ? 'group' : 'friend',
        peer: this.formatQQBotId(target), mid: String(id), message, stream
      })
    } catch {
      // 展示异常不能导致官方接口重试。
    }
  }

  /** 发送响应的 ext_info.ref_idx 可还原用户后来引用的机器人消息 ID。 */
  async cacheSentMessage (type, targetId, result, message = []) {
    const id = result?.id || result?.message_id
    if (!id) return
    const target = await this.getMessageCacheTarget(type, targetId)
    this.notifySent(type, target, id, message)
    const msgIdx = result?.ext_info?.ref_idx
    const record = {
      id: String(id),
      message_id: String(id),
      msg_idx: msgIdx,
      seq: String(id),
      time: unixTime(result.timestamp),
      message: Array.isArray(message) ? message : [message],
      user_id: this.id,
      group_id: type === 'group' ? target : undefined,
      message_type: type === 'group' ? 'group' : 'private'
    }
    try {
      const value = JSON.stringify(record)
      const writes = [
        redis.set(this.getMessageCacheKey(type, target, 'id', id), value, { EX: MESSAGE_CACHE_TTL }),
        redis.set(`lain:qqbot:message:${this.id}:id:${id}`, value, { EX: MESSAGE_CACHE_TTL })
      ]
      if (msgIdx) writes.push(redis.set(this.getMessageCacheKey(type, target, 'idx', msgIdx), value, { EX: MESSAGE_CACHE_TTL }))
      await Promise.all(writes)
    } catch {
      // 缓存失败不能影响已成功发送的消息；引用撤回会明确提示缓存未命中。
    }
  }

  /**
   * 撤回群消息。
   * https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_messages_message_id.delete.html
   */
  async recallGroupMsg (group_id, message_id) {
    const groupOpenid = await this.resolveOpenid(group_id, 'group')
    const messageId = String(message_id ?? '').trim()
    if (!messageId) throw new Error('QQBot 撤回群消息失败：缺少消息 ID')

    try {
      const response = await this.sdk.request.delete(
        `/v2/groups/${encodeURIComponent(groupOpenid)}/messages/${encodeURIComponent(messageId)}`
      )
      // 官方接口成功时返回 HTTP 200，且没有响应体。
      return this.checkRecallResponse(response)
    } catch (error) { throw normalizeRecallError(error) }
  }

  /** 撤回私聊消息。 */
  async recallPrivateMsg (user_id, message_id) {
    const userOpenid = await this.resolveOpenid(user_id, 'private')
    const messageId = String(message_id ?? '').trim()
    if (!messageId) throw new Error('QQBot 撤回私聊消息失败：缺少消息 ID')

    try {
      const response = await this.sdk.request.delete(
        `/v2/users/${encodeURIComponent(userOpenid)}/messages/${encodeURIComponent(messageId)}`
      )
      return this.checkRecallResponse(response)
    } catch (error) { throw normalizeRecallError(error, false) }
  }

  checkRecallResponse (response) {
    const code = response?.data?.err_code ?? response?.data?.code
    if (code !== undefined && Number(code) !== 0) {
      throw Object.assign(new Error(`QQBot 撤回失败（${code}）：${response.data.message || response.data.msg || '接口拒绝撤回'}`), {
        code: Number(code), response
      })
    }
    return response?.status === 200
  }

  /** QQ 富媒体文件：上传后通过 msg_type=7 发送 file_info。 */
  async uploadRichFile (targetType, targetId, file, name, fileType = 4, resolved) {
    if (!['group', 'user'].includes(targetType)) throw new Error('QQBot 上传失败：未知会话类型')
    let upload = { ...(resolved || await this.resolveUploadFile(file, name)) }
    if (!Buffer.isBuffer(upload.buffer)) throw new Error('QQBot 上传失败：无法核实文件大小')
    const requestedType = Number(fileType)
    if (requestedType === 1) upload = await convertImageToWebP(upload)
    if (requestedType === 3) {
      const silk = this.silkEnabled
      const ffmpegPath = silk
        ? Yaml.parse(fs.readFileSync('./config/config/bot.yaml', 'utf8'))?.ffmpeg_path || 'ffmpeg'
        : 'ffmpeg'
      upload = await prepareAudioUpload(upload, { silk, ffmpegPath })
    }
    upload.file_type = getUploadFileType(requestedType, upload.buffer.length)
    if (upload.name === 'file' && requestedType !== 4) {
      upload.name = { 1: 'image.png', 2: 'video.mp4', 3: 'audio' }[requestedType]
    }
    const collection = `${targetType}s`
    const encodedTargetId = encodeURIComponent(targetId)
    const sendUpload = async value => await this.sdk.request.post(`/v2/${collection}/${encodedTargetId}/files`, {
      file_type: value.file_type,
      // false 时只取得 file_info，随后由发送消息接口统一发送。
      srv_send_msg: false,
      file_name: value.name,
      file_data: value.buffer.toString('base64')
    })
    // All sources are measured, including URLs. Binary requests never exceed the 5MiB limit.
    const response = upload.buffer.length > DIRECT_UPLOAD_LIMIT
      ? await this.uploadFileInParts(targetType, targetId, upload)
      : await sendUpload(upload)

    const { data } = response
    if (!data?.file_info) throw new Error('QQBot 文件上传失败：响应中没有 file_info')
    return { ...data, name: upload.name, url: upload.url, size: upload.buffer.length, file_type: upload.file_type,
      requested_file_type: requestedType, image_animated: upload.image_animated === true }
  }

  /**
   * 群与 C2C 文件官方分片上传。
   * 1. /upload_prepare 申请 upload_id 和预签名 PUT 地址；
   * 2. PUT 每个分片并调用 /upload_part_finish；
   * 3. /files 携带 upload_id 完成合并并取得 file_info。
   */
  async uploadFileInParts (targetType, targetId, upload) {
    const buffer = upload.buffer
    if (!Buffer.isBuffer(buffer)) throw new Error('QQBot 分片上传失败：缺少文件数据')
    const fileType = getUploadFileType(upload.file_type ?? 4, buffer.length)

    const collection = `${targetType}s`
    const endpoint = `/v2/${collection}/${encodeURIComponent(targetId)}`
    const md5 = data => crypto.createHash('md5').update(data).digest('hex')
    const sha1 = data => crypto.createHash('sha1').update(data).digest('hex')
    const { data: prepared } = await this.sdk.request.post(`${endpoint}/upload_prepare`, {
      file_type: fileType,
      file_size: String(buffer.length),
      file_name: upload.name,
      md5: md5(buffer),
      sha1: sha1(buffer),
      // 官方定义为文件前 10002432 字节的 MD5。
      md5_10m: md5(buffer.subarray(0, 10002432))
    })

    const uploadId = prepared?.upload_id
    const blockSize = Number(prepared?.block_size)
    const parts = Array.isArray(prepared?.parts) ? [...prepared.parts].sort((a, b) => Number(a.index) - Number(b.index)) : []
    if (!uploadId || !parts.length || !Number.isSafeInteger(blockSize) || blockSize <= 0) {
      throw new Error('QQBot 分片上传失败：预上传响应缺少 upload_id、block_size 或 parts')
    }
    // 文档示例从 0 开始，线上群聊/C2C 接口也会返回从 1 开始的序号。
    // 保留服务端的序号用于 upload_part_finish，不能自行重新编号。
    const firstIndex = Number(parts[0].index)
    if (![0, 1].includes(firstIndex) || parts.some((part, index) => part.index == null || part.index === '' ||
      Number(part.index) !== firstIndex + index || !part.presigned_url ||
      (part.block_size != null && (!Number.isSafeInteger(Number(part.block_size)) || Number(part.block_size) <= 0)))) {
      throw new Error('QQBot 分片上传失败：分片序号、大小或预签名地址无效')
    }

    const uploadConfig = prepared.upload_config || {}
    const retryTimeout = Math.max(1, Number(uploadConfig.retry_timeout) || 300) * 1000
    const retryDelay = Math.max(1, Number(uploadConfig.retry_delay) || 1) * 1000
    let offset = 0

    for (const part of parts) {
      const partSize = Math.min(Number(part.block_size) || blockSize, buffer.length - offset)
      if (partSize <= 0 || !part.presigned_url) throw new Error('QQBot 分片上传失败：分片信息无效')
      const chunk = buffer.subarray(offset, offset + partSize)
      await this.putUploadPart(part.presigned_url, chunk, retryTimeout, retryDelay)
      await this.sdk.request.post(`${endpoint}/upload_part_finish`, {
        upload_id: uploadId,
        part_index: Number(part.index),
        block_size: String(chunk.length),
        md5: md5(chunk)
      })
      offset += partSize
    }

    if (offset !== buffer.length) throw new Error('QQBot 分片上传失败：服务端返回的分片数量与文件大小不匹配')

    return await this.sdk.request.post(`${endpoint}/files`, {
      file_type: fileType,
      file_name: upload.name,
      srv_send_msg: false,
      upload_id: uploadId
    })
  }

  /** 向 QQ 返回的预签名地址上传单个分片，并按 upload_config 重试。 */
  async putUploadPart (url, chunk, retryTimeout, retryDelay) {
    const deadline = Date.now() + retryTimeout
    let error

    do {
      const controller = new AbortController()
      const requestTimeout = Number(this.config.timeout) > 0 ? Number(this.config.timeout) : 60000
      const timeout = setTimeout(() => controller.abort(), requestTimeout)
      try {
        const response = await fetch(url, { method: 'PUT', body: chunk, signal: controller.signal })
        if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`)
        return
      } catch (err) {
        error = err
      } finally {
        clearTimeout(timeout)
      }

      if (Date.now() + retryDelay > deadline) break
      await common.sleep(retryDelay)
    } while (Date.now() < deadline)

    throw new Error(`QQBot 分片上传失败：${error?.message || error}`)
  }

  /** 发送 QQ 富媒体文件消息。C2C / 群被动回复时附带消息上下文。 */
  async sendRichFile (targetType, targetId, file, name, source = {}, fileType = 4) {
    const uploaded = await this.uploadRichFile(targetType, targetId, file, name, fileType)
    const payload = {
      msg_type: 7,
      media: { file_info: uploaded.file_info },
      msg_seq: nextQQBotMessageSeq()
    }
    const context = typeof source === 'string' ? { messageId: source } : (source || {})
    const sourceMessageId = context.messageId || context.msgId || context.id || ''
    const sourceEventId = context.eventId || ''
    if (sourceMessageId) {
      payload.msg_id = sourceMessageId
    } else if (sourceEventId) {
      payload.event_id = sourceEventId
    }
    const { data } = await this.sdk.request.post(`/v2/${targetType}s/${encodeURIComponent(targetId)}/messages`, payload)
    if (!data?.id) throw new Error('QQBot 文件消息发送失败：响应中没有消息 ID')
    const message = [{ type: ({ 1: 'image', 2: 'video', 3: 'audio' })[uploaded.file_type] || 'file', name: uploaded.name }]
    await this.recordSuccessfulSend(targetType, targetId, message)
    await this.cacheSentMessage(targetType === 'group' ? 'group' : 'user', targetId, data, message)
    return { ...data, file_id: uploaded.file_uuid, file_info: uploaded.file_info }
  }

  /** All sources are read and measured before choosing binary or multipart upload. */
  async resolveUploadFile (file, name) {
    const source = file?.url || file?.file || file
    if (!source) throw new Error('QQBot 文件上传失败：缺少 file 参数')
    if (isMaterialURL(source)) {
      const memory = this.materialsAPI.source(source)
      if (memory) return { ...memory, name: name || memory.name }
    }

    const normalized = isMaterialURL(source)
      ? await this.materialsAPI.downloadURL(source)
      : await Bot.FormatFile(source)
    const fileName = name || file?.name || this.getUploadFileName(source)
    const isHttpUrl = typeof normalized === 'string' && /^https?:\/\//.test(normalized)
    if (isHttpUrl) {
      const timeout = Math.max(Number(this.config?.uploadTimeout || this.config?.timeout) || 0, 60000)
      const buffer = await downloadUploadFile(normalized, fetch, timeout)
      return { url: normalized, name: fileName, buffer }
    }

    const data = await Bot.Buffer(normalized)
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data)
    if (buffer.length > HARD_UPLOAD_LIMIT) throw new Error('QQBot 上传失败：文件超过 200MiB 硬限制')
    return {
      name: fileName,
      buffer
    }
  }

  getUploadFileName (file) {
    if (typeof file !== 'string' || /^base64:\/\//i.test(file)) return 'file'
    const clean = file.replace(/^file:\/\//, '').split('?')[0]
    try {
      const pathname = /^https?:\/\//.test(file) ? new URL(file).pathname : clean
      return decodeURIComponent(path.basename(pathname)) || 'file'
    } catch {
      return path.basename(clean) || 'file'
    }
  }

  /** 转换格式给云崽处理 */
  async message(data, isGroup) {
    QQBotIdMap.logDebug(this.id, 'QQBot转换前data', data)
    let { self_id: tinyId, ...e } = data
    if (e.author) e.author = { ...e.author }
    e.sender = { ...e.sender }
    const rawGroupId = e.group_openid || e.group_id
    const rawUserId = e.user_id
    const rawAuthorId = e.author?.id
    const senderOpenid = isGroup ? this.getMessageMemberOpenid(e) : this.getMessageUserOpenid(e)
    const senderMemberOpenid = isGroup ? senderOpenid : ''
    if (!senderOpenid || (isGroup && !rawGroupId)) return false
    // 路由和缓存统一使用官方身份，兼容 SDK 只给 author 字段的情况。
    e.user_id = senderOpenid
    if (isGroup) e.group_id = rawGroupId
    let memberRole = this.getMemberRole(e)
    const official = profileFields(e.author)
    const known = isGroup ? this.membersAPI.peek(rawGroupId, senderMemberOpenid) : this.profilesAPI.peekUser(senderOpenid)
    if (!official.member_role && !e.member?.member_role && !e.sender?.role && known?.role) memberRole = known.role
    const knownNickname = official.username || known?.nickname || known?.username || e.sender?.user_name || e.sender?.nickname || ''
    const nickname = knownNickname || e.user_id || ''
    const card = isGroup ? official.member_nickname ?? known?.card ?? '' : ''
    const avatar = official.avatar || known?.avatar || ''
    const unionOpenid = official.union_openid || known?.union_openid || ''
    const rawSender = {
      user_id: rawUserId,
      author_id: rawAuthorId,
      user_openid: e.author?.user_openid || (!isGroup && e.sender?.user_openid) || '',
      member_openid: senderMemberOpenid,
      group_openid: e.group_openid || rawGroupId || '',
      union_openid: unionOpenid,
      union_group_openid: e.union_group_openid || '',
      username: nickname,
      member_nickname: card,
      avatar
    }
    e.data = data
    e.post_type = 'message'
    e.uin = this.id // ???鬼知道哪来的这玩意，icqq都没有...
    e.tiny_id = tinyId
    e.qqbot_event_type = e.qqbot_event_type || data.qqbot_event_type || ''
    e.qqbot_event_id = e.event_id || data.event_id || ''
    e.time = unixTime(data.qqbot_payload?.timestamp ?? data.timestamp)
    if (isGroup) {
      this.profilesAPI.observeGroup(rawGroupId, e)
      this.membersAPI.observe(rawGroupId, { ...official, member_openid: senderMemberOpenid }, e.time)
      for (const mention of e.mentions || []) {
        if (mention.scope !== 'all' && !mention.is_you) this.membersAPI.observe(rawGroupId, mention)
      }
    } else this.profilesAPI.observeUser(senderOpenid, official)
    e.self_id = this.id
    e.bot = Bot[this.id]
    e.sendMsg = data.reply
    e.message = Array.isArray(e.message) ? e.message : []
    enrichMessage(e, data.qqbot_payload || data)
    e.message = normalizeMentions(this.normalizeIncomingAttachments(e.message), e.mentions || [])
    e.raw_message = String(e.raw_message || '').trim()
    this.normalizeIncomingMessage(e, tinyId)
    e.qqbot_message = e.message.map(i => ({ ...i }))
    if (isGroup && rawGroupId) {
      try {
        const state = await this.getGroupBotState(rawGroupId, { required: false })
        if (state) {
          e.qqbot_group_state = state
          e.qqbot_recv_msg_setting = state.recv_msg_setting
          e.qqbot_allow_proactive_msg = state.allow_proactive_msg
        } else {
          e.qqbot_recv_msg_setting = e.qqbot_is_group_all ? 'all' : 'only_mention'
        }
      } catch (error) {
        e.qqbot_group_state_error = error.message
        // 全量事件自身仍能确定按钮不应自动 @，不依赖受限的查询接口。
        e.qqbot_recv_msg_setting = e.qqbot_is_group_all ? 'all' : 'only_mention'
      }
    }

    if (Bot[this.id].config.other.Prefix) {
      e.message.some(msg => {
        if (msg.type === 'text') {
          if (!String(msg.text || '').trim() || this.isMentionText(msg.text)) return false
          const mentionPrefix = String(msg.text || '').match(/^(\s*<@!?[^>]+>\s*)([\s\S]+)$/)
          if (mentionPrefix) {
            msg.text = mentionPrefix[1] + this.hasAlias(mentionPrefix[2], e)
            return true
          }
          msg.text = this.hasAlias(msg.text, e)
          return true
        }
        return false
      })
    }
    // 同步消息段与 raw_message。否则装载器重建 e.msg 时会再次拼入未反转义的文本。
    for (const item of e.message) {
      if (item?.type === 'text') item.text = this.normalizeCommandText(item.text)
    }
    this.normalizeIncomingMessage(e, tinyId)
    this.defineIncomingMsg(e)
    // 上游插件可能为了匹配规则改写 e.msg；按钮匹配需要保留适配器收到的原始命令。
    this.rememberButtonCommand(e)
    // 先用 ref_msg_idx 恢复被引用消息的真实 message_id，再缓存当前消息的
    // msg_idx → message_id 映射，供后续引用、撤回和历史消息查询使用。
    await this.hydrateReferenceMessage(e, data, isGroup)

    /** 获取匹配的按钮行（供自动附加） */
    const getAutoButtons = async replaceOnly => {
      try { return await this.getReplyAutoButtons(e, replaceOnly) } catch { return false }
    }

    /** 构建快速回复消息（自动附加按钮插件） */
    e.reply = async (msg, quote) => await withImageScope(async () => {
      if (quote?.markdown) return await e.markdown(msg, quote)
      // 此回复函数始终由 QQBot 创建。身份转译可能改写 e.adapter，
      // 但按钮仍需通过原始 QQBot 通道发送。
      const hasExplicitButtons = common.array(msg).some(item =>
        item?.type === 'keyboard' || item?.type === 'button' || QQBotButton.isButton(item)
      )
      const isProfilePanel = /^#面板(?:\s*\d{9,10})?$/.test(String(e.msg || ''))
      if (await this.hasAutoButtonContent(msg)) {
        const btnRows = await getAutoButtons(hasExplicitButtons && !isProfilePanel)
        if (btnRows?.length) {
          const content = hasExplicitButtons || isProfilePanel
            ? common.array(msg).filter(item => item?.type !== 'keyboard' && item?.type !== 'button' && !QQBotButton.isButton(item))
            : common.array(msg)
          msg = [...content, ...btnRows]
        }
      }
      return await this.sendReplyMsg(e, msg, quote)
    })
    e.markdown = async (msg, options = {}) => await withImageScope(async () => {
      if (await this.hasAutoButtonContent(msg)) {
        const btnRows = await getAutoButtons(!!(options.buttons || options.button))
        if (btnRows?.length) options = { ...options, buttons: btnRows }
      }
      return await this.sendMarkdownReplyMsg(e, msg, options)
    })
    e.replyMarkdown = e.markdown
    e.sendMarkdown = e.markdown
    e.replyCard = (card, options = {}) => this.sendCard(isGroup ? 'group' : 'user', isGroup ? rawGroupId : senderOpenid, card, {
      messageId: e.qqbot_message_id || e.message_id || data.id,
      eventId: e.qqbot_event_id,
      ...options
    })
    /** 快速撤回 */
    e.recall = async () => isGroup
      ? await this.recallGroupMsg(rawGroupId, e.message_id || data.id)
      : await this.recallPrivateMsg(senderOpenid, e.message_id || data.id)
    /** 将收到的消息转为字符串 */
    e.toString = () => e.raw_message
    /** 获取对应用户头像 */
    e.getAvatarUrl = (size = 0) => avatar || this.getAvatarUrl(size, senderOpenid, isGroup ? rawGroupId : undefined)

    /** 构建场景对应的方法 */
    if (isGroup) {
      try {
        const groupId = `${this.id}-${e.group_id}`
        if (!Bot[e.self_id].gl.get(groupId)) Bot[e.self_id].gl.set(groupId, { group_id: groupId })
        /** 缓存群列表 */
        await redis.set(`lain:gl:${e.self_id}:${groupId}`, JSON.stringify({ ...Bot[this.id].gl.get(groupId), group_id: groupId, uin: this.id }))
      } catch { }

      e.member = this.member(e.group_id, e.user_id)
      e.member.is_owner = memberRole === 'owner'
      e.member.is_admin = memberRole === 'admin' || memberRole === 'owner'
      e.group_name = this.profilesAPI.groupInfo(rawGroupId).group_name || `${this.id}-${e.group_id}`
      e.group = this.pickGroup(e.group_id, { messageId: e.qqbot_message_id || e.message_id || data.id, eventId: e.qqbot_event_id })
      e.message_type = 'group'
      e.sub_type = 'normal'
      // 不给群事件设置 e.friend，避免普通 e.reply 被误路由至私聊。
      const privateReplySource = Object.freeze({
        appid: this.id, eventType: e.qqbot_event_type,
        messageId: e.qqbot_message_id || e.message_id || data.id,
        groupOpenid: rawGroupId, memberOpenid: senderMemberOpenid,
        userOpenid: data.author?.user_openid || '', sentAt: e.time
      })
      e.replyPrivate = msg => this.replyGroupPrivate(privateReplySource, msg)
      e.member.sendMsg = e.replyPrivate
    } else {
      e.friend = this.pickFriend(this.formatQQBotId(senderOpenid), {
        messageId: e.message_id || data.id,
        eventId: e.qqbot_event_id
      })
      e.replyWithSuggestions = e.friend.sendWithSuggestions
      e.message_type = 'private'
      e.sub_type = 'friend'
    }

    /** 添加适配器标识 */
    e.adapter = 'QQBot'
    e.user_id = this.formatQQBotId(senderOpenid)
    e.group_id = isGroup ? this.formatQQBotId(rawGroupId) : undefined
    if (e.author?.id) e.author.id = this.formatQQBotId(e.author.id)
    e.user_openid = isGroup ? rawSender.user_openid : senderOpenid
    e.member_openid = senderMemberOpenid
    e.group_openid = rawGroupId || ''
    e.union_openid = unionOpenid
    e.raw_sender = rawSender
    if (!e.sender) e.sender = {}
    e.sender.user_id = e.user_id
    e.sender.user_openid = e.user_openid
    e.sender.member_openid = senderMemberOpenid
    e.sender.group_openid = rawGroupId
    e.sender.nickname = nickname
    e.sender.card = card
    e.sender.member_nickname = card
    e.sender.avatar = avatar
    e.sender.union_openid = unionOpenid
    if (typeof official.bot === 'boolean') e.sender.is_robot = official.bot
    e.sender.role = memberRole
    e.sender.title = e.sender.title || ''
    e.sender.level = e.sender.level || 1
    // 身份转译可能借用原生 ICQQ 事件形状，保留官方实时资料的独立快照。
    e.qqbot_sender = {
      ...(knownNickname ? { nickname: knownNickname } : {}),
      ...(!isGroup || official.member_nickname !== undefined || known?.card ? { card, member_nickname: card } : {}),
      ...(avatar ? { avatar } : {}),
      ...(unionOpenid ? { union_openid: unionOpenid } : {}),
      ...(official.member_role ? { role: official.member_role } : {})
    }
    if (e.member?.info) {
      e.member.info = { ...e.member.info, ...e.sender }
      e.member.info.group_id = e.group_id
      e.member.info.user_id = e.user_id
    }

    // 成员身份只进入群缓存，不能拿群 member_openid 充当可主动私聊的好友。
    await this.cacheIncomingMessage(e, data, isGroup)
    if (!isGroup) {
      const friends = Bot[e.self_id].fl
      friends.set(e.user_id, { ...friends.get(e.user_id), ...e.sender, user_id: e.user_id })
      try { await redis.set(`lain:fl:${e.self_id}:${e.user_id}`, JSON.stringify(friends.get(e.user_id))) } catch {}
    }

    /** 保存消息次数 */
    try { common.recvMsg(e.self_id, e.adapter) } catch { }
    lain.info(this.id, `<群:${e.group_id}><用户:${e.user_id}> -> ${this.messageLog(e.message)}`)
    QQBotIdMap.logDebug(this.id, 'QQBot转换后data', e)
    /** dau统计 */
    await this.msg_count(data)
    return e
  }

  /** 将官方附件转换成云崽/OneBot 可识别的 image、record、video、file 段。 */
  normalizeIncomingAttachments (message) {
    return message.map(item => {
      if (!item || typeof item !== 'object') return item
      const type = String(item.type || '').toLowerCase()
      const url = item.url || item.voice_wav_url

      if (type === 'record') return item
      if (type === 'voice' || type === 'audio') {
        return { ...item, type: 'record', file: item.voice_wav_url || url, url, asr: item.asr_refer_text }
      }
      if (type === 'image' || type === 'video') {
        return { ...item, file: item.file || url, url }
      }
      // 官方 file 附件可能是 file，也可能因 MIME 类型被 SDK 解析成 application。
      if (type === 'file' || type === 'application' || (url && item.name && !['text', 'at', 'face'].includes(type))) {
        return {
          ...item,
          type: 'file',
          file: item.file || url,
          url,
          name: item.name || item.filename || this.getUploadFileName(url || 'file')
        }
      }
      return item
    })
  }

  normalizeIncomingMessage(e, tinyId) {
    const message = Array.isArray(e.message) ? e.message : []
    e.message = message
    const cleanId = id => {
      const text = String(id ?? '').trim().replace(/^qg_/, '')
      const prefix = `${this.id}-`
      return text.startsWith(prefix) ? text.slice(prefix.length) : text
    }
    const selfIds = new Set([this.id, tinyId, e.tiny_id, e.bot?.tiny_id].map(cleanId).filter(Boolean))
    const eventType = e.qqbot_event_type || e.data?.qqbot_event_type || ''
    e.qqbot_is_group_at = eventType === 'GROUP_AT_MESSAGE_CREATE'
    e.qqbot_is_group_all = eventType === 'GROUP_MESSAGE_CREATE'

    // 全量事件中，机器人自己的群 member_openid 与 appid、tiny_id 可能完全不同。
    // 老版 SDK 还会把布尔值转换成字符串，不能把 'false' 当作真。
    const yes = flag => flag === true || flag === 'true'
    const targets = e.mentions || e.data?.mentions || []
    let mentionedSelf = false
    for (const target of targets) {
      if (target?.scope === 'all' || !yes(target?.is_you)) continue
      mentionedSelf = true
      for (const value of [target.member_openid, target.user_openid, target.id]) {
        if (cleanId(value)) selfIds.add(cleanId(value))
      }
    }
    const isSelfAt = item => {
      if (item?.type !== 'at' || isAtAll(item)) return false
      if (yes(item.is_you) || yes(item.is_self) || yes(item.data?.is_you)) return true
      return [item.qq, item.id, item.user_id, item.tiny_id, item.member_openid, item.user_openid,
        item.data?.qq, item.data?.id, item.data?.user_id, item.data?.member_openid, item.data?.user_openid]
        .some(id => selfIds.has(cleanId(id)))
    }
    // 命令前缀转换前后各执行一次。第二次仍需保留 atme，但不能再次添加目标。
    e.message = message.filter(item => !isSelfAt(item))
    const removed = message.length !== e.message.length
    if (removed) {
      if (selfIds.has(cleanId(e.at))) delete e.at
      // @机器人 与下一个 @ 之间的分隔空格不应成为命令前缀。
      const start = e.message.findIndex(item => item?.type !== 'reply')
      if (e.message[start]?.type === 'text') {
        const text = String(e.message[start].text || '').trimStart()
        if (text) e.message[start] = { ...e.message[start], text }
        else e.message.splice(start, 1)
      }
    }
    e.atme = !!(e.qqbot_is_group_at || mentionedSelf || removed ||
      (e.qqbot_at_normalized && e.atme))
    if (e.atme) e.atBot = true
    e.qqbot_at_normalized = true
    e.atall = e.message.some(isAtAll)

    const text = e.message
      .filter(i => i?.type === 'text')
      .map(i => i.text || '')
      .join('')
      .trim()

    // 只有 @ 自己时不回读 SDK 的 <at,...> 摘要，否则机器人 ID 会重新进入命令。
    const fallback = e.atme || e.message.some(item => item?.type === 'at') ? '' : e.msg || e.raw_message
    e.raw_message = this.normalizeMsgText(text || fallback)
    delete e.msg
  }

  defineIncomingMsg(e) {
    const base = this.normalizeMsgText(e.raw_message)
    e.raw_message = base
    let msg = base
    // Miao-Yunzai dealMsg 逐段追加已存在于 base 的文本，包含 @ 时正文可能被拆成多段。
    const segments = (e.message || []).filter(item => item?.type === 'text').map(item =>
      String(item.text || '').replace(/^\s*[＃井#]+\s*/, '#').replace(/^\s*[\\*※＊]+\s*/, '*').trim()
    ).filter(Boolean)
    let next = 0

    Object.defineProperty(e, 'msg', {
      enumerable: true,
      configurable: true,
      get: () => msg,
      set: value => {
        if (next < segments.length && value === msg + segments[next]) {
          next++
          return
        }
        msg = this.normalizeMsgText(value, base)
      }
    })
  }

  rememberButtonCommand(e) {
    if (!e || Object.prototype.hasOwnProperty.call(e, 'qqbot_button_command')) return
    Object.defineProperty(e, 'qqbot_button_command', {
      value: String(e.msg ?? e.raw_message ?? '').trim(),
      enumerable: false,
      configurable: true,
      writable: true
    })
  }

  getButtonCommand(e) {
    const original = String(e?.qqbot_button_command ?? '').trim()
    // 非斜杠/井号命令可能被上游插件改写成标准 # 命令；自动按钮仍按原始前缀匹配。
    if (original && !/^[#＃/／]/.test(original)) return original
    return String(e?.msg ?? original).trim()
  }

  normalizeMsgText(value, base = '') {
    let text = this.normalizeCommandText(String(value || '').replace(/<@!?[^>]+>\s*/g, '').trim())
    const normalizedBase = String(base || '').trim()
    if (normalizedBase) {
      const repeated = new RegExp(`^(?:${this.escapeRegExp(normalizedBase)}\\s*)+$`)
      if (repeated.test(text)) return normalizedBase
      const atPrefix = text.match(/^((?:@\d+\s*)+)(?=\S)/)
      if (atPrefix) {
        const body = text.slice(atPrefix[0].length).trim()
        if (repeated.test(body)) return atPrefix[0] + normalizedBase
      }
    }
    text = this.collapseRepeatedCommandText(text)
    return text
  }

  normalizeCommandText(text) {
    return String(text || '')
      .replace(/(^|\s)＃(?=\S)/g, '$1#')
      // 显式反转义：\/命令保留为 /命令，不参与斜杠前缀转换。
      .replace(/^(\s*(?:<@!?[^>]+>\s*)?)\\(?=[\/／])/, '$1')
  }

  collapseRepeatedCommandText(text) {
    text = String(text || '').trim()
    if (!text.startsWith('#')) return text

    for (const match of text.slice(1).matchAll(/#/g)) {
      const index = match.index + 1
      const command = text.slice(0, index).trim()
      const rest = text.slice(index).trim()
      if (!command || !rest) continue

      const repeated = new RegExp(`^(?:${this.escapeRegExp(command)}\\s*)+$`)
      if (repeated.test(rest)) return command
    }

    return text
  }

  escapeRegExp(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }

  getMessageUserOpenid(e) {
    return String(e.author?.user_openid || e.sender?.user_openid || e.user_openid || e.user_id || e.author?.id || '').trim()
  }

  getMessageMemberOpenid(e) {
    return String(e.author?.member_openid || e.sender?.member_openid || e.member_openid || e.author?.id || e.user_id || '').trim()
  }

  getMemberRole(e) {
    const role = String(e.author?.member_role || e.member?.member_role || e.sender?.role || '').toLowerCase()
    if (role === 'owner' || role === 'admin') return role
    return 'member'
  }

  isMentionText(text) {
    return /^<@!?[^>]+>$/.test(String(text || '').trim())
  }

  formatQQBotId(id) {
    const text = String(id ?? '').trim()
    if (!text) return undefined
    return text.startsWith(`${this.id}-`) ? text : `${this.id}-${text}`
  }

  /** 前缀处理 */
  hasAlias(text, e, keepAlias = true) {
    text = String(text ?? '').trim()
    if (this.isSlashToHashEnabled() && this.isSlashCommand(text)) {
      return this.slashToHash(text)
    }
    /** 兼容前缀 */
    let groupCfg = MiaoCfg.getGroup(e.group_id)
    let alias = groupCfg.botAlias
    if (!Array.isArray(alias)) {
      alias = [alias]
    }
    for (const name of alias) {
      const prefix = String(name ?? '')
      if (!prefix || !text.startsWith(prefix)) continue

      // 只有去掉别名后仍以 / 开头时才转换；%、*、普通文字等前缀保持原样。
      const command = text.slice(prefix.length)
      const normalized = this.isSlashToHashEnabled() && this.isSlashCommand(command)
        ? this.slashToHash(command)
        : command
      return keepAlias ? prefix + normalized : normalized
    }
    return text
  }

  isSlashToHashEnabled() {
    return !!Bot[this.id]?.config?.other?.Prefix
  }

  isSlashCommand(text) {
    return /^[\/／]/.test(String(text || '').trim())
  }

  slashToHash(text) {
    return String(text || '').replace(/^\s*[\/／]\s*/, '#')
  }

  /** 日志 */
  messageLog(message) {
    const logMessage = []
    message.forEach(i => {
      switch (i.type) {
        case 'image':
          logMessage.push(`<图片:${i.url}>`)
          break
        case 'face':
          logMessage.push(`<face:${i.id}>`)
          break
        case 'text':
          logMessage.push(i.text)
          break
        default:
          logMessage.push(JSON.stringify(i))
      }
    })
    return logMessage.join('')
  }
  /** 静态图片和正文使用 Markdown；其他媒体单独发送，保留原有片段顺序。 */
  async getQQBot(data, e) {
    data = common.array(data)
    const small = getSmallSetting(data) ?? getSmallSetting(e) ?? getMessagePolicy(this.config).small
    let reply
    const message = []
    const Pieces = []
    let normalMsg = []
    let content = ''
    const buttonRows = []
    const appendMedia = item => { message.push(item); Pieces.push([item]) }

    const flushMarkdown = async () => {
      // 逐段 trim 会剥掉段尾换行把多段文本粘成一行；空白收口只合并多余空行，不裁掉段边界，
      // 转发节点末尾用于分隔的 \n 也必须原样保留。
      content = content.replace(/\n{3,}/g, '\n\n')
      // 仅有按钮时沿用单空格占位，避免把提取按钮后剩下的换行发给客户端。
      if (!content.trim()) {
        content = ''
        if (!buttonRows.length) return
      }
      do {
        const piece = []
        piece.push({ type: 'markdown', content: content || ' ' })
        if (buttonRows.length) {
          piece.push({ ...withMicroKeyboard([{ type: 'keyboard', content: { rows: buttonRows.splice(0, 5) } }], small)[0], small })
        }
        Pieces.push(piece)
        content = ''
      } while (buttonRows.length)
      content = ''
    }

    const appendText = text => {
      if (!text) return
      content += String(text).replace(/@/g, '@\u200B').replace(/<qqbot-/g, '<qqbot-\u200B')
    }

    for (let i of data) {
      if (typeof i !== 'object' || i === null) i = { type: 'text', text: String(i) }
      switch (i.type) {
        case 'small':
        case 'micro':
          break
        case 'text':
        case 'forward': {
          const raw = String(i.text ?? '')
          if (i.type === 'forward' ? !raw.trim() : !raw) break
          // 普通文本保留原文空白（段尾换行是段间分隔符）；转发节点仍按旧行为规范化首尾空白。
          let text = i.type === 'forward' ? raw.trim() : raw
          text = text.replace('@everyone', 'everyone')
          const inlineCommands = this.extractMqqapiInlineCommands(text, { trim: i.type === 'forward' })
          text = inlineCommands.content
          // 按钮解析会 trim 正文，因此在解析后补回转发节点的分隔换行。
          if (i.type === 'forward' && text) text += '\n'
          if (inlineCommands.buttons.length) {
            buttonRows.push(...this.normalizeButtons(e, [inlineCommands.buttons]))
          }
          for (const p of this.HandleURL(text)) {
            if (p.type === 'button' || p.type === 'keyboard') buttonRows.push(...this.normalizeButtons(e, p))
            else appendText(p.text)
          }
          break
        }
        case 'at': {
          // C2C 只有当前会话用户；官方私聊消息不接受 qqbot-at-user 标签。
          if (!e?.group_id) break
          if (isAtAll(i)) {
            content += '<qqbot-at-everyone />'
          } else {
            let qq
            if (Bot.QQToOpenid) {
              try { qq = await Bot.QQToOpenid(atTarget(i), e) } catch { }
            }
            qq = this.stripQQBotId(qq || atTarget(i) || '')
            content += `<qqbot-at-user id="${qq}" />`
          }
          break
        }
        case 'image': {
          const image = await this.getImage(i?.url || i.file, e)
          if (image.animated) {
            await flushMarkdown()
            appendMedia(image)
          } else content += `![${i.summary || '图片'} #${image.width || 0}px #${image.height || 0}px](${this.markdownImageURL(image.file)})`
          break
        }
        case 'button':
          buttonRows.push(...this.normalizeButtons(e, i))
          break
        case 'keyboard':
          buttonRows.push(...this.normalizeButtons(e, i))
          break
        case 'markdown':
          {
            const mediaAttachments = []
            const inlineCommands = this.extractMqqapiInlineCommands(await this.makeMarkdownContent(e, i.data || i, { mediaAttachments }), { trim: false })
            if (mediaAttachments.length) { await flushMarkdown(); mediaAttachments.forEach(appendMedia) }
            appendText(inlineCommands.content)
            if (inlineCommands.buttons.length) {
              buttonRows.push(...this.normalizeButtons(e, [inlineCommands.buttons]))
            }
          }
          break
        case 'reply':
          reply = i
          break
        case 'card':
        case 'tuwen':
        case 'share':
        case 'music':
        case 'json':
          await flushMarkdown()
          appendMedia(isCardMessage(i) ? { type: 'card', card: await this.cardsAPI.prepare(i) } : i)
          break
        case 'video':
        case 'record':
        case 'audio':
        case 'ark':
        case 'embed':
        default:
          await flushMarkdown()
          if (i.type === 'record' || i.type === 'audio') i = await this.getAudio(i.file || i.url, i.name)
          else if (i.type === 'video') i = await this.getVideo(i?.url || i.file)
          appendMedia(i)
          break
        case 'file':
          await flushMarkdown()
          appendMedia({
            type: 'file',
            file: i.file || i.url || i.data?.file,
            name: i.name || i.data?.name
          })
          break
      }
    }

    if (content || buttonRows.length) await flushMarkdown()
    normalMsg = message.length ? [message] : []

    common.log('Lain-plugin', `${this.id} 发送消息: ${JSON.stringify(Pieces)}`)
    return { Pieces, reply, normalMsg }
  }

  /** Read the live account config so manual YAML edits also take effect. */
  get qqImageHostEnabled () {
    return isQQImageHostEnabled(Bot?.[this.id]?.config || this.config)
  }

  get silkEnabled () {
    return (Bot?.[this.id]?.config || this.config)?.silk === true
  }

  rememberHostedImage (image) {
    const hosted = getImageScope()?.hosted
    hosted?.add(`${this.id}:${image.file}`)
    hosted?.add(`${this.id}:${this.markdownImageURL(image.file)}`)
    return image
  }

  /** Reuse the bytes used to classify an image when the reply is actually sent. */
  async resolveImageUpload (file) {
    const scope = getImageScope()
    let cache = scope?.images.get(this)
    if (scope && !cache) { cache = new Map(); scope.images.set(this, cache) }
    const key = file?.url || file?.file || file
    if (cache?.has(key)) return await cache.get(key)
    const task = (async () => await convertImageToWebP(await this.resolveUploadFile(file)))()
    cache?.set(key, task)
    return await task
  }

  /** Pure rich-media replies must not create an extra keyboard-only Markdown message. */
  async hasAutoButtonContent (data) {
    for (const item of common.array(data)) {
      if (!item) continue
      if (isCardMessage(item)) continue
      if (['reply', 'at', 'small', 'micro', 'keyboard', 'button', 'file', 'video', 'audio', 'record'].includes(item.type)) continue
      if (item.type === 'image') {
        const file = item.url || item.file
        if (isMaterialURL(file)) return true
        if (item.animated === true) continue
        if (!(await this.resolveImageUpload(file)).image_animated) return true
        continue
      }
      if (item.type === 'markdown' && Array.isArray(item.data)) {
        if (await this.hasAutoButtonContent(item.data)) return true
        continue
      }
      if (item.type === 'text' || item.type === 'markdown' || typeof item === 'string') {
        const text = typeof item === 'string' ? item : item.text ?? item.content ?? item.data?.content ??
          (typeof item.data === 'string' ? item.data :
            (item.params || item.data?.params)?.flatMap(parameter => parameter.values || []).join('\n') || '')
        const pattern = /!\[[^\]]*\]\(((?:https?:\/\/|qqbot-media:\/\/)[^\s)]+)\)/g
        const images = [...String(text).matchAll(pattern)]
        if (String(text).replace(pattern, '').trim()) return true
        for (const image of images) {
          if (isMaterialURL(image[1]) || !(await this.resolveImageUpload(image[1])).image_animated) return true
        }
        continue
      }
      return true
    }
    return false
  }

  async getReplyAutoButtons (e, replaceOnly = false) {
    if (replaceOnly) return this.button(e, true)
    const cache = getImageScope()?.autoButtons
    if (cache?.has(e)) return await cache.get(e)
    const task = this.button(e)
    cache?.set(e, task)
    return await task
  }

  /** 处理图片 */
  async getImage(file, e) {
    file = file?.url || file?.file || file
    const type = 'image'
    if (isMaterialURL(file)) return { type, file }
    const upload = await this.resolveImageUpload(file)
    if (upload.image_animated) return { type: 'image', file: upload.buffer, name: upload.name, animated: true }
    file = upload.buffer
    const hostedImage = result => {
      const { url, width, height } = normalizeImageHostResult(result, upload)
      return this.rememberHostedImage({ type, file: url, width, height })
    }
    if (this.qqImageHostEnabled && getMessagePolicy(this.config).mode !== 'legacy') {
      try {
        const material = await this.materialsAPI.upload(upload)
        if (material) return { type, file: material.url, width: material.width, height: material.height }
      } catch (error) {
        if (getQQBotAPIErrorCode(error) === 11253 || error.qqbot_whitelist_denied) throw error
        logger.warn(`[QQBot] ${this.id} 图片素材上传不可用，使用原图片上传方式（${getQQBotAPIErrorCode(error) || '上传异常'}）`)
      }
    }
    try {
      /** 自定义图床 */
      if (Bot?.imageToUrl) {
        const image = hostedImage(await Bot.imageToUrl(file))
        common.mark('Lain-plugin', `使用自定义图床发送图片：${image.file} (${image.width}x${image.height})`)
        return image
      } else if (Bot?.uploadFile) {
        /** 老接口，后续废除 */
        const image = hostedImage(await Bot.uploadFile(file))
        common.mark('Lain-plugin', `使用自定义图床发送图片：${image.file} (${image.width}x${image.height})`)
        console.warn('[Bot.uploadFile]接口即将废除，请查看文档更换新接口！')
        return image
      }
      /** ICQQ */
      if (Cfg.ICQQ && lain?.file?.uploadImage) {
        const image = hostedImage(await lain.file.uploadImage(file))
        common.mark('Lain-plugin', `使用ICQQ发送图片：${image.file}`)
        return image
      }
    } catch (error) {
      logger.error('[调用错误][自定义图床] 将继续公网发送图片')
      logger.error(error)
    }

    try {
      /** QQ图床 预留 */
      const QQ = Bot[this.id]?.config?.other?.QQ
      if (QQ) {
        const image = hostedImage(await Bot.uploadQQ(file, QQ))
        common.mark('Lain-plugin', `QQ图床上传成功：${image.file}`)
        return image
      }
    } catch (error) {
      logger.error('[调用错误][QQ图床] 将继续公网发送图片')
      logger.error(error)
    }

    /** 公网 */
    const image = hostedImage(await Bot.FileToUrl(file))
    common.mark('Lain-plugin', `使用公网临时服务器：${image.file}`)
    return image
  }

  markdownImageURL (url) {
    // 素材 token 与机器人绑定，不得修改或转义其中的下划线。
    return isMaterialURL(url) ? String(url) : String(url).replace(/_/g, '%5F')
  }

  /** 处理视频 */
  async getVideo(file) {
    return { type: 'video', file: await Bot.FormatFile(file) }
  }
  
  /** 音频默认保留原始编码，是否转 Silk 由统一上传入口的账号配置决定。 */
  async getAudio(file, name) {
    if (typeof file === 'string' && file.startsWith('protobuf://')) {
      file = await Bot.getPttUrl(Bot.ICQQproto(file)[3])
    }
    return { type: 'audio', file: await Bot.FormatFile(file), ...(name ? { name } : {}) }
  }

  /** 新版 Markdown：仅使用 content */
  async markdown(e, data, Button = true) {
    return await withImageScope(async () => await this.makeMarkdownMessage(e, data,
      Button && await this.hasAutoButtonContent(data) ? { buttons: await this.getReplyAutoButtons(e) } : {}))
  }

  normalizeButtons(e, input) {
    const result = []
    const pushRow = row => {
      if (['small', 'micro'].includes(row?.type)) return
      if (Array.isArray(row?.[0])) {
        for (const item of row) pushRow(item)
        return
      }
      if (row?.type === 'button' && Array.isArray(row.data)) {
        const rows = Array.isArray(row.data[0]) ? row.data : [row.data]
        for (const item of rows) pushRow(item)
        return
      }
      if (row?.type === 'keyboard' && row.content?.rows) {
        for (const item of row.content.rows) pushRow(item)
        return
      }
      if (row?.type === 'button' && Array.isArray(row.buttons)) {
        pushRow(row.buttons)
        return
      }
      if (row?.buttons && Array.isArray(row.buttons)) {
        pushRow(row.buttons)
        return
      }

      const items = Array.isArray(row) ? row : [row]
      const buttons = []
      for (const rawButton of items) {
        if (!rawButton) continue
        const { small, smallbtn, micro, ...btn } = rawButton
        if (btn.render_data && btn.action) {
          const inlineCommand = Number(btn.action.type) === 0
            ? this.parseMqqapiInlineCommand(btn.action.data)
            : null
          const requiresInput = this.isInputRequiredButton(btn)
          if (inlineCommand) {
            buttons.push(this.normalizeConversationButtonAction(e, {
              ...btn,
              action: {
                ...btn.action,
                type: 2,
                data: inlineCommand.command,
                enter: inlineCommand.enter
              }
            }, true, false))
          } else {
            buttons.push(this.normalizeConversationButtonAction(
              e,
              btn,
              !!btn.inlineCommand || requiresInput,
              requiresInput
            ))
          }
        } else {
          const inlineCommand = btn.link ? this.parseMqqapiInlineCommand(btn.link) : null
          const requiresInput = this.isInputRequiredButton(btn)
          const built = this.buildButton(e, {
            text: btn.text ?? btn.label ?? btn.data ?? btn.input ?? btn.callback ?? btn.link ?? '',
            clicked_text: btn.clicked_text ?? btn.visited_label,
            link: inlineCommand ? undefined : btn.link,
            callback: btn.callback,
            input: inlineCommand?.command ?? btn.input ?? (!btn.link && btn.callback == null ? btn.data : undefined),
            send: inlineCommand?.enter ?? btn.send ?? btn.enter ?? false,
            permission: btn.permission ?? (btn.admin ? 'admin' : btn.list),
            style: btn.style,
            tips: btn.tips ?? btn.unsupport_tips,
            QQBot: btn.QQBot,
          }, buttons.length % 2, !!(inlineCommand || btn.inlineCommand), requiresInput)
          if (built) {
            buttons.push(this.normalizeConversationButtonAction(
              e,
              built,
              !!(inlineCommand || btn.inlineCommand || requiresInput),
              requiresInput
            ))
          }
        }
        if (buttons.length >= 5) {
          result.push({ buttons: buttons.splice(0, 5) })
          if (result.length >= 5) return
        }
      }
      if (buttons.length) result.push({ buttons })
    }

    if (input?.type === 'keyboard' && input.content?.rows) {
      for (const row of input.content.rows) pushRow(row)
      return result.slice(0, 5)
    }

    if (input?.type === 'button' && Array.isArray(input.buttons)) {
      pushRow(input.buttons)
      return result.slice(0, 5)
    }

    if (input?.buttons && Array.isArray(input.buttons)) {
      pushRow(input)
      return result.slice(0, 5)
    }

    const rows = input?.type === 'button' ? input.data : input
    const source = Array.isArray(rows) ? rows : [rows]
    for (const row of source) {
      if (!row) continue
      pushRow(row)
      if (result.length >= 5) break
    }
    return result
  }

  /** 官方 Markdown 消息构造：统一使用 content 发送 */
  async makeMarkdownSegment(e, data, options = {}) {
    return {
      type: 'markdown',
      content: await this.makeMarkdownContent(e, data, options)
    }
  }

  async makeMarkdownContent(e, data, options = {}) {
    if (typeof options.content === 'string') return options.content
    if (typeof data === 'string') return data
    if (data?.type === 'markdown') data = data.data || data
    if (typeof data?.content === 'string' && !isCardMessage(data)) return data.content
    if (Array.isArray(data?.params)) return data.params.flatMap(i => i.values || []).join('\r')

    const msg = common.array(data)
    const content = []

    for (let i of msg) {
      switch (i.type) {
        case 'text':
        case 'forward':
          // 转发节点在 Markdown 中同样独占一行；多段最终 join('') 拼接，需显式补换行，
          // 否则转发内容拍平后会挤成一行
          if (i.text) {
            let forwardText = String(i.text).replace(/@/g, '@\u200B').replace(/<qqbot-/g, '<qqbot-\u200B')
            if (i.type === 'forward' && !forwardText.endsWith('\n')) forwardText += '\n'
            content.push(forwardText)
          }
          break
        case 'at':
          if (!e?.group_id) break
          if (isAtAll(i)) {
            content.push('<qqbot-at-everyone />')
          } else {
            let qq
            if (Bot.QQToOpenid) {
              try {
                qq = await Bot.QQToOpenid(atTarget(i), e)
              } catch { }
            }
            qq = this.stripQQBotId(qq || atTarget(i) || '')
            content.push(`<qqbot-at-user id="${qq}" />`)
          }
          break
        case 'image': {
          const image = await this.getImage(i?.url || i.file, e)
          if (image.animated) {
            if (!options.mediaAttachments) throw new Error('动图需要通过完整的消息发送入口发送')
            options.mediaAttachments.push(image)
          } else content.push(`![${i.summary || '图片'} #${image.width || 0}px #${image.height || 0}px](${this.markdownImageURL(image.file)})`)
          break
        }
        case 'markdown':
          if (typeof i.data === 'string') content.push(i.data)
          else if (i.data?.content) content.push(i.data.content)
          else if (i.content) content.push(i.content)
          break
        case 'file':
        case 'video':
        case 'audio':
        case 'record':
          if (!options.mediaAttachments) throw new Error('富媒体需要通过完整的消息发送入口发送')
          options.mediaAttachments.push(i.type === 'record' || i.type === 'audio'
            ? await this.getAudio(i.file || i.url, i.name) : { ...i, file: i.file || i.url || i.data?.file })
          break
        case 'card':
        case 'tuwen':
        case 'share':
        case 'music':
        case 'json':
          if (!isCardMessage(i)) break
          if (!options.mediaAttachments) throw new Error('图文卡片需要通过完整消息入口或 sendCard 发送')
          options.mediaAttachments.push({ type: 'card', card: await this.cardsAPI.prepare(i) })
          break
        default:
          if (typeof i === 'string') content.push(i)
          break
      }
    }

    return content.join('')
  }

  async makeMarkdownMessage(e, data, options = {}) {
    const parts = common.array(data)
    if (typeof options.content !== 'string' && parts.some(isCardMessage)) {
      const message = []
      let pending = []
      const flush = async () => {
        if (!pending.length) return
        message.push(...await this.makeMarkdownMessage(e, pending, { ...options, buttons: undefined, button: undefined }))
        pending = []
      }
      for (const item of parts) {
        if (!isCardMessage(item)) { pending.push(item); continue }
        await flush()
        message.push({ type: 'card', card: await this.cardsAPI.prepare(item) })
      }
      await flush()
      const rows = this.normalizeButtons(e, options.buttons || options.button)
      if (rows.length) {
        const last = message[message.length - 1]
        if (last?.type === 'keyboard') last.content.rows = [...last.content.rows, ...rows].slice(0, 5)
        else {
          if (last?.type !== 'markdown') message.push({ type: 'markdown', content: ' ' })
          message.push({ type: 'keyboard', content: { rows } })
        }
      }
      const small = getSmallSetting(options) ?? getSmallSetting(e) ?? getMessagePolicy(this.config).small
      return withMicroKeyboard(message, small).map(item => item.type === 'keyboard' ? { ...item, small } : item)
    }
    const mediaAttachments = []
    const markdown = await this.makeMarkdownSegment(e, data, { ...options, mediaAttachments })
    const inlineCommands = this.extractMqqapiInlineCommands(markdown.content)
    markdown.content = inlineCommands.content || (inlineCommands.buttons.length ? ' ' : inlineCommands.content)
    const message = [...mediaAttachments, ...(!mediaAttachments.length || markdown.content.trim() ? [markdown] : [])]

    const btnRows = this.normalizeButtons(e, options.buttons || options.button)
    const inlineButtonRows = this.normalizeButtons(e, [inlineCommands.buttons])
    const allButtonRows = [...inlineButtonRows, ...btnRows].slice(0, 5)
    if (allButtonRows.length) {
      if (!message.some(item => item.type === 'markdown')) message.push({ type: 'markdown', content: ' ' })
      message.push({ type: 'keyboard', content: { rows: allButtonRows } })
    }

    const small = getSmallSetting(options) ?? getSmallSetting(e) ?? getMessagePolicy(this.config).small
    return withMicroKeyboard(message, small).map(item => item.type === 'keyboard' ? { ...item, small } : item)
  }

  /** 解析 QQ 内联命令链接，用原生输入按钮发送命令，避免按外部应用链接打开。 */
  parseMqqapiInlineCommand (link) {
    try {
      const url = new URL(String(link || '').replace(/&amp;/g, '&'))
      if (url.protocol !== 'mqqapi:' || url.hostname !== 'aio' || url.pathname !== '/inlinecmd') return null
      const command = url.searchParams.get('command')
      if (command == null || !command.trim()) return null
      return {
        command,
        enter: /^(true|1)$/i.test(url.searchParams.get('enter') || '')
      }
    } catch {
      return null
    }
  }

  /** 从 Markdown 正文提取 mqqapi inlinecmd 链接并保留为底部原生按钮。 */
  extractMqqapiInlineCommands (content, { trim = true } = {}) {
    const buttons = []
    const markdown = String(content || '').replace(
      /\[([^\]]+)\]\s*\(\s*(mqqapi:\/\/aio\/inlinecmd\?[^\s)]+)\s*\)/gi,
      (link, label, url) => {
        const command = this.parseMqqapiInlineCommand(url)
        if (!command) return link
        buttons.push({ text: label.trim(), input: command.command, send: command.enter, inlineCommand: true })
        return ''
      }
    )

    const normalized = markdown.replace(/\n{3,}/g, '\n\n')
    return {
      content: trim ? normalized.trim() : normalized,
      buttons
    }
  }

  async sendMarkdownReplyMsg(e, data, options = {}) {
    return await withImageScope(() => this.sendMarkdownReplyWithImages(e, data, options))
  }

  async sendMarkdownReplyWithImages(e, data, options = {}) {
    const message = await this.makeMarkdownMessage(e, data, options)
    const ret = await this.sendMsg(e, message)
    if (!ret.ok) throw ret.error || new Error(ret.data)
    return this.returnResult(ret.data)
  }

  /** 按钮添加 */
  async button(e, replaceOnly = false) {
    try {
      // 合并后的扩展文件含有来自多个旧文件的规则；按规则原优先级统一排序。
      const rules = []
      for (const module of Button) {
        for (const rule of module.plugin.rule) {
          const custom = Button.customizations?.get(module, rule)
          if (custom?.disabled || (replaceOnly && !(custom?.replaceKeyboard ?? rule.replaceKeyboard))) continue
          rules.push({
            module,
            rule,
            custom,
            priority: Number(custom?.priority ?? rule.priority ?? module.plugin.priority),
            source: String(rule.sourceFile ?? module.plugin._path ?? '')
          })
        }
      }
      rules.sort((a, b) => a.priority - b.priority || a.source.localeCompare(b.source, 'zh-CN'))
      for (const { module, rule, custom } of rules) {
        if (new RegExp(rule.reg).test(this.getButtonCommand(e))) {
          module.e = e
          if (custom?.scope === 'group' && !e.group_id) continue
          if (custom?.scope === 'private' && e.group_id) continue
          // 沿用原来的条件时，动态插件仍可返回 false 并让后续规则接管。
          const original = !custom || custom.scope === 'original' ? await module[rule.fnc](e) : true
          const button = original && custom ? { type:'button', data:custom.rows, small:custom.small } : original
          if (button) {
            const small = getSmallSetting(button) ?? getSmallSetting(rule) ?? getSmallSetting(module.plugin)
            const items = Array.isArray(button) ? button : [button]
            const segments = items.some(item => ['button', 'keyboard'].includes(item?.type))
              ? items
              : [{ type: 'button', data: items }]
            return segments.map(item => ['button', 'keyboard'].includes(item?.type) && small !== undefined ? { ...item, small } : item)
          }
        }
      }
      return false
    } catch (error) {
      common.error('Lain-plugin', error)
      return false
    }
  }

  /** 建立以当前 C2C 入站消息为锚点的流式 Markdown 回复。 */
  async openC2CStream (userId, { messageId, msgId, throttleMs = 500 } = {}) {
    const userOpenid = await this.resolveOpenid(userId, 'private')
    const sourceMessageId = String(messageId || msgId || '').trim()
    if (!sourceMessageId) throw new Error('QQBot C2C 流式消息需要入站消息 ID')

    let counted = false
    const mediaState = { uploads: new Map(), resolved: new Map(), imageScope: createImageScope() }
    const sentAttachments = new Set()
    const cleanup = () => {
      mediaState.resolved.clear()
      mediaState.uploads.clear()
      mediaState.materials?.clear()
      clearImageScope(mediaState.imageScope)
      sentAttachments.clear()
    }
    return new C2CStream({
      msgId: sourceMessageId,
      throttleMs,
      logger,
      onClose: cleanup,
      send: async payload => await withImageScope(async () => {
        if (payload.input_state === 20) return this.sdk.request.post(`/v2/users/${encodeURIComponent(userOpenid)}/stream_messages`, payload)
        const prepared = await this.prepareMarkdownUploads('user', userOpenid, [{ type: 'markdown', content: payload.content_raw }], mediaState)
        for (const attachment of prepared.attachments) {
          if (!sentAttachments.has(attachment.file_info)) {
            await this.sendUploadedAttachment('user', userOpenid, attachment, { messageId: sourceMessageId })
            sentAttachments.add(attachment.file_info)
          }
        }
        const send = pieces => this.sdk.request.post(`/v2/users/${encodeURIComponent(userOpenid)}/stream_messages`, { ...payload, content_raw: pieces[0].content })
        const result = this.imageMaterials ? await this.imageMaterials.send(prepared.message, send)
          : { response: await send(prepared.message), message: prepared.message }
        const { response } = result
        const streamId = payload.stream_msg_id || response?.data?.id
        if (streamId && response?.data) this.notifySent('user', userOpenid, streamId, result.message, true)
        if (response?.data?.id) this.imageMaterials?.touch(result.message)
        if (!counted && response?.data?.id) {
          counted = true
          await this.recordSuccessfulSend('user', userOpenid, result.message)
        }
        return response
      }, mediaState.imageScope)
    })
  }

  /** C2C 输入状态通知（msg_type=6）。 */
  async sendInputNotify (userId, { messageId, msgId, inputSecond = 60 } = {}) {
    const userOpenid = await this.resolveOpenid(userId, 'private')
    const sourceMessageId = String(messageId || msgId || '').trim()
    if (!sourceMessageId) throw new Error('QQBot 输入状态通知需要 C2C 入站消息 ID')

    const seconds = Number(inputSecond)
    const payload = {
      msg_type: 6,
      msg_seq: nextQQBotMessageSeq(),
      input_notify: {
        input_type: 1,
        input_second: Number.isFinite(seconds) ? Math.max(1, Math.min(60, Math.floor(seconds))) : 60
      }
    }
    payload.msg_id = sourceMessageId

    const { data } = await this.sdk.request.post(
      `/v2/users/${encodeURIComponent(userOpenid)}/messages`,
      payload
    )
    return data
  }

  /** 用真实群消息的 msg_id 私聊该消息的发送者；好友关系与共享次数由平台校验。 */
  async replyGroupPrivate (event, data) {
    const source = getGroupReplySource(this.id, event)
    const userOpenid = getGroupPrivateReplyTarget(this.id, source)
    try {
      return await this.sendFriendMsg(userOpenid, data, { messageId: source.messageId })
    } catch (error) { throw normalizeGroupPrivateReplyError(error) }
  }

  /** 发送私聊消息；未传入 source 时按主动消息发送，有上下文时使用被动回复字段。 */
  async sendFriendMsg(userId, data, source = {}) {
    if (source?.suggest_prompt !== undefined) source = { ...source, suggest_prompt: suggestions(source.suggest_prompt) }
    return await withImageScope(() => this.sendFriendMsgWithImages(userId, data, source))
  }

  async sendFriendMsgWithImages(userId, data, source = {}) {
    userId = await this.resolveOpenid(userId, 'private')
    /** 构建一个普通e给按钮用 */
    let e = {
      bot: Bot[this.id],
      user_id: userId,
      message: common.array(data)
    }

    e.message.forEach(i => { if (i.type === 'text') e.msg = (e.msg || '') + (i.text || '').trim() })
    const { Pieces, reply } = await this.getQQBot(data, e)
    if (source?.suggest_prompt && common.array(data).some(item => !['text', 'markdown', 'keyboard', 'button', 'reply'].includes(item.type))) {
      throw new Error('自动建议仅支持单聊文本或 Markdown')
    }
    let result
    for (const [index, piece] of Pieces.entries()) {
      const i = reply ? [...[piece].flat(), reply] : piece
      const sendSource = source?.suggest_prompt && index !== Pieces.length - 1 ? { ...source, suggest_prompt: undefined } : source
      const res = await this.sendQQBotPiece('user', userId, i, sendSource)
      // OneBot 一条消息可能被拆分为多个官方消息；返回第一个消息 ID。
      result ||= res
      logger.debug('发送主动好友消息：', JSON.stringify(i))
    }
    if (!result) throw new Error('QQBot 未返回私聊消息 ID')
    return this.returnResult(result)
  }

  /**
   * 发送群主动消息。
   * 不携带 msg_id/event_id；群主须开启机器人主动发言权限。
   */
  async sendGroupMsg(groupID, data, source = {}) {
    return await withImageScope(() => this.sendGroupMsgWithImages(groupID, data, source))
  }

  async sendGroupMsgWithImages(groupID, data, source = {}) {
    const context = typeof source === 'string' ? { messageId: source } : (source || {})
    let state
    if (!context.messageId && !context.msgId && !context.id && !context.eventId) {
      state = await this.getGroupBotState(groupID)
      if (!state.allow_proactive_msg) {
        throw new Error('QQBot 群主动消息发送失败：该群未开启机器人主动推送，请群主在群机器人设置中开启')
      }
    }
    /** 构建一个普通e给按钮用 */
    let e = {
      bot: Bot[this.id],
      group_id: groupID,
      qqbot_recv_msg_setting: context.recvMsgSetting || state?.recv_msg_setting,
      user_id: 'QQBot',
      message: common.array(data)
    }

    e.message.forEach(i => { if (i.type === 'text') e.msg = (e.msg || '') + (i.text || '').trim() })
    const { Pieces, reply } = await this.getQQBot(data, e)
    groupID = await this.resolveOpenid(groupID, 'group')

    let result
    for (let i of Pieces) {
      if (reply) i = Array.isArray(i) ? [...i, reply] : [i, reply]
      const res = await this.sendQQBotPiece('group', groupID, i, source)
      // OneBot 一条消息可能被拆分为多个官方消息；返回第一个消息 ID。
      result ||= res
      logger.debug('发送主动群消息：', JSON.stringify(i))
    }
    if (!result) throw new Error('QQBot 未返回群消息 ID')
    return this.returnResult(result)
  }

  /** 主动发送 OneBot 文件。 */
  async sendFriendFile (userId, file, name, source = {}) {
    userId = await this.resolveOpenid(userId, 'private')
    return this.returnResult(await this.sendRichFile('user', userId, file, name, source))
  }

  /** 官方图文卡片只发送四个图文字段，不使用旧 SDK 的 Markdown/音乐序列化。 */
  async sendCard (targetType, targetId, input, source = {}) {
    if (!['group', 'user'].includes(targetType)) throw new Error('QQBot 图文卡片仅支持群聊和单聊')
    const context = typeof source === 'string' ? { messageId: source } : (source || {})
    targetId = await this.resolveOpenid(targetId, targetType === 'group' ? 'group' : 'private')
    const messageId = context.messageId || context.msgId || context.id || ''
    const eventId = context.eventId || ''
    if (targetType === 'group' && !messageId && !eventId) {
      const state = await this.getGroupBotState(targetId)
      if (!state.allow_proactive_msg) throw new Error('QQBot 群图文卡片发送失败：该群未开启机器人主动推送')
    }
    const card = await this.cardsAPI.prepare(input)
    const payload = { msg_type: 8, card, msg_seq: nextQQBotMessageSeq() }
    if (messageId) payload.msg_id = messageId
    else if (eventId) payload.event_id = eventId
    const reference = context.message_reference ?? context.messageReference
    if (reference) {
      const id = typeof reference === 'string' ? reference : reference.message_id
      if (typeof id !== 'string' || !id.trim()) throw new Error('QQBot 图文卡片引用需要 message_reference.message_id')
      payload.message_reference = { message_id: id }
    }
    const { data } = await this.sdk.request.post(`/v2/${targetType}s/${encodeURIComponent(targetId)}/messages`, payload)
    if (!data?.id) throw new Error('QQBot 图文卡片发送失败：响应中没有消息 ID')
    const message = [{ type: 'card', card }]
    await this.recordSuccessfulSend(targetType, targetId, message)
    await this.cacheSentMessage(targetType === 'group' ? 'group' : 'user', targetId, data, message)
    return this.returnResult(data)
  }

  async sendMusicCard (targetType, targetId, platform, id, details, source) {
    return await this.sendCard(targetType, targetId, await this.cardsAPI.music(platform, id, details), source)
  }

  /** 主动发送 OneBot 文件。 */
  async sendGroupFile (groupID, file, name) {
    const state = await this.getGroupBotState(groupID)
    if (!state.allow_proactive_msg) {
      throw new Error('QQBot 群主动文件发送失败：该群未开启机器人主动推送，请群主在群机器人设置中开启')
    }
    groupID = await this.resolveOpenid(groupID, 'group')
    return this.returnResult(await this.sendRichFile('group', groupID, file, name))
  }

  /** 私聊 Markdown 不支持 @ 标签；也清理插件直接提供的 Markdown 内容。 */
  stripC2CAtTags (content) {
    return String(content ?? '').replace(/<qqbot-at-(?:user|everyone)\b[^>]*\/>/gi, '')
  }

  /** Render a rejected message in another format without resending successful pieces. */
  async sendQQBotContent (targetType, targetId, content, context = {}) {
    return await withImageScope(() => this.sendQQBotContentWithImages(targetType, targetId, content, context))
  }

  async sendQQBotContentWithImages (targetType, targetId, content, context = {}) {
    content = normalizeAllMentions(content, targetType === 'group')
    const send = () => this.sendQQBotPreparedContent(targetType, targetId, content, context)
    if (targetType !== 'group' || !hasAllMention(content)) return await send()
    targetId = await this.resolveOpenid(targetId, 'group')
    return await withGroupAtAllLimit(this.id, targetId, async () => {
      const state = await this.getGroupBotState(targetId, { fresh: true, required: false })
      if (state?.admin_permissions?.some(p => p.permission === 'at_all_members' && p.group_authorized === false)) {
        throw new Error('QQBot @全体成员发送失败：群主未授权此权限')
      }
      if (state && !['admin', 'owner'].includes(state.member_role)) {
        throw new Error('QQBot @全体成员发送失败：机器人需要该群管理员权限')
      }
      return await send()
    })
  }

  async sendQQBotPreparedContent (targetType, targetId, content, context = {}) {
    const prepared = await this.prepareMarkdownUploads(targetType, targetId, content)
    content = prepared.message
    context = { ...context, uploads: prepared.uploads, resolved: prepared.resolved }
    const attachments = []
    for (const upload of prepared.attachments) {
      attachments.push(await this.sendUploadedAttachment(targetType, targetId, upload, context))
    }
    const policy = getMessagePolicy(this.config)
    const variants = getMessageVariants(content, policy, targetType === 'group')
    let lastError
    for (const variant of variants) {
      // Plain/media messages may contain several images. Each official message carries one file.
      const media = variant.message.filter(item => ['image', 'video', 'audio'].includes(item.type))
      const pieces = media.length > 1 && !variant.message.some(item => ['markdown', 'keyboard'].includes(item.type))
        ? media.map((item, index) => index ? [item] : [...variant.message.filter(p => !media.includes(p)), item])
        : [variant.message]
      const results = []
      let failed = false
      for (const piece of pieces) {
        let sent
        for (let attempt = 0; attempt < variant.attempts; attempt++) {
          try {
            sent = await this.sendQQBotContentOnce(targetType, targetId, piece, context)
            if (!sent?.id) throw new Error('QQBot 发送失败：响应中没有消息 ID')
            await this.recordSuccessfulSend(targetType, targetId, piece)
            await this.cacheSentMessage(targetType === 'group' ? 'group' : 'user', targetId, sent, piece)
            results.push(sent)
            break
          } catch (error) {
            lastError = error
            if (error.qqbot_api_final || error.qqbot_material_final || error.qqbot_whitelist_denied || error.qqbot_at_all_final) throw error
            // Do not retry a timeout: the platform may already have accepted the message.
            if (!error.response && /timeout|timed out|ECONNRESET|ETIMEDOUT/i.test(error.message || '')) throw error
          }
        }
        if (!sent?.id) { failed = true; break }
      }
      if (!failed) {
        const all = [...attachments, ...results]
        const result = all[0]
        return all.length > 1 ? { ...result, message_ids: all.map(item => item.id) } : result
      }
      // A previous piece was accepted: switching format would duplicate it.
      if (results.length) throw lastError
      logger.debug(`[QQBot] ${this.id} ${variant.mode} 发送失败，尝试降级：${lastError?.code || ''}`)
    }
    throw lastError || new Error('QQBot 消息发送失败')
  }

  async sendQQBotContentOnce (targetType, targetId, content, context) {
    const hasReferences = content.some(item => String(item.content || item.file || item.url || item.params?.flatMap(p => p.values || []).join('') || '').includes('qqbot-media://'))
    const materials = this.imageMaterials || (hasReferences ? this.materialsAPI : null)
    if (!materials) return await this.sendQQBotContentRequest(targetType, targetId, content, context)
    const result = await materials.send(content, pieces => this.sendQQBotContentRequest(targetType, targetId, pieces, context))
    content.splice(0, content.length, ...result.message)
    return result.response
  }

  async sendQQBotContentRequest (targetType, targetId, content, context) {
    content = normalizeAllMentions(content, targetType === 'group')
    const media = content.find(item => ['image', 'audio', 'video'].includes(item.type))
    if (media && !content.some(item => ['markdown', 'keyboard'].includes(item.type))) {
      const endpoint = `/v2/${targetType}s/${encodeURIComponent(targetId)}`
      const file = media.file || media.url
      let uploaded = context.uploads?.get(file)
      if (!uploaded) {
        const resolved = context.resolved?.get(file) || await this.resolveUploadFile(file, media.name)
        context.resolved?.set(file, resolved)
        uploaded = await this.uploadRichFile(targetType, targetId, file, media.name, { image: 1, video: 2, audio: 3 }[media.type], resolved)
        context.uploads?.set(file, uploaded)
        if (resolved.buffer.length > DIRECT_UPLOAD_LIMIT) context.resolved?.delete(file)
      }
      const text = content.map(item => item.type === 'text' ? item.text || '' : item.type === 'at' && targetType === 'group'
        ? `<@${this.stripQQBotId(atTarget(item))}>` : '').join('')
      const payload = { content: text, msg_type: 7, media: { file_info: uploaded.file_info }, msg_seq: nextQQBotMessageSeq() }
      if (context.messageId) payload.msg_id = context.messageId
      else if (context.eventId) payload.event_id = context.eventId
      return await sendWithAtAllLimit(this.id, targetType, targetId, content, async () => {
        const { data } = await this.sdk.request.post(`${endpoint}/messages`, payload)
        return data
      })
    }
    const send = targetType === 'group' ? this.sdk.sendGroupMessage.bind(this.sdk) : this.sdk.sendPrivateMessage.bind(this.sdk)
    // 不交给旧 SDK 编码全体成员；新版文本与 Markdown 均使用官方标签。
    const normalized = content.filter(item => targetType === 'group' || item.type !== 'at').map(item => item.type === 'at' && targetType === 'group'
      ? { type: 'text', text: `<@${this.stripQQBotId(atTarget(item))}>` } : item)
    const pieces = context.eventId && !context.messageId ? [{ type: 'reply', event_id: context.eventId }, ...normalized] : normalized
    if (targetType === 'user' && context.suggest_prompt) {
      // Use the same SDK serializer for keyboards and reply IDs, without changing shared SDK state.
      const sender = new Sender(this.sdk, `/v2/users/${encodeURIComponent(targetId)}`, pieces,
        context.messageId ? { id: context.messageId } : undefined)
      await sender.processMessage()
      const payload = sender.messagePayload
      if (sender.isFile || ![0, 2].includes(payload.msg_type ?? 0)) throw new Error('自动建议仅支持文本和 Markdown')
      const { data } = await this.sdk.request.post(sender.baseUrl + '/messages', {
        ...payload, msg_type: payload.msg_type ?? 0, suggest_prompt: context.suggest_prompt
      })
      return data
    }
    return await sendWithAtAllLimit(this.id, targetType, targetId, content,
      () => send(encodeURIComponent(targetId), pieces, context.messageId ? { id: context.messageId } : undefined))
  }

  /** Markdown images over 5MiB also pass through official multipart upload. */
  async prepareMarkdownUploads (targetType, targetId, message, state = {}) {
    const uploads = state.uploads || new Map()
    const resolved = state.resolved || new Map()
    const attachments = []
    const attachmentIds = new Set()
    const materials = state.materials ||= new Map()
    const useMarkdown = getMessagePolicy(this.config).mode !== 'legacy'
    const useMaterials = useMarkdown && this.qqImageHostEnabled
    const result = []
    for (const item of message) {
      if (item.type !== 'markdown' || typeof item.content !== 'string') { result.push(item); continue }
      const pattern = /!\[[^\]]*\]\(((?:https?:\/\/|qqbot-media:\/\/)[^\s)]+)\)/g
      let content = ''
      let offset = 0
      for (const match of item.content.matchAll(pattern)) {
        const url = match[1]
        content += item.content.slice(offset, match.index)
        const cachedImage = materials.get(url)
        if (isMaterialURL(url) || (cachedImage && (useMaterials || !isMaterialURL(cachedImage.url)))) {
          content += match[0].replace(url, materials.get(url)?.url || url)
          offset = match.index + match[0].length
          continue
        }
        let media = uploads.get(url)
        let upload = media ? undefined : resolved.get(url)
        if (!media && !upload) {
          upload = await this.resolveImageUpload(url)
        }
        if (upload) {
          upload = await convertImageToWebP(upload)
          resolved.set(url, upload)
        }
        if (!useMarkdown) {
          content += match[0]
          offset = match.index + match[0].length
          continue
        }
        if (!media && upload.image_animated) {
          media = await this.uploadRichFile(targetType, targetId, url, upload.name, 1, upload)
          uploads.set(url, media)
          resolved.delete(url)
        }
        if (!useMaterials && !media && upload.buffer.length <= DIRECT_UPLOAD_LIMIT) {
          // Do not send custom-host URLs back through the official material API.
          // Explicit Markdown URLs still pass through the default WebP conversion.
          const image = getImageScope()?.hosted.has(`${this.id}:${url}`)
            ? { file: url } : await this.getImage(upload.buffer)
          const hostedURL = this.markdownImageURL(image.file)
          materials.set(url, { url: hostedURL })
          resolved.set(hostedURL, upload)
          content += match[0].replace(url, hostedURL)
          offset = match.index + match[0].length
          continue
        }
        if (!media && useMaterials && upload.buffer.length < IMAGE_MATERIAL_LIMIT) {
          try {
            const material = await this.materialsAPI.upload(upload)
            if (material) {
              materials.set(url, material)
              content += match[0].replace(url, material.url)
              resolved.delete(url)
              offset = match.index + match[0].length
              continue
            }
          } catch (error) {
            if (getQQBotAPIErrorCode(error) === 11253 || error.qqbot_whitelist_denied) throw error
            logger.warn(`[QQBot] ${this.id} Markdown 图片素材上传不可用，使用原上传方式（${getQQBotAPIErrorCode(error) || '上传异常'}）`)
          }
        }
        if (!media) {
          media = await this.uploadRichFile(targetType, targetId, url, undefined, 1, upload)
          uploads.set(url, media)
          if (media.raw_url) uploads.set(media.raw_url, media)
          resolved.delete(url)
        }
        if (!media.image_animated && media.file_type === 1 && /^https?:\/\//.test(media.raw_url || '')) {
          content += match[0].replace(url, media.raw_url)
        } else {
          if (!attachmentIds.has(media.file_info)) { attachments.push(media); attachmentIds.add(media.file_info) }
          content += media.image_animated && media.file_type === 1 ? '[动图已作为图片消息发送]' : '[图片已作为附件发送]'
        }
        offset = match.index + match[0].length
      }
      content += item.content.slice(offset)
      result.push({ ...item, content })
    }
    return { message: result, uploads, resolved, attachments }
  }

  async sendUploadedAttachment (targetType, targetId, uploaded, context = {}) {
    const payload = { msg_type: 7, media: { file_info: uploaded.file_info }, msg_seq: nextQQBotMessageSeq() }
    if (context.messageId) payload.msg_id = context.messageId
    else if (context.eventId) payload.event_id = context.eventId
    const { data } = await this.sdk.request.post(`/v2/${targetType}s/${encodeURIComponent(targetId)}/messages`, payload)
    if (!data?.id) throw new Error('QQBot 附件消息发送失败：没有返回消息 ID')
    const message = [{ type: uploaded.file_type === 1 ? 'image' : 'file', name: uploaded.name }]
    await this.recordSuccessfulSend(targetType, targetId, message)
    await this.cacheSentMessage(targetType === 'group' ? 'group' : 'user', targetId, data, message)
    return data
  }

  async recordSuccessfulSend (targetType, targetId, content) {
    this.imageMaterials?.touch(content)
    const images = content.reduce((total, item) => total + (item.type === 'image' ? 1 :
      item.type === 'card' && item.card?.content?.pic_url ? 1 :
      item.type === 'markdown' ? (String(item.content || item.params?.flatMap(p => p.values || []).join('\n') || '').match(/!\[[^\]]*\]\(/g) || []).length : 0), 0)
    await this.send_count(targetType === 'group' ? targetId : '', images)
  }

  /** 一条云崽消息可包含普通内容和文件；文件通过富媒体接口单独发送。 */
  async sendQQBotPiece (targetType, targetId, message, source = {}) {
    const parts = common.array(message)
    const isRich = item => ['file', 'video', 'audio', 'record'].includes(item?.type) || (item?.type === 'image' && item.animated)
    const files = parts.filter(isRich)
    const normal = parts.filter(item => !isRich(item))
    const reply = normal.find(item => item?.type === 'reply')
    const normalContent = normal.filter(item => item?.type !== 'reply').map(item => {
      if (targetType !== 'user' || item?.type !== 'markdown' || typeof item.content !== 'string') return item
      return { ...item, content: this.stripC2CAtTags(item.content) }
    })
    const context = typeof source === 'string' ? { messageId: source } : (source || {})
    const sourceMessageId = context.messageId || context.msgId || context.id || reply?.id || ''
    const sourceEventId = context.eventId || reply?.event_id || ''
    const sendSource = sourceEventId
      ? (sourceMessageId ? { messageId: sourceMessageId } : { eventId: sourceEventId })
      : sourceMessageId ? { messageId: sourceMessageId } : {}
    if (targetType === 'user' && context.suggest_prompt) {
      if (files.length || parts.some(isCardMessage) || !normalContent.some(i => ['text', 'markdown'].includes(i.type))) {
        throw new Error('自动建议仅支持单聊文本或 Markdown')
      }
      sendSource.suggest_prompt = context.suggest_prompt
    }
    const reference = context.message_reference ?? context.messageReference ?? reply?.id
    if (reference) sendSource.message_reference = typeof reference === 'string' ? { message_id: reference } : reference
    let result

    if (parts.some(isCardMessage)) {
      let pending = []
      const flush = async () => {
        if (!pending.length) return
        const sent = await this.sendQQBotPiece(targetType, targetId, pending, sendSource)
        result ||= sent
        pending = []
      }
      for (const item of parts) {
        if (item?.type === 'reply') continue
        if (!isCardMessage(item)) { pending.push(item); continue }
        await flush()
        const sent = await this.sendCard(targetType, targetId, item, sendSource)
        result ||= sent
      }
      await flush()
      if (!result) throw new Error('QQBot 图文卡片消息内容为空')
      return result
    }

    for (const file of files) {
      const type = { image: 1, video: 2, audio: 3, record: 3, file: 4 }[file.type]
      const sent = await this.sendRichFile(targetType, targetId, file.file || file.url, file.name, sendSource, type)
      result ||= sent
    }
    // 文件消息的 reply 段已被转换为 msg_id；避免再单独发送一个空引用消息。
    if (normalContent.length) {
      const sent = await this.sendQQBotContent(targetType, targetId, normalContent, sendSource)
      result ||= sent
    }
    if (!result) throw new Error('QQBot 消息内容为空')
    return result
  }

  /** 快速回复 */
  async sendReplyMsg(e, msg) {
    return await withImageScope(() => this.sendReplyWithImages(e, msg))
  }

  async sendReplyWithImages(e, msg) {
    if (typeof msg === 'string' && msg.includes('歌曲分享失败：')) return false
    let res
    const { Pieces, reply } = await this.getQQBot(msg, e)

    for (const i in Pieces) {
      if (!Pieces[i] || Object.keys(Pieces[i]).length === 0) continue
      const piece = reply ? [...Pieces[i], reply] : Pieces[i]
      let { ok, data, error } = await this.sendMsg(e, piece)
      if (ok) { res = data; continue }

      throw error || new Error(data)
    }

    return this.returnResult(res)
  }

  /** 发送消息 */
  async sendMsg(e, msg) {
    try {
      logger.debug('发送回复消息：', JSON.stringify(msg))
      const replyId = e.qqbot_message_id || e.message_id || e.data?.id
      const source = { messageId: replyId }
      // msg_id 是被动回复凭据；只有插件显式传入 reply 段才生成引用展示。
      // 自动插入 reply 会让图文卡片比 shareMusic 多出 message_reference。
      if (!e.friend) {
        return { ok: true, data: await this.sendQQBotPiece('group', e.group_openid || e.data?.group_openid || e.data?.group_id, msg, source) }
      } else {
        return { ok: true, data: await this.sendQQBotPiece('user', e.user_openid || e.member_openid || e.data?.author?.user_openid || e.data?.user_id, msg, source) }
      }
    } catch (err) {
      const error = err.message || err
      common.error(e.self_id, error)
      return { ok: false, data: error, error: err }
    }
  }

  /** 返回结果 */
  returnResult(res) {
    const { timestamp } = res
    const time = unixTime(timestamp)
    res = {
      ...res,
      rand: 1,
      time,
      message_id: res?.id
    }
    common.debug('Lain-plugin', res)
    return res
  }

  /** 转换文本中的URL为图片 */
  HandleURL(msg) {
    const message = []
    if (msg?.text) msg = msg.text
    /** 需要处理的url */
    let urls = Bot.getUrls(msg, Cfg.WhiteLink)

    urls.forEach(link => {
      message.push(...Bot.Button([{ link }]))
      msg = msg.replace(link, '[链接(请点击按钮查看)]')
      msg = msg.replace(link.replace(/^http:\/\//g, ''), '[链接(请点击按钮查看)]')
      msg = msg.replace(link.replace(/^https:\/\//g, ''), '[链接(请点击按钮查看)]')
    })
    message.unshift({ type: 'text', text: msg })
    return message
  }

  /** 获取日期 */
  getNowDate() {
    const date = new Date()
    const dtf = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
    const [{ value: month }, , { value: day }, , { value: year }] = dtf.formatToParts(date)
    return `${year}-${month}-${day}`
  }

  /** Redis retains group windows for 24h and bot totals/daily records for 30 days. */
  async getDAU () {
    return await readQQBotCount(this.id)
  }

  async recordCount (direction, groupId = '', images = 0) {
    if (!Cfg.Other.QQBotdau) return
    try {
      const group = groupId ? await this.getMessageCacheTarget('group', groupId) : ''
      const alias = QQBotIdMap.getBoundBotQQ(this.id)
      const counts = await recordQQBotCount({ botId: this.id, aliases: alias ? [alias] : [], groupId: group, direction, images })
      if (Bot[this.id]?.stat) {
        Object.assign(Bot[this.id].stat, { recv_msg_cnt: counts.received, send_msg_cnt: counts.sent, send_img_cnt: counts.images })
      }
    } catch (error) {
      logger.warn(`[QQBot DAU] ${this.id} 统计写入失败：${error.message}`)
    }
  }

  async send_count (groupId = '', images = 0) {
    await this.recordCount('sent', groupId, images)
  }

  async msg_count (data) {
    await this.recordCount('received', data.group_openid || data.group_id || '')
  }

  // ========== 交互事件处理 ==========

  /** 处理按钮交互事件 */
  async handleInteraction (event) {
    // SDK 的互动事件同时广播给 QQBot 与 QQGuild；只处理群和 C2C 场景。
    const scene = event.notice_type || event.scene ||
      (event.group_id || event.group_openid ? 'group' : event.user_openid ? 'c2c' : '')
    if (!['group', 'friend', 'c2c'].includes(scene)) return
    const interactionType = Number(event.data?.type ?? event.type)
    // 官方仅要求消息按钮和单聊快捷菜单回调；反馈、授权等互动不是命令。
    if (Number.isFinite(interactionType) && ![11, 12].includes(interactionType)) {
      return this.handleNotice(scene === 'group' ? 'notice.group.interaction' : 'notice.friend.interaction',
        { ...event, member_openid: event.group_member_openid, user_id: event.user_openid, interaction_type: interactionType })
    }
    const btnId = event.data?.resolved?.button_id
    const btnData = event.data?.resolved?.button_data
    // SDK 将互动事件体的 d.id 存在 notice_id，Gateway 最外层的 id 存在 event_id。
    // PUT /interactions 使用前者；群/C2C 被动消息的 event_id 必须使用后者。
    const interactionId = event.notice_id || event.id
    const replyEventId = event.event_id || interactionId
    const operatorId = event.operator_id || event.user_openid || event.group_member_openid || event.operator_openid || event.user_id
    const ownCallback = btnId && Bot[this.id]?.callback?.[btnId]
    // 旧消息可能由频道按钮构造器生成；只借用其命令文本，群上下文始终取官方事件。
    const callback = ownCallback || (btnId && Bot[`qg_${this.id}`]?.callback?.[btnId])
    const groupId = scene === 'group' ? event.group_openid || event.group_id : undefined

    const acknowledge = async code => {
      try {
        const ok = typeof event.reply === 'function'
          ? await event.reply(code)
          : await this.sdk.replyAction(interactionId, code)
        if (ok === false) logger.warn(`QQBot 按钮互动回应失败：${interactionId}`)
      } catch (error) {
        logger.error(`QQBot 按钮互动回应失败：${interactionId} ${error?.message || error}`)
      }
    }

    if (!operatorId || (scene === 'group' && !groupId)) {
      await acknowledge(1)
      return
    }

    let msg = ''

    if (interactionType === 12) {
      await acknowledge(0)
      return this.handleNotice('notice.friend.menu', { ...event, user_id: operatorId, feature_id: event.data?.resolved?.feature_id, checked: event.data?.resolved?.checked })
    }
    if (callback) {
      msg = callback.message || ''
    } else if (btnData) {
      msg = btnData
    }

    if (!msg) {
      logger.warn(`QQBot 按钮回调缺少命令：scene=${scene} button_id=${btnId || ''}`)
      await acknowledge(1)
      return
    }

    if (!replyEventId) {
      logger.error(`QQBot 按钮回调缺少 Gateway 事件 ID：interaction=${interactionId || ''}`)
      await acknowledge(1)
      return
    }

    await acknowledge(0)

    // 回调 data 与用户发来的指令走同一套斜杠、别名前缀处理。
    msg = String(msg)
    try {
      if (this.isSlashToHashEnabled() && (groupId || this.isSlashCommand(msg))) {
        msg = this.hasAlias(msg, { group_id: groupId ? this.formatQQBotId(groupId) : undefined })
      }
      msg = this.normalizeCommandText(msg)
    } catch (error) {
      logger.error(`QQBot 按钮命令转换失败：${interactionId} ${error?.message || error}`)
    }

    const data = {
      raw: event,
      bot: Bot[this.id],
      self_id: this.id,
      adapter: 'QQBot',
      post_type: 'message',
      message_type: groupId ? 'group' : 'private',
      isGroup: !!groupId,
      isPrivate: !groupId,
      sub_type: 'callback',
      qqbot_event_type: 'INTERACTION_CREATE',
      qqbot_event_id: replyEventId,
      qqbot_interaction_id: interactionId,
      qqbot_callback_permission: ownCallback?.permission,
      qqbot_callback_group_openid: ownCallback?.group_id,
      qqbot_callback_message: ownCallback?.message,
      message_id: 'event_' + replyEventId,
      time: unixTime(event.timestamp ?? event.time),
      user_id: this.formatQQBotId(operatorId),
      user_openid: groupId ? undefined : operatorId,
      member_openid: groupId ? operatorId : undefined,
      group_id: groupId ? this.formatQQBotId(groupId) : undefined,
      group_openid: groupId || undefined,
      sender: {
        user_id: this.formatQQBotId(operatorId),
        user_openid: groupId ? undefined : operatorId,
        member_openid: groupId ? operatorId : undefined
      },
      message: [
        { type: 'text', text: msg },
      ],
      atme: true,
      qqbot_recv_msg_setting: callback?.recv_msg_setting,
      raw_message: msg,
      msg,
      reply: async (replyMsg) => await withImageScope(async () => {
        const hasExplicitButtons = common.array(replyMsg).some(item =>
          item?.type === 'keyboard' || item?.type === 'button' || QQBotButton.isButton(item)
        )
        const isProfilePanel = /^#面板(?:\s*\d{9,10})?$/.test(String(data.msg || ''))
        if (await this.hasAutoButtonContent(replyMsg)) {
          const buttons = await this.getReplyAutoButtons(data, hasExplicitButtons && !isProfilePanel)
          if (buttons?.length) {
            const content = hasExplicitButtons || isProfilePanel
              ? common.array(replyMsg).filter(item => item?.type !== 'keyboard' && item?.type !== 'button' && !QQBotButton.isButton(item))
              : common.array(replyMsg)
            replyMsg = [...content, ...buttons]
          }
        }
        if (groupId) {
          return this.sendGroupMsg(groupId, replyMsg, {
            eventId: replyEventId,
            recvMsgSetting: callback?.recv_msg_setting
          })
        } else {
          return this.sendFriendMsg(operatorId, replyMsg, { eventId: replyEventId })
        }
      }),
    }

    // YunZai 装载器会将 text 段再次拼入 e.msg；与普通入站消息使用同一赋值器去重。
    this.defineIncomingMsg(data)
    this.rememberButtonCommand(data)

    if (data.group_id) {
      data.group = this.pickGroup(groupId, { eventId: replyEventId })
      common.mark('Lain-plugin', '群按钮点击: [' + data.group_id + ', ' + data.user_id + '] ' + msg)
    } else {
      data.friend = this.pickFriend(data.user_id, { eventId: replyEventId })
      common.mark('Lain-plugin', '好友按钮点击: [' + data.user_id + '] ' + msg)
    }

    data.sendMsg = data.reply
    // 回调也可能执行调用 e.markdown() 的插件；沿用互动 ID 的被动回复上下文。
    data.markdown = async (content, options = {}) => await withImageScope(async () => {
      if (await this.hasAutoButtonContent(content)) {
        const buttons = await this.getReplyAutoButtons(data, !!(options.buttons || options.button))
        if (buttons?.length) options = { ...options, buttons }
      }
      return data.reply(await this.makeMarkdownMessage(data, content, options))
    })
    data.replyMarkdown = data.markdown
    data.sendMarkdown = data.markdown
    data.replyCard = (card, options = {}) => this.sendCard(groupId ? 'group' : 'user', groupId || operatorId, card, { eventId: replyEventId, ...options })

    try {
      if (groupId) {
        if (QQBotIdMap.isGroupEnabled(this.id, groupId)) QQBotIdMap.applyStoredMapping(data)
        await withQQBotAPIContext(data, async () => {
          await emitEvent('message.group', data)
        })
      } else {
        await QQBotIdMap.handleQQBotPrivateMessage(data, async e => {
          await withQQBotAPIContext(e, async () => {
            await emitEvent('message.private', e)
          })
        })
      }
    } catch (error) {
      logger.error(`QQBot 按钮命令处理失败：${interactionId} ${error?.stack || error}`)
    }
  }

  // ========== 新版本 Button 构建器 ==========

  /**
   * 构建单个按钮
   * btn: { text, link?, callback?, input?, send?, permission?, style?, clicked_text?, QQBot? }
   * action type: 0=link, 1=callback, 2=input
   * permission: 'all'(默认) | 'admin' | ['uid1', 'uid2']
   */
  buildButton (e, btn, style = 0, preserveInput = false, requiresInput) {
    const keepInput = requiresInput ?? this.isInputRequiredButton(btn)
    const id = 'bt_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8)
    const msg = {
      id,
      render_data: {
        label: btn.text || '',
        visited_label: btn.clicked_text || btn.text || '',
        style: btn.style != null ? Number(btn.style) : style,
        ...(btn.QQBot?.render_data || {}),
      },
    }

    if (btn.callback != null) {
      msg.action = {
        type: 1,
        permission: { type: 2 },
        data: btn.callback,
        enter: false,
        unsupport_tips: btn.tips || '暂不支持此按钮',
        ...(btn.QQBot?.action || {}),
      }
      msg.action.type = 1
    } else if (!btn.link && (btn.input != null || btn.data != null)) {
      msg.action = {
        type: 2,
        permission: { type: 2 },
        data: btn.input ?? btn.data,
        enter: keepInput ? false : !!btn.send,
        unsupport_tips: btn.tips || '暂不支持此按钮',
        ...(btn.QQBot?.action || {}),
      }
      msg.action.type = 2
    } else if (btn.link) {
      msg.action = {
        type: 0,
        permission: { type: 2 },
        data: btn.link,
        enter: false,
        unsupport_tips: btn.tips || '暂不支持此按钮',
        ...(btn.QQBot?.action || {}),
      }
    } else {
      return false
    }

    /** 权限控制 */
    if (btn.permission) {
      if (btn.permission === 'admin') {
        msg.action.permission.type = 1
      } else if (Array.isArray(btn.permission)) {
        msg.action.permission.type = 0
        msg.action.permission.specify_user_ids = btn.permission.map(
          id => String(id).replace(this.id + '-', ''),
        )
      }
    }

    return this.normalizeConversationButtonAction(e, msg, preserveInput || keepInput, keepInput)
  }

  /** 判断需要用户继续填写内容的按钮，避免被转换成点击即执行的回调。 */
  isInputRequiredButton (button) {
    const action = button?.action || button || {}
    const explicit = [
      button?._lainRequiresInput,
      button?.requiresInput,
      button?.requires_input,
      button?.inputOnly,
      button?.input_only,
      button?.keepInput,
      button?.keep_input,
      action?.requiresInput,
      action?.requires_input,
      action?.inputOnly,
      action?.input_only
    ].find(value => value !== undefined)
    // callback 是作者明确选择的动作，不能按命令内容猜测成输入按钮。
    if (Number(action.type) === 1 || button?.callback != null) return false
    if (explicit !== undefined) return !!explicit

    const inferredType = button?.link
      ? 0
      : button?.callback
        ? 1
        : (button?.input !== undefined || button?.data !== undefined ? 2 : undefined)
    const type = Number(action.type ?? button?.type ?? inferredType)
    if (![1, 2].includes(type)) return false

    const label = String(button?.render_data?.label ?? button?.label ?? button?.text ?? '').trim()
    const data = String(action.data ?? button?.data ?? button?.input ?? button?.callback ?? '').trim()
    const text = `${label} ${data}`.replace(/\s+/g, '')
    if (!text) return false

    // 扫码/帮助类按钮本身不需要用户再填写参数。
    if (/(扫码|二维码|绑定帮助|登录帮助|教程|说明)/i.test(text)) return false

    // 常见需要继续输入 UID、账号或角色的入口。保留“语音接口切换”“换一批”等无需输入的操作，
    // 对其他不确定场景可使用 requiresInput: true 显式标记。
    return /(?:绑定(?:uid|账号|账户)?|切换(?:uid|账号|账户|角色|面板)|(?:删除|解绑)uid|(?:登录|登陆)(?:uid|账号|账户)|(?:账号|账户)(?:登录|登陆))/i.test(text) ||
      /(?:面板|角色).*(?:更换|换)|(?:更换|换)(?:面板|角色)/i.test(text) ||
      /[^换\s]{2,}换[^换\s]{1,}/i.test(text)
  }

  /** 保留作者指定的动作类型；只有回调按钮需要登记互动上下文。 */
  normalizeConversationButtonAction (e, button, preserveInput = false, requiresInput) {
    const keepInput = requiresInput ?? this.isInputRequiredButton(button)
    const actionType = Number(button?.action?.type)
    if (keepInput && actionType === 2) {
      const normalized = {
        ...button,
        action: {
          ...button.action,
          type: 2,
          enter: false,
          reply: false
        }
      }
      Object.defineProperty(normalized, '_lainRequiresInput', {
        value: true,
        enumerable: false,
        configurable: true
      })
      return normalized
    }

    if (actionType === 2) return button
    if (actionType !== 1) return button
    if (String(button.id).startsWith('bt_') && Bot[this.id]?.callback?.[button.id]) return button
    const id = 'bt_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8)
    const { _lainCallbackTTL, ...wireButton } = button
    const converted = {
      ...wireButton,
      id,
      action: { ...button.action, enter: false, reply: false }
    }
    this._trackCallback(e, id, converted.action.data, converted.action.permission, _lainCallbackTTL)
    return converted
  }

  /** 构建按钮行（支持二维数组） */
  buildButtons (e, rows) {
    const result = []
    for (const row of rows) {
      const buttons = []
      let idx = 0
      for (const btn of (Array.isArray(row) ? row : [row])) {
        const built = this.buildButton(e, btn, idx % 2)
        if (built) buttons.push(built)
        idx++
        if (buttons.length >= 5) break
      }
      if (buttons.length) result.push({ buttons })
      if (result.length >= 5) break
    }
    return result
  }

  /** 追踪回调按钮 */
  _trackCallback (e, btnId, message, permission, lifetime = 300000) {
    if (!Bot[this.id].callback) Bot[this.id].callback = {}
    Bot[this.id].callback[btnId] = {
      id: e.message_id,
      user_id: e.user_id,
      group_id: e.group_id ? String(e.group_id).replace(this.id + '-', '') : undefined,
      message,
      permission: permission ? { ...permission } : undefined,
      recv_msg_setting: e.qqbot_recv_msg_setting,
      message_id: e._ret_id || [],
    }
    const timeout = setTimeout(() => {
      if (Bot[this.id]?.callback) delete Bot[this.id].callback[btnId]
    }, Math.max(300000, Math.min(Number(lifetime) || 300000, 3600000)))
    timeout.unref?.()
  }

  // ========== Markdown 内容构建 ==========

  /**
   * 将消息数组转为新版 Markdown content 字符串
   * 支持: text, at, image
   */
  buildMarkdownContent (e, msg) {
    const parts = []
    for (const i of (Array.isArray(msg) ? msg : [msg])) {
      if (typeof i !== 'object') {
        parts.push(String(i))
        continue
      }
      switch (i.type) {
        case 'text':
          parts.push(i.text)
          break
        case 'at':
          if (!e?.group_id) break
          if (isAtAll(i)) {
            parts.push('<qqbot-at-everyone />')
          } else {
            const uid = this.stripQQBotId(atTarget(i))
            parts.push('<qqbot-at-user id="' + uid + '" />')
          }
          break
        case 'image': {
          const url = i.file || i.url || ''
          const w = i.width || 0
          const h = i.height || 0
          parts.push('![img #' + w + 'px #' + h + 'px](' + url + ')')
          break
        }
        default:
          break
      }
    }
    return parts.join('')
  }

}

common.info('Lain-plugin', 'QQ群Bot适配器加载完成')
