# QQBot 接入与使用

本文按 QQ 机器人官方“启动接入”文档同步，并补充 Lain-plugin 当前支持的群聊、C2C 私聊和配置方式。

> 本文于 **2026-12-25** 对照官方[变更记录](https://bot.q.qq.com/wiki/develop/api-v2/changelog.html)核对，已适配 **2026-11-17** 的群消息私聊回复与回复限制调整，以及 **2026-11-27** 的群撤回错误码更新。此前的用户资料、昵称、头像、群内昵称及群统一标识更新继续支持。接入流程见官方[启动接入](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/getting-started.html)。

## 2026 年 12 月更新

### 戳一戳与 ICQQ

[全量群消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_message_create.html)、[群 @ 消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_at_message_create.html)和[单聊消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/c2c_message_create.html)中的 `message_type=104` 转为通知。戳一戳文案不进入命令匹配。显式设置 `groupAllMsg: false` 时，全量推送中只处理戳到本机器人的事件。

| 事件 | operator_id | target_id | user_id |
| --- | --- | --- | --- |
| `notice.group.poke` | 发起群员 | 被戳群员 | 与 target_id 相同 |
| `notice.friend.poke` | 发起人 | 被戳者 | 私聊好友 |

判断机器人是否被戳使用 `e.target_id === e.self_id`。群成员的 `bot` 表示机器人身份，`is_you` 才表示当前机器人。已有绑定按账号和群转换，未绑定的成员保留带应用前缀的 OpenID。原始双方资料保存在 `e.nudge.from`、`e.nudge.to`，原始消息保存在 `e.qqbot_payload`。

```js
// 在 Miao-Yunzai 的 notice.group.poke 处理函数中
if (e.target_id === e.self_id) {
  await e.reply('收到啦')
}
```

`e.reply` 使用本次消息 ID 被动回复，受官方消息时效及权限限制。官方文档未提供主动戳人接口，QQBot 的 `group.pokeMember()` 返回 `false`。

### 已下线接口

12 月 23 日下线的频道日程列表、详情、创建、修改、删除，以及此前下线的频道公告创建和删除请求，均在适配器中以 `QQBOT_API_RETIRED` 拒绝。子频道公告与 QQ 群公告查询保留。

### 自动建议与权限通知

按 12 月 11 日、18 日的官方变更适配。[单聊自动建议](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_messages.post.html)支持文本和 Markdown，每条消息 1 至 3 项，每项最多 20 个字符。点击建议会向机器人发送文本。原有按钮、键盘和按钮扩展加载方式保持不变。

```js
// 单聊场景，以下三种用法按需选择
await e.replyWithSuggestions('请选择', ['查看详情', '返回'])
await e.friend.sendMsg('请选择', { suggest_prompt: [{ text: '继续' }] })
const stream = await e.friend.openStream()
await stream.update('查询中')
await stream.complete('查询中…结果如下', ['下一页', '结束'])
```

[流式单聊](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_stream_messages.post.html)只在末帧发送建议。需要自行生成建议时，先用 update 发送正文，生成建议后再调用 complete。已结束的流不能追加建议。

```js
// 群场景，首屏可能包含 type 为 instruction 的入群须知
const page = await e.group.getAnnouncements({ limit: 10 })
if (page.next_cursor) {
  const next = await e.bot.getGroupAnnouncements(e.group_id, { cursor: page.next_cursor, limit: 10 })
}
const { owner_openid, owner_union_openid } = await e.group.renew()
const { admin_permissions } = await e.group.getBotState()
```

[群公告](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_announces.get.html)每页最多 50 项。保留原始群主标识及 [群权限](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_bot_state.get.html)的授权状态。群公告查询不依赖已下线的频道公告写接口。

| 官方事件 | 云崽事件 |
| --- | --- |
| GROUP_BOT_PROACTIVE_MSG_CHANGE | notice.group.proactive_msg_change |
| GROUP_BOT_RECV_SCOPE_CHANGE | notice.group.recv_scope_change |
| GROUP_MEMBER_ROLE_CHANGE | notice.group.admin |
| GROUP_BOT_PERMISSION_CHANGE | notice.group.permission_change |

变更会清除对应的群状态缓存。原始字段保留在事件中。群接收范围通知和机器人进群通知可用 e.reply 复用官方事件 ID。群接收范围统一使用 `GROUP_BOT_RECV_SCOPE_CHANGE`，忽略已下线的 `GROUP_MSG_RECEIVE` 和 `GROUP_MSG_REJECT`。好友接收开关仍然有效。

按[调用指南](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/api-call-guide.html)，40011027 触发一次凭证刷新。50000000 至 59999999 仅对查询和具有 msg_id、msg_seq 的消息按指数退避加随机延时重试，合计最多重试 3 次。原请求保持去重键，普通限流、权限拒绝和结果未知的超时不自动重发。

## 官方接入准备

1. 在 [QQ 开放平台](https://q.qq.com/) 注册并创建机器人。
2. 在开发设置中获取机器人 `AppID` 与 `AppSecret`。`AppID` 是机器人 ID，`AppSecret` 用于申请访问凭证。
3. 按官方 [获取访问凭证](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/access-token.html) 文档使用 Access Token。官方已经废弃 `Token` 鉴权，不要再把旧 Token 当作当前鉴权凭证。
4. 按需选择官方 SDK 示例：[Go](https://github.com/tencent-connect/botgo)、[Python](https://github.com/tencent-connect/botpy)、[Node.js](https://github.com/tencent-connect/qqbot-nodejs)。SDK 只作为接入参考，能力和限制以 QQ 机器人官方文档为准。

## 在 Miao-Yunzai 中添加机器人

在 QQ 开放平台创建机器人后，在 Miao-Yunzai 控制台执行以下指令。请将示例值替换为自己的凭证，不要公开 AppSecret。

```text
#QQ群设置 0:1:你的AppID::你的AppSecret
```

配置格式：

```text
#QQBot设置 沙盒:私域:AppID:旧Token占位:AppSecret
```

- `沙盒`、`私域` 使用 `1` 或 `0`，沿用插件现有配置指令的字段顺序。
- 官方 Token 已废弃。适配器为兼容旧配置保留了第四个字段；无需填写时保留两个冒号，例如 `AppID::AppSecret`。
- `#QQBot设置` 同时连接 QQ 群与频道；`#QQ群设置` 只连接 QQ 群；`#QQ频道设置` 只连接频道。
- 默认群模式只订阅“群 @ 机器人”消息。需要收取机器人所在群的全量消息时，在配置末尾添加第 7 个字段 `1`，并确保开放平台已给机器人开通对应事件权限。例如：

  ```text
  #QQ群设置 0:0:你的AppID::你的AppSecret::1
  ```

  第 6 个字段是 WebHook 开关；没有使用 WebHook 时填 `0`，再用第 7 个字段启用群全量消息。`#QQBot账号` 会显示这一配置。
- 查询已添加账号：`#QQBot账号`。再次使用相同指令可删除对应账号配置，重启后生效。

凭证会写入 Lain-plugin 的 `config/token.yaml`。该文件包含密钥，请勿提交到公开仓库或粘贴到公开聊天中。

## 连接方式与高级配置

默认使用 WebSocket 长连接。若要使用 QQ 开放平台的 WebHook，在配置的第 6 个字段填入 `webhook`（也接受 `1`、`yes` 或 `on`）：

```text
#QQ群设置 0:1:你的AppID::你的AppSecret:webhook
```

WebHook 模式不启动 WebSocket，只保留 Access Token 刷新和 HTTP 事件接收。将 QQ 开放平台的回调地址指向实例的公开地址加 `/QQBot`，并确保反向代理保留 `X-Bot-Appid` 请求头；URL 验证和事件分发由适配器处理。公开部署时必须填写正确的 `AppSecret`，并只将 `/QQBot` 暴露给可信的回调入口。

设置命令中各字段的含义如下：

| 字段 | 含义 |
| --- | --- |
| 1 | 沙盒开关：`1` 开启，`0` 关闭 |
| 2 | 频道私域/公域模式：`1` 私域，`0` 公域；不代表QQ群全量消息 |
| 3 | `AppID` |
| 4 | 旧版 Token 占位字段，当前鉴权不再使用 |
| 5 | `AppSecret` |
| 6 | WebHook 开关；不用 WebHook 时填 `0` |
| 7 | 群全量消息开关；填 `1` 后额外订阅 `GROUP_MESSAGE_CREATE` |

也可以在 `config/token.yaml` 对已创建的账号设置高级选项，修改后重启生效：

```yaml
token:
  "你的AppID":
    maxRetry: 10       # WebSocket 连续失败重试次数；0 表示不限次数
    timeout: 10000     # OpenAPI 和文件分片请求超时，单位毫秒
    toCallback: true   # QQGuild 频道兼容选项；QQ群/C2C 的 callback 始终是回调
    qqImageHost: true  # 官方 Markdown 图片素材图床开关；默认开启
    silk: false       # 可选 Silk 转码，默认关闭；MP3/WAV/OGG 等直接上传
    other:
      Prefix: true     # 将 /命令转换为 #命令
```

`groupAllMsg` 控制本地是否处理未提及机器人的全量群消息；`allMsg` 控制的是频道消息范围。两者不要混用。

## 消息、Markdown 与媒体

QQBot 每个 AppID 可以单独选择消息格式。默认 `raw` 使用原生 Markdown；`legacy` 使用普通文本/媒体，按钮转为可复制的文字指令提示；模板模式使用已申请的模板 ID。`e.reply()`、`e.markdown()`、主动群/私聊发送以及回调回复共用同一发送策略。

由主人发送以下命令，配置立即生效并保存在 `config/config/token.yaml`。机器人标识可以填写 AppID 或通过 `#绑定机器人qq` 保存的机器人 QQ 号；在 QQBot 会话中可省略标识：

```text
#QQBotMD AppID:raw
#QQBotMD AppID:legacy
#QQBotMD AppID:模板ID:标题参数名,正文参数名
#QQBotMD AppID:template:模板ID:标题参数名,正文参数名
#QQBot小按钮 AppID:true
#QQBotmicro AppID:false
```

也可为对应账号填写 YAML：

```yaml
markdown:
  mode: raw              # raw / legacy / template
  templateId: "模板ID"   # template 模式必需；raw 失败时也可降级到此模板
  params: [title, text]   # 参数名，不是参数正文
smallbtn: false
```

模板参数按正文各行顺序填写，最后一个参数接收剩余正文，空参数使用空格填充。本地格式转换失败可尝试其他格式，官方 API 已明确拒绝时不再切换格式重发。已发送成功的片段不会重复发送，超时等无法确定服务端是否已接收的错误不自动重发。只对成功发送的官方消息计数。模板和原生按钮仍需要账号对应权限。

```js
await e.markdown('# 查询结果\n已完成。')

await e.markdown('请选择操作：', {
  buttons: [[
    { label: '查看详情', data: '#详情' },
    { label: '返回帮助', data: '#帮助' }
  ]]
})
```

有关按钮自动附加、交互类型、mqqapi 内联命令转换，以及自定义底部按钮扩展文件，请看[QQBot 按钮使用与开发](./QQBot-Buttons.md)。

媒体支持服务器可读取的本地文件、Buffer、base64 和公网 URL，由适配器读取后上传到对应的官方接口。音频和视频直接走富媒体上传，不需要先上传公网图床；静态图片可使用官方素材库或配置的图床。音频默认不调用云转码或 FFmpeg，详见下文的 Silk 转码开关。

## 用户、群资料与 ICQQ 兼容字段（2026-11-16）

官方新增 [获取用户基本信息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_info.get.html) `GET /v2/users/{user_openid}/info`，返回 `username`、`avatar`、`union_openid` 和 `allow_proactive_msg`。`union_openid` 在绑定第三方应用时有效，未返回时保留空串；主动推送许可是布尔值，`false` 会原样保留，尚未查询时为 `undefined`。

[获取群基本信息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_info.get.html)新增 `union_group_openid`。群资料同时保留群名、简介、分类、标签和人数，并映射为 ICQQ 的 `group_name`、`group_memo`、`member_count`；官方未提供的群主 QQ 号、人数上限、性别、年龄等字段使用兼容默认值，不推测真实值。

```js
const bot = Bot['你的AppID']

// 参数可用当前应用的 OpenID，或已建立对应身份绑定的 QQ 号、群号。
const user = await bot.getUserInfo('C2C用户OpenID')
const sameUser = await bot.getFriendInfo('C2C用户OpenID')
const simple = await bot.getStrangerInfo('C2C用户OpenID')
const group = await bot.getGroupInfo('群OpenID')

// 当前会话对象：getInfo() 默认使用有效查询缓存，renew() 强制刷新。
if (e.isPrivate) {
  const info = await e.friend.getInfo()
  await e.friend.getSimpleInfo()
  await e.friend.renew()
  console.log(info.nickname, info.avatar, info.union_openid, info.allow_proactive_msg)
} else if (e.isGroup) {
  await e.group.renew()
  console.log(e.group.name, e.group.info.member_count, e.group.union_group_openid)
  console.log(e.sender.nickname, e.sender.card, e.member.info.avatar)
}
```

Bot 级 `getUserInfo`、`getFriendInfo`、`getStrangerInfo` 共用用户基本信息接口；`getStrangerInfo` 是方法名兼容，不会绕过官方好友关系限制。第二个参数 `true` 可跳过查询缓存，例如 `bot.getGroupInfo(groupId, true)` 或 `friend.getInfo(true)`。群/好友对象的 `.info` 和显示属性读取已知资料，读取本身不发起请求。

| 官方信息来源 | ICQQ / 云崽入口 |
| --- | --- |
| 用户资料、消息发送者的 `username` | `sender.nickname`、`friend.nickname`、对应 `.info.nickname` |
| 群消息发送者的 `member_nickname` | `sender.card`、`member.card`、`member.info.card`；允许空串表示没有群名片 |
| `avatar` | `sender.avatar`、`friend.info.avatar`、`member.info.avatar`，`getAvatarUrl()` 优先返回官方头像原图 |
| `union_openid` | `e.union_openid`、`sender.union_openid`、好友/成员 `.info.union_openid` |
| `union_group_openid` | 群消息/进退群通知的同名字段、`group.union_group_openid`、`group.info.union_group_openid` |
| 群资料的 `group_member_num` | `group.info.member_count`，同时保留原字段 |
| 群资料的 `group_finger_memo` | `group.info.group_memo`，同时保留原字段 |
| 群资料的 `group_class_text`、`group_tags` | `group.info` 中保留同名字段 |
| 用户资料的 `allow_proactive_msg` | `friend.allow_proactive_msg`、`friend.info.allow_proactive_msg` |

依据官方[单聊事件](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/c2c_message_create.html)、[群 @ 事件](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_at_message_create.html)和[全量群事件](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_message_create.html)，接收消息时直接更新发送者资料，不额外查询用户接口。`mentions` 中的群内昵称用于 `at` 段的显示文字。头像缺失或旧事件返回空昵称时复用已知资料；没有资料时使用原头像规则和空资料。官方头像链接是原图，`getAvatarUrl(size)` 的尺寸参数不会修改它。

启用 ICQQ 身份兼容后，实时官方资料优先于配对得到的旧 ICQQ 事件资料；相关字段也会写入 QQBot 与兼容 Bot 的 `fl`、`gl`、`gml` 缓存，已绑定用户和群的资料会随现有映射文件保存。`gml` 中由事件积累的成员只是已知成员，并不表示完整群成员列表；获取完整列表仍需调用成员列表接口及通过其权限检查。

群成员 OpenID 和 C2C 用户 OpenID 分开使用。数字 QQ 查询用户资料要求有 C2C 绑定，不能用群成员 OpenID 代替。`union_openid` / `union_group_openid` 仅作为关联资料保留，不作为 QQ 号、群号或发送目标，也不会据此自动开启身份转换或绑定其他应用的群。

用户资料查询结果默认缓存 **30 秒**，群资料缓存 **60 秒**，同一对象的并发查询合并为一次请求。官方频率为用户接口 **10 QPS**、群资料接口 **30 QPS**；大量跨对象查询仍须由调用方控制频率，强制刷新不受本地缓存保护。接收资料不延长查询缓存有效期。`40184001` 会报“用户与机器人无好友关系”；`11253` 沿用下文的权限提示；网络错误、限流及不完整响应正常抛出，不返回旧资料伪装查询成功。

## 白名单接口的异常处理

按当前官方文档的“仅白名单机器人可用”和“内邀接入”标记，适配器统一处理以下 6 个 API。批量移除成员接口使用下文说明的两级开关权限，另行处理：

| 方法 | 接口 | 功能 |
| --- | --- | --- |
| GET | `/v2/groups/{group_openid}/info` | 群基本信息 |
| GET | `/v2/groups/{group_openid}/bot_state` | 机器人群内状态 |
| GET | `/v2/groups/{group_openid}/members` | 成员列表 |
| GET | `/v2/groups/{group_openid}/members/{member_openid}` | 成员详情 |
| GET | `/v2/groups/{group_openid}/member_blacklist` | 查询黑名单 |
| POST | `/v2/groups/{group_openid}/member_blacklist` | 操作黑名单 |

统一策略处理 HTTP 请求失败及 HTTP 200 中的非零业务错误码，不会把异常响应当作成功数据。同一机器人、方法、接口与错误每分钟记录一份样例，日志前缀为 `[QQBot 白名单接口异常留样]`，包含 AppID、接口模板、错误码、可取得的 HTTP 状态、错误文字与追踪 ID；不记录凭据、请求体或成员资料。

生产环境 API 与 access token 获取使用官方统一地址 `https://api.bot.qq.com`；显式开启的 SDK 沙箱仍使用原沙箱地址。错误处理同时识别新版 `err_code` 和旧版 `code`，并在旧 SDK 丢弃响应前保留 HTTP 状态、错误码与 TraceID，详见官方[API 调用指南](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/api-call-guide.html)。

接收消息时查询群状态属于可选接口，失败返回未知状态，消息仍正常分发。失败状态短暂缓存 10 秒，避免每条消息重复请求。功能必须依赖该接口时，例如查询管理员身份、禁言前确认权限、主动消息或文件发送前确认推送权限，调用仍会失败。官方 `11253` 或明确的白名单拒绝文字会转换为“当前机器人暂无xx接口权限”，其中 xx 为接口功能，例如“当前机器人暂无获取群成员列表接口权限”。网络故障、限流、字段不完整及普通权限不足保留各自原因。

普通消息命令和回调按钮执行期间，适配器自动通过当前消息的 `e.reply()` 发送权限提示；群聊、私聊分别保存各自的异步上下文，并在同一次消息处理中按接口去重。即使没有列在上表中，其他 SDK 接口返回 `11253` 时也使用相同提示，未知接口以路径表示功能。可选后台查询只留日志，不自动回复。脱离消息上下文的定时任务、控制台或主动 API 调用仍抛出错误，由调用者决定提示发送到哪里。

```js
// 可选状态查询：失败返回 null，只记录日志。
const state = await bot.getGroupBotState(groupOpenid, { required: false })
if (state) console.log(state.recv_msg_setting)

// 功能必需的查询：插件应把返回的错误文字通过当前消息上下文回复。
try {
  const isAdmin = await e.group.isAdmin()
  await e.reply(isAdmin ? '机器人是群管理员' : '机器人不是群管理员')
} catch (error) {
  if (!error.qqbot_user_notified) await e.reply(error.message)
}
```

自定义 SDK 调用中，可选白名单请求可以传 `qqbotOptional: true`。失败响应为 `{ data: null, qqbot_api_error: Error }`，必须先检查错误或空数据；未标记可选的调用默认属于功能必需调用，失败拒绝 Promise。该选项作用于上表 API，以及其他接口返回的 `11253`。SDK 的 HTTP 200 非零业务错误码也会拒绝 Promise，避免把失败数据视为成功。

```js
const response = await bot.sdk.request.get(
  `/v2/groups/${groupOpenid}/info`,
  { qqbotOptional: true }
)
if (response.data) console.log(response.data.group_name)
```

接口范围和错误码依据官方[群基本信息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_info.get.html)、[群内状态](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_bot_state.get.html)、[成员列表](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_members.get.html)、[成员详情](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_members_member_openid.get.html)、[批量移除](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_batch_remove_members.post.html)、[黑名单查询](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_member_blacklist.get.html)与[黑名单操作](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_member_blacklist.post.html)。入群自动审批策略中的 QQ 号码白名单是群管理数据，与这里的接口访问白名单不同。

## 群成员进退群通知

群聊模式自动订阅 `GROUP_MEMBER_EVENT (1 << 24)` 和 `GROUP_AND_C2C_EVENT (1 << 25)`，WebSocket 与 WebHook 都使用同一解析路径。

| 官方事件 | ICQQ / YunZai 通知 | `user_id` 的含义 |
| --- | --- | --- |
| `GROUP_MEMBER_ADD` | `notice.group.increase` | 加入的成员 |
| `GROUP_MEMBER_REMOVE` | `notice.group.decrease` | 离开的成员 |
| `GROUP_ADD_ROBOT` | `notice.group.increase` | 机器人自身 |
| `GROUP_DEL_ROBOT` | `notice.group.decrease` | 机器人自身 |

通知包含 `post_type: 'notice'`、`notice_type: 'group'`、`sub_type`、`group_id`、`user_id`、Unix 秒级 `time` 和可调用的 `group` 对象。`qqbot_event_type` 保留官方事件名，`qqbot_is_robot_change` 表示是否为机器人自身进退群。机器人事件的 `op_member_openid` 只映射为 `operator_id`，不会被误当成进退群成员；成员事件没有操作人字段时不猜测操作人，也无法据此区分主动退群和被踢。

原始 `group_openid`、`member_openid`、`user_openid`、`operator_openid` 和 `raw` 均保留。成员身份使用 `member_openid`，不把可能为空的 `user_openid` 当作 C2C 可用身份。未启用身份转译时使用 AppID 加 OpenID 的标识；群已启用 ICQQ 身份转译且有保存的映射时，群、机器人、成员与操作人分别转换为已知 QQ 号，未知成员仍保留 OpenID 标识。通知不进入消息配对或消息插件执行层。

只有机器人进退群才更新机器人群列表；普通成员退群不会删除机器人所在群。插件可以监听 `notice.group.increase` 或 `notice.group.decrease`，通过 `e.qqbot_is_robot_change` 区分对象，并用 `e.group.sendMsg()` 或 `e.reply()` 发送消息。通知中的发送采用主动群消息规则，需群开启主动推送并通过权限检查。

参考官方[机器人加入群聊](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_add_robot.html)、[机器人退出群聊](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_del_robot.html)、[群成员加入](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_member_add.html)和[群成员退出](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_member_remove.html)。

## 图文卡片与 ICQQ 分享接口

官方 [2026-10-28 更新记录](https://bot.q.qq.com/wiki/develop/api-v2/changelog.html#_20261028)增加群聊、单聊图文卡片。适配器通过消息接口发送 `msg_type: 8`，使用 `card: { type: 'tuwen', content: {...} }`。字段限制见[群聊消息接口](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_messages.post.html#schema-messagecard)和[单聊消息接口](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_messages.post.html#schema-messagecard)。

| 字段 | 必填 | 要求 |
| --- | --- | --- |
| `title` | 是 | 1～50 个字符 |
| `description` | 是 | 1～200 个字符 |
| `url` | 是 | 点击卡片打开的 HTTPS 链接，最多 1024 个字符 |
| `pic_url` | 是 | 公网可访问的 HTTPS 封面链接，最多 1024 个字符 |

图文卡片没有 `audio` 或其他媒体字段。音乐分享通过标题、歌手、歌曲页面和封面组成图文卡片，点击后打开歌曲页面；卡片中没有音频播放功能。兼容输入里的 `audio`、`musicUrl` 不参与请求，也不会用于下载或上传语音。需要发送 MP3 等音频时，单独使用 `segment.record()` 或 `audio` 消息段。

### 独立图文卡片接口

```js
const card = {
  title: '本周活动',
  description: '查看活动说明与参与方式',
  url: 'https://example.com/events',
  pic_url: 'https://example.com/events-cover.jpg'
}

// 群消息、C2C 私聊以及按钮回调都可直接回复。
await e.replyCard(card)

// 原生 QQBot 事件对象中的接口自动沿用入站消息或互动事件的回复上下文。
if (e.isGroup || e.group_id) await e.group.sendCard(card)
else await e.friend.sendCard(card)

// 主动发送；群聊需已开启主动推送。
await Bot['机器人AppID'].sendGroupCard('群OpenID或已绑定群号', card)
await Bot['机器人AppID'].sendPrivateCard('用户OpenID或已绑定QQ', card)
```

`sendCard` 也接受官方完整结构 `{ type: 'tuwen', content: card }`。独立接口会严格校验上述字段，缺失、超长、非 HTTPS 链接会在请求前报错。封面直接使用 `pic_url`，不走 Markdown 图片素材、WebP 转换或文件分片上传；本地文件、Buffer、base64 和 `qqbot-media://` 不能作为 `pic_url`。

`e.replyCard(card, options)`、群/好友的 `sendCard(card, options)`、Bot 级的 `sendGroupCard(id, card, source)` / `sendPrivateCard(id, card, source)` 支持 `messageId`、`msgId`、`eventId` 与 `message_reference`。`msg_id` 优先于 `event_id`；引用展示可用 `message_reference: { message_id: 'REFIDX_...' }`，或 `messageReference` 同义选项。`Bot['AppID'].pickGroup()` / `Bot['AppID'].pickFriend()` 在消息上下文外取得的对象按主动发送处理。使用官方图文结构的消息不会因账号配置为 raw、legacy 或模板模式而转换成 Markdown。

`e.reply()` 发送音乐/图文消息段与 `shareMusic()` 共用图文卡片接口。普通回复只携带 `msg_id`，不会自动添加 `message_reference`；被动回复凭据与客户端引用展示是两个独立字段。只有显式传入 `reply` 消息段或上述引用选项时才添加引用字段。群聊引用 ID 应从入站事件的 `message_scene.ext[].msg_idx` 或发送响应的 `ext_info.ref_idx` 获取，不要直接把被动回复的 `msg_id` 当作引用 ID。客户端出现“请使用新版手机QQ进行查看”时，转换日志只记录卡片正文，不能据此确认最终请求的上下文或客户端渲染结果。

### ICQQ 风格的分享接口

群和好友对象都提供 `shareUrl(content, config)`、`shareMusic(platform, id, details)`；额外的 ICQQ 分享应用配置不传给官方图文接口。

```js
const target = e.group || e.friend
await target.shareUrl({
  title: '活动公告',
  summary: '点击查看活动规则',
  url: 'https://example.com/events',
  image: 'https://example.com/events-cover.jpg'
})

// 与 ICQQ 调用形式相同，查询歌曲元数据后组成卡片，不查询音频播放地址。
await target.shareMusic('qq', '歌曲ID')
await target.shareMusic('163', '歌曲ID')

// 与 OneBot 自定义音乐资料兼容，无需歌曲 ID 或 audio。
await target.shareMusic('custom', '', {
  title: '歌曲名',
  singer: '歌手名',
  url: 'https://example.com/song',
  image: 'https://example.com/song-cover.jpg'
})
```

支持 `qq`、`163`、`migu`、`kugou`、`kuwo`；`qqmusic`、`netease`、`neteasecloud` 分别映射到 QQ 音乐和网易云音乐，兼容 `kugo` 作为 `kugou` 的别名。也支持 `shareMusic({ title, singer, url, image })`。传入完整的标题、页面和封面时直接使用提供的资料，不访问音乐站点；未提供完整资料时按歌曲 ID 查询公开元数据，查询失败或缺少封面会明确报错，可改传完整资料。查询逻辑沿用已安装 ICQQ 的元数据接口，省略音频和 vkey 请求，音乐站点接口变化可能影响按 ID 查询。

兼容输入字段映射如下：

| 兼容输入 | 官方字段 |
| --- | --- |
| `title` | `title` |
| `description`、`summary`、`desc`、`singer`、字符串 `content` | `description`，缺省使用标题 |
| `url`、`jumpUrl` | `url` |
| `pic_url`、`image`、`preview`、`pic` | `pic_url` |

兼容入口会截取超长的标题/描述，并将 HTTP 页面、封面地址升级为 HTTPS。原网站须实际支持 HTTPS；不支持时应提供可用的 HTTPS 地址。机器人身份转译为 ICQQ 后，事件里的这些分享方法仍由 QQBot 发送，群 OpenID 和被动回复上下文都会保留。

### 分享消息段

`e.reply()`、`e.markdown()`、普通群/好友发送也支持以下对象，以及 ICQQ 的扁平消息段和 OneBot 的嵌套 `data` 消息段：

```js
await e.reply({ type: 'card', card: { type: 'tuwen', content: card } })
await e.reply({ type: 'tuwen', content: card })
await e.reply({ type: 'share', url: card.url, title: card.title, content: card.description, image: card.pic_url })
await e.reply({ type: 'music', platform: 'qq', id: '歌曲ID' })
await e.reply({ type: 'music', data: { type: '163', id: '歌曲ID' } })
await e.reply({ type: 'music', data: {
  type: 'custom', title: '歌曲名', content: '歌手名',
  url: 'https://example.com/song', image: 'https://example.com/song-cover.jpg'
} })
```

ICQQ 常见 `com.tencent.structmsg` / `com.tencent.qzone.structmsg` JSON 分享中的 `meta.news`、`meta.music` 也会按这些字段转换。其他 JSON、XML 或任意 Ark 不会自动解释为图文卡片。

卡片独立发送；与其他消息段混合时按片段顺序拆分。仅卡片回复不会自动附加通用按钮或额外的空白 Markdown；显式按钮仍作为独立消息发送。成功发送计入消息与图片统计并写入消息缓存，后续可使用原有撤回接口。权限拒绝、无效参数、超时等异常向调用插件抛出，不把卡片降级为带播放器的音乐分享或自动重复发送。

## @全体成员

接收到官方群消息中的 `<@all>` 时，适配器生成 ICQQ 消息段 `{ type: 'at', qq: 'all', text: '@全体成员' }`，同时设置 `e.atall = true`。其他消息的 `atall` 为 false。身份转换后仍保留此消息段，不会把 `all` 当作 QQ 号绑定。

`GROUP_AT_MESSAGE_CREATE` 的正文已经去除了 @机器人的前缀；适配器只移除能明确识别为机器人自己的 @，保留正文中其他成员及全体成员的 @。插件可以按 ICQQ 的方式读取和发送：

```js
if (e.atall) console.log('这条消息包含 @全体成员')
await e.reply([segment.at('all'), ' 请查看群通知'])
// 也接受 { type: 'at', qq: 'all' }、id: 'all'、user_id: 'all'。
```

依据官方 [2026-10-26 更新记录](https://bot.q.qq.com/wiki/develop/api-v2/changelog.html#_20261026)，群聊的普通文本和 Markdown 都使用 `<qqbot-at-everyone />`，机器人需要是该群管理员，每群每天只能发送一次。适配器将 ICQQ 的 `segment.at('all')`、`qq/id/user_id: 'all'` 及旧的 `<@all>` / `<@everyone>` 统一转换为该标签。私聊不发送全体提醒，也不消耗群额度。

发送前使用本地 Redis 校验并预占额度，按同一 AppID、官方群 OpenID 和北京时间自然日记录，次日 00:00 自动过期。QQ 号、带 AppID 前缀的 ID 会先解析为同一群 OpenID；并发调用、多个共用 Redis 的进程、主动消息、被动回复、按钮回调、raw / legacy / 模板模式共用记录，不会通过切换格式或身份转译绕过限制。日额度与在途互斥锁分别保存，跨午夜的请求也不会并发重复发送。只有实际正文、`at` 消息段或 Markdown 模板参数中的全体提醒参与计数；按钮标签和回调数据不会计数。

额度已使用时在本地报错，不向 QQ 再提交含全体提醒的消息。明确发送失败会返还预占额度；成功、超时或未返回消息 ID 等无法确认是否送达的情况保留额度，避免重试造成重复提醒。Redis 不可用时停止发送并提示检查本地冷却记录，不回退到可被重启清空的内存计数。适配器会尝试通过可选的群状态接口检查机器人角色；接口不可用时仍由发送接口执行官方权限检查。

事件结构参考官方[群 @机器人消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_at_message_create.html)和[群全量消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_message_create.html)。

## QQ 群全量消息与 @ 机器人消息

QQBot 将 `GROUP_AT_MESSAGE_CREATE`（群 @ 机器人）和 `GROUP_MESSAGE_CREATE`（群全量消息）作为不同 Gateway 事件处理。适配器把原始事件名保存在 `e.qqbot_event_type`，并提供 `e.qqbot_is_group_at`、`e.qqbot_is_group_all` 两个布尔值。`e.atme` 表示这条消息调用了机器人。

收到群消息时，适配器调用官方 `GET /v2/groups/{group_openid}/bot_state`，并在事件上设置 `e.qqbot_group_state`、`e.qqbot_recv_msg_setting`（`all`、`only_mention` 或 `mention_and_context`）和 `e.qqbot_allow_proactive_msg`。状态短暂缓存 15 秒，减少重复请求，官方限制为 30 QPS。该查询在接收消息时是可选操作：接口未开放、网络错误或返回字段不完整时只在日志中留样，继续分发消息；接收类型按 Gateway 事件回退判断，不伪造主动推送权限或管理员身份。该接口仅对获白名单权限的机器人开放。

按钮由定义字段决定动作：`data` / `input` 是普通可输入按钮，默认不立即发送；`callback` 是回调按钮，点击后用户不发送聊天消息。私聊和群聊均保留作者指定的动作，不因 `recv_msg_setting` 自动转换。原生官方按钮保留 `action.type`，mqqapi 内联命令保留输入动作。回调事件在兼容层中标记 `atme=true`，但消息数组不会传入一个指向机器人自己的 `at` 段。回调回复使用 Gateway 最外层事件 ID，属于被动回复；互动事件体的 `d.id` 只用于 PUT 确认。主动调用 `Bot[appid].pickGroup(groupOpenID).sendMsg(...)` 时先检查 `allow_proactive_msg`，未开启或无法查询时抛出明确错误；被动回复仍使用消息或事件 ID。

开启 `other.Prefix` 后，入站消息和按钮回调开头的 `/命令` 会转换成 `#命令`。需要保留斜杠时，在前面输入反斜杠：`\/命令` 会传给插件为 `/命令`。这个反转义在 `other.Prefix` 关闭时也可用。回调在 ICQQ 身份兼容层中只向插件传递一次命令文本。

群 @ 事件自身已经表示“@ 机器人”。适配器会从供插件使用的 `e.message` 中移除机器人自己的 at 段，避免 ICQQ 兼容层再次将它识别成普通 @ 目标；消息正文、`e.atme` 和其他用户的 at 段仍然保留。全量消息不设置 `e.atme`，除非消息内容确实包含机器人 mention。

平台权限和群接收范围决定是否推送全量事件。全量与群 @ 都使用 `GROUP_AND_C2C_EVENT (1 << 25)`。显式配置 `groupAllMsg: false` 时，本地只放行群 @ 事件和全量事件中提及本机器人的消息。

### 事件字段速查

QQBot 事件会保留官方 OpenID，同时把未完成映射的 ID 格式化为 `<AppID>-<OpenID>`，便于多个 QQBot 账号共存。常用字段如下：

| 字段 | 说明 |
| --- | --- |
| `e.qqbot_event_type` | 原始 Gateway 事件名，如 `GROUP_AT_MESSAGE_CREATE`、`GROUP_MESSAGE_CREATE` 或 `C2C_MESSAGE_CREATE` |
| `e.qqbot_event_id` | 官方事件 ID；回调按钮消息中是 Gateway 信封最外层的 `id`，可用于被动回复 |
| `e.qqbot_interaction_id` | 仅回调按钮存在，对应互动事件体 `d.id`，只用于确认 interaction |
| `e.qqbot_is_group_at` / `e.qqbot_is_group_all` | 是否来自群 @ 事件或群全量事件 |
| `e.qqbot_recv_msg_setting` | 群接收范围：`all`、`only_mention` 或 `mention_and_context` |
| `e.qqbot_allow_proactive_msg` | 当前群是否允许主动发消息 |
| `e.qqbot_group_state_error` | 查询群状态失败时的错误文本 |
| `e.user_openid` / `e.member_openid` / `e.group_openid` | 官方 C2C 用户、群成员和群 OpenID |

群 @ 事件已经表达了“机器人被调用”，所以适配器会设置 `e.atme=true` 并从供插件使用的 `e.message` 移除机器人自己的 at 段；其他用户的 at 段仍然保留。回调按钮同样设置 `atme=true`，但不会伪造机器人 at 消息段。

## C2C 私聊 API

QQ 机器人 C2C 私聊使用 `user_openid`，群聊使用 `member_openid`。两种 OpenID 不能按字符串相同处理；适配器会保留完整 OpenID，包括其中可能出现的连字符。私聊 OpenID 已绑定 QQ 号及机器人 QQ 号时，事件会按 ICQQ 兼容结构呈现；未绑定时仍使用带 AppID 前缀的 QQBot 用户 ID。

需要私聊身份转译时，在与机器人单聊中发送 `#绑定qq<自己的QQ号>`，并用 `#绑定机器人qq<机器人QQ号>` 建立机器人身份映射。后续私聊事件会保留 `e.user_openid` 和 QQBot 回复接口，同时提供数字 `e.user_id`、`e.self_id`、ICQQ 风格的 `e.sender` 和 `e.friend`。如果 C2C 与群聊使用同一个 OpenID，已有群用户映射也可在收到私聊时复用；如果 OpenID 不同，需要在私聊里单独绑定。两侧适配器都收到同一条已映射私聊消息时，转译层会按发送者、正文和时间窗口去重。

### 用群消息私聊回复发送者（2026-11-17）

官方现在允许将真实群消息事件的 `d.id` 作为单聊消息接口的 `msg_id`，私聊回复该消息的发送者。**发送者必须已经添加机器人为好友**。这是使用群消息锚点的被动回复，群内与私聊共用同一条消息的有效期和次数，详见[发送单聊消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_messages.post.html)及[发送群聊消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_messages.post.html)。

```js
// e 来自 GROUP_AT_MESSAGE_CREATE 或 GROUP_MESSAGE_CREATE。
await e.replyPrivate('这是对你刚才群消息的私聊回复。')

// ICQQ 兼容入口：只发给当前入站群消息的发送者，保留同一个群消息 msg_id。
await e.member.sendMsg('查询结果已发到私聊。')

// Bot 级入口同样需要真实群消息事件；e 可以已经过 ICQQ 身份转译。
await Bot['你的AppID'].replyGroupPrivate(e, [segment.image(imageBuffer)])
```

这些入口复用普通私聊发送链路，支持文字、Markdown、图文卡片、按钮及文件/图片/视频/语音分流。`e.reply()` 仍回复群内；群事件不会因此获得 `e.friend`。脱离入站消息上下文的 `Bot[appid].pickFriend(id).sendMsg()` 仍按主动消息发送，不会自动借用其他人的群消息 ID。`e.member.sendMsg()` 仅在当前群消息事件对象上带有此被动回复上下文，从 `pickMember()` 单独取得的对象不附带群消息锚点。

适配器在接收消息时捕获官方消息 ID、发送者 OpenID、群 OpenID 和时间，避免 ICQQ 形状转换后的 ID 或被引用消息替换回复锚点。若已通过明确 QQ 绑定关联到该发送者的 C2C OpenID，则优先使用该 C2C 身份；否则携带原始群发送者标识尝试新接口，由平台验证好友关系和发送者身份。此过程不创建 C2C 绑定、不更改其他成员的身份，也不会在失败后转发给其他人或改为主动消息。按钮交互事件和进退群通知不能冒充真实群消息使用该入口。

| 入站消息来源 | 被动回复有效期 | 每条消息可回复次数 |
| --- | --- | --- |
| 群消息，通常情况 | 60 分钟 | 群内与私聊合计 5 次 |
| 群消息，机器人开发者（机器人账号的管理员）为该群群主或管理员 | 60 分钟 | 群内与私聊合计 50 次 |
| 普通 C2C 入站消息 | 60 分钟 | 4 次 |

**50 次条件判断的是机器人开发者的群身份，不是机器人自身是否为群管理员**。现有 `bot_state.member_role` 不足以判定该条件，适配器不据此人为限制为 5 次，也不承诺所有群都可回复 50 次；平台统一校验实际配额。每个拆分后实际发送的消息按平台规则消耗额度。入站消息去重缓存同步延长为 60 分钟，防止同一事件在较晚重投时再次执行插件。

`40054004` / `40184001` 会提示先添加机器人好友；`40034024` 提示消息 ID 无效或目标不是发送者；`40034005` / `304103` 提示消息已过期；`40034128` 提示有效期或群内/私聊共享次数超限；`40054013` 提示用户已拒收消息。上述异常保留 `.code`，并标记 `.qqbot_group_private_reply`，供插件捕获处理。流式消息和输入状态通知仍只从真实 C2C 入站上下文开启，不因这次更新自动接受群消息锚点。

### 普通 C2C 会话

适配器支持 C2C 消息收发、被动回复、私聊撤回、文件上传、输入状态通知和流式 Markdown 消息：

```js
// e.friend 来自这条 C2C 入站消息，sendMsg 使用该消息的被动回复上下文。
await e.friend.sendMsg('收到，正在查询。')

// 输入状态通知：提示客户端机器人正在输入。
await e.friend.sendInputNotify({ inputSecond: 30 })

// 流式内容通过完整快照替换；update 会按间隔合并请求。
const stream = await e.friend.openStream()
await stream.update('# 查询中\n正在读取数据…')
await stream.update('# 查询中\n找到 3 条结果…')
await stream.complete('# 查询完成\n共找到 3 条结果。')

// 也可用 OneBot 兼容文件入口发送文件。
await e.friend.sendFile('/path/to/report.pdf', 'report.pdf')
```

`openStream()` 需要来自 C2C 入站消息的上下文；从 `Bot[appid].pickFriend(openid)` 主动取得的好友对象没有该上下文，不能直接创建被动流。流式更新是 Markdown 全量快照，默认节流 500ms，最短 300ms；`complete(text)` 发送最终快照并结束流，结束后不能继续更新。

C2C 主要接口和行为：

- 普通私聊消息：`POST /v2/users/{openid}/messages`。当前官方 `msg_type` 包括文本 `0`、Markdown `2`、输入状态通知 `6`、媒体 `7` 和图文卡片 `8`。
- 回复使用前置消息的 `msg_id` 与 `msg_seq`；按钮交互、C2C 接收许可通知和好友添加通知可使用官方允许的 `event_id`。当前官方结构包含 `message_reference`；适配器图文卡片独立入口支持显式传入该字段，普通私聊文本/Markdown 发送链路目前不附带引用展示字段。
- 流式回复：`POST /v2/users/{openid}/stream_messages`，适配器按官方 `input_mode: "replace"` 协议更新同一条消息，无建议时以 `input_state: 10` 结束，带建议时以 `input_state: 20` 结束。
- 撤回：`DELETE /v2/users/{openid}/messages/{message_id}`。
- C2C 文件使用 `/files`、`/upload_prepare` 与 `/upload_part_finish` 上传流程，发送消息时携带 `msg_type: 7` 和 `media.file_info`。
- 私聊入站消息的 `e.reply()`、`e.friend.sendMsg()` 使用消息 ID 被动回复；按钮交互和好友通知可使用 `event_id` 回复。主动调用 `Bot[appid].sendPrivateMsg()` 或无入站上下文的 `pickFriend().sendMsg()` 不带被动回复 ID。
- C2C 私聊不支持 Markdown 的 `<qqbot-at-user />` 和 `<qqbot-at-everyone />`。适配器会在私聊回复中省略 `at` 消息段对应的标签，并在发送前清理插件直接提供的此类标签；其余文字、图片和按钮照常发送。群聊仍保留 @ 功能。
- 私聊被动回复窗口为 60 分钟，每条入站消息最多被动回复 4 次。主动发送受平台频率、用户设置和机器人权限限制；消息类型、权限及限制请以官方发送消息文档为准。

流式协议和输入状态通知由 QQ 官方 Node SDK 的当前实现提供参考；如平台修改字段或限制，请以 [官方 C2C 消息 API 文档](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_messages.post.html)、[官方单聊事件文档](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/c2c_message_create.html)、[官方流式会话实现](https://github.com/tencent-connect/qqbot-nodejs/blob/main/src/streaming.ts) 与 [腾讯 QQBot Node.js SDK](https://github.com/tencent-connect/qqbot-nodejs) 为准。

## 消息引用、缓存与撤回

适配器会把带有官方 `msg_idx` 和消息 ID 的入站消息写入 Redis，缓存时间为 12 小时。以下接口优先读取这份缓存：

- `Bot[appid].getMsg(messageId)`；
- `e.group.getMsg(messageId)`、`e.friend.getMsg(messageId)`；
- `e.group.getChatHistory(messageId, num)`、`e.friend.getChatHistory(messageId, num)`。

QQ 官方暂未提供可等价替代的历史消息接口，因此 `getChatHistory` 目前只会返回命中的锚点消息，不会拉取完整历史。`e.recall()`、`e.group.recallMsg()` 和 `e.friend.recallMsg()` 可撤回对应消息；引用消息的 `ref_msg_idx` 会在缓存命中后恢复为真实消息 ID。Redis 不可用时不影响正常收发，但跨进程的引用和缓存查询可能失败。

引用撤回与撤回测试统一由 `apps/recall.js` 处理，使用 `e.group.recallMsg()` / `e.friend.recallMsg()`，不直接访问 QQBot SDK。引用机器人消息发送 `#撤回` 或 `#引用撤回`；无引用发送 `#测试撤回` 会发送测试消息并立即撤回，有引用时撤回被引用消息。旧命令 `#QQBot测试撤回`、`#QQBot撤回测试` 仍可使用，命令不再限制适配器。原生 ICQQ 的引用保留 `seq/rand/time/pktnum`，其他适配器优先使用实际消息 ID。实际撤回仍受平台权限和时间限制约束，不支持撤回的适配器会明确报错。

QQBot 发送成功后会缓存响应中的 `ext_info.ref_idx` 与真实消息 ID 的映射，支持后来引用机器人消息撤回；引用索引缓存未命中时明确报错，不会直接将索引交给撤回 API。开启 ICQQ 转译时，群对象仍保留 QQBot 的撤回、禁言和消息缓存接口。撤回测试仅允许群主、管理员或机器人主人使用，私聊仅允许机器人主人。官方撤回时限为 2 分钟；群聊机器人为管理员时可撤回普通成员消息，普通机器人只可撤回自己的消息；C2C 只支持撤回机器人发送的消息。详见[官方群聊撤回](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_messages_message_id.delete.html)和[官方单聊撤回](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_messages_message_id.delete.html)。

2026-11-27 官方新增群撤回状态区分，`e.group.recallMsg()` 及相关兼容入口会保留数字错误码并给出对应中文原因：

| 错误码 | 含义 | 异常 `.qqbot_recall_status` |
| --- | --- | --- |
| `40064009` | 消息已被其他成员撤回 | `recalled_by_other` |
| `40064010` | 消息已由当前机器人撤回，不能重复撤回 | `recalled_by_self` |
| `40064004` | 超过 2 分钟撤回时限 | `expired` |
| `40062003` | 无撤回权限 | `forbidden` |
| `50065001` | 服务端撤回失败，可稍后重试 | `server_error` |

只有官方 HTTP 200 成功响应返回 `true`。两种“已经撤回”状态仍抛出异常，不会伪装成这次成功撤回；原始错误作为 `.cause` 保留。`40061001` / `40061002` 也会保留错误码并说明参数或消息 ID 无效。普通网络错误和未识别的业务错误保持原异常。

## QQ 与 QQBot 用户映射

转换记录按机器人、群和成员 OpenID 保存。用户有映射时，适配器会在该群的 QQBot 事件和 ICQQ 事件间建立对应关系。

- 一条消息中即使只有部分 @ 目标已有映射，已保存的目标仍会转换为 QQ 号。
- 未映射的 @ 目标保留为原始 OpenID；它不会阻断已映射目标的转换。
- 发言用户尚未映射时，仍会尝试将消息中已映射的 @ 目标转换；消息与 QQ 侧事件匹配后会补充发言用户映射。
- 发言用户已映射但 @ 目标未映射时，发言用户和群仍按已有映射转换，未映射目标保留原 ID。

这允许未转换状态用户 @ 已保存转换信息的用户，也允许已转换用户 @ 尚未保存转换信息的用户。

## QQ 群管理

QQ 群机器人可以使用官方 API v2 查询入群申请、审批申请、管理禁言规则。禁言和查询禁言前会先查询 `bot_state.member_role`，确认机器人具有群管理员身份；禁言请求不再调用官方群成员详情接口做前置校验，因为该接口目前仍处于内邀阶段。目标为群主、管理员或机器人时，由官方禁言接口拒绝操作。群禁言最长 30 天，批量一次最多 20 人。

仓库提供禁言测试 Demo：群内由主人发送 `#禁言测试 @成员`，默认禁言 60 秒；也可以发送 `#禁言测试 120 @成员` 或 `#QQBot禁言测试 120 @成员` 指定秒数，`#禁言测试 0 @成员` 解除禁言。命令从消息中的 `at` 段获取第一个非机器人的目标成员，统一调用 ICQQ 风格的 `e.group.muteMember(成员ID, 秒数)`，支持提供此接口的群聊适配器。QQBot 仍由适配器查询官方 API 验证机器人管理员权限、转换成员 OpenID 并执行禁言；白名单或权限不足时回复失败原因。

禁言接口兼容 ICQQ/OneBot 风格的数字 QQ 号：`group.muteMember(1004148094, 60)` 或 `bot.setGroupMemberMute(群号, QQ号, 60)` 会根据当前群映射自动转换为 QQBot OpenID；数字时长会在权限检查和映射完成后计算，避免网络耗时被计入禁言时间。如果当前群没有该 QQ 号的映射，会返回明确的绑定提示。

```js
const bot = Bot['机器人 AppID']
const group = bot.pickGroup('群 OpenID')

// 群权限方法查询的是机器人自身在群内的角色；群主同时属于管理员
const isAdmin = await group.isAdmin()
const isOwner = await group.isOwner()

// 禁言 10 分钟；传 0 解除禁言
try {
  await group.muteMember('成员 OpenID', 600)
} catch (error) {
  await e.reply(error.message)
}

// 查询机器人在群内的官方状态
const state = await group.getBotState()
// state.member_role / state.recv_msg_setting / state.allow_proactive_msg

// 获取禁言状态
const status = await group.getMuteStatus()

// 查看待处理入群申请
const { list, next_cursor } = await group.getJoinRequests({ limit: 20 })

// 审批申请
await group.approveJoinRequest('成员 OpenID', true, {
  join_request_id: list[0].join_request_id
})
```

收到入群申请时，适配器会发送兼容事件 `request.group.add`，可用 `e.approve(true)` 同意申请。主人也可在 QQ 群或私聊中使用：

```text
#QQBot入群申请列表 [单页数量] [cursor]
#QQBot审批入群申请 <成员OpenID> <同意|拒绝> [申请ID] [理由]
```

在非目标群或私聊中操作时，首个参数使用群 OpenID：

```text
#QQBot入群申请列表 <群OpenID> [单页数量] [cursor]
#QQBot审批入群申请 <群OpenID> <成员OpenID> <同意|拒绝> [申请ID] [理由]
```

拒绝申请时，可在理由中加入 `--拉黑`，同时把成员加入群黑名单；只有拒绝操作支持该选项。命令也兼容 `#QQ群加群申请...` 和 `#QQBot处理入群申请...` 形式。

Lain 内置的 `apps/group_join_request.js` 会自动接收入群请求、发送通知，并提供引用与按钮审批。QQ群通知附带仅管理员可点的“同意”“拒绝”回调按钮；通知发送失败时改为私聊主人。支持 `request.group.add` 和 `e.approve()` 的其他适配器也可使用通知和引用审批。使用方法与权限规则见[入群申请通知与审批](./Group-Join-Requests.md)。

适配器还暴露自动审批策略 API，供插件直接调用：

```js
const bot = Bot['机器人 AppID']
await bot.getJoinApprovalStrategies({ limit: 20 })
const strategy = await bot.createJoinApprovalStrategy({
  group_openids: ['群 OpenID'],
  whitelist_users: ['QQ号']
})
await bot.updateJoinApprovalWhitelist(strategy.strategy_id, 'add', ['另一个QQ号'])
await bot.executeJoinApprovalStrategy(strategy.strategy_id)
await bot.updateJoinApprovalStrategy(strategy.strategy_id, { enable: true })
await bot.deleteJoinApprovalStrategy(strategy.strategy_id)
```

创建策略时 `group_openids` 与 `group_ids` 必须二选一，最多关联 100 个群；白名单单次最多 10000 个 QQ 号。执行后会异步扫描关联群的申请。

官方文档显示，群成员列表与成员详情接口目前处于“内邀接入中”，不能作为禁言的前置校验；适配器只使用 `/bot_state` 检查机器人自身的群角色，然后直接调用设置成员禁言接口，由 QQ 官方完成目标成员权限校验。`/bot_state` 仍属于白名单能力，未获权限时会报告接口错误；可查看[启动接入](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/getting-started.html)、[机器人群内状态](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_bot_state.get.html)、[群成员详情](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_members_member_openid.get.html)、[设置成员禁言](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_restrict_chat_setting.post.html)及[群消息发送](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_messages.post.html)。

QQBot 群对象按 icqq 约定提供布尔属性 `group.is_admin` 和 `group.is_owner`。群主同时视为管理员。状态未知或缓存过期时两者均为 false，`group.info.bot_role` 为 undefined。旧版的异步调用 `is_admin()` 和 `is_owner()` 请改用 `await group.isAdmin()` 和 `await group.isOwner()`，查询失败会抛出错误。可使用 `await group.getBotState({ fresh: true })` 强制刷新。发送者权限读取 `e.member.is_admin` 和 `e.member.is_owner`。

## DAU 与 yenai-plugin 统计

- `#QQBotDAU`：查询当前群的接收消息、成功发送消息和成功发送图片数量。
- `#QQBotDAUPro`：主人查询所有 QQBot 账号的总计、各群窗口及每日统计记录；可追加 AppID 或已绑定机器人 QQ 号限定账号。
- 群统计从首次计数起保留 24 小时；账号总计从首次计数起保留 30 天，每日记录各保留 30 天。窗口内递增不延长过期时间，Redis 自动删除，到下一条消息再创建新窗口。采用固定保留窗口，不是永久累加，也不是精确滚动的“过去 24 小时”。
- 接收的是官方真实消息，按钮回调不计作用户发消息；重试失败、媒体上传、输入状态通知不增加发送消息量，流式回复只计一条。Markdown 中的图片也进入图片计数。
- 开关仍为 `config/config/Config-other.yaml` 中的 `QQBotdau: true`。新统计不再写无限保留的月度 JSON 文件，旧文件不参与查询。

Redis 中的统计记录使用 `lain:qqbot:dau:v2:<AppID>:total`、`:group:<群OpenID>` 和 `:day:<日期>`。同时维护 yenai-plugin 查询的字符串键，镜像账号当前总计，并按总计窗口剩余时间自动过期：

```text
Yz:count:send:msg:bot:<机器人ID>:total
Yz:count:receive:msg:bot:<机器人ID>:total
Yz:count:send:image:bot:<机器人ID>:total
```

机器人 ID 包含 AppID 和已绑定的数字机器人 QQ 号，保证原生 QQBot 与 ICQQ 转译后的 `bot.uin` 都能查询。计数通过 Redis Lua 原子递增，并发消息不会因读写覆盖丢失。

## 群成员管理的 ICQQ 接口

`Bot[AppID]`、`e.bot`、`e.group` 和 `pickMember()` 提供以下入口。身份转换后仍调用 QQBot 官方 API；数字 QQ 号只使用目标群已有的成员 OpenID 绑定，不能使用其他群或私聊的 OpenID 代替。未绑定成员可以直接传官方 `member_openid` 或 `AppID-member_openid`。

| ICQQ / 兼容入口 | 返回值与行为 |
| --- | --- |
| `bot.getGroupMemberList(groupId, noCache)` | `Map<成员ID, MemberInfo>`，自动读取所有分页 |
| `group.getMemberMap(noCache)` | 同上；列表缓存 30 秒，`true` 强制重新拉取 |
| `group.getMemberList(noCache)` | 成员信息数组 |
| `bot.getGroupMemberInfo(groupId, userId, noCache)` / `group.getMemberInfo(userId, noCache)` | 获取成员详情；`true` 跳过列表缓存 |
| `group.pickMember(userId).renew()` / `bot.pickMember(groupId, userId).renew()` | 强制刷新，更新成员对象的 `info/is_admin/is_owner` |
| `group.kickMember(userId, message, block)` / `member.kick(message, block)` | 移除一名成员，成功返回 true；`block=true` 时移除成功后再拉黑 |
| `bot.setGroupKick(groupId, userId, rejectAddRequest, message)` | ICQQ 客户端旧接口，`rejectAddRequest=true` 时移除成功后再拉黑 |
| `group.removeMembers(users, block)` / `bot.removeGroupMembers(groupId, users, block)` | 批量移除，返回官方响应；一次 1 至 20 人 |
| `group.getBlacklist()` / `bot.getGroupBlacklist(groupId)` | 自动翻页，返回黑名单成员 Map |
| `group.setMemberBlacklist(users, enabled)` / `bot.setGroupMemberBlacklist(groupId, users, enabled)` | `true` 加入、`false` 移出，一次 1 至 20 人 |
| `group.addToBlacklist(users)` / `group.removeFromBlacklist(users)` | 黑名单增删的简写 |
| `member.setBlacklist(enabled)` | 操作单个成员的群黑名单 |

成员信息包含 ICQQ 的 `group_id/user_id/nickname/card/role/join_time/level/sex/age/title/shutup_time/update_time` 等字段，并保留官方 `member_openid/group_openid/union_openid/is_robot`。未知数值为 0，性别为 unknown，其他未知字符串为空串。成员列表转换开关启用时，已有绑定的群号、QQ 号使用数字；未绑定成员保持 `AppID-OpenID`，不会伪造 QQ 号。

需要自行控制分页时，使用 `group.getMemberPage({ cursor })` 或 `bot.getGroupMemberPage(groupId, { cursor })`，返回原始 `{ members, next_cursor }`。黑名单对应 `getBlacklistPage({ cursor, limit })` 和 `bot.getGroupBlacklistPage(groupId, options)`，返回 `{ users, next_cursor }`，limit 为 1 至 100。

```js
const members = await e.group.getMemberMap()
const member = e.group.pickMember(targetId)
const info = await member.renew()
console.log(info.nickname, info.role)

// 踢人并禁止重新入群。
await e.group.kickMember(targetId, undefined, true)
// 允许重新申请入群。
await e.group.removeFromBlacklist([targetId])
```

依据 **2026-12-10** 核对的[批量移除成员文档](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_batch_remove_members.post.html)，请求为 `POST /v2/groups/{group_openid}/batch_remove_members`，请求体**只传 `member_openids`**，一次 1 至 20 人，官方频率为 **30 QPM**；成功响应必须包含 `remove_members_result: 'success'`。适配器会先解析当前群内的 QQ/OpenID 绑定并去重，不自动拆分超过 20 人的输入。调用方需要控制多次批量操作的频率。

黑名单新增要求目标已不在群内；对在群成员可使用踢人时的 `block=true`。适配器先完成移除，确认成功后再调用独立的[群黑名单接口](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_member_blacklist.post.html)，发送 `{ op: 'add', member_openids: [...] }`，不向移除接口传入文档中未列出的 `add_to_member_blacklist`。移除失败时不会执行后续拉黑。`message` 参数为 ICQQ 签名兼容参数，官方移除接口没有理由字段，因此不会上传该参数。旧插件的 `group.kickMember(userId, rejectAddRequest)` 布尔第二参数也支持。

| 错误码 | 提示与处理 |
| --- | --- |
| `40103011` | 机器人 WEB 管理端关闭了“移除群成员”权限，需要在 WEB 管理端开启；异常 `.qqbot_remove_permission` 为 `bot` |
| `40103012` | 群主关闭了操作权限，需要群主在群机器人设置中开启“移除群成员”；异常 `.qqbot_remove_permission` 为 `group` |
| `11253` | 保留统一的“当前机器人暂无移除群成员接口权限”提示，与上述两个开关错误区分 |

两种开关错误保留数字 `.code` 与原始 `.cause`，不会被标记成白名单拒绝。权限由移除接口判定，不额外强制调用受限的群状态或成员详情接口作为前置条件。网络错误、其他业务错误及缺少成功字段的响应仍按失败处理；移除失败不清空已知成员缓存。

如果移除成功但后续拉黑失败，会抛出带 `qqbot_partial_success: true` 和 `qqbot_operation_stage: 'blacklist'` 的错误；`removed_member_openids` 列出已移除成员，`failed_member_openids` 列出拉黑失败或未能确认成功的成员。网络异常等无法确认结果时，还会标记 `qqbot_blacklist_result_unknown: true`；原始异常作为 `.cause` 保留。移除成功的成员缓存会立即失效，即使后续拉黑失败也不会回滚或重复移除。单独操作黑名单部分成员失败时同样提供 `failed_member_openids`。成员列表、详情与黑名单仍以各自内邀权限为准，任何接口返回 `11253` 时都按前述规则提示具体接口权限，不会把失败伪装成空列表。

## ws-plugin 群成员列表

Lain-plugin 不再跟踪 `ws-plugin/` 和 `22009-plugin/` 目录，保留已有本地插件及独立仓库；兼容补丁仍随本体维护。

`get_group_member_list` 对 QQBot 只读取目标群已绑定 QQ 的成员，每名成员返回一个对象；其他群成员、没有 QQ 绑定的用户不会进入结果，没有匹配成员时 `data: []`。无需启用成员列表转译开关，也不调用官方成员列表 API。

响应由 ws-plugin 包装为 `{ status: 'ok', retcode: 0, data: [...] }`，保留请求的 echo。字段遵循 OneBot 类型：`group_id/user_id` 为数字，昵称/群名片/角色使用已缓存的资料，其他不支持的字符串使用一个空格、普通数值为 0、布尔值为 false；`join_time/last_sent_time/title_expire_time` 缺失时使用当前 Unix 秒时间戳。

对应兼容补丁在 `patches/ws-plugin-qqbot.patch`，包含 `model/api.js`、`model/makeMsg.js` 和新增的 `model/groupMembers.js`。ws-plugin 是独立 Git 仓库，应将补丁应用到实际安装目录，不能只更新 Lain-plugin 后期待 ws-plugin 文件自动更新。

## 大文件与分片上传

群聊、C2C 私聊共用同一上传入口。普通文件、图片、视频、语音均检查实际字节数，来源支持本地路径、Buffer、base64 和 HTTP/HTTPS URL。静态图片先转为 WebP，大小判断使用转换后的字节数；动图保留原始数据和格式。开启 Markdown 时，小于 10MiB 的静态 WebP 图片优先使用下述素材接口；其他富媒体以 `5 * 1024 * 1024` 字节（5MiB）为阈值：不超过阈值使用 `/files` 的 `file_data` 二进制直传，超过阈值使用官方分片流程。URL 先下载核实大小，不仅依赖 Content-Length。

### 静态图片与动图、视频的区别

- 只有静态图片进入 Markdown 图片和官方图片素材流程；官方图床开关继续生效。
- 检测到的多帧 GIF、动态 WebP、APNG 等动图保留原始字节，按图片类型 `file_type: 1` 上传，再以 `msg_type: 7` 发送，不转 WebP、不上传 Markdown 素材库。官方概述列出的图片格式包括 jpg/png/gif/webp/bmp；实际展示和播放取决于平台对对应格式的支持。
- 视频走 `file_type: 2`，音频走 `file_type: 3`，普通文件走 `file_type: 4`，均通过富媒体消息发送。
- `e.reply()`、`e.markdown()`、群/私聊主动发送共用该分流。Markdown `![说明](URL)` 指向动图时，另发富媒体图片并保留正文提示；即使平台返回 `raw_url` 也不再内嵌回 Markdown。私聊 Markdown 流同样处理，避免每次更新重复发送同一图片。
- 一次回复同时含文字、按钮、静态图与文件时，富媒体分别发送，正文和按钮保留在 Markdown 消息中，各片段保留原有回复上下文。legacy 模式仍全部使用普通文本/富媒体。

富媒体的消息正文不会自动填入上传文件名，图片下方不再额外显示类似 `1792657980361.gif` 的文件名；普通文件卡片仍由 QQ 展示其文件名。只有动图、视频、语音或文件的回复不会自动附加按钮；显式按钮和静态 Markdown 图片的自动按钮保持可用。

```js
// 静态图片使用 Markdown（raw / template 模式）。
await e.reply(segment.image('/path/to/panel.png'))
// 动图按富媒体图片发送，保留动画，不转为普通文件卡片。
await e.reply(segment.image('/path/to/animation.gif'))
await e.reply(['视频如下', segment.video('/path/to/video.mp4')])
await e.markdown(['附件如下', { type: 'file', file: '/path/to/report.pdf', name: 'report.pdf' }])
```

### 音频原格式上传与可选 Silk 转码

官方[富媒体概述](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/rich-media.html)列出 silk/mp3/wav/ogg 语音格式。默认原样上传音频字节，`file_type: 3`、`msg_type: 7`，由 QQ 展示为语音；不是音乐分享卡片。文件名根据实际数据识别，MP3 不再被错误命名为 `.silk`；Buffer/base64 输入同样处理，Ogg 容器使用 `.ogg` 扩展名。

在 `config/config/token.yaml` 对应 AppID 下配置，保存后自动生效：

```yaml
token:
  "102089931":
    silk: false  # 默认值；保留 MP3/WAV/OGG/Silk 等原始编码
```

需要兼容旧语音行为时显式设置 `silk: true`。开启后，非 Silk 音频使用 FFmpeg 转单声道 48kHz PCM，再由 silk-wasm 编码为 Silk；已有 Silk 数据直接复用。FFmpeg 可使用系统 PATH 或云崽 `config/config/bot.yaml` 的 `ffmpeg_path`。默认关闭时不执行该转换，也不调用旧的云转码或语音图床接口。

```js
await e.reply(segment.record('/path/to/music.mp3'))
await e.reply({ type: 'audio', file: '/path/to/voice.ogg' })
await e.markdown(['语音如下', { type: 'audio', file: '/path/to/voice.wav' }])
```

群聊、私聊、主动消息、回复和 Markdown 携带的音频统一遵守账号开关。转码使用独立临时目录，成功或失败后均清理；不修改原文件。大小判断基于最终上传字节，超过 5MiB 切换分片，超过对应媒体软限制才按普通文件上传。

### 分片上传步骤

1. 调用对应会话的 `/upload_prepare`，传入 `file_type`、文件名、大小、完整 MD5/SHA1，以及前 10002432 字节的 MD5。
2. 按返回的分片大小和序号 PUT 到预签名 URL，每片成功后调用 `/upload_part_finish`；失败按服务端给出的重试超时和延迟重试。兼容服务端从 0 或 1 开始的连续分片序号，完成通知透传原序号；重复、缺失或不连续的序号会返回错误。
3. 全部分片完成后调用 `/files`，携带 `upload_id` 合并取得 `file_info`；上传阶段使用 `srv_send_msg: false`。
4. 通过该会话的消息接口发送 `msg_type: 7` 和 `media.file_info`，保留原有的 `msg_id/event_id` 回复上下文。

官方硬限制为 200MiB，超过直接报错。图片/语音超过 20MiB、视频超过 30MiB 时按官方软限制降级为普通文件上传。下载和上传都按实际大小检查，未知长度的 URL 不会绕过限制。

Markdown 中的大图片也分片上传，并使用合并响应的 `raw_url` 显示；遇到软限制降级或没有可用 `raw_url` 时，以附件发送并保留正文提示。legacy 模式的大媒体、普通文件及 C2C 流式回复中的大图片也使用此流程。文件必须可由机器人服务器读取；本地无法下载的 URL 会回复上传失败原因。

协议依据：[官方群富媒体上传](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_files.post.html)、[官方单聊富媒体上传](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_files.post.html)、[群预上传](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_id_upload_prepare.post.html)与[单聊预上传](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_id_upload_prepare.post.html)。

## Markdown 图片素材

所有新上传的 QQBot 静态图片消息默认先在内存中转成 WebP，默认编码质量为 90，保留透明通道并自动处理方向。已是静态 WebP 的图片直接复用；先检查图片帧数，动图保留原格式走富媒体图片，普通文件消息按文件发送，不改变其内容。APNG 额外检查动画控制块，避免只识别首帧后误转静态图片。

`raw` 和模板 Markdown 模式下，转换后单张实际大小严格小于 `10 * 1024 * 1024` 字节的图片默认上传到官方素材库。普通图片消息、本地文件、Buffer、base64、URL 图片、Markdown 内的公网图片和 C2C Markdown 流均适用；legacy 模式使用转换后的 WebP 走普通富媒体上传。等于或超过阈值、或素材接口不可用时，使用 WebP 富媒体流程，超过 5MiB 时走分片上传；没有可用图片链接时单独发送图片并保留正文、按钮和回复上下文。

### 官方图床开关

每个 QQBot 账号可单独配置是否使用官方图片素材接口，未填写时默认开启。在 `config/config/token.yaml` 对应 AppID 下设置布尔值，文件保存后自动生效：

```yaml
token:
  "102089931":
    qqImageHost: false  # true 开启；false 关闭
```

主人可通过消息切换，配置立即生效并保存，重启后仍然有效：

```text
#QQ图床开
#QQ图床关
#QQ图床开 102089931
#QQ图床关 102089931
```

在 QQBot 会话中省略标识时设置当前机器人；通过其他 QQ 适配器发送时，优先匹配已绑定的机器人 QQ 号，只有一个支持群聊/私聊的 QQBot 账号时也可省略。存在多个账号且无法匹配时，需附加 AppID 或已绑定的机器人 QQ 号。非主人无法修改；仅启用频道的账号不适用此开关。

关闭后，新图片使用现有自定义图床、ICQQ 图床或公网临时地址，不再自动上传到官方图片素材库；直接写在 Markdown 内的图片和 C2C Markdown 流同样遵守开关。WebP 转换与临时缓存清理保持启用，超过 5MiB 的媒体仍按富媒体协议分片上传，普通媒体发送或格式降级也仍会使用官方富媒体接口。此开关不删除现有素材或使历史消息图片失效；显式提供的有效 `qqbot-media://` 引用仍可使用，关闭时不自动重建失效引用。旧命令 `#QQBot设置QQ图床` 用于指定 ICQQ 上传账号，与此开关分别配置。

`Bot.imageToUrl()` 兼容直接返回 URL 字符串，以及 `{ url }`、`{ link }`、`{ data: { url } }`、`{ data: { link } }` 和 `{ data: "https://..." }`。图床未返回宽高或尺寸无效时，使用本次 WebP 转换得到的本地图片尺寸，无需再次下载或读取图片；避免 Markdown 出现 `#0px #0px`。旧的 `Bot.uploadFile()` 也使用相同兼容逻辑。空链接或非 HTTP/HTTPS 链接视为图床失败，进入既有回退流程；所有回退均无法取得有效链接和尺寸时明确报错，不生成 `undefined` 图片链接。

### 素材上传与缓存

流程为：

1. 解码图片并转成 WebP，使用 `.webp` 文件名和 `image/webp` Content-Type，向 `/v2/media-images/prepare` 提交转换后数据的大小、MD5 和 SHA1。
2. PUT 图片二进制到返回的预签名 URL，Content-Type 与申请时完全一致；核对返回的 ETag 与文件 MD5。
3. 向 `/v2/media-images/complete` 提交 upload_id 和 ETag，取得 `qqbot-media://image/v1/<token>`。
4. 在原有 Markdown 图片位置替换链接，保留尺寸、说明、按钮和 `msg_id/event_id` 回复上下文。token 保持原样，不能编码其中的下划线或改成预览链接。

```js
// 无需手工调用素材接口。
await e.reply(segment.image('/path/to/panel.png'))
await e.markdown('![面板 #960px #2160px](https://example.com/panel.jpg)')
```

相同机器人按 WebP 内容的 MD5 复用素材，并合并并发上传。引用及 image_id 保存到被 Git 忽略的 `data/QQBot-materials/<AppID>.json`，不会跨机器人复用。图片成功被消息引用后，缓存的滑动期限才顺延，最长 90 天。加载索引、上传新图和按计数淘汰之前均移除已过期记录，过期图片不占本地 80 张计数；正常过期的图片无需再次调用删除接口。

转换全过程使用内存 Buffer，不生成磁盘 WebP 临时文件。普通回复无论发送成功或失败，都会在结束时清空本次消息的临时图片、重传映射与错误缓存；C2C 流在完成、取消或最终失败时清空。磁盘只保留素材索引，索引写入产生的临时 JSON 文件也会清理。临时 `preview_url` 只在内存短时保存；格式降级优先复用本次消息尚未释放的 WebP 数据，必要时才请求临时预览地址，不将预览地址或图片二进制持久化。

官方每个机器人最多 100 张有效素材。适配器自行持久化管理最多 80 张有效自有素材：新图上传前，若计数已达到 80，先删除最早上传的一张，再上传新图。清理按上传顺序进行，重复引用或命中 MD5 缓存不会改变顺序，也不会触发删除；旧版本缓存超过 80 张时，会先按顺序清理到低于 80 张。接口返回 `40035007` 时查询官方有效素材列表，校准本地已删除或过期的记录，再尝试释放最早的有效自有素材并重试一次。不会删除未记入本缓存的其他素材。官方说明删除不影响已经发送消息中的图片。

### 素材错误码与恢复

| 错误码 | 处理方式 |
| --- | --- |
| `40035001` | 上传阶段重新编码 WebP 并重新申请任务一次；文件名、MIME 和校验值均重新生成。发送阶段有当前原图数据时也可重建素材一次 |
| `40035002` | 上传阶段回退到 WebP 富媒体流程，按实际大小选择二进制或分片；不反复提交超限素材 |
| `40035003` | 放弃失效任务，重新执行 prepare、PUT、complete 一次；预签名地址返回 403 或 ETag 不一致时也重新申请一次 |
| `40035006` | 返回素材服务错误，不重复提交原请求 |
| `40035007` | 查询有效素材列表校准计数，释放一张最早的有效自有素材后重试一次 |
| `40035008` / `40035009` | 删除操作视为素材已不存在，移除本地索引。发送时清除失效引用，有本次消息的 WebP 数据则重新上传并替换链接一次 |
| `40035010` | 清除无效引用；仅在本次消息持有当前机器人对应的图片数据时尝试重新上传，否则明确提示重新发送原图 |

素材引用修复同时替换 Markdown、模板参数及普通图片段中的链接，并保留按钮和 `msg_id/event_id`。普通 Markdown 和模板消息引用素材时默认携带 `force_verify_image_resource: true`，让图片转存失败通过接口返回；显式传入的设置仍保留。只重试被明确拒绝的请求；无可恢复原图、修复后再次失败或仍无接口权限时停止，避免重复使用失效 token。`11253` 继续按统一权限策略回复，上传阶段不会静默降级掩盖权限拒绝。流程依据官方[素材管理](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/material-management.html)。

## 相关文档

- [QQBot 按钮使用与开发](./QQBot-Buttons.md)
- [官方启动接入](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/getting-started.html)
- [官方获取访问凭证](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/access-token.html)
- [官方发送消息](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/send-receive/send.html)
- [腾讯 QQBot Node.js SDK](https://github.com/tencent-connect/qqbot-nodejs)
