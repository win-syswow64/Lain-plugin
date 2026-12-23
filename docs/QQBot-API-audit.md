# QQBot 与 ICQQ 接口核查

2026-12-23 · 对照 QQ 开放平台 API v2 页面快照和项目锁定的 qq-group-bot。按站点路由采集 198 页，提取正文、字段表和示例。下面的字段列取每个自动生成接口页最后一个响应示例，可能不含可选字段。页面标题可直达官方原文。

## 结果与边界

- 49 个接口页各选择一个响应样本，离线替换 HTTP 层。按下表检查调用路径、解析能否完成及关键返回值。发送接口只验证回执，上传用内存数据并拦截预签名 PUT。空对象的成功状态按接口约定模拟。没有向真实账号发消息或执行管理操作。
- 26 类事件共 37 个示例经过真实 SDK 分发，校验外层事件 ID。群与单聊消息继续进入适配器，检查用户、时间、消息 ID 和样本中的图片、卡片、引用。入群申请检查 flag 与成员。频道通知和互动样本只校验到 SDK 层。示例覆盖不等同于所有字段、异常码、权限组合或实时投递均已实测。
- 其余 123 页包括索引、历史频道接口、鉴权、对象和消息格式。仅做静态对照和索引，未逐个调用。频道独有功能如日程、论坛、音频控制并无等价的 ICQQ 群接口。频道成员缓存只含已观察到的成员。
- QQBot 以应用、群和成员为边界解析 ID。没有可靠绑定时保留带应用前缀的 OpenID。群成员身份不能代替私聊身份。并行协议匹配依赖时间、正文和已有身份约束，首次绑定仍是启发式判断。之前已写入的不正确绑定不会自动改写。
- 原始消息字段可从 e.qqbot_payload 读取，转发内容在 e.forward_messages，引用内容在 e.source。不要记录完整原始包，扩展字段可能带授权信息。管理员权限来自 bot_state 和状态变更。未知资料不代表平台确认用户没有权限。
- 入群请求使用 e.approve(approve, reason, block) 或 bot.setGroupAddRequest(flag, approve, reason, block)。待审批索引按账号在内存中维护，重启后可用 getGroupJoinRequests 拉取。已自动批准的请求不再提供审批操作。
- 独立回归入口为 node --test tests/*.test.mjs。该命令不访问 QQ 平台，官方示例回放作为此次单独的离线核查。

## 接口响应

| 官方接口 | 请求 | 示例字段 | 核查位置 |
|---|---|---|---|
| [删除子频道](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/channels_channel_id.delete.html) | `DELETE /channels/{channel_id}` | 空响应 | SDK deleteChannel |
| [获取子频道详情](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/channels_channel_id.get.html) | `GET /channels/{channel_id}` | id, guild_id, name, type, sub_type, position, parent_id, owner_id, private_type, speak_permission, permissions | SDK getChannelInfo |
| [修改子频道](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/channels_channel_id.patch.html) | `PATCH /channels/{channel_id}` | id, guild_id, name, type, sub_type, position, parent_id, owner_id, private_type, speak_permission | SDK updateChannel |
| [获取通用 WSS 接入点](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/gateway.get.html) | `GET /gateway` | url | QQSDK.getWsUrl 备用网关 |
| [获取频道详情](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/guilds_guild_id.get.html) | `GET /guilds/{guild_id}` | id, name, icon, owner_id, owner, member_count, max_members, description, joined_at | SDK getGuildInfo |
| [获取子频道列表](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/guilds_guild_id_channels.get.html) | `GET /guilds/{guild_id}/channels` | 数组 id, guild_id, name, type, sub_type, position, parent_id, owner_id, private_type, speak_permission | SDK getChannelList |
| [创建子频道](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/guilds_guild_id_channels.post.html) | `POST /guilds/{guild_id}/channels` | id, guild_id, name, type, sub_type, position, parent_id, owner_id, private_type, speak_permission | SDK createChannel |
| [互动事件响应](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/interactions_interaction_id.put.html) | `PUT /interactions/{interaction_id}` | 空响应 | SDK replyAction |
| [获取机器人详情](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/users_me.get.html) | `GET /users/@me` | id, username, avatar, bot, union_openid, union_user_account, share_url, welcome_msg | SDK getSelfInfo |
| [获取机器人频道列表](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/users_me_guilds.get.html) | `GET /users/@me/guilds` | 数组 id, name, icon, owner_id, owner, joined_at, member_count, max_members, description | SDK getGuildList |
| [生成分享链接](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_generate_url_link.post.html) | `POST /v2/generate_url_link` | data(url) | generateUrlLink |
| [群聊分片上传完成](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_id_upload_part_finish.post.html) | `POST /v2/groups/{group_id}/upload_part_finish` | 空响应 | 分片完成 |
| [群聊富媒体预上传](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_id_upload_prepare.post.html) | `POST /v2/groups/{group_id}/upload_prepare` | upload_id, block_size, parts(数组 index, presigned_url, block_size), upload_config(concurrency, retry_timeout, retry_delay) | 分片准备 |
| [查询群公告列表](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_announces.get.html) | `GET /v2/groups/{group_openid}/announces` | announces(数组 content, publish_time, pinned, publisher_openid, publisher_name, read_count, images, type), next_cursor | getAnnouncements |
| [入群申请审批](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_approval_join_request_member_openid.post.html) | `POST /v2/groups/{group_openid}/approval_join_request/{member_openid}` | 空响应 | approveGroupJoinRequest |
| [群成员批量移除](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_batch_remove_members.post.html) | `POST /v2/groups/{group_openid}/batch_remove_members` | remove_members_result | GroupMembers.remove |
| [获取机器人群内状态](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_bot_state.get.html) | `GET /v2/groups/{group_openid}/bot_state` | member_openid, joined_at, allow_proactive_msg, recv_msg_setting, member_role, admin_permissions(数组 permission, group_authorized) | getGroupBotState |
| [群聊富媒体上传](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_files.post.html) | `POST /v2/groups/{group_openid}/files` | file_uuid, file_info, ttl | uploadRichFile |
| [获取群基本信息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_info.get.html) | `GET /v2/groups/{group_openid}/info` | group_openid, group_name, group_finger_memo, group_class_text, group_tags(数组 ), group_member_num, owner_openid, owner_union_openid | Profiles.query 群 |
| [入群申请列表拉取](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_join_request_list.get.html) | `GET /v2/groups/{group_openid}/join_request_list` | list(数组 join_request_id, risk_tips, union_openid, member_openid, username, apply_at, apply_source, invited_by, bot, verify_info(method, verify_message, review_qa_list)), next_cursor | getGroupJoinRequests |
| [群黑名单查询](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_member_blacklist.get.html) | `GET /v2/groups/{group_openid}/member_blacklist` | users(数组 union_openid, member_openid, username, banned_at, bot), next_cursor | blacklistPage |
| [群黑名单操作](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_member_blacklist.post.html) | `POST /v2/groups/{group_openid}/member_blacklist` | fail_openids | setBlacklist |
| [获取群成员列表](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_members.get.html) | `GET /v2/groups/{group_openid}/members` | members(数组 member_openid, username, member_role, bot, joined_at, union_openid), next_cursor | GroupMembers.page |
| [获取群成员信息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_members_member_openid.get.html) | `GET /v2/groups/{group_openid}/members/{member_openid}` | member_openid, username, member_role, bot, joined_at, union_openid | GroupMembers.info |
| [发送群聊消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_messages.post.html) | `POST /v2/groups/{group_openid}/messages` | id, timestamp, ext_info(ref_idx) | returnResult 回执 |
| [撤回群聊消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_messages_message_id.delete.html) | `DELETE /v2/groups/{group_openid}/messages/{message_id}` | 空响应 | recallGroupMsg |
| [查询群禁言状态](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_restrict_chat_setting.get.html) | `GET /v2/groups/{group_openid}/restrict_chat_setting` | global_rule(mode, schedule_rules(数组 task_id, start_at, end_at, enabled), recurring_rules(数组 task_id, weekdays(数组 ), start_time, end_time, enabled)), members(数组 member_openid, mute_expire_at, username, union_openid) | getGroupMuteStatus |
| [设置群成员禁言](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_group_openid_restrict_chat_setting.post.html) | `POST /v2/groups/{group_openid}/restrict_chat_setting` | 空响应 | setGroupMemberMute |
| [查询入群自动审批策略列表](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_join_approval_strategy.get.html) | `GET /v2/groups/join_approval_strategy` | strategies(数组 strategy_id, group_openids, group_ids, whitelist_user_count, is_enable, expire_at, created_at, updated_at), next_cursor | getJoinApprovalStrategies |
| [创建入群自动审批策略](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_join_approval_strategy.post.html) | `POST /v2/groups/join_approval_strategy` | strategy_id, is_enable, expire_at | createJoinApprovalStrategy |
| [删除入群自动审批策略](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_join_approval_strategy_strategy_id.delete.html) | `DELETE /v2/groups/join_approval_strategy/{strategy_id}` | 空响应 | deleteJoinApprovalStrategy |
| [修改入群自动审批策略](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_join_approval_strategy_strategy_id.patch.html) | `PATCH /v2/groups/join_approval_strategy/{strategy_id}` | is_enable, expire_at | updateJoinApprovalStrategy |
| [执行入群自动审批策略](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_join_approval_strategy_strategy_id_execute.post.html) | `POST /v2/groups/join_approval_strategy/{strategy_id}/execute` | 空响应 | executeJoinApprovalStrategy |
| [修改入群自动审批策略的白名单号码](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_groups_join_approval_strategy_strategy_id_whitelist_users.post.html) | `POST /v2/groups/join_approval_strategy/{strategy_id}/whitelist_users` | strategy_id, whitelist_user_count, updated_at | updateJoinApprovalWhitelist |
| [查询全局自定义菜单](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_menu.get.html) | `GET /v2/menu` | menu(items(数组 type, name, send_message)), version | getMenu |
| [修改全局自定义菜单](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_menu.put.html) | `PUT /v2/menu` | version | setMenu |
| [查询指令面板列表](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_panels.get.html) | `GET /v2/panels` | records(数组 panel_id, scope, target_type, panel(items(数组 type, name, desc)), version), next_cursor, is_end | getPanels |
| [创建指令面板](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_panels.post.html) | `POST /v2/panels` | panel_id | createPanel |
| [删除指令面板](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_panels_panel_id.delete.html) | `DELETE /v2/panels/{panel_id}` | 空响应 | deletePanel |
| [查询指令面板详情](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_panels_panel_id.get.html) | `GET /v2/panels/{panel_id}` | panel_id, scope, target_type, panel(items(数组 type, name, desc)), version, user_openids, group_openids(数组 ) | getPanel |
| [修改指令面板](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_panels_panel_id.put.html) | `PUT /v2/panels/{panel_id}` | version | updatePanel |
| [修改指令面板关联对象](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_panels_panel_id_target.put.html) | `PUT /v2/panels/{panel_id}/target` | 空响应 | updatePanelTargets |
| [单聊分片上传完成](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_id_upload_part_finish.post.html) | `POST /v2/users/{user_id}/upload_part_finish` | 空响应 | 分片完成 |
| [单聊富媒体预上传](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_id_upload_prepare.post.html) | `POST /v2/users/{user_id}/upload_prepare` | upload_id, block_size, parts(数组 index, presigned_url, block_size), upload_config(concurrency, retry_timeout, retry_delay) | 分片准备 |
| [单聊富媒体上传](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_files.post.html) | `POST /v2/users/{user_openid}/files` | file_uuid, file_info, ttl | uploadRichFile |
| [获取用户基本信息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_info.get.html) | `GET /v2/users/{user_openid}/info` | username, allow_proactive_msg, avatar | Profiles.query 用户 |
| [发送单聊消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_messages.post.html) | `POST /v2/users/{user_openid}/messages` | id, timestamp, ext_info(ref_idx) | returnResult 回执 |
| [撤回单聊消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_messages_message_id.delete.html) | `DELETE /v2/users/{user_openid}/messages/{message_id}` | 空响应 | recallPrivateMsg |
| [流式发送单聊消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_stream_messages.post.html) | `POST /v2/users/{user_openid}/stream_messages` | id, timestamp, ext_info(ref_idx) | returnResult 流式回执 |

## 事件分发

| 官方事件 | 名称 | SDK 入口 | 回放通过 |
|---|---|---|---|
| [单聊消息事件](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/c2c_message_create.html) | C2C_MESSAGE_CREATE | message.private.friend | 3/3 |
| [单聊消息接收开启](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/c2c_msg_receive.html) | C2C_MSG_RECEIVE | notice.friend.receive_open | 1/1 |
| [单聊消息接收关闭](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/c2c_msg_reject.html) | C2C_MSG_REJECT | notice.friend.receive_close | 1/1 |
| [子频道创建](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/channel_create.html) | CHANNEL_CREATE | notice.channel.increase | 1/1 |
| [子频道删除](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/channel_delete.html) | CHANNEL_DELETE | notice.channel.decrease | 1/1 |
| [子频道更新](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/channel_update.html) | CHANNEL_UPDATE | notice.channel.update | 1/1 |
| [用户添加好友](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/friend_add.html) | FRIEND_ADD | notice.friend.increase | 2/2 |
| [用户删除好友](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/friend_del.html) | FRIEND_DEL | notice.friend.decrease | 1/1 |
| [机器人加入群聊](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_add_robot.html) | GROUP_ADD_ROBOT | notice.group.increase | 1/1 |
| [群@机器人消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_at_message_create.html) | GROUP_AT_MESSAGE_CREATE | message.group | 3/3 |
| [机器人管理员权限变更](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_bot_permission_change.html) | GROUP_BOT_PERMISSION_CHANGE | notice.group.permission_change | 1/1 |
| [机器人主动消息开关变更](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_bot_proactive_msg_change.html) | GROUP_BOT_PROACTIVE_MSG_CHANGE | notice.group.proactive_msg_change | 1/1 |
| [机器人接收消息范围变更](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_bot_recv_scope_change.html) | GROUP_BOT_RECV_SCOPE_CHANGE | notice.group.recv_scope_change | 1/1 |
| [机器人退出群聊](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_del_robot.html) | GROUP_DEL_ROBOT | notice.group.decrease | 1/1 |
| [用户申请加群事件](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_join_request.html) | GROUP_JOIN_REQUEST | request.group.add | 3/3 |
| [群成员加入](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_member_add.html) | GROUP_MEMBER_ADD | notice.group.increase | 1/1 |
| [群成员退出](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_member_remove.html) | GROUP_MEMBER_REMOVE | notice.group.decrease | 1/1 |
| [群成员角色变更](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_member_role_change.html) | GROUP_MEMBER_ROLE_CHANGE | notice.group.admin | 1/1 |
| [群消息（全量模式）](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_message_create.html) | GROUP_MESSAGE_CREATE | message.group | 3/3 |
| [群聊消息接收开启【已下线】](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_msg_receive.html) | GROUP_MSG_RECEIVE | notice.group.receive_open | 1/1 |
| [群聊消息接收关闭【已下线】](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_msg_reject.html) | GROUP_MSG_REJECT | notice.group.receive_close | 1/1 |
| [频道创建](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/guild_create.html) | GUILD_CREATE | notice.guild.increase | 1/1 |
| [频道解散](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/guild_delete.html) | GUILD_DELETE | notice.guild.decrease | 1/1 |
| [频道更新](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/guild_update.html) | GUILD_UPDATE | notice.guild.update | 1/1 |
| [互动事件](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/interaction_create.html) | INTERACTION_CREATE | interaction | 3/3 |
| [订阅消息授权状态变更](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/subscribe_message_status.html) | SUBSCRIBE_MESSAGE_STATUS | notice.subscription | 1/1 |

## 补充文档与历史接口

| 文档 | 分类 | 表格数 | 代码块数 |
|---|---|---|---|
| [启动接入](https://bot.q.qq.com/wiki/develop/api-v2/) | 接入与索引 | 1 | 0 |
| [接口文档索引](https://bot.q.qq.com/wiki/develop/api-v2/autogen/) | 接入与索引 | 0 | 0 |
| [变更记录](https://bot.q.qq.com/wiki/develop/api-v2/changelog.html) | 接入与索引 | 0 | 0 |
| [获取访问凭证](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/access-token.html) | 接入与索引 | 7 | 4 |
| [API 调用指南](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/api-call-guide.html) | 接入与索引 | 5 | 5 |
| [错误与调试](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/error-trace/) | 接入与索引 | 0 | 0 |
| [WebSocket](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/error-trace/websocket.html) | 接入与索引 | 1 | 0 |
| [通用数据结构](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/event-emit/payload.html) | 接入与索引 | 2 | 2 |
| [Webhook 方式](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/event-emit/webhook.html) | 接入与索引 | 2 | 4 |
| [WebSocket 方式](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/event-emit/websocket.html) | 接入与索引 | 2 | 10 |
| [启动接入](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/getting-started.html) | 接入与索引 | 1 | 0 |
| [接口通信基础框架](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/interface-framework/) | 接入与索引 | 0 | 0 |
| [接口调用与鉴权](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/interface-framework/api-use.html) | 接入与索引 | 5 | 4 |
| [事件订阅与通知](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/interface-framework/event-emit.html) | 接入与索引 | 5 | 16 |
| [opcode](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/interface-framework/opcode.html) | 接入与索引 | 1 | 0 |
| [使用 Websocket 接入](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/interface-framework/reference.html) | 接入与索引 | 0 | 9 |
| [安全和授权](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/interface-framework/sign.html) | 接入与索引 | 1 | 6 |
| [业务报错返回的数据信息(Data)](https://bot.q.qq.com/wiki/develop/api-v2/gateway/error/data/model.html) | 接入与索引 | 1 | 0 |
| [websocket 错误](https://bot.q.qq.com/wiki/develop/api-v2/gateway/error/error.html) | 接入与索引 | 1 | 0 |
| [表情对象](https://bot.q.qq.com/wiki/develop/api-v2/openapi/emoji/model.html) | 接入与索引 | 3 | 0 |
| [业务报错返回的数据信息(Data)](https://bot.q.qq.com/wiki/develop/api-v2/openapi/error/data/model.html) | 接入与索引 | 1 | 0 |
| [错误与调试](https://bot.q.qq.com/wiki/develop/api-v2/openapi/error/error.html) | 接入与索引 | 3 | 1 |
| [删除频道成员](https://bot.q.qq.com/wiki/develop/api-v2/openapi/member/delete_member.html) | 频道、网关与成员 | 1 | 3 |
| [获取成员详情](https://bot.q.qq.com/wiki/develop/api-v2/openapi/member/get_member.html) | 频道、网关与成员 | 0 | 4 |
| [获取频道成员列表](https://bot.q.qq.com/wiki/develop/api-v2/openapi/member/get_members.html) | 频道、网关与成员 | 1 | 4 |
| [成员对象(Member)](https://bot.q.qq.com/wiki/develop/api-v2/openapi/member/model.html) | 频道、网关与成员 | 2 | 0 |
| [表情表态对象](https://bot.q.qq.com/wiki/develop/api-v2/openapi/reaction/model.html) | 频道、网关与成员 | 3 | 0 |
| [获取用户频道列表](https://bot.q.qq.com/wiki/develop/api-v2/openapi/user/guilds.html) | 频道、网关与成员 | 1 | 3 |
| [获取用户详情](https://bot.q.qq.com/wiki/develop/api-v2/openapi/user/me.html) | 频道、网关与成员 | 0 | 3 |
| [用户对象(User)](https://bot.q.qq.com/wiki/develop/api-v2/openapi/user/model.html) | 频道、网关与成员 | 1 | 0 |
| [获取带分片 WSS 接入点](https://bot.q.qq.com/wiki/develop/api-v2/openapi/wss/shard_url_get.html) | 频道、网关与成员 | 2 | 3 |
| [获取通用 WSS 接入点](https://bot.q.qq.com/wiki/develop/api-v2/openapi/wss/url_get.html) | 频道、网关与成员 | 0 | 3 |
| [频道模块](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/) | 频道、网关与成员 | 0 | 0 |
| [频道模块](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/api_permissions/) | 频道、网关与成员 | 0 | 0 |
| [获取机器人在频道可用权限列表](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/api_permissions/get_guild_api_permission.html) | 频道、网关与成员 | 1 | 3 |
| [接口权限对象](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/api_permissions/model.html) | 频道、网关与成员 | 3 | 0 |
| [发送机器人在频道接口权限的授权链接](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/api_permissions/post_api_permission_demand.html) | 频道、网关与成员 | 1 | 4 |
| [频道模块](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/) | 频道、网关与成员 | 0 | 0 |
| [删除子频道公告（2022年3月15日后废弃）](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/announces/delete_channel_announces.html) | 频道、网关与成员 | 0 | 3 |
| [删除频道公告【已下线】](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/announces/delete_guild_announces.html) | 频道、网关与成员 | 0 | 3 |
| [公告对象(Announces)](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/announces/model.html) | 频道、网关与成员 | 2 | 0 |
| [创建子频道公告（2022年3月15日后废弃）](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/announces/post_channel_announces.html) | 频道、网关与成员 | 1 | 4 |
| [创建频道公告【已下线】](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/announces/post_guild_announces.html) | 频道、网关与成员 | 1 | 6 |
| [音频控制](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/audio/audio_control.html) | 频道、网关与成员 | 0 | 5 |
| [机器人下麦](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/audio/delete_mic.html) | 频道、网关与成员 | 0 | 5 |
| [语音对象](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/audio/model.html) | 频道、网关与成员 | 3 | 0 |
| [机器人上麦](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/audio/put_mic.html) | 频道、网关与成员 | 0 | 5 |
| [删除帖子](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/forum/delete_thread.html) | 频道、网关与成员 | 0 | 2 |
| [论坛事件对象(ForumEvent)](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/forum/forum.html) | 频道、网关与成员 | 0 | 4 |
| [获取帖子详情](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/forum/get_thread.html) | 频道、网关与成员 | 1 | 3 |
| [获取帖子列表](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/forum/get_threads_list.html) | 频道、网关与成员 | 1 | 3 |
| [论坛对象(forum)](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/forum/model.html) | 频道、网关与成员 | 32 | 0 |
| [开放论坛事件对象(OpenForumEvent)](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/forum/open_forum.html) | 频道、网关与成员 | 0 | 3 |
| [发表帖子](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/forum/put_thread.html) | 频道、网关与成员 | 3 | 4 |
| [删除精华消息](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/pins/delete_pins_message.html) | 频道、网关与成员 | 0 | 3 |
| [获取精华消息](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/pins/get_pins_message.html) | 频道、网关与成员 | 0 | 3 |
| [精华消息对象(PinsMessage)](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/pins/model.html) | 频道、网关与成员 | 1 | 0 |
| [添加精华消息](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/pins/put_pins_message.html) | 频道、网关与成员 | 0 | 4 |
| [删除日程](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/schedule/delete_schedule.html) | 频道、网关与成员 | 0 | 3 |
| [获取日程详情](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/schedule/get_schedule.html) | 频道、网关与成员 | 0 | 4 |
| [获取频道日程列表](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/schedule/get_schedules.html) | 频道、网关与成员 | 1 | 4 |
| [日程对象(Schedule)](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/schedule/model.html) | 频道、网关与成员 | 2 | 0 |
| [修改日程](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/schedule/patch_schedule.html) | 频道、网关与成员 | 1 | 4 |
| [创建日程](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/content/schedule/post_schedule.html) | 频道、网关与成员 | 1 | 4 |
| [频道模块](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/manage/) | 频道、网关与成员 | 0 | 0 |
| [子频道对象(Channel)](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/manage/channel/model.html) | 频道、网关与成员 | 6 | 0 |
| [频道对象(Guild)](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/manage/guild/model.html) | 频道、网关与成员 | 1 | 0 |
| [用户对象(User)](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/manage/user/model.html) | 频道、网关与成员 | 1 | 0 |
| [频道私信](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/message/dms.html) | 频道、网关与成员 | 3 | 9 |
| [频道消息事件](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/message/event.html) | 频道、网关与成员 | 0 | 4 |
| [内嵌格式](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/message/format.html) | 频道、网关与成员 | 2 | 2 |
| [撤回子频道消息](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/message/recall.html) | 频道、网关与成员 | 1 | 3 |
| [发送子频道消息](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/message/send.html) | 频道、网关与成员 | 3 | 4 |
| [频道模块](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/miniapp/) | 频道、网关与成员 | 0 | 0 |
| [获取频道和当前人信息](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/miniapp/interface.html) | 频道、网关与成员 | 4 | 0 |
| [开放数据域加密](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/miniapp/opendata.html) | 频道、网关与成员 | 0 | 0 |
| [频道模块](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role-group/) | 频道、网关与成员 | 0 | 0 |
| [获取子频道用户权限](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role-group/channel_permissions/get_channel_permissions.html) | 频道、网关与成员 | 0 | 4 |
| [获取子频道身份组权限](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role-group/channel_permissions/get_channel_roles_permissions.html) | 频道、网关与成员 | 0 | 4 |
| [子频道权限对象(ChannelPermissions)](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role-group/channel_permissions/model.html) | 频道、网关与成员 | 2 | 0 |
| [修改子频道用户权限](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role-group/channel_permissions/put_channel_permissions.html) | 频道、网关与成员 | 1 | 3 |
| [修改子频道身份组权限](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role-group/channel_permissions/put_channel_roles_permissions.html) | 频道、网关与成员 | 1 | 3 |
| [删除频道身份组成员](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role-group/delete_guild_member_role.html) | 频道、网关与成员 | 1 | 3 |
| [删除频道身份组](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role-group/delete_guild_role.html) | 频道、网关与成员 | 0 | 3 |
| [获取频道身份组列表](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role-group/get_guild_roles.html) | 频道、网关与成员 | 1 | 4 |
| [修改频道身份组](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role-group/patch_guild_role.html) | 频道、网关与成员 | 2 | 4 |
| [创建频道身份组](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role-group/post_guild_role.html) | 频道、网关与成员 | 2 | 4 |
| [创建频道身份组成员](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role-group/put_guild_member_role.html) | 频道、网关与成员 | 1 | 3 |
| [频道模块](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role/) | 频道、网关与成员 | 0 | 0 |
| [音视频/直播子频道成员进出事件](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role/audio_or_live_channel_member.html) | 频道、网关与成员 | 0 | 2 |
| [获取子频道在线成员数](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role/get_online_nums.html) | 频道、网关与成员 | 0 | 5 |
| [频道成员事件](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role/guild_member.html) | 频道、网关与成员 | 0 | 3 |
| [删除频道成员](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role/member/delete_member.html) | 频道、网关与成员 | 1 | 3 |
| [获取频道成员详情](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role/member/get_member.html) | 频道、网关与成员 | 0 | 4 |
| [获取频道成员列表](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role/member/get_members.html) | 频道、网关与成员 | 1 | 4 |
| [获取频道身份组成员列表](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role/member/get_role_members.html) | 频道、网关与成员 | 2 | 4 |
| [成员对象(Member)](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role/member/model.html) | 频道、网关与成员 | 2 | 0 |
| [频道身份组对象(Role)](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/role/member/role_model.html) | 频道、网关与成员 | 2 | 0 |
| [频道模块](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/speak/) | 频道、网关与成员 | 0 | 0 |
| [频道指定成员禁言](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/speak/patch_guild_member_mute.html) | 频道、网关与成员 | 1 | 3 |
| [频道全员禁言](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/speak/patch_guild_mute.html) | 频道、网关与成员 | 1 | 3 |
| [频道批量成员禁言](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/speak/patch_guild_mute_multi_member.html) | 频道、网关与成员 | 1 | 4 |
| [获取频道消息频率的设置详情](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/speak/setting/message_setting.html) | 频道、网关与成员 | 0 | 3 |
| [频道消息频率设置对象 (MessageSetting)](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/speak/setting/model.html) | 频道、网关与成员 | 1 | 0 |
| [群组模块](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/group/) | 群、单聊与消息结构 | 0 | 0 |
| [群管理](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/group/manage/) | 群、单聊与消息结构 | 0 | 0 |
| [自定义菜单与指令面板](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/menu-panel/) | 群、单聊与消息结构 | 1 | 0 |
| [消息相关](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/) | 群、单聊与消息结构 | 0 | 0 |
| [素材管理](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/material-management.html) | 群、单聊与消息结构 | 7 | 8 |
| [消息收发概述](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html) | 群、单聊与消息结构 | 7 | 0 |
| [富媒体消息概述](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/rich-media.html) | 群、单聊与消息结构 | 3 | 4 |
| [消息对象(Message)](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/template/model.html) | 群、单聊与消息结构 | 14 | 0 |
| [表情表态](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/trans/emoji.html) | 群、单聊与消息结构 | 5 | 8 |
| [消息按钮](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/trans/msg-btn.html) | 群、单聊与消息结构 | 1 | 3 |
| [消息交互概述](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/trans/overview.html) | 群、单聊与消息结构 | 1 | 1 |
| [文本交互](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/trans/text-chain.html) | 群、单聊与消息结构 | 2 | 0 |
| [结构化卡片消息](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/type/ark.html) | 群、单聊与消息结构 | 5 | 8 |
| [Embed 消息](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/type/embed.html) | 群、单聊与消息结构 | 2 | 3 |
| [Markdown 消息](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/type/markdown.html) | 群、单聊与消息结构 | 1 | 12 |
| [消息类型](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/type/overview.html) | 群、单聊与消息结构 | 3 | 0 |
| [用户模块](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/user/) | 群、单聊与消息结构 | 0 | 0 |
| [用户管理](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/user/manage/) | 群、单聊与消息结构 | 0 | 0 |
| [事件](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/user/manage/event.html) | 群、单聊与消息结构 | 9 | 4 |
