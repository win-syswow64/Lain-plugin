import { management } from '../adapter/QQBot/Official.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { installClient, isAdapter } from '../lib/icqq/client.js'
import { emitEvent } from '../lib/icqq/events.js'
import { route } from '../lib/icqq/router.js'
import * as onebot from '../lib/icqq/onebot.js'
import Button from '../adapter/QQBot/Button.js'

const read = path => fs.readFileSync(new URL('../adapter/' + path + '.js', import.meta.url), 'utf8')
const empty = () => ({ gl: new Map(), fl: new Map(), gml: new Map() })
const api = {
  get_msg: (id, message_id) => ({ message_id }),
  set_group_ban: (...args) => args,
  get_group_member_list: () => [{ user_id: 7, nickname: 'new' }]
}

// Exercise production registration literals and selectors without connecting any SDK.
function register (file) {
  const source = read(file)
  const id = '123'
  const bot = { ...empty(), lain: { adapter: new Proxy({}, { get: () => ({}) }) } }
  const vars = {
    Bot: bot, info: {}, management, api, ...onebot, installClient, emitEvent, id, uin: id, avatar: '', username: '', data: {},
    Cfg: { Stdin: {}, Adapter: { ComWeChat: {} } }, botInfo: {}, common: { makeForwardMsg: x => x },
    sendMsg: x => x, getUserInfo: () => ({}), QQBotIdMap: { normalizeQQ: x => x }
  }
  const methods = [...source.matchAll(/^( +)(?:async )?pick(?:Group|Friend|Member) *\([^\n]+\{\n.*?^\1\}/gms)]
  const literal = source.match(/^( +)Bot\[(?:this.id|uin)\] = \{.*?^\1\};?\n +installClient\(Bot\[.*?\]\)/ms)
  assert(literal, file)
  const Harness = new Function(...Object.keys(vars), 'return class { init () {\n' + literal[0] + '\n}\n' +
    methods.map(m => m[0]).join('\n') + '\n}')(...Object.values(vars))
  const adapter = Object.assign(new Harness(), {
    id, QQVersion: 'QQ 9', version: 'Shamrock/1', adapter: file, bot: { me: {}, users: { cache: new Map() }, channels: { cache: new Map() } },
    profilesAPI: { groupInfo: () => ({ group_name: 'test' }), userInfo: uid => ({ user_id: uid, nickname: 'x' }) },
    membersAPI: { peek: () => null }, formatQQBotId: x => x,
    sendGroupMsg: (id, msg) => msg, sendFriendMsg: (id, msg) => msg, reply: (id, msg) => msg,
    sendMsg: (ctx, msg) => msg, member: (gid, uid) => ({ info: {}, group_id: gid, user_id: uid })
  })
  adapter.init()
  return bot[id]
}

for (const file of ['LLOneBot/index', 'LagrangeCore/index', 'shamrock/index', 'OneBotV11/index',
  'Kook/index', 'Discord/index', 'QQBot/index', 'QQBot/QQGuild', 'WeChat/index', 'WeChat-Web/index', 'stdin/stdin']) {
  test(file + ' exposes synchronous icqq selectors', async () => {
    const bot = register(file)
    assert(isAdapter(bot))
    assert.equal(installClient(bot), bot)
    assert.equal(bot.getGroupList(), bot.gl)
    assert.equal(bot.getFriendList(), bot.fl)
    const friend = bot.pickUser('7')
    assert.equal(typeof friend.sendMsg, 'function')
    assert.equal(friend.client, bot)
    if (file === 'stdin/stdin') {
      assert.equal(await bot.sendPrivateMsg('7', 'ok'), 'ok')
      assert.throws(() => bot.pickGroup('9'), { code: 'ERR_LAIN_UNSUPPORTED' })
      return
    }
    const group = bot.pickGroup('9')
    assert.equal(typeof group.sendMsg, 'function')
    assert.equal(typeof group.pickMember('7').renew, 'function')
    assert.equal(typeof bot.pickMember('9', '7').mute, 'function')
    assert.equal(await bot.sendGroupMsg('9', 'ok'), 'ok')
    if (bot.api) {
      assert.deepEqual(await bot.setGroupBan(9, 7, 30), ['123', 9, 7, 30])
      assert.deepEqual(await bot.getMsg('abc'), { message_id: 'abc' })
    }
  })
}

test('Milky connects with scalar uin, sends and receives through Miao event bus', async () => {
  const source = read('Milky/index')
  const events = []
  const Bot = { uin: 88888, adapter: [], emit: (name, e) => events.push([name, e]) }
  const code = source.slice(source.indexOf('function withQuote'), source.lastIndexOf('function logMilky')).replace('export default class', 'return class')
  const dispatch = (name, e) => emitEvent(name, e, Bot)
  const handlers = { handleQQGroupMessage: () => false, handleQQPrivateMessage: () => false }
  const Adapter = new Function('Bot', 'installClient', 'emitEvent', 'QQBotIdMap', 'logMilky', code)(
    Bot, installClient, dispatch, handlers, (level, msg) => { if (level === 'error') assert.fail(msg) })
  const adapter = new Adapter({})
  adapter.syncImplInfo = () => {}
  adapter.callApi = async (url, token, action) => ({
    retcode: 0, data: action === 'get_login_info' ? { uin: 123 } : { message_seq: 21 }
  })
  await adapter.onConnect({}, 'offline')
  const bot = Bot[123]
  assert(isAdapter(bot))
  assert.equal(Bot.uin, 88888)
  await adapter.makeMessage({ bot, self_id: '123', peer_id: 9, sender_id: 7, message_scene: 'group',
    message_seq: 42, segments: [{ type: 'text', data: { text: 'hi' } }] })
  const e = events.find(([name]) => name === 'message')[1]
  assert.equal(e.raw_message, 'hi')
  assert.equal((await e.reply('test')).message_id, '21')
  await adapter.onConnect({}, 'offline')
  assert.equal(Bot[123], bot)
  assert.equal(bot.pickGroup(9).client, bot)
})

test('routing retains exact IDs, dispatches once per level and preserves button context', async () => {
  const gid = '9007199254740993'
  const bot = installClient({ ...empty(), uin: 'app', pickGroup: () => ({}), pickFriend: () => ({}) })
  const calls = []
  const host = { ...empty(), app: bot, adapter: ['app'], emit: name => calls.push(name) }
  const button = Button.create([[{ text: 'help', data: '#help' }]])
  const reply = x => x
  const e = { self_id: 'app', group_id: gid, user_id: '007', message: 'hello', sub_type: 'callback', reply, markdown: reply }
  await emitEvent('message', e, host)
  assert.deepEqual(calls, ['message.group.callback', 'message.group', 'message'])
  assert.equal(e.reply, reply)
  assert.equal(e.markdown(button), button)
  assert.equal(e.group.group_id, gid)
  assert.deepEqual(route(host, 'gl', gid), [bot, gid])
  assert.deepEqual(route(host, 'gl', '9007199254740992'), [])
  assert.throws(() => bot.pickFriend('missing', true))
  await assert.rejects(bot.setGroupBan(gid, 7, 1), { code: 'ERR_LAIN_UNSUPPORTED' })
})

test('OneBot member cache stays a Map across role changes and explicit refresh', async () => {
  const bot = register('OneBotV11/index')
  const members = new Map([[7, { nickname: 'old' }]])
  bot.gml.set(9, members)
  onebot.updateMember(bot, '9', '7', { role: 'admin' })
  assert.equal(bot.pickMember('9', '7').is_admin, true)
  assert.equal(members.get(7).info, undefined)
  assert.equal(await onebot.memberMap(bot, api, 9), members)
  globalThis.Bot = { gml: new Map([[9, members]]) }
  try {
    const fresh = await onebot.memberMap(bot, api, 9, true)
    assert.equal(fresh.get(7).nickname, 'new')
    assert.equal(Bot.gml.get(9), fresh)
  } finally { delete globalThis.Bot }
})

test('OneBot quotes preserve source ids and leave forward nodes and caller arrays untouched', async () => {
  const calls = []
  const send = (...args) => { calls.push(args); return { message_id: 123 } }
  const api = { send_group_msg: send, send_private_msg: send }
  const message = [{ type: 'text', data: { text: 'hi' } }]
  const content = { message, raw_message: 'hi' }
  const result = await onebot.sendOneBot(api, 1, 'group', 2, content, { seq: 0 })
  assert.equal(result.seq, 123)
  assert.ok(result.time > 1000000000)
  assert.deepEqual(calls[0][2][0], { type: 'reply', data: { id: '0' } })
  assert.equal(message.length, 1)
  await onebot.sendOneBot(api, 1, 'private', 3, { ...content, node: true }, { message_id: 5 })
  assert.equal(calls[1][2], message)
})

test('global Bot routes local peers and leaves native accounts callable', async () => {
  const local = register('WeChat-Web/index')
  local.gl.set('wx_@@room', { group_name: 'room' })
  const primary = { ...empty(), pickGroup: id => ({ id }) }
  globalThis.Bot = { ...empty(), uin: 1, 1: primary, 123: local, adapter: [1, 123], sendGroupMsg: () => 'native' }
  try {
    await import('../lib/bot.js')
    assert.equal(Bot.pickGroup('wx_@@room').client, local)
    assert.equal(await Bot.sendGroupMsg('wx_@@room', 'hello'), 'hello')
    assert.equal(Bot.pickGroup('15').id, 15)
    assert.equal(Bot.sendGroupMsg(15, 'hello'), 'native')
  } finally { delete globalThis.Bot }
})

test('channel selectors use the correct guild member map in strict mode', () => {
  for (const [name, prefix, channel] of [['Discord', 'dc_', { guildId: '2' }], ['Kook', 'ko_', { guild_id: '2' }]]) {
    const bot = register(name + '/index')
    bot.adapter = name
    bot.gl.set(prefix + '9', channel)
    bot.gml.set(prefix + '2', new Map([[prefix + '7', { nickname: 'alice' }]]))
    const group = bot.pickGroup(prefix + '9', true)
    const member = group.pickMember(prefix + '7', true)
    assert.equal(member.info.nickname, 'alice')
    assert.equal(member.user_id, prefix + '7')
    assert.equal(group.group_id, prefix + '9')
    assert.throws(() => group.pickMember(prefix + '8', true))
  }
})

test('OneBot renew fetches once and updates the existing cache', async () => {
  const bot = register('OneBotV11/index')
  const map = new Map([[7, { nickname: 'old' }]])
  bot.gml.set(9, map)
  globalThis.Bot = { 123: bot }
  let requests = 0
  api.get_group_member_info = async () => { requests++; return { nickname: 'new' } }
  try {
    assert.equal((await bot.getGroupMemberInfo(9, 7)).nickname, 'old')
    assert.equal((await bot.pickMember(9, 7).renew()).nickname, 'new')
    assert.equal((await bot.getGroupMemberInfo(9, 7)).nickname, 'new')
    assert.equal(requests, 1)
  } finally {
    delete globalThis.Bot
    delete api.get_group_member_info
  }
})

for (const file of ['OneBotV11', 'shamrock', 'LagrangeCore', 'LLOneBot']) {
  test(file + ' separates bot role from the sender and accepts numeric cache keys', () => {
    const bot = register(file + '/index')
    bot.gml.set(9, new Map([[123, { role: 'member' }]]))
    const group = bot.pickGroup('9')
    const sender = { role: 'owner', nickname: '昵称', card: '名片', avatar: 'https://example.com/user' }
    onebot.pickMember(bot, 9, 7, sender)
    const member = group.pickMember(7)
    assert.equal(member.is_admin, true)
    assert.equal(member.is_owner, true)
    assert.equal(member.getAvatarUrl(), sender.avatar)
    assert.equal(member.card, sender.card)
    assert.equal(group.is_admin, false)
    onebot.updateMember(bot, 9, '123', { role: 'admin' })
    assert.equal(group.is_admin, true)
    assert.equal(group.is_owner, false)
    onebot.updateMember(bot, 9, 123, { role: 'owner' })
    assert.equal(group.is_owner, true)
    onebot.updateMember(bot, 9, 7, { card: '' })
    assert.equal(bot.pickMember(9, 7).card, sender.nickname)
  })
}

test('OneBot renew updates displayed name, avatar and privileges on the same member', async () => {
  const bot = register('OneBotV11/index')
  bot.gml.set(9, new Map([[7, { nickname: 'old', card: 'old', role: 'owner' }]]))
  const member = bot.pickMember(9, 7)
  bot.getGroupMemberInfo = async () => ({ nickname: 'new', card: '', avatar: 'https://example.com/new', role: 'member' })
  await member.renew()
  assert.equal(member.card, 'new')
  assert.equal(member.info.card, '')
  assert.equal(member.getAvatarUrl(), member.info.avatar)
  assert.equal(member.is_admin, false)
  assert.equal(member.is_owner, false)
})
