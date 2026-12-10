/**
 * 学情页每日任务回执（S33）：任务名、实际开始 / 结束与状态。
 *
 * 三条口径：
 * ① 只呈现记录，不推断——「待开始」和「进行中」都是记录事实，不表示孩子没努力；
 * ② 修正过的时间要标「已修正」，不冒充系统记录（修正入口暂不出现在页面，见 S33 卡）；
 * ③ 开始 / 完成仍在今日页操作，学情只做家长回看。
 */
import { View } from "react-native";
import type { DailyReportStatus, DailyTaskReportItem } from "@learna/contracts";
import { Label } from "../ui/Label";
import { Row } from "../ui/Row";
import { useTheme } from "../../theme/ThemeProvider";
import { colors as tokenColors } from "../../theme/tokens";
import { shanghaiClock } from "./daily-time";

const SUBJECTS: Record<string, string> = {
  MATH: "数学",
  CHINESE: "语文",
  ENGLISH: "英语",
};

/** 状态文案：今日未开始叫「待开始」，过去的日子仍叫「未完成」（不是孩子的问题，只是没记录）。 */
const STATUSES: Record<DailyReportStatus, string> = {
  PENDING: "待开始",
  IN_PROGRESS: "进行中",
  INCOMPLETE: "未完成",
  DONE: "已完成",
  OVERDUE_DONE: "已完成",
  REMOVED: "已移除",
  CHECKED_IN: "已打卡",
  NOT_CHECKED_IN: "未打卡",
};

const STATUS_TONE: Record<DailyReportStatus, "ok" | "live" | "muted"> = {
  PENDING: "muted",
  IN_PROGRESS: "live",
  INCOMPLETE: "muted",
  DONE: "ok",
  OVERDUE_DONE: "ok",
  REMOVED: "muted",
  CHECKED_IN: "ok",
  NOT_CHECKED_IN: "muted",
};

export function formatFocusMinutes(seconds: number): string {
  return (seconds / 60).toFixed(seconds % 60 === 0 ? 0 : 1);
}

export function DailyTaskRows({ items, isToday }: { items: DailyTaskReportItem[]; isToday: boolean }) {
  const { colors } = useTheme();
  if (items.length === 0) {
    return <Label muted>这一天没有任务记录。</Label>;
  }

  return (
    <View>
      {items.map((task) => {
        const tone = STATUS_TONE[task.status];
        return (
          <View
            key={task.taskId}
            style={{
              paddingVertical: 12,
              gap: 6,
              borderBottomWidth: 1,
              borderBottomColor: colors.outlineVariant,
            }}
          >
            <Row style={{ justifyContent: "space-between", gap: 8 }}>
              <Label size={13} bold style={{ flex: 1 }}>
                {task.title}
              </Label>
              <Label
                size={11}
                bold
                color={tone === "ok" ? tokenColors.success : tone === "live" ? colors.primary : colors.onSurfaceVariant}
              >
                {STATUSES[task.status]}
              </Label>
            </Row>
            <Label size={10} muted>
              {SUBJECTS[task.subject] ?? task.subject} ·{" "}
              {task.sessionCount ? `专注 ${formatFocusMinutes(task.focusSeconds)} 分 · ${task.sessionCount} 轮` : "无专注记录"}
              {task.timeCorrected ? " · 时间已修正" : ""}
            </Label>
            <Label size={11} muted>
              {`实际 ${task.startedAt ? shanghaiClock(task.startedAt) : "—"} – ${task.endedAt ? shanghaiClock(task.endedAt) : "—"}`}
            </Label>

            {task.status === "INCOMPLETE" && (
              <Label size={10} muted>
                {task.sessionCount ? "有专注记录，任务未完成" : "没有专注记录"}
              </Label>
            )}
            {isToday && task.status === "IN_PROGRESS" && (
              <Label size={10} muted>
                这一轮还没结束；做完点「完成」才会收口。
              </Label>
            )}
          </View>
        );
      })}
    </View>
  );
}
