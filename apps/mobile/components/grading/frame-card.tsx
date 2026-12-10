/**
 * 单题报告卡：判定、原题、孩子作答、完整解析，以及两个动作（调框 / 申诉）。
 * 状态文案按「孩子和家长各自要知道什么」写，不出现模型置信度这类内部术语的裸数字。
 */
import { MathText } from "../math/math-text";
import { useState } from "react";
import { View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import type { GradingBox, GradingFrameView } from "@learna/contracts";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { Label } from "../ui/Label";
import { ResultBadge } from "./result-badge";
import { useTheme } from "../../theme/ThemeProvider";

export const RESULT_LABEL: Record<string, string> = {
  CORRECT: "正确",
  WRONG: "需订正",
  UNDETERMINED: "待确认",
  PENDING: "重检中",
};

const APPEAL_LABEL: Record<string, string> = {
  APPEALING: "AI 重判中，约半分钟",
  UPHELD: "重判后维持原判",
  OVERTURNED: "重判后改判正确",
  UNDETERMINED: "重判后仍看不清",
};

/** 分段行的小题判定字眼：与整题状态的「需订正」措辞区分开。 */
const ITEM_VERDICT_LABEL: Record<string, string> = {
  CORRECT: "正确",
  WRONG: "错误",
  UNDETERMINED: "看不清",
};

export function FrameCard({
  frame,
  index,
  total,
  busy,
  onAdjust,
  onAppeal,
}: {
  frame: GradingFrameView;
  index: number;
  total: number;
  busy: boolean;
  onAdjust: (frame: GradingFrameView) => void;
  onAppeal: (
    frame: GradingFrameView,
    input: { note: string; supplementaryImageId: string | null },
  ) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [error, setError] = useState("");
  const { colors } = useTheme();
  const appealable =
    frame.result === "WRONG" || frame.result === "UNDETERMINED";
  const reviewing = frame.appealStatus === "APPEALING";

  async function pickPhoto() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError("相册权限没开，可以先只写说明。");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.8,
    });
    if (!result.canceled) setPhoto(result.assets[0].uri);
  }

  return (
    <View style={{ gap: 16 }}>
      <Label
        bold
        accessibilityLabel="当前题目"
      >{`第 ${index + 1} 题 / 共 ${total} 题`}</Label>
      <ResultBadge
        kind={frame.result === "CORRECT" ? "correct" : frame.result === "WRONG" ? "wrong" : "pending"}
        text={`${index + 1} · ${RESULT_LABEL[frame.result] ?? frame.result}`}
      />
      <MathText bold text={frame.question || "（这题没识别出题干）"} />
      {!!frame.studentAnswer && <MathText text={`作答：${frame.studentAnswer}`} />}
      {frame.explanationItems?.length ? (
        <View style={{ gap: 10 }}>
          {frame.explanationItems.map((item, itemIndex) => {
            const verdictWrong = item.verdict === "WRONG";
            return (
              <View
                key={`${frame.frameId}-item-${itemIndex}`}
                style={{ gap: 2 }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <Label bold size={13}>
                    {item.label}
                  </Label>
                  <Label
                    bold
                    size={13}
                    color={verdictWrong ? colors.error : undefined}
                  >
                    {ITEM_VERDICT_LABEL[item.verdict] ?? item.verdict}
                  </Label>
                </View>
                {!!item.question && (
                  <MathText size={13} text={item.question} />
                )}
                {!!item.studentLine && (
                  <MathText size={13} text={item.studentLine} />
                )}
                {!!item.detail && <MathText size={13} muted text={item.detail} />}
              </View>
            );
          })}
        </View>
      ) : (
        !!frame.explanation && <MathText muted text={frame.explanation} />
      )}
      {!!frame.knowledgePointName && (
        <Label size={12} muted>{`知识点：${frame.knowledgePointName}`}</Label>
      )}
      {frame.result === "UNDETERMINED" && (
        <Label muted>
          这题看不清或不唯一，不计入学情，可以让 AI 再看一次。
        </Label>
      )}
      {!!frame.appealStatus && frame.appealStatus !== "NONE" && (
        <Label size={12} muted>
          {APPEAL_LABEL[frame.appealStatus] ?? frame.appealStatus}
        </Label>
      )}
      {busy && <Label muted>AI 正在重判这一题…</Label>}
      {!busy && !reviewing && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button
            secondary
            title="题框不对，调整"
            onPress={() => onAdjust(frame)}
          />
          {appealable && (
            <Button
              title="这题判错了"
              onPress={() => {
                setError("");
                onAppeal(frame, { note: "", supplementaryImageId: null });
              }}
            />
          )}
        </View>
      )}
      {appealable && !busy && !reviewing && (
        <Button
          secondary
          title={expanded ? "收起补充说明" : "补充情况说明（可选）"}
          onPress={() => setExpanded(!expanded)}
        />
      )}
      {expanded && !reviewing && (
        <>
          <Label bold>补充情况说明（可选）</Label>
          <Label size={12} muted>说说哪里不对，或补一张更清楚的照片，复核才有依据。</Label>
          <Field
            value={note}
            onChangeText={setNote}
            placeholder="告诉 AI 哪里判得不对，比如记法约定"
            multiline
            style={{ minHeight: 88, textAlignVertical: "top" }}
          />
          <Button
            secondary
            title={photo ? "✓ 已加一张照片" : "选一张照片（可选）"}
            onPress={() => void pickPhoto()}
          />
          {!!error && <Label>{error}</Label>}
          <Button
            title="带说明提交"
            disabled={busy || (!note.trim() && !photo)}
            onPress={() => {
              setError("");
              onAppeal(frame, {
                note: note.trim(),
                supplementaryImageId: photo,
              });
              setExpanded(false);
              setNote("");
              setPhoto(null);
            }}
          />
          {!note.trim() && !photo && (
            <Label size={12} muted>
              说明或照片是给 AI 重判时看的线索（模型自己看不出来的约定，
              比如错位记法，写清楚才有用）；不填也可以直接点「这题判错了」。
            </Label>
          )}
        </>
      )}
    </View>
  );
}

/** 调框草稿的初始值：直接取服务端当前框，避免前端另算一套坐标。 */
export function draftOf(frame: GradingFrameView): GradingBox {
  return { ...frame.bbox };
}
