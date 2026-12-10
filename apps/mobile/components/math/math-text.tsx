/** 原生数学富文本：整段内容共用一个离线 WebView，随内容调整高度。 */
import { useMemo, useState } from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";
import { useTheme } from "../../theme/ThemeProvider";
import { mathDocument } from "./math-html";
export interface MathTextProps { text: string; bold?: boolean; muted?: boolean; size?: number }
export function MathText({ text, bold, muted, size = 16 }: MathTextProps) {
  const { colors } = useTheme();
  const [height, setHeight] = useState(80);
  const html = useMemo(() => mathDocument(text, muted ? colors.onSurfaceVariant : colors.onSurface, bold, size), [text, muted, colors, bold, size]);
  // 拦触摸必须靠普通 View 外壳：WebView 自身在 Android 上不响应 pointerEvents
  // prop（不是 ReactViewGroup），裸放会吃掉 ScrollView 滚动和 Pressable 整行点击
  return (
    <View pointerEvents="none" style={{ height, flex: 0 }}>
      <WebView originWhitelist={["*"]} source={{ html }} scrollEnabled={false} pointerEvents="none"
        containerStyle={{ height, flex: 0 }} style={{ height, flex: 0, backgroundColor: "transparent" }} androidLayerType="software"
        onShouldStartLoadWithRequest={(request) => request.url === "about:blank"}
        onMessage={(event) => {
          const measured = Number(event.nativeEvent.data);
          if (Number.isFinite(measured) && measured > 0) {
            setHeight(Math.ceil(measured) + 2);
          }
        }} />
    </View>
  );
}
