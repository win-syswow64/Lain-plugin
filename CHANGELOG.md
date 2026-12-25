## [Unreleased] (2026-12-25)

### QQBot

* 群聊与单聊的戳一戳转换为 ICQQ 通知，支持身份映射、消息去重及被动回复。
* 停止处理已下线的群接收开关事件，拦截下线的频道日程与频道公告写接口。
* 恢复仅发送按钮时的单空格占位，补充换行、媒体混排与模板降级回归测试。

* 完善 QQBot API v2 的 C2C 私聊、文件上传、撤回、输入状态、流式 Markdown、群状态和群管理能力。
* 新增群全量消息订阅、WebHook 接入、消息引用缓存、QQ/OpenID 身份映射和按钮扩展支持。
* 修复群聊、C2C 私聊与频道按钮互动的场景分流、重复回调、斜杠命令转义及被动回复事件 ID 使用问题。
* 修复需要用户继续输入参数的按钮被立即执行，并修复 `plugins/button` 按钮模块的跨平台热加载、动态创建和快速连续修改。
* 新增 QQBot 群禁言测试 Demo：获取被 @ 的成员，默认禁言 60 秒。
* 修复 QQBot 身份映射为兼容 OneBot 事件后，禁言测试 Demo 无法识别 QQBot Bot 包装对象的问题。
* QQBot 群禁言接口兼容 ICQQ/OneBot 数字 QQ 号，并按当前群上下文转换为成员 OpenID。
* 移除禁言前对 QQBot 内邀群成员详情接口的依赖，改由官方禁言接口完成目标成员权限校验。
* 修复 QQBot 数字时长禁言在权限检查或 OpenID 映射耗时后实际时长变短的问题。
* 为 QQBot 原生层和 ICQQ 兼容层的 `pickGroup()` 增加基于 `/bot_state` 的异步 `is_admin()`、`is_owner()` 权限方法。
* 修复非斜杠插件别名被上游规范化为 `#` 后误触发按钮扩展，并增加 ZZZ 面板角色列表的容错。
* ZZZ 按钮支持 `%角色面板`，miao 按钮支持 `*角色面板` 及 `*更新面板`。
* 修复 22009 补参数插件处理 QQBot C2C 私聊时将空 `group_id` 传入 Sequelize 的错误。

## [1.5.6](https://gitee.com/lylnspace/Lain-plugin/commits/master) (2024-07-18)

### Fix
* [OneBotV11] ws地址新增OneBotV11,将不会移除原LLOneBot地址([b9565ff](https://gitee.com/lylnspace/Lain-plugin/commit/b9565ff290ab0140432ccd0c1fb513907b81b7b0))
* [stdin] 标准输入实时响应,优化输入日志显示 ([045cfa7](https://gitee.com/lylnspace/Lain-plugin/commit/045cfa76059ad3a56c071ea32aee40e321020762))
* [QQBot] fix this.checkDisable is not afunction ([045cfa7](https://gitee.com/lylnspace/Lain-plugin/commit/045cfa76059ad3a56c071ea32aee40e321020762))
* [kook] fix:text card([045cfa7](https://gitee.com/lylnspace/Lain-plugin/commit/045cfa76059ad3a56c071ea32aee40e321020762))

## [1.5.5](https://gitee.com/lylnspace/Lain-plugin/commits/master) (2024-07-18)

### Fix
* [stdin] 修改标准保持图片位置([5544032](https://gitee.com/lylnspace/Lain-plugin/commit/5544032197aca3916ddab6424394614b7f4339ec))
* [config] 重构配置文件 ([045cfa7](https://gitee.com/lylnspace/Lain-plugin/commit/045cfa76059ad3a56c071ea32aee40e321020762))
* [锅巴] 适配锅巴，可以通过锅巴修改配置文件([045cfa7](https://gitee.com/lylnspace/Lain-plugin/commit/045cfa76059ad3a56c071ea32aee40e321020762))


## [1.5.4](https://gitee.com/lylnspace/Lain-plugin/commits/master) (2024-07-09)

### Bug Fixes

* [Lagrange] 优化LagrangeCore([d44f864](https://gitee.com/lylnspace/Lain-plugin/commit/d44f864f6ea3c4ee983b0af2e39bf40630554530))
* [QQBot] 修改日志输出([e5252c5](https://gitee.com/lylnspace/Lain-plugin/commit/e5252c592169dae3edfe73b14ec4c9aeac0c89ec))
* [help] 重构铃音帮助图([3d42f15](https://gitee.com/lylnspace/Lain-plugin/commit/3d42f15501e687792b19b0275b4e94013f1e180f))
* [白名单] 去除无用的指令白名单by 无语望仓天([67c814b](https://gitee.com/lylnspace/Lain-plugin/commit/67c814b4b6b0d62bc836a10456c6b357c0dee1a0))
* [设置主人] 优化了删除主人，防止自己误删自己主人权限 ([51662a5](https://gitee.com/lylnspace/Lain-plugin/commit/51662a558524f0f6764a0f6b434623c321a3d286/))
* [stdin] 将标准输入返回的图片之类储存到./resources/stdin/imgs中([67c814b](https://gitee.com/lylnspace/Lain-plugin/commit/67c814b4b6b0d62bc836a10456c6b357c0dee1a0))


## [1.5.3](https://github.com/Zyy955/Lain-plugin/compare/1.4.4...1.4.5) (2023-12-29)
  

### Bug Fixes

* [QQBot] 适配QQBot私聊 ([eb4e57f](https://github.com/Zyy955/Lain-plugin/commit/eb4e57fb3d64d902904a00d8449435ab0beaf2f6))

## [1.5.2](https://github.com/Zyy955/Lain-plugin/compare/1.4.4...1.4.5) (2023-12-29)
  

### Bug Fixes

* [KOOK] #kook状态列表显示错误 ([eb4e57f](https://github.com/Zyy955/Lain-plugin/commit/eb4e57fb3d64d902904a00d8449435ab0beaf2f6))
* [Lain] #铃音版本显示错误 ([2cf89f0](https://github.com/Zyy955/Lain-plugin/commit/2cf89f0a69d55d745817b452aa09b47ef200ae29))
* [Help] 重构铃音帮助 ([2222f3d](https://github.com/Zyy955/Lain-plugin/commit/2222f3db68c7485f5e4976c536ac4d227cf8684a))
* [render] 修复错误 ([ae1ccec](https://github.com/Zyy955/Lain-plugin/commit/ae1ccec12e810684ac2b3d047119e915a703f2bf))
* common not defined ([49e524f](https://github.com/Zyy955/Lain-plugin/commit/49e524f19969e56c13fc6e7467da9ff62d4038d4))

## [1.4.5](https://github.com/Zyy955/Lain-plugin/compare/1.4.4...1.4.5) (2023-12-29)
  

### Bug Fixes

* [Shamrock] debug日志;群员信息api补全；没啥意义的callback ([eb4e57f](https://github.com/Zyy955/Lain-plugin/commit/eb4e57fb3d64d902904a00d8449435ab0beaf2f6))
* [Shamrock] field error ([2cf89f0](https://github.com/Zyy955/Lain-plugin/commit/2cf89f0a69d55d745817b452aa09b47ef200ae29))
* [Shamrock] group.shareMusic ([2222f3d](https://github.com/Zyy955/Lain-plugin/commit/2222f3db68c7485f5e4976c536ac4d227cf8684a))
* [Shamrock]调整加载逻辑 ([ae1ccec](https://github.com/Zyy955/Lain-plugin/commit/ae1ccec12e810684ac2b3d047119e915a703f2bf))
* [Shamrock]修改加载逻辑和支持事件动态加载 ([a04baa6](https://github.com/Zyy955/Lain-plugin/commit/a04baa6a0f3a86a8d10a69582132103f6cb89aa0))
* 修复shamrock测试apk受docs影响 ([61d541e](https://github.com/Zyy955/Lain-plugin/commit/61d541e48e356629c45f2b7a74aed951b568556a))
* common not defined ([49e524f](https://github.com/Zyy955/Lain-plugin/commit/49e524f19969e56c13fc6e7467da9ff62d4038d4))


### Features

* [Shamrock] group sign ([e1de6a9](https://github.com/Zyy955/Lain-plugin/commit/e1de6a9d1c7f5ae3065d4e66b9fe8cdef9d08f6a))
