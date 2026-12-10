/**
 * 学情页（S24 步 6）：左栏薄弱点小结与专注达成，右栏按天回看任务记录。
 * 数据全部来自既有接口，本页只决定排布与呈现，不推断任何统计口径。
 */
import { Pressable, View } from "react-native";
import { useRouter } from "expo-router";
import type { DailyTaskReportItem } from "@learna/contracts";
import { useTheme } from "../../theme/ThemeProvider";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Chip } from "../ui/Chip";
import { Icon } from "../ui/Icon";
import { Label } from "../ui/Label";
import { Row } from "../ui/Row";
import { Screen } from "../ui/Screen";
import { RingGauge } from "../ui/RingGauge";
import { PageHeader } from "../layout/PageHeader";
import { Columns } from "../layout/Columns";
import { Column } from "../layout/Column";
import { Panel } from "../ui/Panel";
import { useStudy } from "../../store/StudyProvider";
import { colors } from "../../theme/tokens";
import { DailyTaskRows, formatFocusMinutes } from "./daily-task-rows";
import { DailyTimeline } from "./daily-timeline";
import { useInsightOverview } from "../../lib/use-insight-overview";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

/** 已收口的状态：只有这些算「做完了」，进行中与待开始都不计入。 */
const SETTLED_STATUSES = new Set(["DONE", "OVERDUE_DONE", "CHECKED_IN"]);

/**
 * 当日进度与当前任务：顶部一句话回答「今天做到哪了」。
 * 进度只数已收口项；进行中的任务单独点名，孩子和家长都看得见。
 */
function DayProgress({ items }: { items: DailyTaskReportItem[] }) {
  const { colors } = useTheme();
  const countable = items.filter((item) => item.status !== "REMOVED");
  if (countable.length === 0) {
    return null;
  }
  const done = countable.filter((item) => SETTLED_STATUSES.has(item.status)).length;
  const running = countable.find((item) => item.status === "IN_PROGRESS");
  return (
    <View
      style={{
        gap: 6,
        padding: 12,
        borderRadius: 14,
        backgroundColor: colors.surfaceContainerLow,
      }}
    >
      <Row style={{ justifyContent: "space-between" }}>
        <Label size={11} muted>当日进度</Label>
        <Label size={12} bold>{`${done} / ${countable.length} 项已完成`}</Label>
      </Row>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.outlineVariant }}>
        <View
          style={{
            width: `${(done / countable.length) * 100}%`,
            height: 6,
            borderRadius: 3,
            backgroundColor: colors.primary,
          }}
        />
      </View>
      <Row style={{ justifyContent: "space-between" }}>
        <Label size={11} muted>当前任务</Label>
        <Label size={11} bold numberOfLines={1} style={{ maxWidth: "70%" }}>
          {running?.title ?? "暂无进行中的任务"}
        </Label>
      </Row>
    </View>
  );
}

/** 样本日期跨度：同一天只写一天，跨天写区间——同一天的题不足以说明长期薄弱。 */
function spanOf(firstIso: string, lastIso: string): string {
  const first = firstIso.slice(0, 10);
  const last = lastIso.slice(0, 10);
  return first === last ? `${first} 一天` : `${first} 至 ${last}`;
}

/** 学情页的所有数据与重试都走控制器，布局只读结果。 */
export function InsightsScreen() {
  const router = useRouter();
  const { child, profilesPhase, refreshProfiles } = useStudy();
  const overview = useInsightOverview(child.id);
  const { phase, reportPhase, focus, summary, inferredClues, report, dates, selectedDate } =
    overview;

  const dayParts = (date: string) => {
    // 用 UTC 拼出上海日历日的展示片段，避免本地时区把日期挪一天。
    const parsed = new Date(`${date}T00:00:00Z`);
    return {
      weekday: WEEKDAYS[parsed.getUTCDay()],
      day: parsed.getUTCDate(),
      month: parsed.getUTCMonth() + 1,
    };
  };
  const selected = dayParts(selectedDate);
  const todayDate = dates[dates.length - 1] ?? selectedDate;

  if (profilesPhase === "failed") {
    return (
      <Screen>
        <PageHeader title="学情" />
        <Card>
          <Label bold>档案没读出来</Label>
          <Button title="重试" onPress={refreshProfiles} />
        </Card>
      </Screen>
    );
  }
  if (!child.id) {
    return (
      <Screen>
        <PageHeader title="学情" />
        <Card>
          <Label bold>还没有孩子档案</Label>
          <Label muted>先到「我的」里建一个档案。</Label>
        </Card>
      </Screen>
    );
  }

  return (
    <Screen maxContentWidth={1400}>
      <PageHeader
        title="学情"
        subtitle={`${child.name}的学习情况 · 每一步，都看得见`}
      />
      {phase === "loading" ? (
        <Panel>
          <Label muted>正在读学情…</Label>
        </Panel>
      ) : phase === "failed" ? (
        <Panel>
          <Label bold>学情没读出来</Label>
          <Label muted>请检查网络后重试。</Label>
          <View style={{ marginTop: 10, alignSelf: "flex-start" }}>
            <Button secondary title="重试" onPress={overview.retry} />
          </View>
        </Panel>
      ) : (
        <Columns style={{ width: "100%", alignItems: "flex-start" }}>
          <Column weight={1.35}>
            <Panel style={{ gap: 10 }}>
              <Label size={12} bold muted style={{ letterSpacing: 1 }}>
                错题集中在哪 · 近 14 天
              </Label>
              <Label size={19} style={{ lineHeight: 32 }}>
                {summary?.summary ?? ""}
              </Label>
              <View style={{ alignSelf: "flex-start", marginTop: 6 }}>
                <Button
                  secondary
                  icon="book-outline"
                  title="去错题本看看"
                  onPress={() => router.push("/(tabs)/mistakes")}
                />
              </View>
            </Panel>
            {inferredClues && inferredClues.categories.length > 0 && (
              <Panel style={{ gap: 10 }}>
                <Row style={{ justifyContent: "space-between", gap: 8 }}>
                  <Label size={12} bold muted style={{ letterSpacing: 1 }}>
                    AI 推断的线索 · 近 {inferredClues.windowDays} 天
                  </Label>
                  <Chip amber>尚未验证</Chip>
                </Row>
                {/* 两层展示：大类先给总量，再看具体知识点与错因类型；推断有噪声，不写「薄弱」 */}
                {inferredClues.categories.map((category) => (
                  <View key={category.category} style={{ gap: 2 }}>
                    <Label size={13} bold>
                      {category.category} · {category.count} 道
                    </Label>
                    {category.knowledgePoints.map((point) => (
                      <View key={point.knowledgePointId} style={{ gap: 2 }}>
                        <Label size={12}>
                          {point.label} · {point.count} 道
                        </Label>
                        <Label size={11} muted>
                          {point.errorTypes.map((type) => `${type.errorType} ${type.count}`).join("，")}
                          {" · "}
                          样本 {spanOf(point.firstCollectedAt, point.lastCollectedAt)}
                        </Label>
                      </View>
                    ))}
                  </View>
                ))}
                {inferredClues.unclassifiedCount > 0 && (
                  <Label size={11} muted>
                    另有 {inferredClues.unclassifiedCount} 道已有推断但还没归类，暂不显示细则。
                  </Label>
                )}
                <Label size={10} muted>
                  这些是 AI 看原图和作答推断的错因，不是批改结论，仅供参考。
                </Label>
              </Panel>
            )}
            <Columns>
              <Column>
                <Panel style={{ gap: 12 }}>
                  <Row style={{ gap: 18, alignItems: "center" }}>
                    {focus?.achievementRate === undefined ? (
                      <View style={{ flex: 1, gap: 6 }}>
                        <Label size={12} muted>
                          近 7 天单轮达成率
                        </Label>
                        <Label size={15} bold>
                          还没有可统计的专注轮次
                        </Label>
                      </View>
                    ) : (
                      <>
                        <RingGauge
                          value={focus.achievementRate}
                          size={104}
                          strokeWidth={14}
                        >
                          <Label size={22} bold>
                            {`${Math.floor(focus.achievementRate * 100)}%`}
                          </Label>
                        </RingGauge>
                        <View style={{ flex: 1, gap: 6 }}>
                          <Label size={12} muted>
                            近 7 天单轮达成率
                          </Label>
                          <Label size={12} muted>
                            计划 {formatFocusMinutes(focus.plannedSeconds)} 分 ·
                            专注 {formatFocusMinutes(focus.focusSeconds)} 分
                          </Label>
                          {focus.missingPlanCount > 0 && (
                            <Label size={11} muted>
                              {focus.missingPlanCount} 轮缺少计划时长，未计入
                            </Label>
                          )}
                        </View>
                      </>
                    )}
                  </Row>
                  {focus?.achievementRate === undefined && (
                    <Label size={11} muted>
                      计划 {formatFocusMinutes(focus?.plannedSeconds ?? 0)} 分 ·
                      专注 {formatFocusMinutes(focus?.focusSeconds ?? 0)} 分
                    </Label>
                  )}
                </Panel>
              </Column>
              <Column>
                <Panel style={{ gap: 8 }}>
                  <Label size={12} muted>
                    参与统计的专注轮次
                  </Label>
                  <Label size={30} bold>
                    {focus?.sessionCount ?? 0}
                  </Label>
                  <Label size={11} muted>
                    提前结束的轮次也计入
                  </Label>
                </Panel>
              </Column>
            </Columns>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="月无忘 · 查看这周的周报"
              onPress={() => router.push("/report")}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 16,
                padding: 20,
                borderRadius: 20,
                backgroundColor: colors.ink,
                opacity: pressed ? 0.85 : 1,
              })}
            >
              <Icon name="bar-chart-outline" size={32} color={colors.card} />
              <View style={{ flex: 1 }}>
                <Label size={18} bold color={colors.card}>
                  月无忘 · 查看这周的周报
                </Label>
                <Label size={12} color={colors.card} style={{ opacity: 0.7 }}>
                  每周一早上生成上一周的回顾
                </Label>
              </View>
              <Label size={18} color={colors.card}>
                →
              </Label>
            </Pressable>
            <Label size={11} muted style={{ lineHeight: 18 }}>
              专注时间不含求助；达成率按有计划时长的已结束轮次计算。错题分布仅供参考。
            </Label>
          </Column>
          <Column>
            <Panel style={{ gap: 12 }}>
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "baseline",
                }}
              >
                <Label size={16} bold>
                  每天的任务记录
                </Label>
                <Label size={12} muted>{`${selected.month}月${selected.day}日`}</Label>
              </View>
              <View style={{ flexDirection: "row", gap: 8 }}>
                {dates.map((date) => {
                  const parts = dayParts(date);
                  const active = date === selectedDate;
                  return (
                    <Pressable
                      key={date}
                      accessibilityRole="button"
                      accessibilityLabel={`${parts.month}月${parts.day}日 · 周${parts.weekday}`}
                      accessibilityState={{ selected: active }}
                      // web 的 aria-selected 要靠显式属性桥出，光给 accessibilityState 不生效。
                      aria-selected={active}
                      onPress={() => overview.selectDate(date)}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        paddingVertical: 8,
                        borderRadius: 12,
                        alignItems: "center",
                        gap: 2,
                        backgroundColor: active ? colors.ink : colors.background,
                      }}
                    >
                      <Label size={10} muted={!active} color={active ? colors.card : undefined}>
                        {`周${parts.weekday}`}
                      </Label>
                      <Label size={15} bold color={active ? colors.card : colors.ink}>
                        {parts.day}
                      </Label>
                    </Pressable>
                  );
                })}
              </View>
              {reportPhase === "loading" ? (
                <Label muted>正在读这一天的记录…</Label>
              ) : reportPhase === "failed" ? (
                <View style={{ gap: 8 }}>
                  <Label bold>这一天的记录没读出来</Label>
                  <View style={{ alignSelf: "flex-start" }}>
                    <Button secondary title="重试" onPress={overview.retry} />
                  </View>
                </View>
              ) : (
                <View style={{ gap: 12 }}>
                  <DayProgress items={report?.items ?? []} />
                  <DailyTimeline items={report?.items ?? []} isToday={selectedDate === todayDate} />
                  <DailyTaskRows items={report?.items ?? []} isToday={selectedDate === todayDate} />
                </View>
              )}
            </Panel>
          </Column>
        </Columns>
      )}
    </Screen>
  );
}
