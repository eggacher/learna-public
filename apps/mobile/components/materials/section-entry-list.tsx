/**
 * 单元条目列表（S24 A③）：按类型分组的文档流，点「编辑」进入编辑器。
 * 窄屏由调用方把编辑器就地插到条目下面（renderInlineEditor），宽屏留空、编辑器在右栏。
 */
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { Label } from "../ui/Label";
import { useTheme } from "../../theme/ThemeProvider";
import { KIND_LABELS, type EntryKind } from "../../lib/material-entry-view";
import type { EditableEntryView } from "./entry-editor";

export interface EntryGroup {
  kind: EntryKind;
  entries: EditableEntryView[];
}

export function SectionEntryList({
  groups,
  collapsedKinds,
  editingEntryId,
  locked,
  onToggleGroup,
  onStartEdit,
  renderInlineEditor,
}: {
  groups: EntryGroup[];
  collapsedKinds: Set<EntryKind>;
  editingEntryId: string | null;
  locked: boolean;
  onToggleGroup: (kind: EntryKind) => void;
  onStartEdit: (entryId: string) => void;
  renderInlineEditor?: (entry: EditableEntryView) => ReactNode;
}) {
  const { colors } = useTheme();

  return (
    <View style={{ gap: 4 }}>
      {groups.map((group) => {
        const collapsed = collapsedKinds.has(group.kind);
        return (
          <View key={group.kind} style={{ gap: 4 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${collapsed ? "展开" : "收起"}${KIND_LABELS[group.kind]}分组`}
              onPress={() => onToggleGroup(group.kind)}
              hitSlop={6}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingVertical: 12,
                opacity: pressed ? 0.7 : 1,
                borderBottomWidth: 1,
                borderBottomColor: colors.outlineVariant,
              })}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Label size={13} bold>
                  {KIND_LABELS[group.kind]}
                </Label>
                <Label size={12} muted>
                  {`${group.entries.length} 条`}
                </Label>
              </View>
              <Label size={13} muted>
                {collapsed ? "▸" : "▾"}
              </Label>
            </Pressable>

            {collapsed
              ? null
              : group.entries.map((entry) => {
                  const inlineEditor =
                    renderInlineEditor && editingEntryId === entry.id
                      ? renderInlineEditor(entry)
                      : null;
                  if (inlineEditor) {
                    return <View key={entry.id} style={{ marginTop: 18 }}>{inlineEditor}</View>;
                  }
                  return (
                    <View
                      key={entry.id}
                      style={{
                        gap: 8,
                        paddingTop: 18,
                        paddingBottom: 22,
                        borderBottomWidth: 1,
                        borderBottomColor: colors.outlineVariant,
                        backgroundColor:
                          editingEntryId === entry.id ? colors.surfaceContainerLowest : "transparent",
                      }}
                    >
                      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
                        <View style={{ flex: 1, paddingRight: 14 }}>
                          <Label size={17} bold style={{ lineHeight: 26 }}>
                            {entry.main}
                          </Label>
                        </View>
                        {!locked && (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`编辑条目 ${entry.main}`}
                            onPress={() => onStartEdit(entry.id)}
                            hitSlop={8}
                          >
                            <Label size={12} color={colors.primary}>
                              编辑
                            </Label>
                          </Pressable>
                        )}
                      </View>
                      <Label size={15} muted style={{ lineHeight: 27 }}>
                        {entry.detail}
                      </Label>
                    </View>
                  );
                })}
          </View>
        );
      })}
    </View>
  );
}
