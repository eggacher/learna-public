/**
 * 听写「完成」态（S24 步 8）：中心面板给结论，两个去处——拍照批改 / 直接对答案。
 * 纸面还在孩子手里，这里失败也只回到本页，不丢作答。
 */
import { View } from "react-native";
import { Button } from "../ui/Button";
import { Label } from "../ui/Label";
import { Panel } from "../ui/Panel";
import { colors } from "../../theme/tokens";

export function DictationFinishView({
  wordCount,
  error,
  onGrade,
  onSkipGrading,
}: {
  wordCount: number;
  error: string | null;
  onGrade: () => void;
  onSkipGrading: () => void;
}) {
  return (
    <Panel style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 14 }}>
      <View
        style={{
          width: 84,
          height: 84,
          borderRadius: 42,
          backgroundColor: colors.successSoft,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Label size={34} bold color={colors.success}>
          ✓
        </Label>
      </View>
      <Label size={26} bold>
        听写完成！
      </Label>
      <Label size={13} muted style={{ textAlign: "center", lineHeight: 22 }}>
        {`一共 ${wordCount} 个词都念完了，要不要拍下纸面，帮你批改？`}
      </Label>
      {error ? (
        <Label size={12} color={colors.error} style={{ textAlign: "center" }}>
          {error}
        </Label>
      ) : null}
      <View style={{ flexDirection: "row", gap: 12, marginTop: 10, flexWrap: "wrap", justifyContent: "center" }}>
        <Button title="📷 拍照批改" onPress={onGrade} />
        <Button secondary title="不了，直接看词表对答案" onPress={onSkipGrading} />
      </View>
    </Panel>
  );
}
