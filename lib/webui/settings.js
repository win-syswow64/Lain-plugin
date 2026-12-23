import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import YAML from 'yaml'

export const configDir = path.resolve('plugins/Lain-plugin/config/config')
export const adapters = [
  'QQBot',
  'QQGuild',
  'Milky',
  'OneBotV11',
  'LLOneBot',
  'LagrangeCore',
  'Shamrock',
  'ComWeChat',
  'WeXin',
  'Discord',
  'Kook',
  'Stdin'
]
export const reverseTypes = ['OneBotV11', 'LLOneBot', 'LagrangeCore', 'Shamrock']
const reverseCache = new Map()
function reverseAccounts(dir) {
  const file = path.join(dir, 'webui-reverse.json')
  if (!reverseCache.has(file)) {
    reverseCache.set(file, fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [])
  }
  return reverseCache.get(file)
}
export function acceptsReverse(type, id, dir = configDir) {
  if (!reverseTypes.includes(type)) return true
  try {
    const normalized = String(Number(id))
    return !reverseAccounts(dir).some((a) => a.type === type && a.id === normalized && a.blocked)
  } catch {
    console.error('[Lain] 反向账号配置读取失败，已拒绝连接')
    return false
  }
}
export class InputError extends Error {}
export function check(value, message = '请求参数错误') {
  if (!value) throw new InputError(message)
}
export function field(value, max = 128) {
  check(
    typeof value === 'string' && value.trim() && value.length <= max && !value.includes('\0'),
    '请检查输入内容及长度'
  )
  return value.trim()
}
export function atomic(file, data) {
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 })
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}
export function readSwitches(dir = configDir) {
  const file = path.join(dir, 'webui-adapters.json')
  const flags = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
  // Existing per-adapter YAML switches are authoritative, including CLI edits.
  for (const k of ['Stdin', 'Milky', 'Kook', 'Discord']) delete flags[k]
  return flags
}
export function effectiveModel(model, flags = {}) {
  const bot = [0, 2].includes(Number(model)) && flags.QQBot !== false
  const guild = [0, 1].includes(Number(model)) && flags.QQGuild !== false
  return bot ? (guild ? 0 : 2) : guild ? 1 : 3
}
export function settings(dir = configDir) {
  const read = (name) => {
    const doc = YAML.parseDocument(fs.readFileSync(path.join(dir, name + '.yaml'), 'utf8'))
    check(!doc.errors.length, '配置文件格式错误，请检查 ' + name)
    return doc
  }
  const save = (name, doc) => atomic(path.join(dir, name + '.yaml'), doc.toString())
  const flags = () => readSwitches(dir)
  function toggle({ name, on }) {
    check(adapters.includes(name) && typeof on === 'boolean')
    const next = { ...flags(), [name]: on }
    if (name === 'Milky' || name === 'Stdin') {
      const file = name === 'Milky' ? 'Config-Milky' : 'Config-Adapter'
      const doc = read(file)
      doc.setIn(name === 'Milky' ? ['enable'] : ['Stdin', 'state'], on)
      save(file, doc)
    }
    if (['Discord', 'Kook'].includes(name)) {
      const doc = read(name)
      doc.set('autoConnect', on)
      save(name, doc)
    }
    if (!['Stdin', 'Milky', 'Kook', 'Discord'].includes(name))
      atomic(path.join(dir, 'webui-adapters.json'), JSON.stringify(next, null, 2))
  }
  function list() {
    const accounts = reverseAccounts(dir).filter((a) => !a.blocked)
    const flagsNow = flags()
    const tokens = read('token').toJS().token || {}
    for (const [id, b] of Object.entries(tokens)) {
      accounts.push({
        type: 'QQBot',
        id,
        name: ['群聊与频道', '仅频道', '群聊与私聊', '停用'][b.model],
        model: b.model,
        sandbox: !!b.sandbox,
        groupAllMsg: !!b.groupAllMsg
      })
    }
    for (const type of ['Discord', 'Kook']) {
      const doc = read(type).toJS()
      flagsNow[type] = flagsNow[type] !== false && !!doc.autoConnect
      for (const b of doc.bot || [])
        accounts.push({ type, id: String(b.id), name: String(b.name || b.uin || type) })
    }
    const milky = read('Config-Milky').toJS()
    flagsNow.Milky = flagsNow.Milky !== false && !!milky.enable
    flagsNow.Stdin = flagsNow.Stdin !== false && !!read('Config-Adapter').toJS().Stdin?.state
    if (milky.enable || milky.access_token || milky.host !== '127.0.0.1' || Number(milky.port) !== 3000)
      accounts.push({
        type: 'Milky',
        id: '1',
        name: milky.host + ':' + milky.port,
        host: milky.host,
        port: milky.port,
        ssl: milky.ssl || milky.use_ssl
      })
    return {
      accounts,
      switches: adapters.map((name) => ({ name, on: flagsNow[name] !== false })),
      port: read('Config-Server').get('port')
    }
  }
  function account(b, remove = false, edit = false) {
    const type = b.type
    if (reverseTypes.includes(type)) {
      const id = field(b.id, 15)
      check(/^[1-9]\d{3,14}$/.test(id), '请填写数字 QQ 号')
      const file = path.join(dir, 'webui-reverse.json')
      const entries = reverseAccounts(dir).filter((a) => a.type !== type || a.id !== id)
      entries.push({ type, id, name: '反向 WebSocket', blocked: remove })
      atomic(file, JSON.stringify(entries))
      reverseCache.set(file, entries)
      return
    }
    check(['QQBot', 'Discord', 'Kook', 'Milky'].includes(type))
    const name = type === 'QQBot' ? 'token' : type === 'Milky' ? 'Config-Milky' : type
    const doc = read(name)
    if (type === 'QQBot') {
      const id = field(b.id, 20)
      check(/^[1-9]\d{3,19}$/.test(id), 'AppID 应为数字')
      // Existing configuration may contain unquoted numeric YAML keys.
      const numeric = Number(id)
      const key = ['token', Number.isSafeInteger(numeric) && doc.hasIn(['token', numeric]) ? numeric : id]
      if (remove) {
        check(doc.hasIn(key), '未找到账号')
        doc.deleteIn(key)
      } else {
        check(edit ? doc.hasIn(key) : !doc.hasIn(key), edit ? '未找到账号' : '该 AppID 已存在')
        const prev = edit ? doc.toJS().token[id] : {}
        check([0, 1, 2].includes(b.model))
        if (!doc.get('token')) doc.set('token', doc.createNode({}))
        const defaults = doc.toJS().default?.default || {}
        doc.setIn(key, {
          ...defaults,
          ...prev,
          appid: id,
          model: b.model,
          token: b.token ? field(b.token, 512) : prev.token || '',
          secret: field(b.secret || prev.secret || prev.clientSecret, 512),
          sandbox: b.sandbox === true,
          groupAllMsg: b.groupAllMsg === true
        })
      }
    } else if (type === 'Milky') {
      if (remove) {
        for (const [key, value] of Object.entries({
          enable: false,
          host: '127.0.0.1',
          port: 3000,
          access_token: '',
          prefix: '',
          ssl: false,
          use_ssl: false
        }))
          doc.set(key, value)
      } else {
        check(
          /^[a-zA-Z0-9.-]+$/.test(field(b.host)) && Number.isInteger(b.port) && b.port > 0 && b.port <= 65535,
          '请检查主机名和端口'
        )
        check(
          edit || !list().accounts.some((a) => a.type === 'Milky'),
          '当前仅支持一个 Milky 连接，请先移除旧配置'
        )
        for (const [key, value] of Object.entries({
          host: b.host,
          port: b.port,
          access_token: b.token ? field(b.token, 512) : edit ? doc.get('access_token') : '',
          connection: edit ? doc.get('connection') : 'ws',
          ssl: !!b.ssl,
          use_ssl: !!b.ssl,
          enable: edit ? doc.get('enable') : true
        }))
          doc.set(key, value)
      }
    } else {
      const bots = doc.toJS().bot || []
      if (remove) {
        const index = bots.findIndex((x) => String(x.id) === b.id)
        check(index >= 0, '未找到账号')
        bots.splice(index, 1)
        bots.forEach((item, i) => {
          item.id = i + 1
        })
      } else if (edit) {
        const prev = bots.find((x) => String(x.id) === b.id)
        check(prev, '未找到账号')
        prev.name = field(b.name, 60)
        if (b.token && prev.token !== b.token) {
          check(!bots.some((x) => x.token === b.token), '账号已存在')
          prev.token = field(b.token, 512)
          prev.uin = ''
        }
      } else {
        const token = field(b.token, 512)
        check(!bots.some((x) => x.token === token), '账号已存在')
        bots.push({
          id: Math.max(0, ...bots.map((x) => Number(x.id) || 0)) + 1,
          name: field(b.name, 60),
          uin: '',
          token
        })
      }
      doc.set('bot', bots)
    }
    save(name, doc)
  }
  return { list, account, toggle }
}
