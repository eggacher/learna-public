/** 批量选题中做对题目的主动复习选择及原因。 */
import { Pressable, View } from "react-native";
import type { GradingFrameView, MistakeCollectionReason } from "@learna/contracts";
import { useTheme } from "../../theme/ThemeProvider";
import { MathText } from "../math/math-text";
import { Chip } from "../ui/Chip";
import { Label } from "../ui/Label";
import { Row } from "../ui/Row";
import { PRACTICE_REASONS } from "./collection-reasons";

export function PracticeCollectOption({ frame, index, checked, reason, onToggle, onChangeReason }: {
  frame: GradingFrameView;
  index: number;
  checked: boolean;
  reason: MistakeCollectionReason;
  onToggle: () => void;
  onChangeReason: (reason: MistakeCollectionReason) => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 8, padding: 12, borderWidth: 1, borderColor: checked ? colors.primary : colors.outlineVariant, borderRadius: 14 }}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        accessibilityLabel={`第 ${index} 题：${checked ? "已选择" : "未选择"}`}
        onPress={onToggle}
        style={{ minHeight: 44, flexDirection: "row", alignItems: "flex-start", gap: 10 }}
      >
        <Label size={15} color={checked ? colors.primary : undefined}>{checked ? "☑" : "☐"}</Label>
        <View style={{ flex: 1, gap: 4 }}>
          <Row style={{ gap: 8 }}>
            <Label bold size={14}>{`第 ${index} 题`}</Label>
            <Chip>正确</Chip>
          </Row>
          <MathText size={13} text={frame.question || "（这题没识别出题干）"} />
        </View>
      </Pressable>
      {checked && (
        <>
          <Label size={12} muted>为什么想复习这道题？</Label>
          {PRACTICE_REASONS.map((option) => (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityLabel={`第 ${index} 题：${option.label}`}
              accessibilityState={{ checked: reason === option.value }}
              onPress={() => onChangeReason(option.value)}
              style={{ minHeight: 44, justifyContent: "center" }}
            >
              <Label size={13}>{reason === option.value ? "◉" : "○"}　{option.label}</Label>
            </Pressable>
          ))}
        </>
      )}
    </View>
  );
}
