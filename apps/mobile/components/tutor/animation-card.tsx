/** 对话里只留入口，动画在独立浮层中滚动，不参与消息高度测量。 */
import { useEffect, useRef, useState } from "react";
import { Modal, Pressable, Text, useWindowDimensions, View } from "react-native";
import { WebView } from "react-native-webview";
import * as Speech from "expo-speech";
import type { TutorAnimationCard } from "@learna/contracts";
import { Label } from "../ui/Label";

// 卡片的 HTML 是生成时就存好的静态快照，改服务端模板追溯不到存量卡，所以布局修正一律从播放器注入。
// 两种卡结构不同：scene 卡（引擎画场景）是「标题 / 画面 / 字幕+滑块+按钮」三块，自由页卡是
// 「标题 / 字幕+iframe / 按钮」三块。窄屏只要把标题行压成竖排避免溢出；宽屏（≥900）则
// 把 scene 卡拆成左画面、右文字两栏——它的画板高度被写死（如 330×564），等比缩放只会让画面
// 超出横屏高度，所以宽屏多出来的宽度应该给字幕和控件，而不是把画面拉大。
const applyLayoutOverride = `
  var style = document.createElement('style');
  style.textContent = [
    '.card .title-row{display:block}',
    '.title-row h1{overflow-wrap:anywhere}',
    '.title-row .title-actions{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0}',
    '.title-actions button{max-width:100%}',
    // 只对明确匹配三块结构的 scene 卡分栏，保留原 DOM 顺序和事件绑定。
    '@media (min-width:900px){body:has(> .card:nth-child(2) > .scene-wrap):has(> .card:nth-child(3)):not(:has(> .card:nth-child(4))){max-width:900px;display:grid;grid-template-columns:minmax(0,380px) minmax(0,1fr);grid-template-rows:min-content min-content;align-content:start;align-items:start;gap:12px}}',
    '@media (min-width:900px){body:has(> .card:nth-child(2) > .scene-wrap):has(> .card:nth-child(3)):not(:has(> .card:nth-child(4))) > .card{margin-bottom:0}}',
    '@media (min-width:900px){body:has(> .card:nth-child(2) > .scene-wrap):has(> .card:nth-child(3)):not(:has(> .card:nth-child(4))) > .card:nth-child(1){grid-column:2;grid-row:1}}',
    '@media (min-width:900px){body:has(> .card:nth-child(2) > .scene-wrap):has(> .card:nth-child(3)):not(:has(> .card:nth-child(4))) > .card:nth-child(2){grid-column:1;grid-row:1 / span 2}}',
    '@media (min-width:900px){body:has(> .card:nth-child(2) > .scene-wrap):has(> .card:nth-child(3)):not(:has(> .card:nth-child(4))) > .card:nth-child(3){grid-column:2;grid-row:2}}',
    '@media (min-width:900px){body:has(> .card:nth-child(2) > .scene-wrap):has(> .card:nth-child(3)):not(:has(> .card:nth-child(4))) #scene{max-height:calc(100vh - 120px)}}',
    '@media (min-width:900px){body:has(> .card > #page){max-width:640px}}'
  ].join('');
  document.head.appendChild(style);
  true;
`;

export function AnimationCard({
  card,
  renew,
}: {
  card: TutorAnimationCard;
  renew: () => Promise<string>;
}) {
  // 与注入的媒体查询阈值保持一致：宽屏才用两栏布局和更高的浮层。
  const { width: windowWidth } = useWindowDimensions();
  const wideScreen = windowWidth >= 900;
  // 打开时固定签名 URL，消息刷新不应让正在播放的页面重新加载。
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [narrationUnavailable, setNarrationUnavailable] = useState(false);
  const attempt = useRef(0);
  const speaking = useRef(false);
  async function open() {
    const current = ++attempt.current;
    setFailed(false);
    setNarrationUnavailable(false);
    setLoading(true);
    try {
      const expires = Number(new URL(card.url).searchParams.get("exp")) * 1000;
      const url = expires > Date.now() + 5000 ? card.url : await renew();
      if (current === attempt.current) {
        setUri(url);
      }
    } catch {
      if (current === attempt.current) {
        setFailed(true);
      }
    } finally {
      if (current === attempt.current) {
        setLoading(false);
      }
    }
  }
  function stopNarration() {
    if (speaking.current) {
      speaking.current = false;
      void Speech.stop();
    }
  }
  useEffect(
    () => () => {
      attempt.current++;
      stopNarration();
    },
    [],
  );
  function close() {
    stopNarration();
    attempt.current++;
    setFailed(false);
    setLoading(false);
    setUri(null);
  }
  function handleMessage(raw: string) {
    if (!raw.startsWith("{")) return;
    try {
      const message = JSON.parse(raw);
      if (message.type === "learna-native-bridge-unavailable") {
        setNarrationUnavailable(true);
        return;
      }
      if (message.type !== "learna-tts") return;
      if (message.action === "stop") stopNarration();
      if (message.action === "speak" && typeof message.text === "string") {
        speaking.current = true;
        Speech.speak(message.text, { language: "zh-CN" });
      }
    } catch {
      /* 忽略非语音消息 */
    }
  }
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`观看动画：${card.title}`}
        onPress={() => void open()}
        style={{
          padding: 12,
          borderWidth: 1,
          borderRadius: 10,
          borderColor: "#999",
        }}
      >
        <Label size={14} bold>
          ▶ 观看动画 · {card.title}
        </Label>
      </Pressable>
      {(uri || loading || failed) && (
        <Modal transparent visible animationType="fade" onRequestClose={close}>
          <View
            style={{
              flex: 1,
              justifyContent: "center",
              paddingHorizontal: 12,
              backgroundColor: "rgba(0,0,0,0.55)",
            }}
          >
            <View
              pointerEvents="auto"
              style={{
                // 平板横屏高度本就紧张，留 15% 空会给画面再加一层滚动；宽屏只留边框余量。
                height: wideScreen ? "94%" : "85%",
                borderRadius: 14,
                overflow: "hidden",
                backgroundColor: "white",
              }}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  paddingHorizontal: 14,
                }}
              >
                <Text style={{ flex: 1, color: "#192135" }}>{card.title}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="关闭动画"
                  onPress={close}
                  style={{ padding: 14 }}
                >
                  <Text style={{ color: "#234fa0" }}>关闭</Text>
                </Pressable>
              </View>
              {narrationUnavailable && !loading && !failed && (
                <Text style={{ paddingHorizontal: 14, color: "#704b00" }}>
                  当前设备不支持安全朗读，动画仍可观看。
                </Text>
              )}
              {loading ? (
                <Text style={{ padding: 16 }}>正在打开动画…</Text>
              ) : failed ? (
                <Text style={{ padding: 16, color: "#192135" }}>
                  动画加载失败，请关闭后重新打开。
                </Text>
              ) : uri ? (
                <WebView
                  source={{ uri }}
                  injectedJavaScript={applyLayoutOverride}
                  androidLayerType="software"
                  style={{ flex: 1 }}
                  onHttpError={() => setFailed(true)}
                  onError={() => setFailed(true)}
                  onMessage={(event) => handleMessage(event.nativeEvent.data)}
                  nativeConfig={{ props: { messagingMainFrameOnly: true } }}
                  onShouldStartLoadWithRequest={({ url }) => {
                    try {
                      return (
                        url === "about:blank" ||
                        new URL(url).origin === new URL(uri).origin
                      );
                    } catch {
                      return false;
                    }
                  }}
                />
              ) : null}
            </View>
          </View>
        </Modal>
      )}
    </>
  );
}
