import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter, once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { pathToFileURL } from 'node:url'
import { settings, effectiveModel, acceptsReverse } from '../lib/webui/settings.js'
import { catalog, buttonStore } from '../lib/webui/buttons.js'
import { chat, online } from '../lib/webui/chat.js'
import { startWebUI } from '../lib/webui/server.js'

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lain-webui-'))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  const dir = path.join(root, 'config/config')
  fs.cpSync(new URL('../config/defSet/', import.meta.url), dir, { recursive: true })
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}')
  const loader = {
    priority: [
      {
        class: class {
          name = '菜单'
          rule = [{ reg: /^#Menu$/i, fnc: 'show' }]
        }
      }
    ]
  }
  return { root, dir, loader }
}

test('account config preserves sibling credentials, masks output and supports first add', (t) => {
  const { dir } = setup(t)
  const s = settings(dir)
  const a = { id: '12345', type: 'QQBot', token: 'confidential', secret: 'private-key', model: 0 }
  s.account(a)
  s.account({ ...a, id: '23456' })
  assert.throws(() => s.account(a))
  assert.doesNotMatch(JSON.stringify(s.list()), /confidential|private-key/)
  s.account(a, true)
  assert.equal(s.list().accounts[0].id, '23456')
  for (const type of ['Kook', 'Discord', 'Milky']) {
    s.account({ type, name: 'demo', host: '127.0.0.1', port: 3001, token: 'sensitive' })
    assert.doesNotMatch(JSON.stringify(s.list()), /sensitive/)
    s.account({ type, id: '1' }, true)
  }
  assert.equal(s.list().accounts.length, 1)
  const reverse = { id: '987654', type: 'OneBotV11' }
  s.account(reverse, true)
  assert.equal(acceptsReverse('OneBotV11', 987654, dir), false)
  assert.equal(acceptsReverse('LLOneBot', 987654, dir), true)
  s.account(reverse)
  assert.equal(acceptsReverse('OneBotV11', 987654, dir), true)
  s.toggle({ name: 'QQBot', on: false })
  assert.equal(
    settings(dir)
      .list()
      .switches.find((x) => x.name === 'QQBot').on,
    false
  )
  assert.equal(effectiveModel(0, { QQBot: false }), 1)
  assert.equal(effectiveModel(2, { QQBot: false }), 3)
  assert.equal(effectiveModel(0, { QQGuild: false }), 2)
  assert.throws(() => s.toggle({ name: '../file', on: true }))
})

test('WebQQ uses chosen transport and isolates equal peer IDs, including QQBot aliases', async () => {
  const host = new EventEmitter()
  const sent = []
  for (const id of ['111', '222']) {
    host[id] = {
      adapter: id === '111' ? 'QQBot' : 'OneBotv11',
      gl: new Map([[99, { group_name: '群' }]]),
      fl: new Map(),
      pickGroup: (uid) => ({ sendMsg: (text) => sent.push([id, uid, text]) })
    }
  }
  host[222].__qqbotIdMapPickGroup = host[222].pickGroup
  host[222].pickGroup = host[111].pickGroup
  host[333] = { ...host[111], qqbot_bot: host[111] }
  assert.deepEqual(
    online(host).map((x) => x.id),
    ['111', '222']
  )
  const q = chat(host)
  const c = { id: '222', type: 'group', peer: '99' }
  q.receive({
    self_id: 222,
    qqbot_self_id: 111,
    openid_group_id: '111-group',
    group_id: 99,
    raw_message: 'only 111'
  })
  assert.equal(q.messages(c).length, 0)
  assert.equal(q.contacts({ id: '111' })[0].preview, 'only 111')
  await q.send({ ...c, text: 'hello' })
  assert.deepEqual(sent, [['222', 99, 'hello']])
  assert.equal(q.messages(c)[0].text, 'hello')
  await assert.rejects(q.send({ ...c, peer: '98', text: 'blocked' }))
})

test('saved extension runs in original loader, matches regex flags, preserves explicit keyboard and escapes exact commands', async (t) => {
  const { root, loader } = setup(t)
  const store = buttonStore(root, loader)
  const [rule] = catalog(loader)[0].rules
  const text = '"; throw new Error("test") //'
  const data = { name: '按钮', rows: [[{ text, input: '#test', style: 1, send: false }]], small: true }
  const id = store.save({ ...data, ruleId: rule.id, replaceKeyboard: true })
  store.save({ ...data, command: '#foo.*' })
  assert.throws(() =>
    store.save({ ...data, rows: [[{ text, link: 'javascript:alert(1)' }]], command: 'bad' })
  )
  const source = fs.readFileSync(new URL('../adapter/QQBot/plugins.js', import.meta.url), 'utf8')
  const code = source.slice(source.indexOf('class Button'), source.indexOf('const plugin = new Button'))
  const Loader = new Function('fs', 'path', 'pathToFileURL', 'pluginRoot', 'logger', 'return ' + code)(
    fs,
    path,
    pathToFileURL,
    root,
    { debug() {}, mark() {}, error: assert.fail }
  )
  class Offline extends Loader {
    initialize() {}
  }
  const original = new Offline()
  const file = path.join(root, 'plugins/webui/lain.support.js')
  await original.handleFileChange(file, 'add')
  const adapter = fs.readFileSync(new URL('../adapter/QQBot/index.js', import.meta.url), 'utf8')
  const start = adapter.indexOf('  async button(e,')
  const button = adapter.slice(start, adapter.indexOf('\n  }', start) + 4)
  const Harness = new Function(
    'Button',
    'getSmallSetting',
    'common',
    'return class {getButtonCommand(e){return e.msg} ' + button + '}'
  )(original.botModules, (x) => x.small, { error: assert.fail })
  const bot = new Harness()
  const e = { msg: '#menu', logFnc: '[菜单][show]' }
  const result = await bot.button(e, true)
  assert.equal(result[0].data[0][0].text, text)
  assert.equal(result[0].data[0][0].requiresInput, true)
  assert.equal(result[0].small, true)
  assert.equal(await bot.button({ ...e, logFnc: '[其他][show]' }), false)
  assert.equal(await bot.button({ msg: '#foo.*' }, true), false)
  assert.equal(await bot.button({ msg: '#foo123' }), false)
  assert.ok(await bot.button({ msg: '#foo.*' }))
  store.remove({ id })
  await original.handleFileChange(file, 'change')
  assert.equal(await bot.button(e), false)
  assert.equal(original.botModules.length, 1)
})

test('loopback WebUI authenticates requests, blocks foreign origins and never returns secrets', async (t) => {
  const { dir, root, loader } = setup(t)
  const host = new EventEmitter()
  const server = startWebUI(host, loader, { dir, root, port: 0 })
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  assert.equal(server.address().address, '127.0.0.1')
  const url = 'http://127.0.0.1:' + server.address().port
  const token = fs.readFileSync(path.join(dir, 'webui.key'), 'utf8')
  const request = (action, body = {}, headers = {}) =>
    fetch(url + '/api/' + action, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body)
    })
  assert.equal((await request('state', {}, { Authorization: 'wrong' })).status, 401)
  assert.equal((await request('state', {}, { Origin: 'http://other.invalid' })).status, 403)
  assert.equal((await request('constructor')).status, 404)
  assert.equal(
    (await request('add', { type: 'QQBot', id: '123456', token: 'hidden', secret: 'sensitive', model: 2 }))
      .status,
    200
  )
  const response = await (await request('state')).text()
  assert.match(response, /123456/)
  assert.doesNotMatch(response, /hidden|sensitive/)
  assert.equal((await fetch(url + '/webui.key')).status, 404)
  assert.equal(host.listenerCount('message'), 1)
})

test('first atomic save, edit and removal hot-load via the production support watcher', async (t) => {
  const { root, loader } = setup(t)
  const { default: chokidar } = await import('chokidar')
  const watchers = []
  const source = fs.readFileSync(new URL('../adapter/QQBot/plugins.js', import.meta.url), 'utf8')
  const code = source.slice(source.indexOf('class Button'), source.indexOf('const plugin = new Button'))
  const Loader = new Function(
    'fs',
    'path',
    'pathToFileURL',
    'pluginRoot',
    'logger',
    'chokidar',
    'ensureButtonRepository',
    'return ' + code
  )(
    fs,
    path,
    pathToFileURL,
    root,
    { debug() {}, mark() {}, error: assert.fail },
    {
      watch(...args) {
        const watcher = chokidar.watch(...args)
        watchers.push(watcher)
        return watcher
      }
    },
    () => {}
  )
  const live = new Loader()
  try {
    await once(watchers[0], 'ready')
    const waitFor = async (fn) => {
      for (let i = 0; i < 100; i++) {
        if (fn(live.botModules[0]?.plugin.rule)) return
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      assert.fail('button plugin reload timed out')
    }
    const store = buttonStore(root, loader)
    const data = { name: 'help', command: '#help', rows: [[{ text: 'ok', input: '#help' }]] }
    const id = store.save(data)
    await waitFor((r) => r?.[0]?.reg.test('#help'))
    store.save({ ...data, id, command: '#new' })
    await waitFor((r) => r?.[0]?.reg.test('#new'))
    store.remove({ id })
    await waitFor((r) => r?.length === 0)
    assert.equal(live.botModules.length, 1)
  } finally {
    for (const watcher of watchers) await watcher.close()
  }
})

test('existing numeric AppID keys can be removed without duplicating the account', (t) => {
  const { dir } = setup(t)
  const s = settings(dir)
  fs.writeFileSync(path.join(dir, 'token.yaml'), 'token:\n  12345: { appid: 12345, model: 2 }\n')
  const b = { type: 'QQBot', id: '12345', secret: 'test', model: 2 }
  assert.throws(() => s.account(b), /已存在/)
  s.account(b, true)
  assert.equal(s.list().accounts.length, 0)
})

test('WebQQ selects native contacts, real group metadata and trusted media only', async () => {
  const host = {
    12345: {
      adapter: 'QQBot',
      uin: 12345,
      gl: new Map([['12345-open', { group_name: '旧名' }]]),
      pickGroup: () => ({ info: { group_id: 987654, group_name: '本地群名' } }),
      getGroupInfo: async () => ({ group_name: '新群名', member_count: 52 }),
      getGroupBotState: async () => ({ member_role: 'admin' })
    }
  }
  const q = chat(host)
  const c = { id: '12345', peer: '12345-open', type: 'group' }
  q.receive({
    self_id: 12345,
    group_id: 'open',
    user_id: '12345-abc',
    sender: { nickname: '昵称', card: '名片', level: 6, role: 'owner', avatar: 'https://qlogo.cn.invalid/a' },
    message: [
      { type: 'image', url: 'http://gchat.qpic.cn/image' },
      { type: 'image', url: 'https://127.0.0.1/test' }
    ],
    time: 1700000000
  })
  assert.equal(q.contacts(c).length, 1)
  const [m] = q.messages(c)
  assert.equal(m.name, '名片')
  assert.equal(m.time, 1700000000000)
  assert.equal(m.avatar, undefined)
  assert.deepEqual(m.images, ['https://gchat.qpic.cn/image'])
  const { contact } = await q.detail(c)
  assert.equal(contact.label, '987654')
  assert.match(contact.avatar, /p.qlogo.cn\/gh\/987654/)
  assert.equal(contact.name, '新群名')
  assert.equal(contact.count, 52)
  assert.equal(contact.role, 'admin')
  await assert.rejects(q.detail({ ...c, peer: 'unknown' }))
  await assert.rejects(q.detail({ ...c, id: '12346' }))
})
test('WebQQ keeps friend remarks on lookup failure and reads native history', async () => {
  const b = {
    uin: 12345,
    fl: new Map([[54321, { nickname: '昵称', remark: '备注' }]]),
    getFriendInfo() {
      throw Error('offline')
    },
    pickFriend: () => ({
      getChatHistory: async () => [{ time: 1700000000, user_id: 12345, raw_message: '你好' }]
    })
  }
  const q = chat({ 12345: b })
  const { contact, older } = await q.detail({ id: '12345', peer: '54321', type: 'friend' })
  assert.equal(contact.name, '备注')
  assert.equal(contact.nickname, '昵称')
  assert.equal(older[0].own, true)
  assert.equal(older[0].text, '你好')
})

test('WebQQ renders escaped image envelopes inline without exposing signed URLs in previews', async () => {
  const q = chat({ 12345: { pickFriend() {}, fl: new Map([[67890, {}]]) } })
  const c = { id: '12345', type: 'friend', peer: '67890' }
  const url = 'https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=abc&rkey=test%2Btoken&spec=0'
  const escaped =
    '\\<image,content=,height=883,size=162397,url=' + url.replace(':', '\\:') + ',width=1920,name=image.jpg>'
  function receive(raw_message, message) {
    q.receive({ self_id: 12345, user_id: 67890, raw_message, message })
    return q.messages(c).at(-1)
  }
  const m = receive('图一' + escaped + '尾部')
  assert.deepEqual(m.images, [url])
  assert.deepEqual(m.offsets, [2])
  assert.equal(m.text, '图一[图片]尾部')
  assert.equal(q.contacts(c)[0].preview, m.text)
  assert.deepEqual(receive(escaped, [{ type: 'image', file: 'local.jpg' }]).images, [url])
  assert.deepEqual(receive(escaped, [{ type: 'image', data: { url } }]).images, [url])
  assert.deepEqual(receive(null, [{ type: 'text', text: escaped }]).images, [url])
  assert.deepEqual(receive('<image,url=' + url + '>和' + escaped).offsets, [0, 5])
  const blocked = receive(escaped.replace('.cn/', '.cn.evil.invalid/'))
  assert.equal(blocked.text, '[图片]')
  assert.deepEqual(blocked.images, [])
})

test('QQBot WebQQ uses official inbound IDs only, scoped by account and group', async () => {
  const calls = []
  const host = {}
  for (const id of ['111', '222']) {
    host[id] = {
      uin: id,
      adapter: 'QQBot',
      gl: new Map([
        ['a', {}],
        ['b', {}]
      ]),
      fl: new Map([['u', {}]]),
      pickGroup: (g) => ({
        sendMsg: async (text) => {
          calls.push([id, g, text, 'active'])
          return { message_id: 'sent-' + calls.length }
        }
      }),
      pickFriend: (u) => ({
        sendMsg: async (text) => {
          calls.push([id, u, text, 'private'])
          return { message_id: 'dm' }
        }
      }),
      replyGroupMsg: async (g, text, mid) => {
        calls.push([id, g, text, mid])
        return { message_id: 'sent-' + calls.length }
      }
    }
  }
  const q = chat(host),
    c = { id: '111', peer: 'a', type: 'group', text: 'ok' }
  const event = {
    self_id: 999,
    qqbot_self_id: '111',
    group_id: 987,
    openid_group_id: 'a',
    user_id: 'u',
    qqbot_event_type: 'GROUP_AT_MESSAGE_CREATE',
    message_id: 'mapped',
    qqbot_message_id: 'real',
    source: { message_id: 'quoted' }
  }
  await q.send(c)
  q.receive(event)
  q.receive({ ...event, user_id: 111, qqbot_message_id: 'self', message_id: 's' })
  q.receive({
    ...event,
    qqbot_event_type: 'INTERACTION_CREATE',
    qqbot_message_id: 'callback',
    message_id: 'event_click'
  })
  await q.send(c)
  await q.send({ ...c, id: '222' })
  await q.send({ ...c, peer: 'b' })
  await q.send({ ...c, type: 'friend', peer: 'u' })
  q.receive({
    ...event,
    qqbot_event_type: 'GROUP_MESSAGE_CREATE',
    message_id: 'mapped2',
    qqbot_message_id: 'new'
  })
  await q.send(c)
  await q.send(c)
  assert.deepEqual(
    calls.map((x) => x[3]),
    ['active', 'real', 'active', 'active', 'private', 'new', 'new']
  )
  q.receive({ ...event, openid_group_id: 'b', time: Date.now() - 3601000 })
  await q.send({ ...c, peer: 'b' })
  assert.equal(calls.at(-1)[3], 'active')
  const before = q.messages(c).length
  host[111].replyGroupMsg = async () => {
    throw Error('quota')
  }
  await assert.rejects(q.send(c), /群回复失败/)
  assert.equal(calls.length, 8)
  assert.equal(q.messages(c).length, before)
})

test('production QQBot receipts reach WebQQ once without emitting another inbound event', async (t) => {
  const { dir, root, loader } = setup(t)
  const host = new EventEmitter()
  const src = fs.readFileSync(new URL('../adapter/QQBot/index.js', import.meta.url), 'utf8')
  const methods = [
    'notifySent (',
    'async cacheSentMessage (',
    'formatQQBotId(',
    'async sendGroupMsgWithImages('
  ]
    .map((name) => {
      const start = src.indexOf('  ' + name)
      assert.notEqual(start, -1)
      return src.slice(start, src.indexOf('\n  }', start) + 4)
    })
    .join('\n')
  const Harness = new Function('Bot', 'common', 'logger', 'unixTime', 'return class {' + methods + '}')(
    host,
    { array: (x) => [x] },
    { debug() {} },
    (await import('../adapter/QQBot/Official.js')).unixTime
  )
  const adapter = new Harness()
  adapter.id = '111'
  adapter.getMessageCacheTarget = async (t, id) => id
  adapter.getQQBot = async (text) => ({ Pieces: [[{ type: 'text', text }]] })
  adapter.resolveOpenid = async () => 'room'
  adapter.returnResult = (result) => ({ message_id: result.id })
  const sources = []
  adapter.sendQQBotPiece = async (type, id, piece, source) => {
    sources.push(source)
    await adapter.cacheSentMessage(type, id, { id: 'web' }, piece)
    return { id: 'web' }
  }
  const reply = src.match(/replyGroupMsg: (.*),/)[1]
  host[111] = {
    adapter: 'QQBot',
    nickname: 'Lain',
    gl: new Map([['111-room', {}]]),
    fl: new Map(),
    pickGroup() {
      return {}
    },
    replyGroupMsg: new Function('return ' + reply).call(adapter)
  }
  adapter.sendGroupMsg = adapter.sendGroupMsgWithImages
  const server = startWebUI(host, loader, { dir, root, port: 0 })
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const token = fs.readFileSync(path.join(dir, 'webui.key'), 'utf8')
  const request = async (action, body) =>
    (
      await (
        await fetch('http://127.0.0.1:' + server.address().port + '/api/' + action, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        })
      ).json()
    ).data
  let incoming = 0
  host.on('message', () => incoming++)
  const c = { id: '111', type: 'group', peer: '111-room' }
  host.emit('message', {
    self_id: '111',
    group_id: '111-room',
    message_id: 'source',
    user_id: 'user',
    raw_message: 'help'
  })
  await adapter.cacheSentMessage('group', 'room', { id: 'auto' }, [
    { type: 'markdown', content: '菜单' },
    { type: 'keyboard', content: { rows: [{ buttons: [{ render_data: { label: '签到' } }] }] } }
  ])
  assert.equal(await request('send', { ...c, text: '网页消息' }), true)
  const items = await request('messages', c)
  assert.deepEqual(sources, [{ messageId: 'source' }])
  assert.deepEqual(
    items.map((x) => [x.own, x.text]),
    [
      [false, 'help'],
      [true, '菜单\n[签到]'],
      [true, '网页消息']
    ]
  )
  assert.equal(incoming, 1)
  adapter.notifySent('user', 'user', 'stream', [{ type: 'markdown', content: 'A' }], true)
  adapter.notifySent('user', 'user', 'stream', [{ type: 'markdown', content: 'AB' }], true)
  const dm = await request('messages', { id: '111', peer: '111-user', type: 'friend' })
  assert.deepEqual(
    dm.map((x) => x.text),
    ['AB']
  )
})

test('other adapter e.reply receipts preserve the original result and ignore rejected sends', async () => {
  const q = chat({ 111: { adapter: 'OneBotV11', pickGroup() {} } })
  const c = { id: '111', peer: '12', type: 'group' }
  const success = Promise.resolve({ message_id: 123 })
  const e = {
    self_id: 111,
    group_id: 12,
    user_id: 456,
    reply: (text) => (text === 'ok' ? success : Promise.reject(Error('failed')))
  }
  q.receive(e)
  assert.equal(e.reply('ok'), success)
  await success
  await assert.rejects(e.reply('no'), /failed/)
  assert.deepEqual(
    q
      .messages(c)
      .filter((m) => m.own)
      .map((m) => m.text),
    ['ok']
  )
})
