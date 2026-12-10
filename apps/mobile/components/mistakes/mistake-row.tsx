/** 错题列表行：展示来源状态和题干摘要，点击交由父级处理。 */
import { View } from "react-native";
import type { MistakeEntrySummary } from "@learna/contracts";
import { useTheme } from "../../theme/ThemeProvider";
import { plainFormulaText } from "../../lib/formula-plain";
import { hasRenderableFormulaExcerpt } from "../../lib/formula-excerpt";
import { MathText } from "../math/math-text";
import { Label } from "../ui/Label";
import { MotionPressable } from "../ui/MotionPressable";
import { Row } from "../ui/Row";
import { SUBJECT_LABEL } from "./mistakes-constants";

/** 只显示日期：孩子不需要精确到秒的收录时间。 */
function dateOf(iso: string): string {
  return iso.slice(0, 10);
}

export function MistakeRow({
  item,
  index,
  onPress,
  selected = false,
}: {
  item: MistakeEntrySummary;
  index: number;
  onPress: () => void;
  selected?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <MotionPressable accessibilityLabel={item.questionExcerpt} accessibilityState={{ selected }} onPress={onPress}>
      <View
        style={{
          paddingVertical: 12,
          paddingHorizontal: 1,
          gap: 4,
          borderBottomWidth: 1,
          borderBottomColor: colors.outlineVariant,
          backgroundColor: selected ? colors.primaryContainer : undefined,
        }}
      >
        <Row style={{ justifyContent: "space-between", gap: 8 }}>
          <Label size={10} bold style={{ letterSpacing: 0.7 }}>
            {String(index + 1).padStart(2, "0")} / {SUBJECT_LABEL[item.subject]}
          </Label>
          <Label size={10} muted>
            {item.eligibility === "SUSPENDED"
              ? "申诉中，暂时不参与复习"
              : item.status === "REMOVED_BY_OVERTURNING"
                ? "已改判移出"
                : dateOf(item.collectedAt)}
          </Label>
        </Row>
        {hasRenderableFormulaExcerpt(item.questionExcerpt) ? (
          <MathText text={item.questionExcerpt} size={14} bold />
        ) : (
          <Label size={14} bold style={{ lineHeight: 21 }}>
            {plainFormulaText(item.questionExcerpt)}
          </Label>
        )}
        <Label size={10} muted>
          {item.collectionReasons?.includes("CORRECTED") ? (item.hasCorrectedAnswer ? "曾做错 · 已订正 · 待巩固 · " : "曾做错 · 待巩固 · ") : item.collectionReasons?.some((reason) => reason !== "WRONG") ? "主动巩固 · " : ""}
          {item.knowledgePoint?.label ?? "知识点待识别"}
          {item.sourceCount > 1 ? ` · ${item.sourceCount} 次收录` : ""}
          {item.eligibility === "SUSPENDED" ? " · 待复核" : ""}
        </Label>
      </View>
    </MotionPressable>
  );
}

