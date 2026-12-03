import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import QQBotIdMap from '../model/qqbot-id-map.js'
import QQBotCards, { isCardMessage } from '../adapter/QQBot/Card.js'
import { normalizeRecallError } from '../adapter/QQBot/Recall.js'
import {
  GROUP_REPLY_WINDOW_SECONDS, getGroupReplySource, getGroupPrivateReplyTarget, normalizeGroupPrivateReplyError
} from '../adapter/QQBot/ReplyPolicy.js'
import { recallMessage } from '../lib/common/recall.js'

const source = fs.readFileSync(new URL('../adapter/QQBot/index.js', import.meta.url), 'utf8')
const methods = [
  'async replyGroupPrivate (event, data) {', 'async sendFriendMsgWithImages(userId, data, source = {}) {',
  'async sendQQBotPiece (targetType, targetId, message, source = {}) {',
  'async sendCard (targetType, targetId, input, source = {}) {',
  'async sendRichFile (targetType, targetId, file, name, source = {}, fileType = 4) {',
  'async recallGroupMsg (group_id, message_id) {', 'async recallPrivateMsg (user_id, message_id) {',
  'checkRecallResponse (response) {', 'async isDuplicateMessage (data, type) {', 'stripC2CAtTags (content) {'
].map(start => {
  const offset = source.indexOf(`  ${start}`)
  const end = source.indexOf('\n  }', offset)
  assert(offset >= 0 && end > offset, start)
  return source.slice(offset, end) + '\n  }'
}).join('\n')
let sequence = 0
const common = { array: value => Array.isArray(value) ? value : [value] }
const Harness = new Function('GROUP_REPLY_WINDOW_SECONDS', 'getGroupReplySource', 'getGroupPrivateReplyTarget',
  'normalizeGroupPrivateReplyError', 'normalizeRecallError', 'common', 'isCardMessage', 'nextQQBotMessageSeq',
  `return class { ${methods} }`)(GROUP_REPLY_WINDOW_SECONDS, getGroupReplySource, getGroupPrivateReplyTarget,
  normalizeGroupPrivateReplyError, normalizeRecallError, common, isCardMessage, () => ++sequence)

const appid = '123456789'
function fixture () {
  QQBotIdMap.loaded = true
  QQBotIdMap.saveSoon = () => {}
  QQBotIdMap.data = { users: { [appid]: {
    [`${appid}-MEMBER`]: { qq: 10001, user_openid: `${appid}-MEMBER`, groups: { [`${appid}-GROUP`]: {} } },
    [`${appid}-C2C`]: { qq: 10001, user_openid: `${appid}-C2C`, c2c: true, groups: {} }
  } }, groups: {}, bots: {}, features: {}, enabled_groups: {} }
  globalThis.Bot = { [appid]: {} }
  globalThis.logger = { debug () {} }
  globalThis.lain = { debug () {} }
  const e = {
    self_id: 30001, qqbot_self_id: appid, qqbot_message_id: 'GROUP_MESSAGE', message_id: 'ICQQ_REWRITTEN',
    qqbot_event_type: 'GROUP_AT_MESSAGE_CREATE', group_id: 20001, user_id: 10001,
    source: { message_id: 'QUOTED_OTHER_MESSAGE' },
    data: { id: 'GROUP_MESSAGE', group_openid: 'GROUP', author: { member_openid: 'MEMBER' }, timestamp: new Date().toISOString() }
  }
  const adapter = new Harness()
  adapter.id = appid
  adapter.resolveOpenid = async id => QQBotIdMap.stripSelfId(id, appid)
  adapter.returnResult = result => ({ ...result, message_id: result.id })
  return { e, adapter }
}

test('group source keeps the official message and sender after ICQQ identity rewriting', () => {
  const { e } = fixture()
  const source = getGroupReplySource(appid, e)
  assert.equal(source.messageId, 'GROUP_MESSAGE')
  assert.equal(source.memberOpenid, 'MEMBER')
  assert.equal(source.groupOpenid, 'GROUP')
  assert.equal(getGroupPrivateReplyTarget(appid, source), 'C2C')
  assert(Object.isFrozen(source))
})

test('new group-private route can use a sender without inventing a C2C binding', () => {
  const { e } = fixture()
  delete QQBotIdMap.data.users[appid][`${appid}-C2C`]
  const before = JSON.stringify(QQBotIdMap.data)
  assert.equal(getGroupPrivateReplyTarget(appid, getGroupReplySource(appid, e)), 'MEMBER')
  assert.equal(JSON.stringify(QQBotIdMap.data), before)
})

test('the 60-minute window accepts late valid replies and rejects an expired anchor', () => {
  const { e } = fixture()
  const now = Date.now()
  e.data.timestamp = (now - 59 * 60000) / 1000
  assert.equal(getGroupPrivateReplyTarget(appid, getGroupReplySource(appid, e), now), 'C2C')
  e.data.timestamp = now - 60 * 60000
  assert.throws(() => getGroupPrivateReplyTarget(appid, getGroupReplySource(appid, e), now), /60 分钟/)
})

test('callback events and messages from another bot cannot become group reply anchors', async () => {
  const { e, adapter } = fixture()
  adapter.sendFriendMsg = () => { throw new Error('must not send') }
  await assert.rejects(adapter.replyGroupPrivate({ ...e, qqbot_event_type: 'INTERACTION_CREATE' }, 'test'), /真实群消息/)
  await assert.rejects(adapter.replyGroupPrivate({ ...e, qqbot_self_id: 'OTHER_APP' }, 'test'), /其他机器人/)
})

test('private replies share the group message ID and do not impose a guessed five-reply limit', async () => {
  const { e, adapter } = fixture()
  const sent = []
  adapter.sendFriendMsg = async (...args) => { sent.push(args); return { id: 'sent' } }
  for (let i = 0; i < 6; i++) await adapter.replyGroupPrivate(e, 'test')
  assert.equal(sent.length, 6)
  for (const [user, , source] of sent) {
    assert.equal(user, 'C2C')
    assert.deepEqual(source, { messageId: 'GROUP_MESSAGE' })
  }
})

test('card and rich-media pieces retain the group anchor on the C2C endpoint', async () => {
  const { e, adapter } = fixture()
  const requests = []
  const card = { type: 'tuwen', content: { title: '标题', description: '简介', url: 'https://example.com/page', pic_url: 'https://example.com/pic.jpg' } }
  adapter.cardsAPI = new QQBotCards(adapter)
  adapter.sdk = { request: { post: async (url, body) => { requests.push({ url, body }); return { data: { id: `sent-${requests.length}` } } } } }
  adapter.recordSuccessfulSend = async () => {}
  adapter.cacheSentMessage = async () => {}
  adapter.getQQBot = async () => ({ Pieces: [[{ type: 'card', card }], [{ type: 'image', file: 'animation.gif', animated: true }], [{ type: 'file', file: 'report.pdf' }]] })
  adapter.uploadRichFile = async (_, target, file, name, type) => { assert.equal(target, 'C2C'); return { file_info: 'uploaded', file_type: type } }
  adapter.sendFriendMsg = adapter.sendFriendMsgWithImages.bind(adapter)
  await adapter.replyGroupPrivate(e, 'content supplied by conversion fixture')
  assert.equal(requests.length, 3)
  assert.deepEqual(requests.map(item => item.body.msg_type), [8, 7, 7])
  for (const { url, body } of requests) {
    assert.equal(url, '/v2/users/C2C/messages')
    assert.equal(body.msg_id, 'GROUP_MESSAGE')
    assert.equal(body.event_id, undefined)
    assert.equal(body.message_reference, undefined)
  }
})

test('no-friend and shared-quota errors are explicit and do not fall back to active sends', async () => {
  const { e, adapter } = fixture()
  for (const code of [40054004, 40184001, 40034128]) {
    let attempts = 0
    adapter.sendFriendMsg = async () => { attempts++; throw Object.assign(new Error('platform rejected'), { code }) }
    await assert.rejects(adapter.replyGroupPrivate(e, 'test'), error => error.code === code && error.qqbot_group_private_reply === true)
    assert.equal(attempts, 1)
  }
  const networkError = new Error('timeout')
  assert.equal(normalizeGroupPrivateReplyError(networkError), networkError)
})

test('group recall distinguishes another member from this bot through the ICQQ-compatible helper', async () => {
  const { adapter } = fixture()
  for (const [code, status, message] of [[40064009, 'recalled_by_other', /其他成员/], [40064010, 'recalled_by_self', /当前机器人/]]) {
    adapter.sdk = { request: { delete: async () => { throw Object.assign(new Error('SDK error'), { response: { data: { err_code: code } } }) } } }
    const e = { isGroup: true, group: { recallMsg: id => adapter.recallGroupMsg('GROUP', id) } }
    await assert.rejects(recallMessage(e, { message_id: 'MESSAGE' }), error => error.code === code && error.qqbot_recall_status === status && message.test(error.message))
  }
})

test('recall preserves business errors from HTTP 200 and network failures, with true only on success', async () => {
  const { adapter } = fixture()
  adapter.sdk = { request: { delete: async () => ({ status: 200, data: { code: 40064004 } }) } }
  await assert.rejects(adapter.recallPrivateMsg('C2C', 'MESSAGE'), error => error.code === 40064004 && error.qqbot_recall_status === 'expired')
  const network = new Error('timeout')
  adapter.sdk.request.delete = async () => { throw network }
  await assert.rejects(adapter.recallGroupMsg('GROUP', 'MESSAGE'), error => error === network)
  adapter.sdk.request.delete = async () => ({ status: 200 })
  assert.equal(await adapter.recallGroupMsg('GROUP', 'MESSAGE'), true)
})

test('redelivery later than ten minutes remains deduplicated throughout the new reply window', async () => {
  const { adapter } = fixture()
  const realNow = Date.now
  let now = realNow()
  let writes = 0
  Date.now = () => now
  globalThis.redis = { set: async (_, value, options) => { writes++; assert.equal(options.EX, 3600); return 'OK' } }
  try {
    assert.equal(await adapter.isDuplicateMessage({ id: 'MESSAGE' }, 'group'), false)
    now += 11 * 60000
    assert.equal(await adapter.isDuplicateMessage({ id: 'MESSAGE' }, 'group'), true)
    assert.equal(writes, 1)
    now += 50 * 60000
    assert.equal(await adapter.isDuplicateMessage({ id: 'MESSAGE' }, 'group'), false)
  } finally { Date.now = realNow }
})
