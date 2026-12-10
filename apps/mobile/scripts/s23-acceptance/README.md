# S23 隔离真机验收夹具

这些脚本只用于 S23 合成数据的隔离现场，不是产品入口，也不能对真实用户数据执行。

## Android

前提：独立包名 `com.shixizhi.s23verify`、隔离白名单栈与合成卡已经准备好，设备停在该合成对话；`/tmp/s23-allowlist-runid` 指向 `verify-数字` 批次，该批次只有一个产物快照，并已保存 `real-ready-original.html`。需要先构建 tutor，供夹具加载外壳渲染函数。

在仓库根目录执行：

```bash
python3 apps/mobile/scripts/s23-acceptance/android-bridge-check.py
python3 apps/mobile/scripts/s23-acceptance/android-failure-check.py
```

桥接检查会替换隔离快照、打开卡片，并断言声音关闭时没有中文 TTS 合成；须另用正常卡点击开启声音，确认 TTS 正对照正常。故障检查覆盖脚本出错、握手超时、按钮禁用及关闭后文字仍在。两者均在退出时恢复并逐字节核对原始合成快照；设备布局或对话名变化时脚本会失败，需重新核对现场，不应强行坐标点击。

`android-normal-tts-check.py` 用于正常朗读正对照，要求先打开任意一张动画卡；它关闭当前卡后重新打开原始合成卡，点击开启声音并检查系统 TTS 日志。Android 旧桥验证须另做能力不支持的设备或构建，不得把普通设备通过当成旧桥通过。

## iOS 模拟器

`ios-bridge-probe.js` 是临时测试 App 入口，不可用于正式包。用独立 bundle ID 的验收工程构建，保持 `react-native-webview` pnpm 补丁，并仅在该测试工程允许回环明文。运行 `ios-canary.mjs` 后，探针向本机 `127.0.0.1:43127` 写消息；先确认端口空闲，验收完只关闭自己的进程和模拟器。

- 严格模式：编译时设置 `EXPO_PUBLIC_S23_BRIDGE_BASELINE=0`。应收到 `app-started`、`main-control`、`child-executed`，不得收到 `child-attack`。
- 对照模式：编译时设置 `EXPO_PUBLIC_S23_BRIDGE_BASELINE=1`。应收到 `child-attack`，证明子页面直连原生 handler 的攻击确实执行。

哨兵记录 `/tmp/s23-ios-canary-events.log`；每次运行前应确认旧文件归属并清空。模拟器只能证明该模拟器环境的原生桥行为，不等于 iPhone 真机验收。
