/**
 * 听写成绩页（S24 步 8）：宽屏左成绩卡、右逐词回看；窄屏上下堆叠。
 * 打字自测、拍照批改、没批改对答案三种来源共用，差异只在标题与统计口径。
 */
import { ScrollView, View } from "react-native";
import { Button } from "../ui/Button";
import { Chip } from "../ui/Chip";
import { Label } from "../ui/Label";
import { Panel } from "../ui/Panel";
import { useFormFactor } from "../../theme/FormFactorProvider";
import { colors } from "../../theme/tokens";
import { isSentenceEntry } from "../../lib/dictation";

export interface ResultVerdict {
  entryId: string;
  word: string;
  meaning: string;
  answer: string;
  correct: boolean;
}

export type ResultSourceKind = "typing" | "paper" | "skipped";

export function DictationResultView({
  title,
  source,
  verdicts,
  sourceLabel,
  materialTitle,
  sectionLabel,
  onRestart,
  onBack,
}: {
  title: string;
  source: ResultSourceKind;
  verdicts: ResultVerdict[];
  sourceLabel: string;
  materialTitle: string;
  sectionLabel: string;
  onRestart: () => void;
  onBack: () => void;
}) {
  const formFactor = useFormFactor();
  const graded = source !== "skipped";
  const correctCount = graded ? verdicts.filter((item) => item.correct).length : 0;
  const wrongCount = verdicts.length - correctCount;

  return (
    <View style={{ flex: 1, flexDirection: formFactor === "expanded" ? "row" : "column", gap: 16 }}>
      <Panel style={{ width: formFactor === "expanded" ? 320 : undefined, gap: 12 }}>
        {graded ? <Chip>{sourceLabel}</Chip> : <Chip amber>没批改</Chip>}
        <View style={{ gap: 2 }}>
          <Label size={12} muted>
            {graded ? "听写成绩" : "这次没拍照批改"}
          </Label>
          <Label size={34} bold>
            {graded ? `${correctCount} / ${verdicts.length}` : `${verdicts.length} 个词`}
          </Label>
          <Label size={12} muted style={{ lineHeight: 20 }}>
            {graded
              ? wrongCount > 0
                ? `${wrongCount} 个词需要再记一记`
                : "全对，一个都没漏。"
              : "对着下面的词表自己核对一遍。"}
          </Label>
        </View>
        <Label size={11} muted style={{ lineHeight: 18 }}>
          {`《${materialTitle}》· ${sectionLabel}`}
        </Label>
        <View style={{ marginTop: "auto", gap: 10 }}>
          <Button title="再听写一次" onPress={onRestart} />
          <Button secondary title="回到今日" onPress={onBack} />
        </View>
      </Panel>

      <Panel style={{ flex: 1, minWidth: 0, gap: 10 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
          <Label size={15} bold>
            {title === "对答案" ? "词表" : "逐词回看"}
          </Label>
          <Label size={11} muted>
            红色是你写的，后面是正确拼写
          </Label>
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: 8 }} style={{ flex: 1 }}>
          {verdicts.map((item) => (
            <View
              key={item.entryId}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                paddingVertical: 10,
                borderBottomWidth: 1,
                borderBottomColor: colors.border,
              }}
            >
              {graded ? (
                <View
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 11,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: item.correct ? colors.successSoft : colors.errorSoft,
                  }}
                >
                  <Label size={11} bold color={item.correct ? colors.success : colors.error}>
                    {item.correct ? "✓" : "✗"}
                  </Label>
                </View>
              ) : null}
              <View style={{ flex: 1, gap: 2 }}>
                {!item.correct && item.answer ? (
                  <Label size={11} color={colors.error} style={{ textDecorationLine: "line-through" }}>
                    {item.answer}
                  </Label>
                ) : null}
                <Label size={isSentenceEntry(item) ? 14 : 16} bold>
                  {item.word}
                </Label>
                <Label size={11} muted>
                  {item.meaning}
                </Label>
              </View>
            </View>
          ))}
        </ScrollView>
      </Panel>
    </View>
  );
}
