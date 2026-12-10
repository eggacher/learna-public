/**
 * 错题本列表（S5 D）+ 今日复习入口（S6 D）。
 *
 * 数据全部来自 mistake / review 服务：学科筛选与游标分页都由服务端完成（游标不能本地切片，
 * 否则筛选后会出现重复/漏项）。加载、空态、失败重试分别可见，失败绝不显示成「没有错题」。
 *
 * 今日复习块以 review 服务的计划为准：数量、上限、完成情况都不在本地推算，
 * 「今天 0 道」与「没读到」必须长得不一样——后者不能说成「今天没有要复习的」。
 */
import { View } from "react-native";
import { useRouter } from "expo-router";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Chip } from "../../components/ui/Chip";
import { Enter } from "../../components/ui/Enter";
import { Label } from "../../components/ui/Label";
import { Row } from "../../components/ui/Row";
import { SegmentedControl } from "../ui/SegmentedControl";
import { useTheme } from "../../theme/ThemeProvider";
import { PageHeader } from "../layout/PageHeader";
import { FILTERS } from "../../components/mistakes/mistakes-constants";
import { MistakeRow } from "../../components/mistakes/mistake-row";
import { TodayReviewBlock } from "../../components/mistakes/today-review-block";
import type { useMistakesController } from "../../components/mistakes/use-mistakes-controller";

export function MistakesMasterList({ onOpenMistake, selectedId, controller }: {
  onOpenMistake: (mistakeId: string) => void;
  selectedId?: string;
  controller: ReturnType<typeof useMistakesController>;
}) {
  const router = useRouter();
  const { colors } = useTheme();
  const { child, profilesPhase, refreshProfiles, list, noChild, activeKey } = controller;

  return (
    <View style={{ gap: 20 }}>
      <PageHeader
        title="错题本"
        subtitle="错题，是进步的线索 · 留下没想通的，下次多会一点"
        actions={
          <View accessibilityLabel="收录入口">
            <Button compact title="拍题收录" icon="camera-outline" onPress={() => router.push("/mistake/capture")} />
          </View>
        }
      />

      <Card style={{ gap: 14 }}>
        {/* 档案读失败时不渲染复习块：它只会说「先建孩子档案」，而真正原因是没读到。 */}
        {profilesPhase !== "failed" && (
          <TodayReviewBlock childId={child.id} onStart={(scheduleId) => router.push(`/review/${scheduleId}`)} />
        )}

        <SegmentedControl
          options={FILTERS.map((filter) => ({ value: filter.key, label: filter.label }))}
          value={activeKey}
          onChange={(key) => {
            const selectedFilter = FILTERS.find((filter) => filter.key === key);
            if (selectedFilter) {
              list.changeSubject(selectedFilter.subject);
            }
          }}
        />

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

        {noChild && (
          <Card>
            <Label bold size={15}>
              还没有孩子档案
            </Label>
            <Label size={12} muted>
              做错过、需要提示或想巩固的题，按孩子分开保存。先到「我的」里建一个档案，再来收录错题。
            </Label>
          </Card>
        )}

        <Row style={{ justifyContent: "space-between" }}>
          <Label size={14} bold>
            我的错题
          </Label>
          <Label size={10} muted>
            {noChild
              ? ""
              : list.phase === "ready"
              ? `已加载 ${list.items.length} 道`
              : list.phase === "loading"
                ? "读取中…"
                : ""}
          </Label>
        </Row>

        {list.phase === "loading" && (
          <Card>
            <Label bold size={13}>
              正在读取错题本…
            </Label>
            <Label size={12} muted>
              第一次打开会慢一点。
            </Label>
          </Card>
        )}

        {list.phase === "failed" && (
          <Card>
            <Chip amber>没读到</Chip>
            <Label bold size={15}>
              {list.error || "错题本暂时读不出来"}
            </Label>
            <Label size={12} muted>
              已收录的错题不会丢，重试就能看到。
            </Label>
            <Button title="重试" onPress={() => void list.refresh()} />
          </Card>
        )}

        {list.phase === "ready" && (
          <View>
            {list.items.map((item, index) => (
              <Enter delay={Math.min(index, 6) * 60} key={item.mistakeId}>
                <MistakeRow
                  item={item}
                  index={index}
                  selected={item.mistakeId === selectedId}
                  onPress={() => onOpenMistake(item.mistakeId)}
                />
              </Enter>
            ))}
            {!list.items.length && (
              <View
                style={{
                  paddingVertical: 20,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.outlineVariant,
                  gap: 5,
                }}
              >
                <Label bold size={13}>
                  {list.subject ? "这个学科还没有错题。" : "错题本还是空的。"}
                </Label>
                <Label size={12} muted>
                  {list.subject
                    ? "换一个学科看看，已收录的错题不会丢失。"
                    : "检查作业后由你选择是否收录，或直接拍一道题收进来。"}
                </Label>
              </View>
            )}
            {!!list.error && (
              <Label size={11} muted>
                {list.error}
              </Label>
            )}
            {list.nextCursor && (
              <Button
                secondary
                title={list.loadingMore ? "读取中…" : "看更早的错题"}
                disabled={list.loadingMore}
                onPress={() => void list.loadMore()}
              />
            )}
          </View>
        )}
      </Card>
    </View>
  );
}
