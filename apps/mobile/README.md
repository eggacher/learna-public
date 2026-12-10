# 时习之 · 移动端原型

面向手机和平板的 Expo + TypeScript 项目，实现核心页面和可操作的本地演示闭环。iOS / Android 是目标平台，Web 用于快速检查布局与交互。

## 直接启动

环境：Node.js 22 LTS，npm。项目已生成，不需要再次运行 create-expo-app。

```bash
cd apps/mobile
npm ci --registry=https://registry.npmjs.org
npm start
```

Metro 启动后：

- 真机：安装支持 SDK 58 的 Expo Go，手机和电脑处于同一局域网，扫描终端二维码。iOS 使用相机扫描，Android 使用 Expo Go 扫描。Expo Go 版本不匹配时，使用开发构建。
- iOS 模拟器：macOS 安装 Xcode 和模拟器，按 `i`，或 `npm run ios`。
- Android 模拟器：Android Studio 启动虚拟设备，按 `a`，或 `npm run android`。
- 浏览器：按 `w`，或 `npm run web`。浏览器相机权限取决于设备与安全上下文；也可以使用相册或演示试卷。

需要独立的原生开发构建时：

```bash
npx expo run:ios
# 或（安装好 Android SDK / JDK 后）
npx expo run:android
```

以上命令生成原生工程并编译，需要本机对应开发工具；本仓库不提交生成的 `ios/`、`android/`。

## 从空模板复现安装

下列命令只用于在另一个空目录复现基础环境。现有项目使用上面的 `npm ci`。

```bash
npx create-expo-app@latest mobile --template blank-typescript
cd mobile
npx expo install expo-router react-native-safe-area-context react-native-screens expo-linking expo-constants expo-status-bar
npx expo install react-native-reanimated react-native-worklets react-native-gesture-handler
npx expo install react-native-web react-dom @expo/vector-icons expo-image-picker expo-speech
npm install moti
npx expo install expo-font expo-system-ui
npm install --save-dev babel-preset-expo
```

然后复制本项目源码与配置，入口设为 `index.js`，删除模板 `App.tsx`。依赖的实际版本以 `package.json` / `package-lock.json` 为准。

本机若使用同步不完整的 npm 镜像，可在命令前加 `npm_config_registry=https://registry.npmjs.org`。若 Expo 元数据服务不可达，可使用 `EXPO_OFFLINE=1 npx expo install ...`，让 Expo 根据 SDK 内置兼容表选版本，npm 仍需联网下载包。

## 代码入口与目录

```text
index.js                  # gesture-handler → expo-router/entry
app/
  _layout.tsx             # Gesture 根节点、SafeArea、主题、数据、Stack
  index.tsx               # 欢迎页，Moti 淡入上浮
  (tabs)/                 # 今日 / 解惑 / 错题本 / 学情 / 我的
  task/new.tsx            # 建任务
  task/[id].tsx           # 详情、专注、完成后可选检查
  check.tsx               # 选照片、题框手势、示例批改报告
  mistake/[id].tsx        # 原题与讲解
  review/[id].tsx         # 同题型新题与本地判题示例
  tutor.tsx               # 单题求助
  report.tsx              # 周报样式
  account.tsx             # 登录 / 注册表单样式
components/
  ui.tsx                  # Screen（可非滚动）、PathHeader、TextAction、IconButton、Card、Button、Enter、Field 等
  ChatScreen.tsx          # 普通 / 单题聊天共享视图，对话区占满剩余高度
constants/tokens.ts       # 色板、间距、字号、圆角
theme/ThemeProvider.tsx   # 默认浅色，可切换深色 / 跟随系统
store/StudyProvider.tsx   # 类型、本地样例、档案隔离与业务操作
```

关键文件均为完整源码，可直接查看与复制，不包含伪代码。`KEY_FILES.md` 另附入口、布局、首页、详情、主题、组件及依赖的完整内容。

## 建议体验路线

1. 欢迎页点击“开始体验”，查看延期任务与每日绘本任务。
2. 新建数学或英语任务，打开详情开始专注。切换页面或把 App 放后台，返回后应保持暂停。
3. 完成任务，选择检查或跳过。每日任务只完成当天；移除任务或删除长期任务时会显示带蒙版的确认弹层。
4. 检查页选择演示试卷，拖动已有题框和右下角，打开固定报告。
5. 示例圆题初始已在错题本。先演示“改判正确”可验证自动移除；重新进入报告后选择收录，可验证手动入库与去重。
6. 在错题本做一道同题型新题：数学答案 `28.26`，英语答案 `plays`。可先看提示；提交后记录“已复习”，不要求当天反复答对。
7. 在解惑页面发送问题、选择图片、点击朗读；语音输入按钮只显示“待接入”提示，不申请麦克风、不录音。在“我的”切换主题、添加孩子，检查新档案没有混入另一孩子的记录。

## 原型边界

| 能力 | 当前实现 |
| --- | --- |
| 导航、主题、动画、手机 / 平板布局 | 可运行；暖白与墨色、亮青柠当前任务、快捷操作与进度同行、单列学习路径；四个次要页使用同一 B 路径语言：路径标题 28px（解惑 23px）、单一异形青柠重点卡、编号分隔列表、分组设置行、文字操作最小 44px 触控区、按钮回弹、题框拖动 |
| 任务 | 会话内创建、完成、移除、延期展示；每日任务判断当天完成 |
| 专注 | 正计时，AppState / 离开页面自动暂停，返回手动继续 |
| 照片 | 相机与相册可用，上传内容仅在本机预览 |
| 批改 | 固定示例报告，明确不对应上传图片；选择收录、去重、改判移除可交互 |
| 解惑 | 固定规则回复、选图与系统 TTS；语音按钮只提示“语音转文字待接入”，不申请麦克风权限、不录音；没有 LLM、RAG |
| 复习 | 固定同题型新题、本地比较答案、会话内标记已复习 |
| 学情 | 会话计数；知识点显示数据不足；周报是明确标记的样式示例 |
| 多孩 | 会话内隔离任务、错题、题量配置 |
| 账号 | 登录 / 注册表单演示；注册检查两次密码，完成后返回登录页；不验证用户名是否重复，不保存密码或执行真实认证 |

数据仅存在 React Context 内存中，刷新 / 重启会重置。尚未实现云端同步、历史存储、跨日任务实例、SM-2 调度、提醒通知、照片任务导入、拍照作答、网络状态检测、多设备占用、完整复核审计与统计回滚。题量修改仅展示“待生效”，不假装已经跑过次日调度。聊天的情绪 / 安全信号识别也未实现，不能作为面向儿童上线的安全能力。

下一阶段建议把 `StudyProvider` 的操作替换为带孩子 ID 的后端 API，把示例判题 / 回复替换为服务层；模型密钥不应出现在客户端。服务器负责认证、记录持久化、去重、复核、统计和多设备一致性。

## 配置与验证

- `GestureHandlerRootView` 包裹路由根节点，真实题框拖动使用 Gesture API。
- Reanimated 4 依赖 `react-native-worklets`。Expo 的 `babel-preset-expo` 自动配置插件，不重复手写旧 `react-native-reanimated/plugin`。
- Moti 用于主标题与当前任务进入、容器色和导航选中态切换；Reanimated `withTiming` / `withSpring` 用于按钮与路径任务按压回弹。
- 任务完成页提供一次性庆祝反馈；所有新增动效尊重系统“减少动态效果”设置，不阻塞导航或输入。
- SafeAreaProvider / SafeAreaView 处理系统区域，StatusBar 随主题调整。内容最大宽度 820，平板居中显示。
- 本地演示不需要 `.env` 或 API key。

```bash
npm run typecheck
npm run lint
npm run test:e2e
npx expo install --check
npx expo-doctor
npm run export:web
npx expo export --platform android
npx expo export --platform ios
```

Metro 缓存异常可执行 `npx expo start --clear`。原生包发生变化后需要重建开发客户端。

浏览器交互测试使用本机 Chrome（`@playwright/test`），共 9 条：5 条业务回归覆盖任务完成与跳过检查、专注求助暂停、新题复习、主题切换、多孩隔离、改判移除与手动收录；4 条四页测试覆盖解惑对话区最小高度与快捷提示尺寸、错题本复习卡样式与文字筛选、学情中性数据状态、我的分组设置与题量校验，另含减少动态效果、B 参考对齐与浅色/深色文字对比检查。`npm run test:e2e` 通过静态 Web 导出（`npm run export:web` 后由本地静态服务）执行；生产代码变更后需先重新导出。没有 Chrome 时可安装 Chromium，并把 `playwright.config.ts` 中的 `channel: 'chrome'` 删除。

依赖审计当前报告 8 项传递依赖告警（5 low / 3 high），涉及 Expo 工具链使用的 deepmerge / zod。npm 给出的自动修复包含将 Expo 降至 SDK 51，因此本项目未执行破坏性的 `audit fix --force`；后续升级 SDK 时应重新检查。这不影响原型构建，但不能把原型验证当作生产安全验收。

官方参考：[Expo SDK 58](https://expo.dev/changelog/sdk-58)、[Router 安装](https://docs.expo.dev/router/installation/)、[Reanimated 配置](https://docs.expo.dev/versions/latest/sdk/reanimated/)、[Gesture Handler](https://docs.expo.dev/versions/latest/sdk/gesture-handler/)。

## 本次交付验证

- 已用 `npm ci` 从锁文件重新安装，TypeScript 与 ESLint 检查通过。
- Expo Doctor：20 / 20 项通过。
- 四页 B 路径改造后重新执行了 Typecheck、ESLint 与 Web Metro 资源 / JS 导出，全部通过；未重新执行 iOS / Android 原生导出，这不等同于完整的真机验收。
- Chrome 端到端测试 9 条全部通过：5 条业务回归 + 4 条四页视觉（解惑、错题本、学情、我的），未弱化业务断言；错题本空档案分支、解惑消息增多滚动、我的深色与平板 1024×1366 布局已逐张截图检查，均无横向溢出。
- 此前首页视觉调整时已在 Pixel 3a XL 检查真机页面展示；本轮四页改造未重新做真机验收，相机权限、设备 TTS 与后台切换等仍需在目标设备复验。

预览截图：[欢迎页](previews/welcome.png)、[手机首页](previews/today-phone.png)、[深色首页](previews/today-dark.png)、[平板首页](previews/today-tablet.png)、[四页浅色](previews/secondary-pages-light.png)、[解惑深色](previews/chat-dark.png)、[平板四页](previews/secondary-pages-tablet.png)。
