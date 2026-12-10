/**
 * 听写「拍照批改中」（S24 步 8）：宽屏左照片占位、右流程说明，窄屏只留流程。
 * 阶段是静态的（上传照片→认字→逐词比对），不给假进度条，避免孩子以为卡住。
 */
import { View } from "react-native";
import { Button } from "../ui/Button";
import { Chip } from "../ui/Chip";
import { Label } from "../ui/Label";
import { Panel } from "../ui/Panel";
import { useFormFactor } from "../../theme/FormFactorProvider";
import { colors } from "../../theme/tokens";

const STEPS = [
  { id: "upload", title: "上传照片", state: "done" },
  { id: "ocr", title: "认字", state: "active" },
  { id: "compare", title: "逐词比对", state: "waiting" },
] as const;

function StepMark({ state }: { state: "done" | "active" | "waiting" }) {
  const filled = state !== "waiting";
  return (
    <View
      style={{
        width: 24,
        height: 24,
        borderRadius: 12,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: state === "waiting" ? colors.background : filled ? colors.ink : colors.background,
        borderWidth: 1,
        borderColor: state === "waiting" ? colors.border : colors.ink,
      }}
    >
      <Label size={11} bold color={state === "waiting" ? colors.secondaryText : "#FFFFFF"}>
        {state === "done" ? "✓" : state === "active" ? "2" : "3"}
      </Label>
    </View>
  );
}

export function GradingView({ onRetake }: { onRetake: () => void }) {
  const formFactor = useFormFactor();

  return (
    <View style={{ flex: 1, flexDirection: formFactor === "expanded" ? "row" : "column", gap: 16 }}>
      {formFactor === "expanded" ? (
        <Panel style={{ flex: 1, minWidth: 0, padding: 12 }}>
          <View
            style={{
              flex: 1,
              borderRadius: 14,
              backgroundColor: "#FFFDF4",
              borderWidth: 1,
              borderColor: colors.border,
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
            }}
          >
            <Label size={30}>📄</Label>
            <Label size={13} muted>
              听写纸照片已上传
            </Label>
          </View>
        </Panel>
      ) : null}

      <Panel style={{ flex: 1, minWidth: 0, gap: 14 }}>
        <Chip amber>拍照批改</Chip>
        <Label size={24} bold>
          正在认字、逐词比对…
        </Label>
        <Label size={13} muted style={{ lineHeight: 22 }}>
          照片已经传上去了，稍等一下，批完直接显示成绩。
        </Label>
        <View style={{ gap: 12, marginTop: 4 }}>
          {STEPS.map((step) => (
            <View key={step.id} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <StepMark state={step.state} />
              <Label size={13} color={step.state === "waiting" ? colors.secondaryText : colors.ink}>
                {step.title}
              </Label>
            </View>
          ))}
        </View>
        <View style={{ marginTop: "auto" }}>
          <Button secondary title="没拍好，重新拍" onPress={onRetake} />
        </View>
      </Panel>
    </View>
  );
}
