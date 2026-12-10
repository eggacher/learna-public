/**
 * 单元条目编辑器（S24 A③）：宽屏挂在单元详情右侧，窄屏就地展开在条目下面。
 * 改动由外部控制器持有，这里只发事件；「完成」即保存单条。
 */
import { Pressable, View } from "react-native";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Field } from "../ui/Field";
import { Label } from "../ui/Label";
import { useTheme } from "../../theme/ThemeProvider";
import { KIND_LABELS, type EntryKind } from "../../lib/material-entry-view";

export interface EditableEntryView {
  id: string;
  kind: EntryKind;
  main: string;
  detail: string;
}

export function EntryEditor({
  entry,
  onChange,
  onCycleKind,
  onDelete,
  onDone,
}: {
  entry: EditableEntryView;
  onChange: (patch: Partial<EditableEntryView>) => void;
  onCycleKind: () => void;
  onDelete: () => void;
  onDone: () => void;
}) {
  const { colors } = useTheme();

  return (
    <Card style={{ gap: 12, padding: 22 }}>
      <Field
        accessibilityLabel={`${KIND_LABELS[entry.kind]}条目标题`}
        value={entry.main}
        onChangeText={(main) => onChange({ main })}
        multiline
        style={{ fontSize: 16, fontWeight: "600", minHeight: 48 }}
      />
      <Field
        accessibilityLabel={`${KIND_LABELS[entry.kind]}条目内容`}
        value={entry.detail}
        onChangeText={(detail) => onChange({ detail })}
        multiline={entry.kind === "PASSAGE" || entry.kind === "POINT"}
        // 篇章/知识点内容长，输入区拉高并顶端对齐，短条目保持单行紧凑
        style={
          entry.kind === "PASSAGE"
            ? { minHeight: 160, textAlignVertical: "top", lineHeight: 26, fontSize: 15 }
            : entry.kind === "POINT"
              ? { minHeight: 100, textAlignVertical: "top", lineHeight: 25, fontSize: 15 }
              : { fontSize: 15 }
        }
      />
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <Pressable
          accessibilityLabel={`当前类型 ${KIND_LABELS[entry.kind]}，点击切换`}
          onPress={onCycleKind}
          style={({ pressed }) => ({
            opacity: pressed ? 0.6 : 1,
            paddingHorizontal: 10,
            paddingVertical: 4,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: colors.outlineVariant,
          })}
        >
          <Label size={12} bold>
            {`${KIND_LABELS[entry.kind]} ⇄`}
          </Label>
        </Pressable>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
          <Pressable accessibilityLabel="删除该条目" onPress={onDelete} hitSlop={8}>
            <Label size={12} color={colors.error}>
              删除
            </Label>
          </Pressable>
          <Button compact title="完成" onPress={onDone} />
        </View>
      </View>
    </Card>
  );
}
