/**
 * 一条消息一个 WebView（拍板 #11）：Markdown 子集 + LaTeX 渲染在客户端做，
 * 服务端只给源文。高度由页面内脚本量好回传，避免固定高度把长解析截断。
 */
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { WebView } from "react-native-webview";
import { useTheme } from "../../theme/ThemeProvider";
import { markdownDocument } from "./markdown-html";

export interface MarkdownTextProps {
  text: string;
}

export function MarkdownText({ text }: MarkdownTextProps) {
  const { colors } = useTheme();
  const [height, setHeight] = useState(48);
  const html = useMemo(
    () => markdownDocument(text, colors.onSurface),
    [text, colors.onSurface],
  );

  const [plain, setPlain] = useState(false);
  return (
    <View>
      {plain ? (
        <Text selectable style={{ color: colors.onSurface }}>
          {text}
        </Text>
      ) : (
        <View pointerEvents="none" style={{ height }}>
          <WebView
            originWhitelist={["*"]}
            source={{ html }}
            scrollEnabled={false}
            // 宽度跟着气泡走（气泡装富文本时是固定宽度），只让高度由页面量好回传
            containerStyle={{ height, width: "100%", flex: 0 }}
            style={{
              height,
              width: "100%",
              flex: 0,
              backgroundColor: "transparent",
            }}
            androidLayerType="hardware"
            // 只允许 about:blank：消息里若混进链接，也不要在这个小窗里导航走
            onShouldStartLoadWithRequest={(request) =>
              request.url === "about:blank"
            }
            onMessage={(event) => {
              const measured = Number(event.nativeEvent.data);
              if (Number.isFinite(measured) && measured > 0) {
                setHeight(Math.ceil(measured) + 2);
              }
            }}
            // 渲染兜底：至少把源文显示出来（公式定界符保留，孩子看得出那是公式，只是没排版）
            renderError={() => <Text selectable>{text}</Text>}
          />
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        onPress={() => setPlain(!plain)}
        style={{ paddingVertical: 6 }}
      >
        <Text style={{ color: colors.onSurfaceVariant }}>
          {plain ? "查看公式排版" : "查看纯文字"}
        </Text>
      </Pressable>
    </View>
  );
}
