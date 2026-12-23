import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { Bot as QQBot } from 'qq-group-bot'
import EventIndex from 'qq-group-bot/lib/event/index.js'
import Constans from 'qq-group-bot/lib/constans.js'
import { registerGroupEvents } from '../adapter/QQBot/GroupUpdates.js'
import * as official from '../adapter/QQBot/Official.js'
import * as mentions from '../adapter/QQBot/Mentions.js'
import QQBotIdMap from '../model/qqbot-id-map.js'
import GroupMembers from '../adapter/QQBot/GroupMembers.js'
import QQBotProfiles, { profileFields } from '../adapter/QQBot/Profiles.js'

// Exercise the installed SDK and adapter without starting a socket or loading the host's config.
const read = file => fs.readFileSync(new URL('../adapter/QQBot/' + file, import.meta.url), 'utf8')
const compile = (src, deps) => new Function(...Object.keys(deps), src)(...Object.values(deps))
const sdkSrc = read('QQSDK.js')
const SDK = compile('return ' + sdkSrc.slice(sdkSrc.indexOf('class QQSDK ')), {
  QQBot, EventIndex, Constans, registerGroupEvents, ...official, ...mentions
})
SDK.patchSDKEvents()
const sdk = Object.create(QQBot.prototype)
sdk.config = { appid: '123', removeAt: false }
const log = sdk.logger = { debug () {}, info () {}, warn () {}, error () {} }
const db = new Map()
const redis = { set: (k, v) => db.set(k, v), get: k => db.get(k) }
const Bot = globalThis.Bot = { 123: { uin: '123', config: { other: {} }, gl: new Map(), fl: new Map(), gml: new Map() } }
globalThis.lain = log
QQBotIdMap.loaded = true
QQBotIdMap.saveSoon = () => {}
const src = read('index.js')
const Adapter = compile(src.slice(src.indexOf('const MESSAGE_CACHE_TTL')).replace('export default class', 'return class'), {
  ...official, ...mentions, QQBotIdMap, GroupMembers, QQBotProfiles, profileFields, redis, Bot,
  common: log, lain: log, logger: log, Cfg: { Other: {} }, installQQBotAPIPolicy () {}
})
const adapter = new Adapter(sdk, true)
adapter.msg_count = async () => {}
adapter.getGroupBotState = async () => null
function dispatch (type, d) {
  let out
  sdk.once(EventIndex.QQEvent[type], value => { out = value })
  sdk.dispatchEvent(type, { id: 'outer', d })
  assert.equal(out.event_id, 'outer')
  return out
}

test('group identity, profile and raw SDK payload stay separate from C2C', async () => {
  assert.equal(Constans.Intends.GROUP_MESSAGE_CREATE, 1 << 25)
  const author = { id: 'member', member_openid: 'member', username: 'Alice', member_role: 'admin',
    avatar: 'https://example.org/avatar', member_nickname: 'card' }
  const group = dispatch('GROUP_MESSAGE_CREATE', { id: 'm1', author, group_openid: 'room',
    content: 'hello', timestamp: '2026-07-20T21:53:54+08:00' })
  const e = await adapter.message(group, true)
  assert.equal(e.user_id, '123-member')
  assert.equal(e.group_id, '123-room')
  assert.equal(e.sender.user_openid, '')
  assert.equal(e.sender.card, 'card')
  assert.equal(e.member.is_admin, true)
  assert.equal(e.getAvatarUrl(), author.avatar)
  assert.equal(e.qqbot_payload.author.id, 'member')
  assert.equal(group.author.id, 'member')
  assert.equal(Bot[123].fl.size, 0)
  assert.equal((await adapter.getCachedMessage('group', 'room', 'm1')).sender.card, 'card')
  const priv = dispatch('C2C_MESSAGE_CREATE', { id: 'm2', author: { id: 'u', user_openid: 'u' },
    content: 'hi', timestamp: '2026-07-20T21:53:54+08:00' })
  const dm = await adapter.message(priv, false)
  assert.equal(dm.user_id, '123-u')
  assert(Bot[123].fl.has('123-u'))
  assert.equal(dm.group_id, undefined)
})

test('quotes with no element index stay out of commands, including base64 padding', async () => {
  const data = dispatch('GROUP_MESSAGE_CREATE', {
    id: 'm3', group_openid: 'room', author: { id: 'a', member_openid: 'a' },
    content: ' hi ', message_type: 103, timestamp: '2026-07-20T21:53:54+08:00',
    message_scene: { ext: ['ref_msg_idx=tmp==', 'msg_idx=here=='] }, msg_elements: [{ content: '#other' }]
  })
  const e = await adapter.message(data, true)
  assert.equal(e.source.raw_message, '#other')
  assert.equal(e.source.qqbot_ref_msg_idx, 'tmp==')
  assert.equal(e.msg, 'hi')
  assert.equal((await adapter.getCachedMessage('group', 'room', 'here==')).message_id, 'm3')
})

test('SDK keeps original friend, guild and interaction fields, acknowledges inner ID once', async () => {
  const friend = dispatch('FRIEND_ADD', { openid: 'u', scene: 's', timestamp: 1784276810, author: { union_openid: 'union' } })
  assert.equal(friend.time, 1784276810)
  assert.equal(friend.union_openid, 'union')
  assert.equal(friend.scene, 's')
  const guild = dispatch('CHANNEL_UPDATE', { id: 'channel', guild_id: 'guild', name: 'name' })
  assert.equal(guild.qqbot_payload.name, 'name')
  const interaction = dispatch('INTERACTION_CREATE', {
    id: 'inner', type: 11, scene: 'group', group_member_openid: 'member', group_openid: 'room',
    data: { type: 11, resolved: { button_data: 'do' } }
  })
  sdk.replyAction = (...args) => args
  assert.deepEqual(await interaction.reply(), ['inner', 0])
  assert.equal(await interaction.reply(), false)
  assert.equal(interaction.operator_id, 'member')
  assert.equal(await dispatch('INTERACTION_CREATE', { type: 13, scene: 'c2c' }).reply(), false)
})

test('binding comparison rejects wrong app, room, sender, ambiguous matches and unmatched mentions', () => {
  const map = QQBotIdMap
  const a = { source: 'qqbot', time: 100, raw: 'x', qqSelfId: 11111, groupQQ: 22222, userQQ: 33333 }
  const b = { source: 'qq', selfId: '11111', time: 101, raw: 'x', groupQQ: 22222, userQQ: 33333 }
  assert(map.isSameMessage(a, b))
  for (const diff of [{ selfId: '99999' }, { groupQQ: 99999 }, { userQQ: 99999 }, { raw: 'y' }, { time: 0 }]) {
    assert(!map.isStoredMappedPair(a, { ...b, ...diff }))
  }
  assert.equal(map.findMatchedRecord({ ...a, userQQ: null }, [b, { ...b, userQQ: 55555, userOpenid: '55555' }]), null)
  assert.deepEqual(map.bindMentionMappings({ ats: [{ id: 'a' }] }, { ats: [{ id: '12345' }, { id: '23456' }] }), {})
})

test('request flags are scoped, consumed once, and never actionable for automatic approvals', async () => {
  let args
  const pending = new official.JoinRequests({ approveGroupJoinRequest (...a) { args = a } })
  const request = { join_request_id: 'flag', member_openid: 'member' }
  pending.remember('room', { ...request, auto_approved: true })
  await assert.rejects(pending.approve('flag'))
  pending.remember('room', request)
  assert(await pending.approve('flag', false, 'why', true))
  assert.deepEqual(args, ['room', 'member', false, { join_request_id: 'flag', reject_reason: 'why', add_to_member_blacklist: true }])
  await assert.rejects(pending.approve('flag'))
})

test('receipts preserve reference index, management unwraps URL and forwards menu and panel versions', async () => {
  for (const timestamp of [1784276810, 1784276810000, new Date(1784276810000).toISOString()]) {
    const r = adapter.returnResult({ id: 'm', timestamp, ext_info: { ref_idx: 'idx' } })
    assert.equal(r.time, 1784276810)
    assert.equal(r.ext_info.ref_idx, 'idx')
  }
  const api = official.management({ request: {
    post: async () => ({ data: { data: { url: 'link' } } }),
    put: async (path, body) => ({ data: { path, body, version: 2 } })
  } })
  assert.equal(await api.generateUrlLink('x'), 'link')
  assert.deepEqual((await api.setMenu({ items: [] })).body, { menu: { items: [] } })
  assert.equal((await api.updatePanel('a/b', {})).path, '/v2/panels/a%2Fb')
  assert.throws(() => api.deletePanel('..'))
})

test('attachment MIME and protocol-relative URLs survive the SDK parser', async () => {
  const e = await adapter.message(dispatch('C2C_MESSAGE_CREATE', {
    id: 'media', author: { id: 'u', user_openid: 'u' }, timestamp: '2026-07-20T21:53:54+08:00', content: '',
    attachments: [
      { content_type: 'text/plain', filename: 'note.txt', url: '//example.org/file' },
      { content_type: 'audio/silk', voice_wav_url: '//example.org/voice', asr_refer_text: 'speech' },
      { content_type: 'image/png', url: '//example.org/image' }
    ]
  }), false)
  const media = e.message.filter(x => x.type !== 'text')
  assert.deepEqual(media.map(x => x.type), ['file', 'record', 'image'])
  assert.equal(media[1].asr, 'speech')
  assert.equal(media[2].url, 'https://example.org/image')
})

test('a stale member list cannot resurrect a removed member', async () => {
  let complete
  const started = new Promise(resolve => {
    sdk.request = { get: () => new Promise(done => { complete = done; resolve() }) }
  })
  const members = adapter.membersAPI
  const result = members.list('room', true)
  await started
  members.forget('room', 'member')
  complete({ data: { members: [{ member_openid: 'member' }] } })
  await assert.rejects(result, /已变更/)
  assert(!members.cache.has('room'))
  assert(!members.observed.has('room:member'))
})
