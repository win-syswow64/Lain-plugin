import { runtime, detach } from '../lib/webui/runtime.js'
import common from '../lib/common/common.js'
import WebSocket from './WebSocket.js'
import stdin from './stdin/stdin.js'
import QQSDK from './QQBot/QQSDK.js'
import QQBot from './QQBot/index.js'
import QQGuild from './QQBot/QQGuild.js'
import WeChat4u from './WeChat-Web/index.js'
import Kook from './Kook/index.js'
import Discord from './Discord/index.js'
import Milky from './Milky/index.js'
import QQBotIdMap from '../model/qqbot-id-map.js'

QQBotIdMap.install()

/** 启动HTTP服务器，加载shamrock、Com微信适配器 */
WebSocket.start()

function launch({ kind, id, config }, offline) {
  if (kind === 'QQBot') {
    for (const uid of [config.appid, 'qg_' + config.appid]) {
      if ((uid === config.appid ? config.model !== 1 : config.model !== 2) && Bot[uid] && !Bot[uid].qqbot_bot)
        throw new Error('账号已被其他连接占用')
    }
    const connection = new QQSDK(config)
    const ready = connection.start().then(async () => {
      if (connection.stopped) return
      const tasks = []
      if (config.model !== 1) tasks.push(new QQBot(connection.sdk, true).StartBot())
      if (config.model !== 2) tasks.push(new QQGuild(connection.sdk, true).StartBot())
      await Promise.all(tasks)
    })
    return {
      ready,
      async stop() {
        await connection.stop()
        for (const uid of new Set([...Bot.adapter, config.appid, 'qg_' + config.appid])) {
          const bot = Bot[uid]
          if (bot?.sdk === connection.sdk && connection.sdk) detach(Bot, uid, bot)
          const groups = bot?.__qqbotIdMapRoutes?.groups
          if (groups)
            for (const [gid, route] of groups) {
              if (String(route.qqbotSelfId) === config.appid) groups.delete(gid)
            }
        }
      }
    }
  }
  if (kind === 'Stdin') {
    const ready = stdin()
    const bot = Bot.stdin
    return {
      ready,
      stop() {
        bot?.stop()
        detach(Bot, 'stdin', bot)
      }
    }
  }
  if (kind === 'Milky') {
    const client = new Milky(config)
    return {
      stop() {
        client.stop()
        const owner = Bot[client.selfId]
        if (owner?.client === client) detach(Bot, client.selfId, owner)
      }
    }
  }
  if (kind === 'WeXin') {
    const client = Bot[id]?.lainWeChat || new WeChat4u(id, config.file)
    return {
      ready: client.ready,
      stop() {
        client.stopped = true
        client.bot?.removeAllListeners('login')
        client.bot?.removeAllListeners('message')
        client.bot?.removeAllListeners('logout')
        client.bot?.stop()
        if (client.bot && Bot[id]?.sdk === client.bot) detach(Bot, id, Bot[id])
      }
    }
  }
  const client = kind === 'Kook' ? new Kook(false) : new Discord(false)
  client.offline = offline
  return {
    ready: client.connect(config.token),
    async stop() {
      client.stopped = true
      if (kind === 'Kook') client.dispose()
      else await client.bot?.destroy()
      if (client.bot && Bot[client.id]?.sdk === client.bot) detach(Bot, client.id, Bot[client.id])
    }
  }
}

export const connections = runtime({
  launch,
  applyFlags: (flags) => WebSocket.applyFlags(flags),
  report: (name) => common.error('Lain-plugin', name + ' 连接或配置加载失败，请检查配置')
})
Bot.lain.connections = connections
await connections.reload().catch(() => {
  WebSocket.applyFlags(Object.fromEntries(Object.keys(WebSocket.path).map((k) => [k.slice(1), false])))
  common.error('Lain-plugin', '连接配置异常，请检查配置并重新加载')
})
connections.watch()

common.info('Lain-plugin', `Lain-plugin插件${Bot.lain.version}全部初始化完成~`)
common.info('Lain-plugin', 'https://gitee.com/Zyy955/Lain-plugin')
