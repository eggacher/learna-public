/** 批改结果语义标签：正确、需订正与待确认分别使用原型色。 */
import { View } from "react-native";
import { colors } from "../../theme/tokens";
import { Label } from "../ui/Label";

type ResultKind = "correct" | "wrong" | "pending";

const resultColors: Record<ResultKind, { background: string; foreground: string }> = {
  correct: { background: colors.successSoft, foreground: colors.success },
  wrong: { background: colors.errorSoft, foreground: colors.error },
  pending: { background: colors.warningSoft, foreground: colors.warning },
};

export function ResultBadge({ text, kind }: { text: string; kind: ResultKind }) {
  const palette = resultColors[kind];
  return (
    <View style={{ alignSelf: "flex-start", paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, backgroundColor: palette.background }}>
      <Label size={12} bold color={palette.foreground}>{text}</Label>
    </View>
  );
}
