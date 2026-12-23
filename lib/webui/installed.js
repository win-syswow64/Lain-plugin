import { parse } from 'acorn'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { check, atomic, configDir } from './settings.js'
import { validateRows } from './buttons.js'

// Read literal arrays from a handler without running plugin code or fabricating events.
function literal(node, vars) {
  if (!node) throw Error()
  switch (node.type) {
    case 'Literal':
      return node.value
    case 'TemplateLiteral':
      if (!node.expressions.length) return node.quasis[0].value.cooked
      break
    case 'Identifier':
      return literal(vars.get(node.name), new Map())
    case 'ArrayExpression':
      return node.elements.map((x) => literal(x, vars))
    case 'ObjectExpression':
      return Object.fromEntries(
        node.properties.map((p) => {
          if (p.type !== 'Property' || p.computed || p.kind !== 'init') throw Error()
          return [p.key.name ?? p.key.value, literal(p.value, vars)]
        })
      )
  }
  throw Error()
}
export function inspectRows(handler) {
  try {
    const ast = parse('({' + handler.toString() + '})', { ecmaVersion: 'latest' })
    const body = ast.body[0].expression.properties[0].value.body.body
    const vars = new Map()
    for (const node of body) {
      if (node.type === 'VariableDeclaration' && node.kind === 'const')
        for (const d of node.declarations) vars.set(d.id.name, d.init)
    }
    const call = body.at(-1).argument
    if (call?.type !== 'CallExpression' || !['Button', 'nav', 'create'].includes(call.callee.property?.name))
      return null
    const raw = literal(call.arguments[0], vars)
    if (!Array.isArray(raw)) return null
    const rows = Array.isArray(raw[0]) ? raw : []
    if (!rows.length) {
      const width = call.arguments[1]?.value || (call.callee.property.name === 'Button' ? 3 : 5)
      if (!Number.isInteger(width) || width < 1 || width > 5) return null
      for (let i = 0; i < raw.length; i += width) rows.push(raw.slice(i, i + width))
    }
    return validateRows({
      rows: rows.map((row) =>
        row.map((b) => {
          if (b.list || b.role || b.QQBot || (b.permission && b.permission !== 'admin')) throw Error()
          return {
            text: b.text ?? b.label,
            style: b.style === 0 ? 0 : 1,
            permission: b.admin ? 'admin' : b.permission,
            send: b.send ?? b.enter ?? !(b.requiresInput || b.inputOnly),
            link: b.link,
            callback: b.callback,
            input: b.link || b.callback ? undefined : (b.input ?? b.data)
          }
        })
      )
    })
  } catch {
    return null
  }
}

function describe(module, rule, root) {
  const file = path.relative(root, path.resolve(root, module.plugin._path)).split(path.sep).join('/')
  if (file === 'plugins/webui/lain.support.js') return
  const match = /^_component_(\d+)_(\d+)$/.exec(rule.fnc)
  const owner = match ? module.components?.[+match[1]] : module
  const fnc = match ? owner?.plugin.rule[+match[2]]?.fnc : rule.fnc
  const reg = String(rule.reg ?? '')
  const global = ['', '.*', '^.*$', '/^.*$/', '/(?:)/'].includes(reg)
  const id = createHash('sha256')
    .update(JSON.stringify([file, rule.sourceFile, fnc, reg]))
    .digest('hex')
  return {
    id,
    file,
    reg,
    global,
    fnc,
    name: module.plugin.name,
    source: rule.sourceFile,
    handler: owner?.[fnc],
    priority: Number(rule.priority ?? module.plugin.priority),
    small: !!(rule.small ?? module.plugin.small)
  }
}

export function installedButtons(modules, root, dir = configDir, inactive = new Map()) {
  const file = path.join(dir, 'webui-overrides.json')
  let saved = {}
  if (fs.existsSync(file)) {
    try {
      saved = JSON.parse(fs.readFileSync(file, 'utf8')) || {}
    } catch {
      console.error('[Lain] 按钮覆盖配置读取失败，沿用原插件')
    }
  }
  const cache = new WeakMap()
  function meta(module, rule) {
    if (!cache.has(rule)) cache.set(rule, describe(module, rule, root))
    return cache.get(rule)
  }
  function get(module, rule) {
    return saved[meta(module, rule)?.id]
  }
  function list() {
    const result = []
    for (const module of modules) {
      for (const rule of module.plugin.rule) {
        const entry = meta(module, rule)
        if (!entry) continue
        if (!('rows' in entry)) entry.rows = inspectRows(entry.handler)
        const { handler, ...info } = entry
        const patch = saved[info.id]
        result.push({ ...info, ...patch, custom: !!patch, dynamic: !info.rows })
      }
    }
    for (const [name, reason] of inactive) {
      const file = path.relative(root, path.resolve(root, name)).split(path.sep).join('/')
      result.push({ name: path.basename(file), file, inactive: reason, disabled: true })
    }
    return result.sort((a, b) => Number(b.global) - Number(a.global) || a.priority - b.priority)
  }
  function update(b) {
    const entry = list().find((x) => !x.inactive && x.id === b.id)
    check(entry, '已安装规则发生变化，请刷新')
    const next = { ...saved }
    if (b.reset) delete next[b.id]
    else if (b.disabled) next[b.id] = { ...saved[b.id], disabled: true }
    else if (b.enable) {
      if (next[b.id]?.rows) next[b.id] = { ...next[b.id], disabled: false }
      else delete next[b.id]
    } else {
      check(['original', 'group', 'private', 'all'].includes(b.scope))
      check(
        Number.isInteger(b.priority) && Math.abs(b.priority) <= 999999,
        '优先级应为 -999999 至 999999 之间的整数'
      )
      next[b.id] = {
        priority: b.priority,
        scope: b.scope,
        small: !!b.small,
        replaceKeyboard: !!b.replaceKeyboard,
        rows: validateRows(b)
      }
    }
    atomic(file, JSON.stringify(next, null, 2))
    saved = next
  }
  return { list, get, update }
}
