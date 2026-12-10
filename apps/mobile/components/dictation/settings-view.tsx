/**
 * 听写「设置」态（S24 步 8）：模式卡片两列、播报方式与顺序分段，底部动作条。
 * 三个设置项都是本次听写的即时参数，不写库，只影响开始的队列与播报。
 */
import { Pressable, View } from "react-native";
import { Button } from "../ui/Button";
import { Label } from "../ui/Label";
import { Panel } from "../ui/Panel";
import { useFormFactor } from "../../theme/FormFactorProvider";
import { colors } from "../../theme/tokens";
import type { BroadcastMode } from "../../lib/dictation";
import { SegmentedRow } from "./visuals";

const MODE_OPTIONS = [
  { value: "paper" as const, title: "纸笔听写（推荐）", hint: "在纸上写，写完拍照批改" },
  { value: "typing" as const, title: "打字自测", hint: "App 里输入，立刻判分" },
];

const BROADCAST_OPTIONS: readonly { label: string; value: BroadcastMode }[] = [
  { label: "英文+中文", value: "both" },
  { label: "仅中文", value: "chinese" },
  { label: "仅英文", value: "english" },
];

const ORDER_OPTIONS = [
  { label: "按词表顺序", value: "sequence" as const },
  { label: "随机", value: "random" as const },
];

export function DictationSettingsView({
  mode,
  broadcast,
  order,
  chinese = false,
  error,
  onChangeMode,
  onChangeBroadcast,
  onChangeOrder,
  onStart,
  onBack,
}: {
  mode: "paper" | "typing";
  broadcast: BroadcastMode;
  order: "sequence" | "random";
  chinese?: boolean;
  error: string | null;
  onChangeMode: (next: "paper" | "typing") => void;
  onChangeBroadcast: (next: BroadcastMode) => void;
  onChangeOrder: (next: "sequence" | "random") => void;
  onStart: () => void;
  onBack: () => void;
}) {
  const formFactor = useFormFactor();

  return (
    <Panel style={{ flex: 1, gap: 20 }}>
      <Label size={24} bold>
        怎么听写
      </Label>
      <View style={{ flexDirection: formFactor === "expanded" ? "row" : "column", gap: 12 }}>
        {MODE_OPTIONS.map((option) => {
          const selected = option.value === mode;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="button"
              accessibilityLabel={option.title}
              accessibilityState={{ selected }}
              onPress={() => onChangeMode(option.value)}
              style={({ pressed }) => ({
                flex: 1,
                gap: 4,
                padding: 16,
                borderRadius: 14,
                borderWidth: 2,
                borderColor: selected ? colors.ink : colors.border,
                backgroundColor: selected ? colors.card : "transparent",
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Label size={16} bold color={selected ? colors.ink : colors.secondaryText}>
                {option.title}
              </Label>
              <Label size={12} muted>
                {option.hint}
              </Label>
            </Pressable>
          );
        })}
      </View>

      {chinese ? (
        <Label size={12} muted>
          中文听写：每个词念两遍，第二遍放慢
        </Label>
      ) : (
        <SegmentedRow
          label="播报方式"
          options={BROADCAST_OPTIONS}
          value={broadcast}
          onChange={onChangeBroadcast}
        />
      )}
      <SegmentedRow label="顺序" options={ORDER_OPTIONS} value={order} onChange={onChangeOrder} />

      {error ? (
        <Label size={12} color={colors.error}>
          {error}
        </Label>
      ) : null}

      <View style={{ marginTop: "auto", flexDirection: "row", gap: 12 }}>
        <Button title="开始听写" onPress={onStart} />
        <Button secondary title="上一步" onPress={onBack} />
      </View>
    </Panel>
  );
}
