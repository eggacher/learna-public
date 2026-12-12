/**
 * 讲解动画的 WebView 旁白桥接协议（拍板 #2，打样定稿）。
 *
 * S34 起动画只剩自由页一道：旧的场景脚本类型（SceneScript 及其子类型）随渲染引擎一起下线。
 * 本文件只放类型，运行时代码禁止；页面的生成、渲染与检查都在 tutor 服务内。
 */

/**
 * learna-tts 桥接协议（拍板 #2，打样定稿）：动画卡内 WebView 经 postMessage 请求朗读，
 * RN 侧消费转 expo-speech；浏览器直接 speechSynthesis，RN 内不启用浏览器回退防双读。
 * 声音默认静音、显式开（对齐 S8「点击才播」）；RN 消费端尚未建成时静音是预期行为。
 */
export type LearnaTtsMessage =
  | { type: 'learna-tts'; action: 'speak'; text: string }
  | { type: 'learna-tts'; action: 'stop' }
