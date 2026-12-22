import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { Sender } from 'qq-group-bot/lib/entries/sender.js'
import { Bot as QQBot } from 'qq-group-bot'
import EventIndex from 'qq-group-bot/lib/event/index.js'
import { groupEvents, registerGroupEvents, getAnnouncements } from '../adapter/QQBot/GroupUpdates.js'
import { suggestions } from '../adapter/QQBot/Suggestions.js'
import { profileFields } from '../adapter/QQBot/Profiles.js'
import C2CStream from '../adapter/QQBot/C2CStream.js'
import { installQQBotAPIPolicy } from '../adapter/QQBot/APIPolicy.js'
import { normalizeAllMentions } from '../adapter/QQBot/Mentions.js'

const source = fs.readFileSync(new URL('../adapter/QQBot/index.js', import.meta.url), 'utf8')
const methods = ['async sendQQBotContentRequest (', 'async handleNotice (', 'async getGroupBotState ('].map(name => {
  const start = source.indexOf('  ' + name)
  assert(start > 0)
  return source.slice(start, source.indexOf('\n  }', start) + 4)
}).join('\n')
let notice
const Harness = new Function('Sender', 'normalizeAllMentions', 'QQBotIdMap', 'lain', 'Bot',
  'return class { ' + methods + ' }')(Sender, normalizeAllMentions, { applyQQBotGroupNoticeMapping () {} },
  { info () {} }, { emit (name, e) { if (name === 'notice') notice = e } })

test('SDK dispatch preserves the outer event ID and each group status payload', async () => {
  registerGroupEvents(EventIndex)
  const sdk = Object.create(QQBot.prototype)
  sdk.logger = { debug () {} }
  const calls = []
  const adapter = Object.assign(new Harness(), {
    id: 'bot', profilesAPI: { observeGroup () {} }, groupBotStateCache: new Map(),
    membersAPI: { forget () {} }, formatQQBotId: x => x, stripQQBotId: x => x,
    pickGroup: () => ({ sendMsg: () => 'active' }),
    sendGroupMsg: (...args) => calls.push(args)
  })
  for (const [type, name] of Object.entries(groupEvents)) {
    adapter.groupBotStateCache.set('g', { expires: Infinity })
    let payload
    sdk.once(name, value => { payload = value })
    sdk.dispatchEvent(type, { id: 'outer', d: { group_openid: 'g', timestamp: 123,
      member_role: 'admin', recv_msg_setting: 'only_mention', op_member_openid: 'op',
      changes: [{ permission: 'remove_member', enabled: false }] } })
    assert.equal(payload.event_id, 'outer')
    assert.equal(payload.time, 123)
    assert.equal(payload.qqbot_event_type, type)
    if (type === 'GROUP_MEMBER_ROLE_CHANGE') assert.equal(payload.set, true)
    assert.equal(payload.changes[0].enabled, false)
    notice = undefined
    await adapter.handleNotice(name, payload)
    if (type === 'GROUP_MEMBER_ROLE_CHANGE') {
      assert.equal(adapter.groupBotStateCache.get('g').partial, true)
      assert.equal(adapter.groupBotStateCache.get('g').value.member_role, 'admin')
    } else assert.equal(adapter.groupBotStateCache.size, 0)
    await notice.reply('ok')
  }
  assert.deepEqual(calls, [['g', 'ok', { eventId: 'outer', recvMsgSetting: 'only_mention' }]])
})

test('stale bot_state response cannot overwrite a newer permission snapshot', async () => {
  let resolve
  const adapter = Object.assign(new Harness(), {
    groupBotStateCache: new Map(), resolveOpenid: async () => 'g',
    sdk: { request: { get: () => new Promise(done => { resolve = done }) } }
  })
  const response = adapter.getGroupBotState('g')
  await Promise.resolve()
  const latest = { value: { member_role: 'member' } }
  adapter.groupBotStateCache.set('g', latest)
  resolve({ data: { member_role: 'admin', allow_proactive_msg: true, recv_msg_setting: 'all' } })
  await response
  assert.equal(adapter.groupBotStateCache.get('g'), latest)
})

test('announcements preserve instructions, cursor and owner identity', async () => {
  const adapter = { resolveOpenid: async () => 'a/b', sdk: { request: { get: async (url, config) => {
    assert.equal(url, '/v2/groups/a%2Fb/announces')
    assert.deepEqual(config.params, { cursor: '', limit: 10 })
    return { data: { announces: [{ type: 'instruction' }], next_cursor: 'opaque' } }
  } } } }
  const page = await getAnnouncements(adapter, 42)
  assert.equal(page.announces[0].type, 'instruction')
  assert.equal(page.next_cursor, 'opaque')
  await assert.rejects(getAnnouncements(adapter, 42, { limit: 51 }), RangeError)
  const data = { owner_openid: 'owner', owner_union_openid: 'union' }
  assert.deepEqual(profileFields(data, true), data)
})

test('C2C SDK serialization preserves text, Markdown, keyboard and reply anchor', async () => {
  const adapter = new Harness()
  adapter.sdk = { config: { appid: 'app' }, sendPrivateMessage () {}, request: { post: async (url, data) => {
    assert.equal(url, '/v2/users/a%2Fb/messages')
    return { data }
  } } }
  const prompts = suggestions([' 继续 ', { text: '取消' }])
  for (const content of [[{ type: 'text', text: 'hi' }], [{ type: 'markdown', content: 'hi' }, { type: 'keyboard', id: 'kb' }]]) {
    const payload = await adapter.sendQQBotContentRequest('user', 'a/b', content, { suggest_prompt: prompts, messageId: 'm' })
    assert.equal(payload.msg_id, 'm')
    assert.equal(payload.suggest_prompt[0].text, '继续')
    assert.equal(payload.markdown?.content || payload.content, 'hi')
    if (content.length > 1) assert.equal(payload.keyboard.id, 'kb')
  }
  for (const value of [[], [' '], ['x'.repeat(21)], ['1', '2', '3', '4'], [1]]) assert.throws(() => suggestions(value))
  assert.equal(suggestions(['🌙'.repeat(20)]).length, 1)
})

test('stream sends the final body before state 20, normal completion stays at 10', async () => {
  const sent = []
  const send = async payload => { sent.push(payload); return { id: 'stream' } }
  const stream = new C2CStream({ msgId: 'm', send })
  await stream.update('start')
  await stream.complete('start end', ['next'])
  assert.deepEqual(sent.map(p => p.input_state), [1, 1, 20])
  assert.deepEqual(sent.map(p => p.index), [0, 1, 2])
  assert.equal(sent[2].content_raw, '')
  assert.equal(sent[2].stream_msg_id, 'stream')
  assert.deepEqual(sent[2].suggest_prompt, [{ text: 'next' }])
  assert.equal(sent[0].suggest_prompt, undefined)
  assert.equal(sent[0].event_id, undefined)
  await new C2CStream({ msgId: 'm', send }).complete('done')
  assert.equal(sent.at(-1).input_state, 10)
})

test('only documented retry codes repeat; message deduplication keys stay fixed', async () => {
  const waits = []
  let refreshed = 0
  const codes = [40011027, 50000000, 59999999, 0, 40011003, 50000000]
  const body = { msg_id: 'm', msg_seq: 123 }
  const sdk = { request: { post: async (path, payload) => {
    if (codes.length > 1) assert.equal(payload, body)
    return { data: { err_code: codes.shift() } }
  } } }
  installQQBotAPIPolicy(sdk, async () => { refreshed++ }, async ms => waits.push(ms))
  await sdk.request.post('/v2/users/u/messages', body)
  assert.equal(refreshed, 1)
  assert.equal(waits.length, 2)
  await assert.rejects(sdk.request.post('/v2/users/u/messages', body), { qqbot_api_final: true })
  await assert.rejects(sdk.request.post('/v2/users/u/messages', { msg_seq: 123 }), { qqbot_api_final: true })
  assert.equal(codes.length, 0)
})
