/**
 * 登录/注册的品牌区（S24 A①）：宽屏是整块深色左栏，窄屏压缩成顶部深色横幅。
 * 文案沿用原型与欢迎页；三步说明只在宽屏出现，窄屏留给表单。
 */
import { Text, View } from "react-native";
import { colors } from "../../theme/tokens";

const STEPS = [
  { index: "01", title: "安排今天的学习", hint: "从一件做得到的小事开始" },
  { index: "02", title: "解开卡住的题目", hint: "小书童陪你慢慢想" },
  { index: "03", title: "记得回来复习", hint: "让今天学过的，成为明天会的" },
];

export function AuthBrand({ expanded }: { expanded: boolean }) {
  return (
    <View
      style={{
        // 宽屏要铺满整栏；窄屏是按内容高度收在顶部的横幅
        flex: expanded ? 1 : undefined,
        backgroundColor: colors.ink,
        paddingHorizontal: expanded ? 56 : 24,
        paddingTop: expanded ? 56 : 20,
        paddingBottom: expanded ? 56 : 26,
        gap: expanded ? 18 : 8,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View
          style={{
            width: expanded ? 40 : 38,
            height: expanded ? 40 : 38,
            borderRadius: 12,
            backgroundColor: "#FFFFFF",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ color: colors.ink, fontWeight: "800", fontSize: 18 }}>习</Text>
        </View>
        <Text style={{ color: "#FFFFFF", fontWeight: "800", fontSize: expanded ? 20 : 16 }}>时习之</Text>
        <Text style={{ color: "rgba(255,255,255,0.6)", fontSize: expanded ? 14 : 12 }}>
          9–15 岁学习工具
        </Text>
      </View>

      <View style={{ marginTop: expanded ? 30 : 14, gap: 8 }}>
        <Text
          style={{
            color: "#FFFFFF",
            fontWeight: "800",
            fontSize: expanded ? 60 : 32,
            lineHeight: expanded ? 72 : 40,
          }}
        >
          {"学一点，\n习一点。"}
        </Text>
        <Text style={{ color: "rgba(255,255,255,0.7)", fontSize: expanded ? 17 : 13 }}>
          {expanded ? "学而时习之，不亦说乎 · 每一小步，都算数" : "学而时习之，不亦说乎"}
        </Text>
      </View>

      {expanded ? (
        <View style={{ marginTop: "auto", gap: 18 }}>
          {STEPS.map((step) => (
            <View key={step.index} style={{ flexDirection: "row", alignItems: "baseline", gap: 14 }}>
              <Text style={{ color: colors.accent, fontWeight: "800", fontSize: 14 }}>{step.index}</Text>
              <Text style={{ color: "#FFFFFF", fontSize: 18, fontWeight: "700" }}>{step.title}</Text>
              <Text style={{ color: "rgba(255,255,255,0.6)", fontSize: 14 }}>{step.hint}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
