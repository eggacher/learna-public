/**
 * S18 讲解动画：场景脚本（动画的唯一数据形态）与 WebView 旁白桥接协议。
 *
 * 为什么产物是脚本而不是 HTML：渲染引擎是测试过的代码资产（数学核 + 分幕状态机），
 * agent 只产出「填参数 + 写讲解词」的脚本，几何/算术永远由算核算出（拍板 #6/#7）；
 * 本文件只放类型，运行时代码禁止，渲染引擎与数学核在 tutor 服务内（拍板 #12）。
 */

// --- 场景脚本 ---

/**
 * 场景脚本（SRTC 思想：State/Render/Transition/Constraint）。
 * 模板快道与自动生成产出同一种脚本，前端不感知差异（拍板 #9）。
 */
export interface SceneScript {
  /** 脚本版本，演进时只增不破 */
  version: 1
  meta: SceneMeta
  /** 题面参数（Executor 逐字从题面推出，过算核校验后才入库；禁止编造） */
  params: Record<string, number>
  /**
   * 对象清单：脚本自描述「画布上有什么」，引擎据此渲染，Verifier 据此模拟。
   * 模板模型是通用镜像（计数器/标签，数学记录）；自动生成必须给全量（引擎无先验）。
   */
  figures: SceneFigure[]
  /** 分幕：自动讲解按 stages 顺序播放，幕内 commands 顺序执行 */
  stages: SceneStage[]
  /** 交互声明：引擎据 constraint 钳制，超域输入不进脚本 */
  interactions: SceneInteraction[]
}

export interface SceneMeta {
  /** 场景模型 ID：模板快道为固定 ID（chicken-rabbit / general-horse），自动生成统一 'auto' */
  model: string
  /** 题型+题面指纹（内容寻址缓存键，服务端计算；同题全网共享一份产物，拍板 #10） */
  fingerprint: string
  /** 卡片与场景标题，如「鸡兔同笼 · 动画讲解」 */
  title: string
  /** 题面原文（场景顶部展示，与解法消息题面一致） */
  problemText: string
}

/** 一幕 = 一段讲解词 + 一组渲染命令 + 幕末必须成立的断言（Verifier 与引擎双消费，拍板 #5）。 */
export interface SceneStage {
  id: string
  /** 本幕讲解词：口语化、每幕 ≤60 字（A撇/P星/念乘加），TTS 直接朗读 */
  narration: string
  commands: SceneCommand[]
  /** 幕末断言：Verifier 代码断言先行，引擎播完本幕后再验一次（画错图即停） */
  asserts: SceneAssertion[]
}

/**
 * 渲染命令 v1 最小集合：来自两个打样的行为泛化，随模板扩容（A 步增补只加 op 不改形）。
 * 数值一律由 Executor 调数学核算出后以常量写入，LLM 不在脚本里做算术（拍板 #6）。
 */
export type SceneCommand =
  | { op: 'show'; target: string }
  | { op: 'hide'; target: string }
  | { op: 'movePoint'; target: string; x: number; y: number }
  | { op: 'setProp'; target: string; prop: string; value: string | number | boolean }
  | { op: 'setVar'; name: string; value: number }

/**
 * 画布对象（通用词汇表 v1）：自动生成的脚本只能用这四种原语表达场景；
 * 模板模型另有一层富视觉插件（鸡/兔形状、河面波纹），figures 是它的数学镜像。
 */
export type SceneFigure =
  | { id: string; kind: 'point'; x: number; y: number; label?: string; draggable?: boolean }
  | {
      id: string
      kind: 'segment'
      x1: number
      y1: number
      x2: number
      y2: number
      /** 虚线样式（对称辅助线等） */
      dashed?: boolean
    }
  | { id: string; kind: 'label'; x: number; y: number; text: string }
  | { id: string; kind: 'counter'; x: number; y: number; label: string; value: string | number }

/** 断言操作数：题面参数或引擎维护的场景状态（如 legTotal），引用而非算式——算式是算核的事。 */
export type SceneExpr =
  | { kind: 'const'; value: number }
  | { kind: 'param'; name: string }
  | { kind: 'state'; name: string }

export type SceneAssertion =
  | { kind: 'equals'; actual: SceneExpr; expected: SceneExpr; label: string }
  | { kind: 'integer'; actual: SceneExpr; label: string }
  | { kind: 'inRange'; actual: SceneExpr; min: number; max: number; label: string }

/** 交互声明：滑杆改参数 / 拖点探可行域；数值域由 constraint 钳制。 */
export interface SceneInteraction {
  type: 'drag' | 'slider'
  /** 拖动对象 id 或滑杆绑定的参数名 */
  target: string
  constraint: SceneConstraint
}

export type SceneConstraint =
  /** 滑杆/步进域：min-max 步进 step */
  | { kind: 'range'; min: number; max: number; step?: number }
  /** 沿线段拖动（如将军饮马的 P 沿河岸）：可行域即线段 */
  | { kind: 'segment'; fromX: number; fromY: number; toX: number; toY: number }
  /** 矩形域内自由拖动（如军营 A 在河上方） */
  | { kind: 'rect'; minX: number; minY: number; maxX: number; maxY: number }

// --- 旁白桥接（WebView → RN） ---

/**
 * learna-tts 桥接协议（拍板 #2，打样定稿）：动画卡内 WebView 经 postMessage 请求朗读，
 * RN 侧消费转 expo-speech；浏览器直接 speechSynthesis，RN 内不启用浏览器回退防双读。
 * 声音默认静音、显式开（对齐 S8「点击才播」）；RN 消费端尚未建成时静音是预期行为。
 */
export type LearnaTtsMessage =
  | { type: 'learna-tts'; action: 'speak'; text: string }
  | { type: 'learna-tts'; action: 'stop' }
