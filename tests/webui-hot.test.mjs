import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { runtime, detach, desired } from '../lib/webui/runtime.js'
import { settings } from '../lib/webui/settings.js'
import { installedButtons, inspectRows } from '../lib/webui/installed.js'

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lain-reload-'))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  const dir = path.join(root, 'config/config')
  fs.cpSync(new URL('../config/defSet/', import.meta.url), dir, { recursive: true })
  const store = settings(dir)
  store.toggle({ name: 'Stdin', on: false })
  const events = []
  const controller = runtime({
    dir,
    launch({ kind, id, config }) {
      events.push(['start', kind, id, config.model])
      return { stop: async () => events.push(['stop', kind, id]) }
    }
  })
  return { dir, store, root, events, controller }
}
const qq = { id: '12345', type: 'QQBot', model: 0, secret: 'private' }
test('editing a single connection retains credentials, applies effective model and never duplicates listeners', async (t) => {
  const { dir, store, events, controller } = fixture(t)
  store.account(qq)
  store.account({ ...qq, id: '23456', model: 2 })
  await Promise.all([controller.reload(), controller.reload(), controller.reload()])
  assert.equal(events.length, 2)
  store.account({ ...qq, secret: '', model: 1 }, false, true)
  await controller.reload()
  assert.deepEqual(events.slice(2), [
    ['stop', 'QQBot', '12345'],
    ['start', 'QQBot', '12345', 1]
  ])
  assert.equal(desired(dir).jobs.get('QQBot/12345').config.secret, 'private')
  store.toggle({ name: 'QQGuild', on: false })
  await controller.reload()
  assert.deepEqual(events.at(-1), ['stop', 'QQBot', '12345'])
  store.account({ ...qq, id: '23456' }, true)
  await controller.reload()
  assert.deepEqual(events.at(-1), ['stop', 'QQBot', '23456'])
  assert.equal(events.length, 6)
  await controller.close()
})

test('file watcher reacts to atomic YAML saves and preserves connections during an invalid edit', async (t) => {
  const { dir, store, events, controller } = fixture(t)
  controller.watch()
  try {
    await delay(120)
    store.account(qq)
    for (let i = 0; i < 50 && !events.length; i++) await delay(50)
    assert.equal(events.length, 1)
    const file = path.join(dir, 'token.yaml')
    const initial = fs.readFileSync(file)
    fs.writeFileSync(file, 'token: [')
    await assert.rejects(controller.reload())
    assert.equal(events.length, 1)
    fs.writeFileSync(file, initial)
    store.toggle({ name: 'QQBot', on: false })
    for (let i = 0; i < 50 && events.length < 3; i++) await delay(50)
    assert.deepEqual(events.at(-1), ['start', 'QQBot', '12345', 1])
  } finally {
    await controller.close()
  }
})

test('pending login never blocks a stop, and an old socket cannot detach its replacement', async (t) => {
  const { dir, store } = fixture(t)
  let reject,
    count = 0
  const runtimeHost = runtime({
    dir,
    launch: () => ({ ready: new Promise((_, r) => (reject = r)), stop: () => count++ })
  })
  store.account(qq)
  await runtimeHost.reload()
  store.account(qq, true)
  await runtimeHost.reload()
  reject(Error('cancelled'))
  await delay(0)
  assert.equal(count, 1)
  assert.deepEqual(runtimeHost.failed(), [])
  const owner = {},
    host = { 123: owner, adapter: ['123', '456'], uin: [123, 456], gl: new Map([[2, { uin: 456 }]]) }
  detach(host, 123, {})
  assert.equal(host[123], owner)
  detach(host, 123, owner)
  assert.equal(host[123], undefined)
  assert.deepEqual(host.adapter, ['456'])
  assert.equal(host.gl.size, 1)
})

test('QQSDK stop cancels both timers and a late gateway connection', async () => {
  const source = fs.readFileSync(new URL('../adapter/QQBot/QQSDK.js', import.meta.url), 'utf8')
  const code = source
    .slice(source.indexOf('export default class'))
    .replace('export default class', 'return class')
  const SDK = new Function(code)()
  const connection = Object.create(SDK.prototype)
  let closed = false
  connection.sdk = new EventEmitter()
  connection.sdk.sessionManager = {
    stop: async () => {
      closed = true
    },
    connect: assert.fail
  }
  connection.sdk.on('message', assert.fail)
  connection.scheduleTokenRefresh(60)
  connection.reconnectTimer = setTimeout(assert.fail, 60000)
  await connection.stop()
  connection.sdk.sessionManager.connect()
  connection.scheduleTokenRefresh(5)
  assert.equal(connection.tokenRefreshTimer._destroyed, true)
  assert.equal(connection.reconnectTimer, null)
  assert.equal(connection.sdk.listenerCount('message'), 0)
  assert.equal(closed, true)
})

test('installed defaults are editable independently of source, retain scope and survive reload', async (t) => {
  const { root, dir } = fixture(t)
  const Bot = { Button: (rows) => ({ type: 'button', data: rows }) }
  const original = {
    plugin: {
      _path: 'plugins/button/全局按钮.js',
      name: '全局按钮',
      priority: 99999,
      rule: [{ reg: '', fnc: 'show' }]
    },
    show(e) {
      if (!e.group_id) return false
      const buttons = [
        [
          { text: '菜单', data: '#菜单' },
          { text: '签到', data: '#签到' }
        ]
      ]
      return Bot.Button(buttons)
    }
  }
  const specific = {
    plugin: {
      _path: 'plugins/button/test.js',
      name: '帮助',
      priority: 10,
      rule: [{ reg: '^#help$', fnc: 'show' }]
    },
    show() {
      return { type: 'button', data: 'help' }
    }
  }
  const modules = [specific, original]
  const setup = () => installedButtons(modules, root, dir)
  const manager = (modules.customizations = setup())
  const [info] = manager.list()
  assert.equal(info.global, true)
  assert.deepEqual(
    info.rows[0].map((b) => b.text),
    ['菜单', '签到']
  )
  assert.equal(info.priority, 99999)
  assert.equal(
    inspectRows(() => {
      throw Error('must not execute')
    }),
    null
  )
  const src = fs.readFileSync(new URL('../adapter/QQBot/index.js', import.meta.url), 'utf8')
  const begin = src.indexOf('  async button(e,')
  const code = src.slice(begin, src.indexOf('\n  }', begin) + 4)
  const Client = new Function(
    'Button',
    'getSmallSetting',
    'common',
    'Bot',
    'return class {getButtonCommand(e){return e.msg} ' + code + '}'
  )(modules, (x) => x.small, { error: assert.fail }, { Button: (rows) => ({ type: 'button', data: rows }) })
  const client = new Client()
  const custom = {
    id: info.id,
    rows: [[{ text: '更多', input: '#more' }]],
    scope: 'original',
    priority: 99999
  }
  manager.update(custom)
  assert.equal((await client.button({ group_id: 1, msg: '#help' }))[0].data, 'help')
  assert.equal((await client.button({ group_id: 1, msg: 'other' }))[0].data[0][0].text, '更多')
  assert.equal(await client.button({ msg: 'other' }), false)
  manager.update({ ...custom, scope: 'all' })
  modules.customizations = setup()
  assert.equal((await client.button({ msg: 'other' }))[0].data[0][0].text, '更多')
  modules.customizations.update({ id: info.id, disabled: true })
  assert.equal(await client.button({ group_id: 1, msg: 'other' }), false)
  modules.customizations.update({ id: info.id, reset: true })
  assert.equal((await client.button({ group_id: 1, msg: 'other' }))[0].data[0][0].text, '菜单')
  assert.equal(setup().list()[0].custom, false)
})

test('Milky tears down the socket, suppresses retries, and reuses a webhook route', async () => {
  const src = fs.readFileSync(new URL('../adapter/Milky/index.js', import.meta.url), 'utf8')
  const code = src
    .slice(src.indexOf('function withQuote'), src.lastIndexOf('function logMilky'))
    .replace('export default class', 'return class')
  const routes = []
  const host = { express: { post: (p, fn) => routes.push(fn) } }
  let attempts = 0
  class Socket extends EventEmitter {
    constructor() {
      super()
      attempts++
    }
    close() {
      this.emit('close')
    }
  }
  const Adapter = new Function('Bot', 'WebSocket', 'logMilky', code)(host, Socket, () => {})
  const config = { host: 'localhost', port: 3000, enable: true }
  const a = new Adapter(config)
  a.stop()
  assert.equal(a.retry, undefined)
  assert.equal(attempts, 1)
  Adapter.prototype.onConnect = () => {}
  let delivered = 0
  Adapter.prototype.handleEvent = () => delivered++
  const b = new Adapter({ ...config, connection: 'webhook' })
  b.stop()
  const res = { sendStatus: (n) => n }
  assert.equal(routes[0]({}, res), 404)
  const c = new Adapter({ ...config, connection: 'webhook' })
  assert.equal(routes.length, 1)
  routes[0]({}, res)
  assert.equal(delivered, 1)
  c.stop()
})

test('Discord and Kook reconcile token changes without restarting another account', async (t) => {
  const { store, events, controller } = fixture(t)
  for (const type of ['Kook', 'Discord']) {
    store.account({ type, token: 'a', name: 'a' })
    store.account({ type, token: 'b', name: 'b' })
    await controller.setManual(type, 'a')
    store.toggle({ name: type, on: true })
    await controller.reload()
    assert.equal(events.filter((e) => e[1] === type).length, 2)
    store.account({ type, id: '1', token: 'c', name: 'c' }, false, true)
    await controller.reload()
    assert.deepEqual(
      events.filter((e) => e[1] === type).map((x) => x[0]),
      ['start', 'start', 'stop', 'start']
    )
    store.toggle({ name: type, on: false })
    await controller.reload()
    assert.equal(events.filter((e) => e[1] === type && e[0] === 'stop').length, 3)
  }
  await controller.close()
})
