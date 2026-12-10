/**
 * 纸笔听写的播报舞台（S24 步 8）：深色专注屏，只给序号、声波与进度，
 * 永不显示单词（防抄写）；底部两个大按钮是重听与「写好了，下一个」。
 */
import { Animated, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { BroadcastMode } from "../../lib/dictation";
import { useWaveBars, WaveRow } from "./visuals";

/** 深色专注屏自己的色板：与浅色主题隔离，孩子看屏幕时不刺眼。 */
const STAGE = {
  background: "#141A2A",
  surface: "#232B40",
  text: "#F3F5F9",
  muted: "#9AA5BC",
  accent: "#FF6B4A",
  onAccent: "#1E2A44",
} as const;

function broadcastHint(broadcast: BroadcastMode, chinese: boolean): string {
  if (chinese) {
    return "念中文词条";
  }
  if (broadcast === "both") {
    return "念英文和中文";
  }
  return broadcast === "chinese" ? "只念中文，写英文" : "只念英文";
}

export function PaperStageView({
  index,
  total,
  broadcast,
  chinese = false,
  onReplay,
  onNext,
}: {
  index: number;
  total: number;
  broadcast: BroadcastMode;
  chinese?: boolean;
  onReplay: () => void;
  onNext: () => void;
}) {
  const bars = useWaveBars(true);
  const shown = Math.min(index + 1, Math.max(total, 1));
  const percent = total > 0 ? Math.min(100, (shown / total) * 100) : 0;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: STAGE.background }}>
      <View style={{ flex: 1, alignItems: "center", padding: 24 }}>
        <Text style={{ color: STAGE.muted, fontSize: 13, letterSpacing: 3 }}>听写中 · 专注</Text>
        <Text style={{ color: STAGE.muted, fontSize: 12, marginTop: 6 }}>
          {`共 ${total} 个 · ${broadcastHint(broadcast, chinese)}`}
        </Text>

        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 26 }}>
          <Animated.View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
            <Text style={{ color: STAGE.text, fontSize: 96, fontWeight: "800" }}>{shown}</Text>
            <Text style={{ color: STAGE.muted, fontSize: 20 }}>{`/ ${total}`}</Text>
          </Animated.View>
          <WaveRow bars={bars} height={46} color={STAGE.accent} />
        </View>

        <View style={{ alignSelf: "stretch", flexDirection: "row", gap: 12 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="重听这个词"
            onPress={onReplay}
            style={({ pressed }) => ({
              flex: 1,
              paddingVertical: 16,
              borderRadius: 16,
              backgroundColor: STAGE.surface,
              alignItems: "center",
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Text style={{ color: STAGE.text, fontSize: 16, fontWeight: "600" }}>🔁 重听</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="写好了，下一个"
            onPress={onNext}
            style={({ pressed }) => ({
              flex: 1.4,
              paddingVertical: 16,
              borderRadius: 16,
              backgroundColor: STAGE.accent,
              alignItems: "center",
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Text style={{ color: STAGE.onAccent, fontSize: 16, fontWeight: "800" }}>
              ✓ 写好了，下一个
            </Text>
          </Pressable>
        </View>

        <View
          accessibilityRole="progressbar"
          accessibilityLabel="听写进度"
          accessibilityValue={{ min: 0, max: 100, now: Math.round(percent) }}
          style={{ alignSelf: "stretch", height: 4, borderRadius: 2, backgroundColor: STAGE.surface, marginTop: 18 }}
        >
          <View style={{ width: `${percent}%`, height: 4, borderRadius: 2, backgroundColor: STAGE.accent }} />
        </View>
      </View>
    </SafeAreaView>
  );
}
