import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import chokidar from 'chokidar'
import YAML from 'yaml'
import { configDir, effectiveModel, readSwitches } from './settings.js'

const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const files = ['token', 'Config-Adapter', 'Config-Milky', 'Discord', 'Kook']
export function desired(dir = configDir, manual = new Map()) {
  const flags = readSwitches(dir)
  const enabled = (name) => flags[name] !== false
  const read = (name) => {
    const value = YAML.parse(fs.readFileSync(path.join(dir, name + '.yaml'), 'utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('配置文件不完整')
    return value
  }
  const jobs = new Map()
  const add = (kind, id, config) => {
    const key = kind + '/' + id
    jobs.set(key, { kind, id, config, fingerprint: digest(config) })
  }
  const stdin = read('Config-Adapter').Stdin
  if (enabled('Stdin') && stdin?.state) add('Stdin', 'stdin', stdin)
  const milky = read('Config-Milky')
  if (enabled('Milky') && milky.enable) add('Milky', '1', milky)
  for (const [id, b] of Object.entries(read('token').token || {})) {
    const model = effectiveModel(b.model, flags)
    if (model !== 3) add('QQBot', id, { ...b, appid: String(b.appid || id), model })
  }
  for (const name of ['Discord', 'Kook']) {
    const cfg = read(name)
    const valid = new Set()
    for (const b of cfg.bot || []) {
      if (!b.token) continue
      const id = digest(b.token),
        key = name + '/' + id
      valid.add(key)
      if (manual.get(key) === !!cfg.autoConnect) manual.delete(key)
      if (enabled(name) && (manual.get(key) ?? cfg.autoConnect)) add(name, id, { token: b.token })
    }
    for (const key of manual.keys()) if (key.startsWith(name + '/') && !valid.has(key)) manual.delete(key)
  }
  if (enabled('WeXin'))
    for (const file of fs.readdirSync(path.dirname(dir))) {
      if (file.endsWith('.json')) add('WeXin', file.slice(0, -5), { file })
    }
  return { flags, jobs }
}

// Snapshot before stopping anything. Serialize updates, but never hold the queue on network login.
export function runtime({ dir = configDir, launch, applyFlags = () => {}, report = () => {} }) {
  const sessions = new Map(),
    manual = new Map()
  let queue = Promise.resolve(),
    timer,
    watcher
  async function apply(retry) {
    const { jobs, flags } = desired(dir, manual)
    applyFlags(flags)
    let stopped = 0,
      started = 0
    for (const [key, session] of sessions) {
      if (jobs.get(key)?.fingerprint === session.fingerprint && !(retry && session.failed)) continue
      await session.stop()
      sessions.delete(key)
      stopped++
    }
    for (const [key, spec] of jobs) {
      if (sessions.has(key)) continue
      const session = { fingerprint: spec.fingerprint, kind: spec.kind, stop: () => {} }
      sessions.set(key, session)
      try {
        const handle = launch(spec, () => setManual(spec.kind, spec.config.token, false))
        session.stop = handle.stop
        Promise.resolve(handle.ready).catch(() => {
          if (sessions.get(key) === session) {
            session.failed = true
            report(spec.kind)
          }
        })
        started++
      } catch {
        session.failed = true
        report(spec.kind)
      }
    }
    return { started, stopped }
  }
  function reload(retry = false) {
    queue = queue.catch(() => {}).then(() => apply(retry))
    return queue
  }
  function setManual(kind, token, on = true) {
    manual.set(kind + '/' + digest(token), on)
    return reload(true)
  }
  function watch() {
    if (watcher) return
    watcher = chokidar.watch(dir, { ignoreInitial: true, depth: 0 })
    const names = new Set([...files.map((x) => x + '.yaml'), 'webui-adapters.json'])
    watcher.on('all', (_, file) => {
      if (!names.has(path.basename(file))) return
      clearTimeout(timer)
      timer = setTimeout(() => reload().catch(() => report('配置文件')), 300)
    })
    watcher.on('error', () => report('配置监听'))
  }
  return {
    reload,
    watch,
    setManual,
    failed: () => [...sessions.values()].filter((s) => s.failed).map((s) => s.kind),
    async close() {
      await watcher?.close()
      clearTimeout(timer)
      await queue.catch(() => {})
      for (const session of sessions.values()) await session.stop()
      sessions.clear()
    }
  }
}

export function detach(host, id, owner) {
  if (!owner || host[id] !== owner) return
  for (const list of [host.adapter, host.uin]) {
    if (Array.isArray(list))
      for (let i = list.length - 1; i >= 0; i--) if (String(list[i]) === String(id)) list.splice(i, 1)
  }
  for (const key of ['gl', 'fl']) {
    if (!(host[key] instanceof Map)) continue
    for (const [peer, item] of host[key]) {
      if (String(item?.uin) === String(id)) host[key].delete(peer)
    }
  }
  delete host[id]
}
