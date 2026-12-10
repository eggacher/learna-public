/** 错题详情内容：展示服务端题目、原题自测和复习入口。 */
import { View } from "react-native";
import { useRouter } from "expo-router";
import type { MistakeSubject } from "@learna/contracts";
import { MathText } from "../math/math-text";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Chip } from "../ui/Chip";
import { Label } from "../ui/Label";
import { Row } from "../ui/Row";
import { Screen } from "../ui/Screen";
import { Section } from "../ui/Section";
import { useTheme } from "../../theme/ThemeProvider";
import { useMistakeDetailController } from "./use-mistake-detail-controller";
import { MistakeOriginalImage } from "./mistake-original-image";

const SUBJECT_LABEL: Record<MistakeSubject, string> = {
  MATH: "数学",
  CHINESE: "语文",
  ENGLISH: "英语",
  UNKNOWN: "待分类",
};

const SOURCE_LABEL: Record<string, string> = {
  GRADING_REPORT: "检查作业",
  DIRECT_PHOTO: "直接拍题",
  TUTOR_SESSION: "问小书童",
};

const INDEX_TEXT: Record<string, string> = {
  PENDING: "索引处理中",
  PROCESSING: "索引处理中",
  READY: "已可检索",
  FAILED: "索引失败（不影响复习）",
  NOT_INDEXED: "未建索引",
};

/**
 * 索引状态的一行说明。NOT_INDEXED 要说清「不会再建」：
 * 分类没匹配到知识点的错题按设计不排索引任务，写成「正在建立」会让家长一直等（2026-12-03 产线反馈）。
 */
function indexHintOf(status: string, chunkCount: number): string {
  if (status === "READY") {
    return `已切成 ${chunkCount} 个语义块，可按内容搜索。`;
  }
  if (status === "FAILED") {
    return "这条只影响「相似题」能不能搜到，错题本身已经存好了。";
  }
  if (status === "NOT_INDEXED") {
    return "没匹配到知识点，所以没建检索索引。不影响查看和复习，但「相似题」暂时搜不到它。";
  }
  return "后台正在建立检索索引，不影响查看和收录。";
}

export function MistakeDetailContent({ id, showBack = true }: { id: string; showBack?: boolean }) {
  const router = useRouter();
  const { colors } = useTheme();
  const {
    detail, record, sources,
    imageExpired, setImageExpired,
    reviewingOriginal, setReviewingOriginal,
    showOriginalAnswer, setShowOriginalAnswer,
    showReviewImage, setShowReviewImage,
  } = useMistakeDetailController(id);
  // 原题自测时先遮住作答、错因和解题思路，免得提前泄题；点了「查看作答和讲解」才一起露出。
  const showOriginalContent = !reviewingOriginal || showOriginalAnswer;
  // 批改错因优先：拍题来源没有批改证据，只有 AI 看原图推断的结果，必须标注来源，不能混成批改结论。
  const inferredOnly = !record?.errorReason && Boolean(record?.inferredErrorReason);
  const errorReasonText = record?.errorReason || record?.inferredErrorReason || null;

  if (detail.phase === "loading") {
    return (
      <Screen back={showBack} title="读取这道题…" subtitle="错题详情">
        <Card>
          <Label bold size={13}>
            正在读取…
          </Label>
        </Card>
      </Screen>
    );
  }

  if (detail.phase === "expired") {
    return (
      <Screen
        back={showBack}
        title="这道题已不在错题本"
        subtitle="改判正确的题目会自动移除。"
      >
        <Card>
          <Label muted size={13}>
            如果老师后来判定这道题是对的，它会被移出错题本；同题再次被收录时会回到这里。
          </Label>
          <Button secondary title="回错题本" onPress={() => router.push("/mistakes")} />
        </Card>
      </Screen>
    );
  }

  if (detail.phase === "failed" || !record) {
    return (
      <Screen back={showBack} title="没读到这道题" subtitle="错题详情">
        <Card>
          <Chip amber>读取失败</Chip>
          <Label bold size={15}>
            {detail.error || "这道题暂时打不开"}
          </Label>
          <Label size={12} muted>
            已收录的错题不会丢，重试一次看看。
          </Label>
          <Button title="重试" onPress={() => void detail.reload()} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen back={showBack} title={reviewingOriginal ? "原题自测" : "错题详情"} subtitle="错题本">
      <View testID={`mistake-detail-${record.mistakeId}`}>
      <Row style={{ flexWrap: "wrap", gap: 8 }}>
        <Chip>
          {SUBJECT_LABEL[record.subject]} → {record.knowledgePoint?.label ?? "知识点待识别"}
        </Chip>
        {record.eligibility === "SUSPENDED" && <Chip amber>申诉中</Chip>}
        {record.status === "REMOVED_BY_OVERTURNING" && <Chip amber>已改判移出</Chip>}
      </Row>
      </View>

      <Card>
        <Label muted size={13}>
          原题
        </Label>
        <MathText bold text={record.question} />
        {record.hasDiagram && (
          <Label size={11} muted>
            这题有图，理解时记得看图。
          </Label>
        )}
        {/* 照片就是题目本身，紧贴题干摆：题干和原图对着看才能核对。【嵌入位置见 mistake-original-image.tsx】 */}
        <MistakeOriginalImage
          record={record}
          hiddenForSelfTest={reviewingOriginal && !showOriginalAnswer && !showReviewImage}
          imageExpired={imageExpired}
          onShowImage={() => setShowReviewImage(true)}
          onImageExpired={() => setImageExpired(true)}
          onReload={() => {
            setImageExpired(false);
            void detail.reload();
          }}
        />
        {showOriginalContent && (record.studentAnswer ? (
          <MathText text={`当时的作答：${record.studentAnswer}`} />
        ) : (
          <Label size={12} muted>
            这道题没有记录作答。
          </Label>
        ))}
        {/* 错因贴在作答旁边，孩子能对着自己写的那一行看懂哪里开始不对；没有证据时只说没留存 */}
        {showOriginalContent && record.studentAnswer && (errorReasonText ? (
          <View style={{ gap: 4 }}>
            <Label bold size={13}>
              {inferredOnly ? "AI 推断的错因" : "这一步哪里错了"}
            </Label>
            <MathText text={errorReasonText} />
            {inferredOnly && (
              <Label size={10} muted>
                由 AI 根据题目和作答推断，仅供参考。
              </Label>
            )}
          </View>
        ) : (
          <Label size={12} muted>
            这道题没有留存具体错因，可以对着解题思路自己找一找。
          </Label>
        ))}
        <Button
          secondary
          title={reviewingOriginal ? "结束原题自测" : "自测原题"}
          onPress={() => {
            setReviewingOriginal(!reviewingOriginal);
            setShowOriginalAnswer(false);
            setShowReviewImage(false);
          }}
        />
        {reviewingOriginal && !showOriginalAnswer && (
          <Button secondary title="查看作答和讲解" onPress={() => setShowOriginalAnswer(true)} />
        )}
      </Card>

      {showOriginalContent && (record.explanation ? (
        <Card>
          <Label bold>解题思路</Label>
          <MathText text={record.explanation ?? ""} />
        </Card>
      ) : (
        <Card>
          <Label bold>解题思路</Label>
          <Label size={12} muted>
            这次没有留存讲解，可以问小书童。
          </Label>
        </Card>
      ))}

      <Button
        title="问问小书童"
        onPress={() =>
          router.push({ pathname: "/tutor", params: { topic: record.question } })
        }
      />

      {sources.some((source) => source.collectionReason && source.collectionReason !== "WRONG") && (
        <Card>
          <Label bold>主动巩固 · 待复习</Label>
          {sources.filter((source) => source.collectionReason !== "WRONG" && source.collectionReason).map((source, index) => (
            <Label key={index}>{source.collectionReason === "CORRECTED" ? "收录原因：曾做错，已经订正" : source.collectionReason === "NEEDED_HELP" ? "收录原因：需要提示才会" : "收录原因：还不熟，想再练练"} · 当前批改：{source.currentResult === "CORRECT" ? "正确" : source.currentResult === "WRONG" ? "需订正" : "待确认"}</Label>
          ))}
        </Card>
      )}

      {/* S31 返工：孩子最常用的是「再练一道」，收录信息与两个状态框沉到页面底部 */}
      <Card>
        <Label size={14} bold>
          再练一道
        </Label>
        <Label size={11} muted>
          用这道题生成同题型的新题，做一次就走。不占每天的复习额度，也不改变复习进度。
        </Label>
        {/* S30：出题以原题为输入，待分类的错题也能练同款新题，不再要求知识点 */}
        <Button
          secondary
          title="练同款新题"
          disabled={record.eligibility !== "ACTIVE"}
          onPress={() =>
            router.push({ pathname: "/review/[id]", params: { id: "practice", mistakeId: record.mistakeId } })
          }
        />
        {record.eligibility !== "ACTIVE" && (
          <Label size={10} muted>
            这道题正在申诉或已改判，暂时不出新题。
          </Label>
        )}
        <Label size={10} muted>
          定期复习（什么时候再遇到它）由错题本页的「今日复习」安排。
        </Label>
      </Card>

      <Section title="收录信息" />
      <Card>
        <Label size={12}>
          知识点：{record.knowledgePoint?.path ?? "待识别"}
        </Label>
        <Label size={12} muted>
          {`收录于 ${record.collectedAt.slice(0, 10)} · ${sources.length} 个来源`}
        </Label>
        {sources.map((source) => (
          <Row key={`${source.sourceRef.type}:${source.sourceRef.revision}`} style={{ justifyContent: "space-between", gap: 8 }}>
            <Label size={11}>
              {SOURCE_LABEL[source.sourceRef.type] ?? source.sourceRef.type}
            </Label>
            <Label size={11} muted>
              {source.eligibility === "ACTIVE"
                ? source.collectedAt.slice(0, 10)
                : source.eligibility === "SUSPENDED"
                  ? "申诉中，暂停参与复习"
                  : "已撤销"}
            </Label>
          </Row>
        ))}
      </Card>

      <Card>
        <Row style={{ justifyContent: "space-between", gap: 8 }}>
          <Label size={12} bold>
            检索索引
          </Label>
          <Label
            size={12}
            color={record.index.status === "READY" ? colors.primary : undefined}
            muted={record.index.status !== "READY"}
          >
            {INDEX_TEXT[record.index.status] ?? record.index.status}
          </Label>
        </Row>
        <Label size={11} muted>
          {indexHintOf(record.index.status, record.index.chunkCount)}
        </Label>
      </Card>

    </Screen>
  );
}
