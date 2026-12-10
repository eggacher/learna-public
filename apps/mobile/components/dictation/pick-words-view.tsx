/**
 * 听写「选词」态（S24 步 8）：宽屏左词表右摘要，窄屏上下堆叠。
 * 词表来自资料库快照，已冻结在任务里，本组件只负责勾选交互。
 */
import { Pressable, ScrollView, View } from "react-native";
import type { DictationWordSnapshot } from "@learna/contracts";
import { Button } from "../ui/Button";
import { Label } from "../ui/Label";
import { Panel } from "../ui/Panel";
import { Row } from "../ui/Row";
import { useFormFactor } from "../../theme/FormFactorProvider";
import { colors } from "../../theme/tokens";
import { isSentenceEntry } from "../../lib/dictation";
import { CheckDot } from "./visuals";

export function PickWordsView({
  materialTitle,
  sectionLabel,
  words,
  selected,
  shuffle = false,
  error,
  onToggle,
  onToggleAll,
  onToggleShuffle,
  onNext,
}: {
  materialTitle: string;
  sectionLabel: string;
  words: DictationWordSnapshot[];
  selected: boolean[];
  shuffle?: boolean;
  error: string | null;
  onToggle: (index: number) => void;
  onToggleAll: () => void;
  onToggleShuffle?: () => void;
  onNext: () => void;
}) {
  const formFactor = useFormFactor();
  const stacked = formFactor !== "expanded";
  const chosenCount = words.filter((_, index) => selected[index]).length;
  const allChosen = words.length > 0 && chosenCount === words.length;

  return (
    <View style={{ flex: 1, flexDirection: formFactor === "expanded" ? "row" : "column", gap: 16 }}>
      <Panel style={{ flex: 1, minWidth: 0, gap: 10 }}>
        <Row style={{ justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Label size={15} bold numberOfLines={2}>
              {`《${materialTitle}》· ${sectionLabel}`}
            </Label>
          </View>
          {/* 原型是描边小按钮，不是文字链：勾选区旁边一个明确的动作按钮 */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={allChosen ? "全不选" : "全选"}
            onPress={onToggleAll}
            style={({ pressed }) => ({
              minHeight: 36,
              paddingHorizontal: 14,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.card,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Label size={13} bold>
              {allChosen ? "全不选" : "全选"}
            </Label>
          </Pressable>
        </Row>
        <ScrollView contentContainerStyle={{ paddingBottom: 8 }} style={{ flex: 1 }}>
          {/* 宽屏词表排两列、释义靠右对齐（原型形态）；窄屏单列，释义跟在词下面 */}
          <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
            {words.map((entry, index) => {
              const checked = selected[index] ?? false;
              return (
                <Pressable
                  key={entry.entryId}
                  accessibilityRole="button"
                  accessibilityLabel={`${checked ? "取消选择" : "选择"} ${entry.word}`}
                  accessibilityState={{ selected: checked }}
                  onPress={() => onToggle(index)}
                  style={({ pressed }) => ({
                    width: stacked ? "100%" : "50%",
                    flexDirection: "row",
                    gap: 12,
                    alignItems: stacked ? "flex-start" : "center",
                    paddingVertical: 11,
                    paddingRight: stacked ? 0 : 16,
                    borderBottomWidth: 1,
                    borderBottomColor: colors.border,
                    opacity: pressed ? 0.6 : 1,
                  })}
                >
                  <CheckDot checked={checked} />
                  <View
                    style={{
                      flex: 1,
                      flexDirection: stacked ? "column" : "row",
                      alignItems: stacked ? "flex-start" : "baseline",
                      justifyContent: "space-between",
                      gap: stacked ? 2 : 12,
                    }}
                  >
                    <Label size={isSentenceEntry(entry) ? 15 : 17} bold style={{ flexShrink: 1 }}>
                      {entry.word}
                    </Label>
                    <Label size={12} muted style={{ flexShrink: 1 }}>
                      {entry.meaning}
                    </Label>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      </Panel>

      <Panel
        style={{
          width: formFactor === "expanded" ? 320 : undefined,
          gap: 12,
          justifyContent: "space-between",
        }}
      >
        <View style={{ gap: 4 }}>
          <Label size={12} muted>
            已选
          </Label>
          <Label size={30} bold>
            {`${chosenCount} / ${words.length} 个`}
          </Label>
        </View>
        <Label size={12} muted style={{ lineHeight: 20 }}>
          词表来自资料库，已冻结在这个听写任务里。
        </Label>
        {onToggleShuffle ? (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: shuffle }}
            accessibilityLabel="打乱顺序"
            onPress={onToggleShuffle}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingVertical: 6,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <CheckDot checked={shuffle} />
            <Label size={13} bold={shuffle} muted={!shuffle}>
              打乱顺序（只打乱本次勾选）
            </Label>
          </Pressable>
        ) : null}
        {error ? (
          <Label size={12} color={colors.error}>
            {error}
          </Label>
        ) : null}
        <Button title="下一步 · 设置" disabled={chosenCount === 0} onPress={onNext} />
      </Panel>
    </View>
  );
}
