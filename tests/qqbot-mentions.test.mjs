import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import EventIndex from 'qq-group-bot/lib/event/index.js'
import QQBotIdMap from '../model/qqbot-id-map.js'
import { normalizeMentions, isAtAll } from '../adapter/QQBot/Mentions.js'

// Exercise the installed SDK and the adapter without logging in or dispatching commands.
function methods (file, names) {
  const source = fs.readFileSync(new URL('../adapter/QQBot/' + file, import.meta.url), 'utf8')
  return names.map(name => {
    const start = source.indexOf('  ' + name)
    const end = source.indexOf('\n  }', start)
    assert(start >= 0 && end > start, name)
    return source.slice(start, end + 4)
  }).join('\n')
}
const SDK = new Function('EventIndex', 'normalizeMentions', 'isAtAll',
  'return class QQSDK {' + methods('QQSDK.js', ['static wrapMessageParser', 'static getMessageReference']) + '}'
)(EventIndex, normalizeMentions, isAtAll)
SDK.wrapMessageParser('message.group')
const parse = EventIndex.EventParserMap.get('message.group')
const Adapter = new Function('isAtAll', 'return class {' + methods('index.js', [
  'normalizeIncomingMessage(', 'defineIncomingMsg(', 'normalizeMsgText(', 'normalizeCommandText(',
  'collapseRepeatedCommandText(', 'escapeRegExp(', 'rememberButtonCommand('
]) + '}')(isAtAll)
const adapter = new Adapter()
adapter.id = '123456'
const bot = { self_id: '876543', uin: adapter.id, removeAt () {}, logger: { info () {} } }
const self = { member_openid: 'SELF', bot: true, is_you: true, scope: 'single' }
const other = { member_openid: 'OTHER', member_nickname: '小明', is_you: false, scope: 'single' }

function incoming (content, mentions, extra = {}) {
  const data = parse.call(bot, 'message.group', {
    qqbot_event_type: 'GROUP_MESSAGE_CREATE', group_openid: 'ROOM', group_id: 'ROOM',
    author: { id: 'SENDER', member_openid: 'SENDER' }, content, mentions, ...extra
  })
  const e = { ...data, data, self_id: adapter.id, tiny_id: data.self_id }
  e.message = normalizeMentions(e.message, e.mentions)
  adapter.normalizeIncomingMessage(e, data.self_id)
  adapter.normalizeIncomingMessage(e, data.self_id)
  adapter.defineIncomingMsg(e)
  adapter.rememberButtonCommand(e)
  return e
}

// Mirror the text/at branches of Miao-Yunzai dealMsg.
function dealMsg (e) {
  for (const item of e.message) {
    if (item.type === 'text') e.msg = (e.msg || '') + item.text.replace(/^\s*[＃井#]+\s*/, '#').replace(/^\s*[\\*※＊]+\s*/, '*').trim()
    if (item.type === 'at') e.at = item.id || item.qq
  }
}

test('full group self mention is a routing flag only, including SDK <@!id> and empty commands', () => {
  for (const content of ['<@SELF> #菜单', '<@!SELF> #菜单', '#菜单<@SELF>', '<@SELF>', '<@!SELF>']) {
    const e = incoming(content, [self])
    assert.equal(e.atme, true)
    assert.equal(e.atBot, true)
    assert.deepEqual(QQBotIdMap.getAtList(e, 'qqbot'), [])
    dealMsg(e)
    assert.equal(e.at, undefined)
    assert.equal(e.msg, content.includes('#') ? '#菜单' : '')
    assert.equal(e.raw_message, e.msg)
    assert.equal(e.user_id, 'SENDER')
  }
})

test('other users remain targets, body is not appended twice before or after QQ mapping', () => {
  for (const content of ['<@OTHER> xxxx', '<@!OTHER> xxxx', '<@SELF> <@OTHER> xxxx', '<@OTHER> xxxx<@SELF>']) {
    for (const mapped of [false, true]) {
      const e = incoming(content, [other, ...(content.includes('SELF') ? [self] : [])])
      assert.equal(e.atme, content.includes('SELF'))
      assert.deepEqual(QQBotIdMap.getAtList(e, 'qqbot').map(x => x.id), ['OTHER'])
      if (mapped) QQBotIdMap.applyAtMappings(e, { '123456-OTHER': 30001 })
      QQBotIdMap.finalizeICQQMessageFields(e)
      dealMsg(e)
      assert.equal(e.at, mapped ? 30001 : 'OTHER')
      assert.equal(e.msg, 'xxxx')
      assert.equal(e.qqbot_button_command, 'xxxx')
      assert.equal(e.raw_message.split('xxxx').length, 2)
      assert.doesNotMatch(e.raw_message, /SELF|^\s/)
    }
  }
})

test('interleaved text and mentions do not duplicate command fragments or strip literal @digits', () => {
  const spaced = incoming('查询 <@OTHER> 积分', [other])
  QQBotIdMap.applyAtMappings(spaced, { '123456-OTHER': 30001 })
  QQBotIdMap.finalizeICQQMessageFields(spaced)
  dealMsg(spaced)
  assert.equal(spaced.msg, '查询  积分')
  assert.equal(spaced.raw_message, '查询 @30001 积分')
  const e = incoming('查询<@OTHER>积分 @12345', [other])
  QQBotIdMap.applyAtMappings(e, { '123456-OTHER': 30001 })
  dealMsg(e)
  assert.equal(e.msg, '查询积分 @12345')
  assert.equal(e.at, 30001)
  e.msg = '#新命令'
  assert.equal(e.msg, '#新命令')
})

test('keep @all, other bots and targets on GROUP_AT_MESSAGE_CREATE, align paired native mentions', () => {
  const e = incoming('<@all> <@OTHER> 测试', [{ scope: 'all' }, { ...other, bot: true }], {
    qqbot_event_type: 'GROUP_AT_MESSAGE_CREATE'
  })
  assert.equal(e.atme, true)
  assert.equal(e.atall, true)
  assert.deepEqual(e.message.filter(x => x.type === 'at').map(x => x.qq), ['all', 'OTHER'])
  const native = { self_id: 20001, message: [{ type: 'at', qq: 20001 }, { type: 'at', qq: 30001 }] }
  assert.deepEqual(QQBotIdMap.getAtList(native, 'qq').map(x => x.id), ['30001'])
})
