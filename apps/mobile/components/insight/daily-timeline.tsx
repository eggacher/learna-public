/**
 * 学情 · 当日任务时间线（S33）：每项任务一行，横轴是当天时间。
 *
 * 已完成的画实心条，进行中（还没结束）的画到「现在」，没开始的列在下面不画条。
 * 区间按已记录的最早开始到最晚结束对齐到 30 分钟：孩子的一天常常只有两三段，
 * 硬画 24 小时会让条纹挤成一厘米，看不出先后。
 */
import { View } from "react-native";
import type { DailyTaskReportItem } from "@learna/contracts";
import { Label } from "../ui/Label";
import { useTheme } from "../../theme/ThemeProvider";
import { colors as tokenColors } from "../../theme/tokens";
import { shanghaiClock, shanghaiMinuteNow, shanghaiMinuteOf } from "./daily-time";

const QUANTUM_MINUTES = 30;
/** 时间线只在这儿画到「现在」：所选日期不是今天时，进行中的条按已记录的结束时刻收口。 */
const MAX_LANES = 8;

interface Lane {
  task: DailyTaskReportItem;
  start: number;
  end: number;
  live: boolean;
}

export function DailyTimeline({ items, isToday }: { items: DailyTaskReportItem[]; isToday: boolean }) {
  const { colors } = useTheme();
  const lanes: Lane[] = items
    .filter((item) => item.startedAt !== null)
    .map((item) => {
      const start = shanghaiMinuteOf(item.startedAt!);
      const end = item.endedAt ? shanghaiMinuteOf(item.endedAt) : isToday ? Math.max(start, shanghaiMinuteNow()) : start;
      return { task: item, start, end: Math.max(end, start), live: item.endedAt === null && isToday };
    })
    .slice(0, MAX_LANES);

  if (lanes.length === 0) {
    return null;
  }

  const earliest = Math.min(...lanes.map((lane) => lane.start));
  const latest = Math.max(...lanes.map((lane) => lane.end));
  const left = Math.floor(earliest / QUANTUM_MINUTES) * QUANTUM_MINUTES;
  const right = Math.max(left + QUANTUM_MINUTES, Math.ceil(latest / QUANTUM_MINUTES) * QUANTUM_MINUTES);
  const span = right - left;

  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Label size={10} muted>
          当日时间线
        </Label>
        <Label size={10} muted>
          {`${clockOf(left)} – ${clockOf(right)}`}
        </Label>
      </View>
      {lanes.map((lane) => {
        const offset = ((lane.start - left) / span) * 100;
        const width = Math.max(1.5, ((lane.end - lane.start) / span) * 100);
        return (
          <View key={lane.task.taskId} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Label size={11} muted style={{ width: "34%" }} numberOfLines={1}>
              {lane.task.title}
            </Label>
            <View style={{ flex: 1, height: 8, borderRadius: 8, backgroundColor: colors.surfaceContainerLow }}>
              <View
                style={{
                  position: "absolute",
                  left: `${offset}%`,
                  width: `${width}%`,
                  height: 8,
                  borderRadius: 8,
                  // 兼容色板没有 success：直接用原型语义 token，免得拿到 undefined 画不出条
                  backgroundColor: lane.live ? colors.primary : tokenColors.success,
                }}
              />
            </View>
          </View>
        );
      })}
    </View>
  );
}

function clockOf(minutes: number): string {
  const normalized = Math.min(minutes, 24 * 60 - 1);
  return `${String(Math.floor(normalized / 60)).padStart(2, "0")}:${String(normalized % 60).padStart(2, "0")}`;
}

export { shanghaiClock };
