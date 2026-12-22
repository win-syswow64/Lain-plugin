import { route } from './icqq/router.js'
import { isAdapter } from './icqq/client.js'

const CopyBot = Bot

const botMethods = {
  pickGroup,
  pickFriend,
  pickMember,
  pickUser: pickFriend
}

// Miao-Yunzai also calls these directly on the global Bot.
for (const name of [
  'sendGroupMsg', 'sendPrivateMsg', 'sendTempMsg', 'getGroupInfo', 'getStrangerInfo',
  'getGroupMemberInfo', 'getGroupMemberList', 'setGroupName', 'setGroupWholeBan',
  'setGroupBan', 'setGroupAdmin', 'setGroupCard', 'setGroupSpecialTitle',
  'setGroupKick', 'sendGroupPoke', 'setGroupLeave', 'sendGroupSign', 'sendGroupNotice'
]) {
  const list = ['sendPrivateMsg', 'getStrangerInfo'].includes(name) ? 'fl' : 'gl'
  botMethods[name] = function (id, ...args) {
    const [bot, key] = route(Bot, list, id)
    if (isAdapter(bot)) return bot[name](key, ...args)
    if (typeof CopyBot[name] === 'function') return CopyBot[name].call(this, id, ...args)
    if (bot?.[name]) return bot[name](key, ...args)
    throw new Error(`找不到 ${id} 对应的机器人：${name}`)
  }
}

Bot = new Proxy({}, {
  get (target, prop, receiver) {
    if (prop in target) return target[prop]
    if (Object.hasOwn(botMethods, prop)) return botMethods[prop]
    return Reflect.get(CopyBot, prop, receiver)
  }
})

/**
 * 得到一个群对象, 通常不会重复创建、调用
 * @param gid 群号
 * @param strict 严格模式，若群不存在会抛出异常
 * @returns 一个`Group`对象
 */
function pickGroup (gid, strict) {
  const [bot, key] = route(Bot, 'gl', gid)
  if (bot) return bot.pickGroup(key, strict)
  if (strict) throw new Error(`找不到联系人 ${gid}`)
  logger.error(`获取群对象错误：找不到群 ${logger.red(gid)}`)
}

/**
 * 得到一个好友对象, 通常不会重复创建、调用
 * @param uid 好友账号
 * @param strict 严格模式，若好友不存在会抛出异常
 * @returns 一个`Friend`对象
 */
function pickFriend (uid, strict) {
  const [bot, key] = route(Bot, 'fl', uid)
  if (bot) return bot.pickFriend(key, strict)
  if (strict) throw new Error(`找不到联系人 ${uid}`)
  logger.error(`获取好友对象错误：找不到好友 ${logger.red(uid)}`)
}

/**
 * 得到一个群员对象, 通常不会重复创建、调用
 * @param gid 群员所在的群号
 * @param uid 群员的账号
 * @param strict 严格模式，若群员不存在会抛出异常
 * @returns 一个`Member`对象
 */
function pickMember (gid, uid, strict) {
  const [bot, key] = route(Bot, 'gl', gid)
  if (isAdapter(bot)) return bot.pickMember(key, uid, strict)
  if (uid == 88888) {
    let nickname = 'Yunzai-Bot'
    return {
      group_id: gid,
      user_id: uid,
      nickname,
      card: nickname,
      sex: 'female',
      age: 6,
      join_time: '',
      last_sent_time: '',
      level: 1,
      role: 'member',
      title: '',
      title_expire_time: '',
      shutup_time: 0,
      update_time: '',
      area: '南极洲',
      rank: '潜水'
    }
  }
  const group = Bot.pickGroup(gid, strict)
  if (group) return group.pickMember(uid, strict)
  logger.error(`获取群员对象错误：从群 ${logger.red(gid)} 中找不到群员 ${logger.red(uid)}`)
}
