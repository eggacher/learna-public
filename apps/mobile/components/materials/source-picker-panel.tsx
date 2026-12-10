/**
 * 录入资料来源面板（S24 A②）：原型「拍照 / 从相册选 / 传文件」三张卡片。
 * 宽屏挂在资料库右栏，窄屏是单独一页；上传进度与错误就地显示，不弹底部弹层。
 */
import { Pressable, View } from "react-native";
import { Button } from "../ui/Button";
import { Icon, type IconName } from "../ui/Icon";
import { Label } from "../ui/Label";
import { Panel } from "../ui/Panel";
import { useFormFactor } from "../../theme/FormFactorProvider";
import { colors } from "../../theme/tokens";

const OPTIONS = [
  { key: "camera", title: "拍照", hint: "一次可以拍多页", icon: "camera-outline" },
  { key: "library", title: "从相册选", hint: "选已经拍好的照片", icon: "images-outline" },
  { key: "documents", title: "传文件", hint: "PDF / Word", icon: "document-outline" },
] as const satisfies readonly {
  key: string;
  title: string;
  hint: string;
  icon: IconName;
}[];

export type SourceKind = (typeof OPTIONS)[number]["key"];

export function SourcePickerPanel({
  uploadingText,
  errorText,
  onPick,
  onCancel,
}: {
  uploadingText: string | null;
  errorText: string | null;
  onPick: (kind: SourceKind) => void;
  onCancel: () => void;
}) {
  const formFactor = useFormFactor();
  const expanded = formFactor === "expanded";

  return (
    <Panel style={{ flex: 1, minWidth: 0, gap: 16, padding: 24 }}>
      <Label size={13} muted style={{ lineHeight: 22 }}>
        把练习册、单词表、范文拍下来，或直接传 PDF/Word，小书童解析后就能答疑和听写。
      </Label>

      <View style={{ flexDirection: expanded ? "row" : "column", gap: 14 }}>
        {OPTIONS.map((option) => (
          <Pressable
            key={option.key}
            accessibilityRole="button"
            accessibilityLabel={option.title}
            disabled={uploadingText !== null}
            onPress={() => onPick(option.key)}
            style={({ pressed }) => ({
              flex: expanded ? 1 : undefined,
              flexDirection: expanded ? "column" : "row",
              alignItems: expanded ? "flex-start" : "center",
              gap: expanded ? 8 : 14,
              padding: 18,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.card,
              opacity: pressed || uploadingText !== null ? 0.6 : 1,
            })}
          >
            <Icon name={option.icon} size={26} color={colors.accent} />
            <View style={{ gap: 2 }}>
              <Label size={15} bold>
                {option.title}
              </Label>
              <Label size={12} muted>
                {option.hint}
              </Label>
            </View>
          </Pressable>
        ))}
      </View>

      {uploadingText ? (
        <View
          style={{
            paddingVertical: 10,
            paddingHorizontal: 14,
            borderRadius: 12,
            backgroundColor: colors.warningSoft,
          }}
        >
          <Label size={12} bold color={colors.warning}>
            {uploadingText}
          </Label>
        </View>
      ) : null}

      {errorText ? (
        <Label size={12} color={colors.error}>
          {errorText}
        </Label>
      ) : null}

      <View
        style={{
          paddingVertical: 12,
          paddingHorizontal: 14,
          borderRadius: 12,
          backgroundColor: colors.background,
        }}
      >
        <Label size={12} muted style={{ lineHeight: 20 }}>
          之前已经上传过的同一份文件不会重复解析，可以在资料列表里找到它。
        </Label>
      </View>

      <View style={{ marginTop: "auto", alignSelf: "flex-start" }}>
        <Button secondary title="取消" onPress={onCancel} />
      </View>
    </Panel>
  );
}
