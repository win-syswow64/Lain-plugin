import assert from 'node:assert/strict'
import test from 'node:test'
import QQBotIdMap from '../model/qqbot-id-map.js'
import GroupMembers from '../adapter/QQBot/GroupMembers.js'
import { installQQBotAPIPolicy } from '../adapter/QQBot/APIPolicy.js'

const appid = '123456789'
const key = id => `${appid}-${id}`
function fixture (respond = async url => ({ data: url.endsWith('/member_blacklist') ? { fail_openids: [] } : { remove_members_result: 'success' } }), policy = false) {
  QQBotIdMap.loaded = true
  QQBotIdMap.saveSoon = () => {}
  QQBotIdMap.data = { users: { [appid]: {
    [key('MEMBER_A')]: { user_openid: key('MEMBER_A'), qq: 10001, groups: { [key('GROUP')]: {} } },
    [key('MEMBER_B')]: { user_openid: key('MEMBER_B'), qq: 10002, groups: { [key('GROUP')]: {} } },
    [key('OTHER')]: { user_openid: key('OTHER'), qq: 10003, groups: { [key('OTHER_GROUP')]: {} } }
  } }, groups: { [appid]: { [key('GROUP')]: { group_openid: key('GROUP'), group_qq: 20001 } } },
  bots: { [appid]: { qq_self_id: 30001 } }, features: {}, enabled_groups: {} }
  const member = id => ({ member_openid: id })
  globalThis.Bot = {
    [appid]: { gml: new Map([[key('GROUP'), new Map([[10001, member('MEMBER_A')], [10002, member('MEMBER_B')]])]]) },
    30001: { gml: new Map([[20001, new Map([[10001, member('MEMBER_A')], [10002, member('MEMBER_B')]])]]) }
  }
  const warnings = []
  globalThis.logger = { warn: message => warnings.push(message) }
  const calls = []
  const sdk = { config: { appid }, request: { post: async (url, body) => { calls.push({ url, body }); return await respond(url, body) } } }
  if (policy) installQQBotAPIPolicy(sdk)
  const adapter = {
    id: appid, sdk,
    stripQQBotId: id => QQBotIdMap.stripSelfId(id, appid),
    formatQQBotId: id => key(QQBotIdMap.stripSelfId(id, appid)),
    resolveOpenid: async (id, type) => {
      const raw = QQBotIdMap.stripSelfId(id, appid)
      if (!raw) throw new Error('缺少 OpenID')
      return type === 'group' && raw === '20001' ? 'GROUP' : raw
    }
  }
  const members = new GroupMembers(adapter)
  members.cache.set('GROUP', { members: [member('MEMBER_A'), member('MEMBER_B')], expires: Date.now() + 30000 })
  members.observed.set('GROUP:MEMBER_A', member('MEMBER_A'))
  return { members, calls, sdk, warnings }
}

test('remove sends only member_openids and resolves/deduplicates QQ IDs in the current group', async () => {
  const { members, calls } = fixture()
  const result = await members.remove(20001, [10001, key('MEMBER_A'), 'MEMBER_A'])
  assert.deepEqual(result, { remove_members_result: 'success' })
  assert.deepEqual(calls, [{ url: '/v2/groups/GROUP/batch_remove_members', body: { member_openids: ['MEMBER_A'] } }])
  assert.equal(members.cache.has('GROUP'), false)
  assert.equal(members.observed.has('GROUP:MEMBER_A'), false)
  assert.equal(Bot[30001].gml.get(20001).has(10001), false)
  assert.equal(Bot[30001].gml.get(20001).has(10002), true)
})

test('kick-and-block removes first, invalidates member caches, then uses the separate blacklist endpoint', async () => {
  const { members, calls } = fixture(async url => {
    if (url.endsWith('/member_blacklist')) {
      assert.equal(members.cache.has('GROUP'), false)
      assert.equal(Bot[appid].gml.get(key('GROUP')).has(10001), false)
      return { data: { fail_openids: [] } }
    }
    return { data: { remove_members_result: 'success' } }
  })
  await members.remove('GROUP', [10001], true)
  assert.deepEqual(calls, [
    { url: '/v2/groups/GROUP/batch_remove_members', body: { member_openids: ['MEMBER_A'] } },
    { url: '/v2/groups/GROUP/member_blacklist', body: { op: 'add', member_openids: ['MEMBER_A'] } }
  ])
})

for (const [code, permission, hint] of [[40103011, 'bot', /WEB 管理端/], [40103012, 'group', /群主/]]) {
  test(`${code} keeps the permission location and code for HTTP 200 business failures`, async () => {
    const { members, calls, warnings } = fixture(async () => ({ status: 200, data: { err_code: code, message: '操作失败' } }), true)
    await assert.rejects(members.remove('GROUP', [10001], true), error =>
      error.code === code && error.qqbot_remove_permission === permission &&
      error.qqbot_whitelist_denied === false && hint.test(error.message) && !!error.cause)
    assert.equal(calls.length, 1)
    assert.equal(members.cache.has('GROUP'), true)
    assert.equal(Bot[30001].gml.get(20001).has(10001), true)
    assert.equal(warnings.length, 0)
  })
}

test('SDK errors containing only code(...) still become readable removal permission errors', async () => {
  const original = new Error('request failed with code(40103012): 操作失败')
  const { members } = fixture(async () => { throw original })
  await assert.rejects(members.remove('GROUP', 'MEMBER_A'), error => error.code === 40103012 && error.cause === original && /群主/.test(error.message))
})

test('empty/oversized batches, invalid flags and a QQ bound only in another group never send', async () => {
  const { members, calls } = fixture()
  await assert.rejects(members.remove('GROUP', []), /1 至 20/)
  await assert.rejects(members.remove('GROUP', Array.from({ length: 21 }, (_, i) => `MEMBER_${i}`)), /1 至 20/)
  await assert.rejects(members.remove('GROUP', ['MEMBER_A'], 'true'), /布尔值/)
  await assert.rejects(members.remove('GROUP', [10003]), /尚未绑定当前群/)
  assert.equal(calls.length, 0)
})

test('network and malformed success responses do not invalidate caches or start blacklisting', async () => {
  const timeout = new Error('timeout')
  const first = fixture(async () => { throw timeout })
  await assert.rejects(first.members.remove('GROUP', ['MEMBER_A'], true), error => error === timeout)
  assert.equal(first.calls.length, 1)
  assert.equal(first.members.cache.has('GROUP'), true)
  const second = fixture(async () => ({ data: {} }))
  await assert.rejects(second.members.remove('GROUP', ['MEMBER_A'], true), /未返回 success/)
  assert.equal(second.calls.length, 1)
  assert.equal(second.members.cache.has('GROUP'), true)
})

test('business error codes are retained even without the installed SDK policy', async () => {
  const { members } = fixture(async () => ({ status: 200, data: { code: 40103011, message: '操作关闭' } }))
  await assert.rejects(members.remove('GROUP', 'MEMBER_A'), error => error.code === 40103011 && /WEB 管理端/.test(error.message))
})

test('a subset of blacklist failures reports partial success with the exact removed and failed members', async () => {
  const { members, calls } = fixture(async url => ({ data: url.endsWith('/member_blacklist')
    ? { fail_openids: ['MEMBER_B'] } : { remove_members_result: 'success' } }))
  await assert.rejects(members.remove('GROUP', [10001, 10002], true), error => {
    assert.equal(error.qqbot_partial_success, true)
    assert.equal(error.qqbot_operation_stage, 'blacklist')
    assert.equal(error.qqbot_blacklist_result_unknown, false)
    assert.deepEqual(error.removed_member_openids, ['MEMBER_A', 'MEMBER_B'])
    assert.deepEqual(error.failed_member_openids, ['MEMBER_B'])
    assert(error.cause)
    return true
  })
  assert.equal(calls.length, 2)
  assert.equal(members.cache.has('GROUP'), false)
})

test('a blacklist timeout reports unknown results without repeating the removal', async () => {
  const timeout = Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })
  const { members, calls } = fixture(async url => {
    if (url.endsWith('/member_blacklist')) throw timeout
    return { data: { remove_members_result: 'success' } }
  })
  await assert.rejects(members.remove('GROUP', ['MEMBER_A'], true), error =>
    error.qqbot_partial_success && error.qqbot_blacklist_result_unknown && error.cause === timeout && /未能确认成功/.test(error.message))
  assert.equal(calls.length, 2)
  assert.equal(members.cache.has('GROUP'), false)
})

test('11253 preserves the API-specific access hint for removal and for post-removal blacklisting', async () => {
  const first = fixture(async () => ({ data: { code: 11253, message: '应用无接口访问权限' } }), true)
  await assert.rejects(first.members.remove('GROUP', 'MEMBER_A'), error => error.code === 11253 && error.qqbot_whitelist_denied && /暂无移除群成员接口权限/.test(error.message))
  const second = fixture(async url => ({ data: url.endsWith('/member_blacklist')
    ? { code: 11253, message: '应用无接口访问权限' } : { remove_members_result: 'success' } }), true)
  await assert.rejects(second.members.remove('GROUP', 'MEMBER_A', true), error =>
    error.qqbot_partial_success && error.code === 11253 && /暂无操作群黑名单接口权限/.test(error.message) && error.cause.qqbot_whitelist_denied)
})

test('ICQQ kick signatures return true only after all requested operations have succeeded', async () => {
  const { members, calls } = fixture()
  assert.equal(await members.kick('GROUP', 10001, '兼容理由', true), true)
  assert.deepEqual(calls[0].body, { member_openids: ['MEMBER_A'] })
  const second = fixture()
  assert.equal(await second.members.kick('GROUP', 10001, true), true)
  assert.equal(second.calls[1].body.op, 'add')
})

test('operation switches remain errors even for an optional SDK call', async () => {
  const { sdk } = fixture(async () => ({ data: { code: 40103011, message: '操作失败' } }), true)
  await assert.rejects(sdk.request.post('/v2/groups/GROUP/batch_remove_members', { member_openids: ['MEMBER_A'] }, { qqbotOptional: true }),
    error => error.code === 40103011 && error.qqbot_remove_permission === 'bot')
})
