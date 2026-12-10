/**
 * 听写「打字自测」态（S24 步 8）：宽屏左右分栏（左释义、右输入），窄屏上下堆叠。
 * 横屏软键盘会占掉下半屏，输入区与按钮刻意放在上半屏。
 */
import { View } from "react-native";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { Label } from "../ui/Label";
import { Panel } from "../ui/Panel";
import { ProgressBar } from "../ui/ProgressBar";
import { Row } from "../ui/Row";
import { Chip } from "../ui/Chip";
import { useFormFactor } from "../../theme/FormFactorProvider";
import { colors } from "../../theme/tokens";

export function TypingView({
  index,
  total,
  meaning,
  chinese = false,
  answer,
  error,
  locked,
  onChangeAnswer,
  onReplay,
  onSubmit,
}: {
  index: number;
  total: number;
  meaning: string;
  chinese?: boolean;
  answer: string;
  error: string | null;
  locked: boolean;
  onChangeAnswer: (next: string) => void;
  onReplay: () => void;
  onSubmit: () => void;
}) {
  const formFactor = useFormFactor();

  return (
    <View style={{ flex: 1, flexDirection: formFactor === "expanded" ? "row" : "column", gap: 16 }}>
      <Panel style={{ flex: 1, minWidth: 0, gap: 10 }}>
        <Row style={{ justifyContent: "space-between", alignItems: "center" }}>
          <Chip>打字自测</Chip>
          <Label size={12} muted>
            {`第 ${index + 1} / ${total} 个词`}
          </Label>
        </Row>
        <ProgressBar value={index + 1} total={total} accessibilityLabel="打字自测进度" />
        <View style={{ gap: 2, marginTop: 6 }}>
          <Label size={12} muted>
            {chinese && !meaning ? "听音写词" : "释义"}
          </Label>
          <Label size={chinese && !meaning ? 20 : 34} bold muted={chinese && !meaning}>
            {meaning || (chinese ? "按听到的读音写出词语" : "")}
          </Label>
        </View>
        <Row>
          <Button secondary compact title="🔊 重听" onPress={onReplay} />
        </Row>
      </Panel>

      <Panel style={{ flex: 1, minWidth: 0, gap: 12 }}>
        <View style={{ gap: 6 }}>
          <Label size={13} bold>
            把听到的词拼出来
          </Label>
          <Field
            accessibilityLabel="听写拼写输入"
            value={answer}
            onChangeText={onChangeAnswer}
            placeholder="按听到的声音拼"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!locked}
          />
        </View>
        {error ? (
          <Label size={12} color={colors.error}>
            {error}
          </Label>
        ) : null}
        <Button
          title={index + 1 >= total ? "交卷" : "下一个"}
          disabled={locked}
          onPress={onSubmit}
        />
        <Label size={11} muted style={{ lineHeight: 18 }}>
          答完最后一个词，按钮变成「交卷」，立刻判分。
        </Label>
      </Panel>
    </View>
  );
}
