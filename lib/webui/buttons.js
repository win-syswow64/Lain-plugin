import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { atomic, check, field } from './settings.js'

export function catalog(loader) {
  return (loader.priority || []).map((entry) => {
    let p = entry.plugin || entry
    if (!p.rule && typeof entry.class === 'function') {
      try {
        p = new entry.class()
      } catch {
        return { name: entry.name || entry.class.name, rules: [], unavailable: true }
      }
    }
    const name = String(p.name || entry.name || entry.class?.name || '未命名')
    const rules = []
    for (const item of Array.isArray(p.rule) ? p.rule : []) {
      if (item.reg == null) continue
      const reg = item.reg instanceof RegExp ? item.reg.source : String(item.reg)
      const flags = item.reg instanceof RegExp ? item.reg.flags : ''
      const fnc = String(item.fnc || '')
      const id = createHash('sha256')
        .update(JSON.stringify([name, fnc, reg, flags]))
        .digest('hex')
      rules.push({
        id,
        reg,
        flags,
        fnc,
        event: String(item.event || p.event || 'message'),
        permission: String(item.permission || '')
      })
    }
    return { name, priority: Number(p.priority ?? entry.priority), rules }
  })
}

// The file is a standalone legacy plugin. Only JSON data is user-controlled.
function extension(definitions) {
  return class WebButtons {
    constructor() {
      this.plugin = { name: 'WebUI 快捷按钮', priority: -100000, rule: [] }
      for (const [i, d] of definitions.entries()) {
        const fnc = 'reply' + i
        this.plugin.rule.push({
          reg: new RegExp(d.reg, d.flags),
          fnc,
          small: d.small,
          replaceKeyboard: d.replaceKeyboard,
          priority: d.ruleId ? -100000 : -100001
        })
        this[fnc] = (e) => {
          if (d.ruleId && e.logFnc && e.logFnc !== '[' + d.plugin + '][' + d.fnc + ']') return false
          return { type: 'button', data: d.rows, small: d.small }
        }
      }
    }
  }
}
const prefix = 'const definitions = '
export function buttonStore(root, loader) {
  const file = path.join(root, 'plugins/webui/lain.support.js')
  function list() {
    if (!fs.existsSync(file)) return []
    const line = fs.readFileSync(file, 'utf8').split('\n', 1)[0]
    check(line.startsWith(prefix), '已有同名手写插件，已停止写入')
    return JSON.parse(line.slice(prefix.length))
  }
  function write(items) {
    const src =
      prefix + JSON.stringify(items) + '\nexport default (' + extension.toString() + ')(definitions)\n'
    fs.mkdirSync(path.dirname(file), { recursive: true })
    atomic(file, src)
  }
  function save(b) {
    const items = list()
    const old = items.find((x) => x.id === b.id)
    check(!b.id || old, '规则已删除，请刷新')
    const data = {
      id: old?.id || randomUUID(),
      name: field(b.name, 64),
      small: !!b.small,
      replaceKeyboard: b.replaceKeyboard === true
    }
    if (b.ruleId) {
      const plugin = catalog(loader).find((p) => p.rules.some((r) => r.id === b.ruleId))
      const rule = plugin?.rules.find((r) => r.id === b.ruleId)
      check(rule, '请重新选择已注册命令')
      Object.assign(data, {
        plugin: plugin.name,
        fnc: rule.fnc,
        ruleId: rule.id,
        reg: rule.reg,
        flags: rule.flags
      })
    } else {
      data.command = field(b.command, 256)
      data.reg = '^' + data.command.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&') + '$'
      data.flags = ''
    }
    try {
      new RegExp(data.reg, data.flags)
    } catch {
      check(false, '命令正则无效')
    }
    check(
      !items.some((x) => x !== old && (data.ruleId ? x.ruleId === data.ruleId : x.command === data.command)),
      '此命令已有样式，请编辑原规则'
    )
    data.rows = validateRows(b)
    if (old) items[items.indexOf(old)] = data
    else items.push(data)
    write(items)
    return data.id
  }
  function remove({ id }) {
    const items = list()
    check(
      items.some((x) => x.id === id),
      '未找到按钮'
    )
    write(items.filter((x) => x.id !== id))
  }
  return { list, save, remove }
}

export function validateRows(b) {
  check(Array.isArray(b.rows) && b.rows.length > 0 && b.rows.length <= 5, '最多 5 行')
  return b.rows.map((row) => {
    check(Array.isArray(row) && row.length > 0 && row.length <= 5, '每行 1 至 5 个按钮')
    return row.map((btn) => {
      const action = ['input', 'link', 'callback'].filter((k) => typeof btn[k] === 'string')
      check(action.length === 1, '请选择一种按钮操作')
      const k = action[0],
        value = field(btn[k], 512)
      if (k === 'link') check(/^https?:\/\//i.test(value) && URL.canParse(value), '仅允许 HTTP 或 HTTPS 地址')
      return {
        text: field(btn.text, 40),
        [k]: value,
        style: btn.style === 1 ? 1 : 0,
        send: btn.send === true,
        requiresInput: k === 'input' && !btn.send,
        permission: btn.permission === 'admin' ? 'admin' : undefined
      }
    })
  })
}
