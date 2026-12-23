import express from 'express'
import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { settings, configDir, reverseTypes, InputError, check } from './settings.js'
import { catalog, buttonStore } from './buttons.js'
import { chat, online, imageSources } from './chat.js'

export function startWebUI(
  host,
  loader,
  {
    port = Number(process.env.LAIN_WEBUI_PORT || 2956),
    dir = configDir,
    installed,
    connections,
    root = path.resolve(dir, '../..')
  } = {}
) {
  // Public access is opt-in and fails closed if a certificate is missing.
  const httpsFile = path.join(dir, 'webui-https.json')
  let origin, tls
  if (fs.existsSync(httpsFile)) {
    const cfg = JSON.parse(fs.readFileSync(httpsFile, 'utf8'))
    const url = new URL(cfg.origin)
    check(url.protocol === 'https:' && url.origin === cfg.origin, '请配置完整 HTTPS 来源')
    origin = url.origin
    tls = {
      key: fs.readFileSync(path.join(dir, 'webui-tls.key')),
      cert: fs.readFileSync(path.join(dir, 'webui-tls.crt')),
      minVersion: 'TLSv1.2'
    }
  }
  const keyfile = path.join(dir, 'webui.key')
  if (!fs.existsSync(keyfile))
    fs.writeFileSync(keyfile, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' })
  fs.chmodSync(keyfile, 0o600)
  const token = Buffer.from(fs.readFileSync(keyfile, 'utf8').trim())
  check(token.length >= 32, 'WebUI 密钥过短')
  const app = express(),
    store = settings(dir),
    buttons = buttonStore(root, loader),
    qq = chat(host)
  async function apply(change) {
    change()
    return connections?.reload()
  }
  const actions = {
    reload: () => connections?.reload(true),
    installed: () => installed?.list() || [],
    updateInstalled: (b) => {
      check(installed, '按钮加载器不可用')
      installed.update(b)
    },
    state: () => {
      const config = store.list(),
        clients = online(host)
      for (const client of clients) {
        const type = reverseTypes.find((t) => t.toLowerCase() === client.adapter.toLowerCase())
        if (type && !config.accounts.some((a) => a.type === type && a.id === client.id))
          config.accounts.push({ type, id: client.id, name: '反向 WebSocket' })
      }
      return { ...config, online: clients, buttons: buttons.list(), failed: connections?.failed() || [] }
    },
    plugins: () => catalog(loader),
    add: (b) => apply(() => store.account(b)),
    edit: (b) => apply(() => store.account(b, false, true)),
    remove: (b) =>
      apply(() => {
        store.account(b, true)
        if (reverseTypes.includes(b.type)) {
          const bot = host[b.id]
          if (String(bot?.adapter).toLowerCase() === b.type.toLowerCase())
            bot.ws?.close(1000, 'Disconnected by operator')
        }
      }),
    toggle: (b) => apply(() => store.toggle(b)),
    saveButton: buttons.save,
    deleteButton: buttons.remove,
    contacts: qq.contacts,
    detail: qq.detail,
    messages: qq.messages,
    send: qq.send
  }
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    res.set(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' " +
        imageSources +
        "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
    )
    res.set('Cache-Control', 'no-store')
    res.set('X-Content-Type-Options', 'nosniff')
    const target = (tls ? 'https://' : 'http://') + req.headers.host
    const local =
      req.socket.remoteAddress === '127.0.0.1' &&
      /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')
    if ((!local && target !== origin) || (req.headers.origin && req.headers.origin !== target)) {
      return res.sendStatus(403)
    }
    next()
  })
  app.post(
    '/api/:action',
    (req, res, next) => {
      const supplied = Buffer.from(req.headers.authorization?.replace(/^Bearer /, '') || '')
      if (supplied.length !== token.length || !timingSafeEqual(supplied, token)) return res.sendStatus(401)
      if (!req.is('application/json')) return res.sendStatus(415)
      next()
    },
    express.json({ limit: '64kb' }),
    async (req, res, next) => {
      const name = req.params.action
      if (!Object.hasOwn(actions, name)) return res.sendStatus(404)
      try {
        const data = await actions[name](req.body)
        res.json({ data: data ?? true })
      } catch (error) {
        next(error)
      }
    }
  )
  app.use(express.static(fileURLToPath(new URL('./public/', import.meta.url))))
  app.use((err, req, res, next) => {
    const status = err instanceof InputError ? 400 : err.status === 413 ? 413 : err.status === 400 ? 400 : 500
    res
      .status(status)
      .json({ error: err instanceof InputError ? err.message : '操作失败，请检查配置与协议权限' })
  })
  const server = tls ? https.createServer(tls, app) : http.createServer(app)
  server.listen(port, tls ? '0.0.0.0' : '127.0.0.1', () => {
    if (host.prependListener) host.prependListener('message', qq.receive)
    else host.on('message', qq.receive)
    host.on('lain.webqq.sent', qq.sent)
    console.info(
      '[Lain] WebUI ' + (origin || 'http://127.0.0.1:' + server.address().port) + '  密钥文件 ' + keyfile
    )
  })
  server.on('error', (error) => console.error('[Lain] WebUI 启动失败', error.code))
  server.on('close', () => {
    host.off('message', qq.receive)
    host.off('lain.webqq.sent', qq.sent)
  })
  return server
}
