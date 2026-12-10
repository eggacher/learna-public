/**
 * 周报页「月无忘」（S7 D 步）：展示服务端生成的上一周快照。
 *
 * 三条纪律：
 * ① 只展示服务端算好的数字，前端不做任何再推算（口径在 task/insight 两侧已定）；
 * ② 「还没生成」与「读失败」长得不一样：前者是空态并说明什么时候会有，后者可重试；
 * ③ 只说有证据的话：薄弱点为空就如实说「这周没有需要特别加强的」，不硬凑结论。
 */
import { View } from "react-native";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Chip } from "../components/ui/Chip";
import { Label } from "../components/ui/Label";
import { Row } from "../components/ui/Row";
import { Screen } from "../components/ui/Screen";
import { Section } from "../components/ui/Section";
import type { InsightLevel, WeeklyReportView } from "@learna/contracts";
import { useTheme } from "../theme/ThemeProvider";
import { useLatestReport } from "../lib/use-insight";
import { useStudy } from "../store/StudyProvider";

const LEVEL_LABEL: Record<InsightLevel, string> = {
  INSUFFICIENT_DATA: "数据不足",
  NEEDS_IMPROVEMENT: "需要加强",
  CONSOLIDATING: "正在巩固",
  STABLE: "表现稳定",
};

/**
 * 正确率展示用「向下取整」而不是四舍五入。
 * 为什么：分档按未四舍五入的真实值判定，四舍五入可能把 59.6% 显示成 60%，
 * 与「需要加强」的分档自相矛盾。宁可少说一点，也不给一个和结论打架的数字。
 */
function percentOf(accuracy: number): string {
  return `${Math.max(0, Math.min(100, Math.floor(accuracy * 100)))}%`;
}

/** 2026-10-26 → 10月26日 */
function monthDay(isoDate: string): string {
  const [, month, day] = isoDate.split("-");
  return `${Number(month)}月${Number(day)}日`;
}

export default function Report() {
  const { colors } = useTheme();
  const { child, profilesPhase, refreshProfiles } = useStudy();
  const state = useLatestReport(child.id);

  return (
    <Screen back title="月无忘" subtitle={`${child.name}的每周回顾`}>
      {profilesPhase === "failed" && (
        <Card>
          <Label bold size={15}>
            档案没读出来
          </Label>
          <Label size={12} muted>
            网络似乎不通，连上后点重试。
          </Label>
          <Button title="重试" onPress={refreshProfiles} />
        </Card>
      )}

      {profilesPhase !== "failed" && !child.id && (
        <Card>
          <Label bold size={15}>
            还没有孩子档案
          </Label>
          <Label size={12} muted>
            周报按孩子各自生成。先到「我的」里建一个档案。
          </Label>
        </Card>
      )}

      {state.phase === "loading" && (
        <Card>
          <Label bold size={15}>
            正在读这周的周报…
          </Label>
        </Card>
      )}

      {state.phase === "failed" && (
        <Card>
          <Label bold size={15}>
            周报没读出来
          </Label>
          <Label size={12} muted>
            {state.error}
          </Label>
          <Button title="重试" onPress={state.refresh} />
        </Card>
      )}

      {state.phase === "empty" && (
        <Card>
          <Chip>还没到时间</Chip>
          <Label bold size={16}>
            这周的周报还没生成。
          </Label>
          <Label size={12} muted style={{ lineHeight: 19 }}>
            每周一早上会生成上一周的回顾。想现在就看点东西，可以先去学情页看看知识点的近况。
          </Label>
        </Card>
      )}

      {state.phase === "ready" && state.report && <ReportBody report={state.report} />}

      {state.phase !== "ready" && (
        <Label size={10} muted style={{ lineHeight: 16 }}>
          周报只统计已经收录、已经判定的学习记录；不用示例数据推断能力。
        </Label>
      )}
      {state.phase === "ready" && state.report?.hasSevereEmotionAlert && (
        <Card style={{ backgroundColor: colors.secondaryContainer }}>
          <Label bold size={14}>
            这周有过一次需要留意的心情记录
          </Label>
          <Label size={12} style={{ lineHeight: 19 }}>
            学习不是一个人的硬扛。找个时间陪他说说话，比多刷一套题更要紧。
          </Label>
        </Card>
      )}
    </Screen>
  );
}

function ReportBody({ report }: { report: WeeklyReportView }) {
  const { colors } = useTheme();
  const { taskSummary, mistakeSummary, reviewSummary } = report;
  const nothingHappened =
    reviewSummary.attempted === 0 &&
    mistakeSummary.collected === 0 &&
    taskSummary.onTimeCompleted + taskSummary.overdueCompleted === 0 &&
    report.focusMinutes === 0 &&
    report.dailyCheckInCount === 0;

  return (
    <>
      <Card style={{ backgroundColor: colors.secondaryContainer }}>
        <Chip>
          {monthDay(report.weekRange.weekStart)} – {monthDay(report.weekRange.weekEnd)}
        </Chip>
        <Label size={22} bold style={{ lineHeight: 30 }}>
          {nothingHappened
            ? "这周比较安静，\n慢慢来也可以。"
            : "不必每天完美，\n愿意再试就很好。"}
        </Label>
        <Label size={12} muted>
          {nothingHappened
            ? "这一周没有留下学习记录。下周只要开始一点点，周报就会有内容。"
            : "这周的学习记录都收在这里了。"}
        </Label>
      </Card>

      <Section title="复习与错题" />
      <Card>
        <MetricRow
          label="复习作答"
          value={`${reviewSummary.attempted} 次`}
          hint={
            reviewSummary.attempted > 0
              ? `答对 ${reviewSummary.correct} 次${
                  reviewSummary.hintUsed > 0
                    ? ` · 用了提示 ${reviewSummary.hintUsed} 次`
                    : ""
                }`
              : "这周没有复习作答"
          }
        />
        <MetricRow
          label="收录错题"
          value={`${mistakeSummary.collected} 道`}
          hint={
            mistakeSummary.removedByOverturning > 0
              ? `另有 ${mistakeSummary.removedByOverturning} 道因改判移出，不计入`
              : "改了答案、确认没问题的题会自动移出"
          }
        />
      </Card>

      <Section title="时间投入" />
      <Card>
        <MetricRow
          label="专注用时"
          value={`${report.focusMinutes} 分钟`}
          hint="只算专注的时间，不含中途求助的时间"
        />
        {report.dailyCheckInCount > 0 && (
          <MetricRow
            label="长期任务打卡"
            value={`${report.dailyCheckInCount} 天`}
            hint="每天坚持的事没有「完成/没完成」，只记坚持了几天"
          />
        )}
      </Card>

      <Section
        title="任务完成"
        trailing={`共 ${
          taskSummary.onTimeCompleted +
          taskSummary.overdueCompleted +
          taskSummary.incomplete +
          taskSummary.removed
        } 项有记录`}
      />
      <Card>
        <TaskRow label="按期完成" count={taskSummary.onTimeCompleted} />
        <TaskRow label="延期完成" count={taskSummary.overdueCompleted} />
        <TaskRow label="未完成" count={taskSummary.incomplete} />
        <TaskRow label="已移除" count={taskSummary.removed} />
        <Label size={10} muted style={{ lineHeight: 16 }}>
          这周补做上周的作业会算作「延期完成」，上周那一条仍然算未完成——
          不把已经写下的结论改掉。
        </Label>
      </Card>

      <Section title="需要多花点时间的地方" />
      <Card>
        {report.weakPoints.length === 0 ? (
          <>
            <Label bold size={14}>
              这周没有需要特别加强的知识点。
            </Label>
            <Label size={12} muted style={{ lineHeight: 19 }}>
              只有复习次数够多、确实出错较多的知识点才会出现在这里。数据不够就不下结论。
            </Label>
          </>
        ) : (
          report.weakPoints.map((point, index) => (
            <View
              key={point.knowledgePoint.knowledgePointId}
              style={{
                paddingVertical: 8,
                gap: 3,
                borderTopWidth: index === 0 ? 0 : 1,
                borderTopColor: colors.outlineVariant,
              }}
            >
              <Row style={{ justifyContent: "space-between", gap: 8 }}>
                <Label size={13} bold style={{ flex: 1 }}>
                  {point.knowledgePoint.label}
                </Label>
                <Label size={11} bold>
                  {percentOf(point.recentAccuracy)}
                </Label>
              </Row>
              <Label size={10} muted>
                {LEVEL_LABEL[point.level]} · 近 {point.sampleCount} 次有效作答
              </Label>
            </View>
          ))
        )}
        {report.weakPoints.length > 0 && (
          <Label size={10} muted style={{ lineHeight: 16 }}>
            百分比是最近几次复习的正确率，不是考试分数，也不是「掌握度」。
          </Label>
        )}
      </Card>

      <Section title="给下周的小建议" />
      <Card>
        <Label size={13} style={{ lineHeight: 21 }}>
          {report.suggestion}
        </Label>
      </Card>

      <Label size={10} muted style={{ lineHeight: 16 }}>
        于 {report.generatedAt.slice(0, 10)} 生成。周报是当时写下的快照，之后的学习不会改写它。
      </Label>
    </>
  );
}

function MetricRow({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <View style={{ gap: 2 }}>
      <Row style={{ justifyContent: "space-between", gap: 8 }}>
        <Label size={13} bold>
          {label}
        </Label>
        <Label size={15} bold accessibilityLabel={`${label}：${value}`}>
          {value}
        </Label>
      </Row>
      <Label size={10} muted style={{ lineHeight: 15 }}>
        {hint}
      </Label>
    </View>
  );
}

function TaskRow({ label, count }: { label: string; count: number }) {
  const { colors } = useTheme();
  return (
    <Row style={{ justifyContent: "space-between", gap: 8 }}>
      <Label size={12} muted={count === 0}>
        {label}
      </Label>
      <Label
        size={13}
        bold={count > 0}
        muted={count === 0}
        color={count > 0 ? colors.onSurface : undefined}
        accessibilityLabel={`${label}：${count} 项`}
      >
        {count} 项
      </Label>
    </Row>
  );
}
