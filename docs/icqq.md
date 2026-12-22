# Miao-Yunzai 的 icqq 适配接口

## 在插件里使用

优先使用事件携带的账号。多账号同时加入同一个群时，传入事件的账号才能确定正确的发送通道。QQBot 的被动回复、按钮和 Markdown 需要保留消息上下文。

```js
async function handle (e) {
  if (e.message_type !== 'group') return e.reply('收到')
  const group = e.bot.pickGroup(e.group_id)
  const member = group.pickMember(e.user_id)
  const name = member.info?.card || member.info?.nickname || e.sender?.nickname
  return e.reply(`收到，${name || e.user_id}`, true)
}
```

主动发送可用 `Bot[selfId].sendGroupMsg(groupId, msg)` 或 `Bot[selfId].sendPrivateMsg(userId, msg)`。全局 `Bot.pickGroup` 和 `Bot.pickFriend` 优先查宿主记录中的账号，再查主账号和已注册适配器的缓存。保留原始 ID，尤其是有前缀、前导零或超出 JavaScript 安全整数范围的字符串。

| 入口 | 行为 |
| --- | --- |
| `getGroupList()`、`getFriendList()` | 同步读取账号的 gl、fl |
| `pickGroup`、`pickFriend`、`pickUser`、`pickMember` | 同步选择联系人。严格模式依赖本地缓存，缓存不全时可能抛错 |
| `getGroupMemberList(gid, refresh)`、`getGroupMemberInfo(gid, uid, refresh)` | 异步查询。刷新能力取决于平台，列表可能只有已缓存的成员 |
| `sendGroupMsg`、`sendPrivateMsg`、`sendTempMsg` | 委托给对应联系人的发送方法。临时会话要求群员对象支持发送 |
| `setGroupBan`、`setGroupAdmin`、`setGroupCard`、`setGroupKick` | 走账号或群员方法。禁言默认 1800 秒，显式传 0 解除 |
| `e.group`、`e.friend`、`e.member` | 保留协议的原始方法，补充联系人字段和可用方法 |

## 协议边界

- OneBotV11、LLOneBot、LagrangeCore、shamrock 共用联系人缓存、引用和发送回执处理。合并转发不会插入普通引用段。
- QQBot 继续通过 QQBotIdMap、官方资料和群员 API 工作。QQGuild 把子频道映射为群，主动私信需要来源频道，可沿用 `pickFriend(uid).sendMsg(groupId, msg)`。
- Milky 支持标量和数组形式的宿主账号。消息序号属于所在会话，撤回优先调用 `e.recall()` 或对应联系人的 `recallMsg`。
- Discord、KOOK 将频道映射为群。Discord 在首次需要时建立私信通道。ComWeChat、WeXin 使用微信会话标识。stdin 只支持本地私聊。
- 平台权限、主动发送额度、撤回时限和成员可见性由协议端决定。共享层无法转发的操作会抛出 `ERR_LAIN_UNSUPPORTED`，原生适配器仍保留自己的错误和返回值。并非所有协议都能生成 icqq 的数字 seq、rand 或支持原生 QQ 登录、底层发包、讨论组和群文件系统。

## 内部结构与验证

`lib/icqq/client.js` 在账号注册时补充接口，`router.js` 处理跨账号选择，`events.js` 补充事件并按子事件到父事件的顺序分发，`onebot.js` 管理 OneBot 系公共逻辑。QQBot 专用通知和请求沿用原有分发路径。

按钮继续使用 [原按钮扩展方案](./QQBot-Buttons.md)。保留 `plugins/<插件>/lain.support.js`、`plugins/button/*.js` 和 `plugins/button/example/**` 下的扩展、优先级排序和热加载。独立按钮仓库无需迁移。

在插件根目录运行 `npm test`。测试用模拟 SDK、临时按钮文件和本地事件总线，不连接真实账号。部署后按账号验证私聊和群聊各一条、引用回复、撤回、成员查询及按钮点击，检查一次输入只触发一次通用 message 监听器。启动宿主需按原安装说明使用 `plugins/Lain-plugin` 路径并安装依赖。重启命令依赖宿主提供 PM2。
