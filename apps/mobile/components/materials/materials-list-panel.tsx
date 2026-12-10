/**
 * 资料库列表（S24 步 8）：资料库首页与「确认解析结果」「单元详情」两页左侧共用。
 * 只负责展示与点击，解析状态轮询、上传与删除由调用方的控制器负责。
 */
import { Pressable, ScrollView, View } from "react-native";
import { Label } from "../ui/Label";
import { Panel } from "../ui/Panel";
import { colors } from "../../theme/tokens";

export type MaterialStatus =
  | "QUEUED"
  | "PROCESSING"
  | "DRAFT"
  | "CONFIRMED"
  | "FAILED";

export interface MaterialSummaryRow {
  id: string;
  title: string;
  subject: string;
  status: MaterialStatus;
  entryCount: number;
  sectionCount: number;
  failureCode?: string;
}

const STATUS_LABELS: Record<MaterialStatus, string> = {
  QUEUED: "排队中",
  PROCESSING: "解析中",
  DRAFT: "待确认",
  CONFIRMED: "已入库",
  FAILED: "解析失败",
};

/** 状态小标签：失败 bad、已入库 ok、待确认 warn，其余用中性底色。 */
function statusTone(status: MaterialStatus): { background: string; color: string } {
  if (status === "FAILED") {
    return { background: colors.errorSoft, color: colors.error };
  }
  if (status === "CONFIRMED") {
    return { background: colors.successSoft, color: colors.success };
  }
  if (status === "DRAFT") {
    return { background: colors.warningSoft, color: colors.warning };
  }
  return { background: "#EEF1F6", color: colors.secondaryText };
}

function metaLine(material: MaterialSummaryRow): string {
  if (material.status === "CONFIRMED" || material.status === "DRAFT") {
    return `${material.sectionCount} 个板块 · ${material.entryCount} 条`;
  }
  if (material.status === "FAILED") {
    return material.failureCode === "OCR_UNAVAILABLE"
      ? "识别服务暂时不可用，稍后重传即可"
      : "这份资料没能解析出来，换个清晰的拍照试试";
  }
  return "解析完成后会出现在这里，去忙别的也没关系。";
}

export function MaterialsListPanel({
  items,
  selectedId,
  loading,
  emptyHint,
  onOpen,
  onRemove,
}: {
  items: MaterialSummaryRow[];
  selectedId?: string;
  loading: boolean;
  emptyHint: string;
  onOpen: (materialId: string) => void;
  onRemove?: (materialId: string) => void;
}) {
  return (
    <Panel style={{ gap: 10 }}>
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "baseline",
        }}
      >
        <Label size={16} bold>
          全部资料
        </Label>
        <Label size={12} muted>
          按录入时间排序
        </Label>
      </View>
      {loading ? <Label muted>加载中…</Label> : null}
      {!loading && items.length === 0 ? <Label muted>{emptyHint}</Label> : null}
      <ScrollView contentContainerStyle={{ gap: 8, paddingVertical: 2 }}>
        {items.map((material) => {
          const tone = statusTone(material.status);
          const current = material.id === selectedId;
          const removable =
            !!onRemove &&
            (material.status === "QUEUED" ||
              material.status === "PROCESSING" ||
              material.status === "FAILED");
          return (
            <Pressable
              key={material.id}
              accessibilityRole="button"
              accessibilityLabel={material.title}
              accessibilityState={{ selected: current }}
              onPress={() => onOpen(material.id)}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                padding: 10,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: current ? colors.ink : "transparent",
                backgroundColor: current ? colors.background : "transparent",
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <View
                style={{
                  width: 34,
                  height: 42,
                  borderRadius: 8,
                  backgroundColor: colors.accentSoft,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Label size={12} bold color={colors.accent}>
                  料
                </Label>
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <Label size={15} bold numberOfLines={2}>
                  {material.title}
                </Label>
                <Label size={11} muted numberOfLines={2}>
                  {`${material.subject} · ${metaLine(material)}`}
                </Label>
              </View>
              <View
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 3,
                  borderRadius: 999,
                  backgroundColor: tone.background,
                }}
              >
                <Label size={11} bold color={tone.color}>
                  {STATUS_LABELS[material.status]}
                </Label>
              </View>
              {removable ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    material.status === "FAILED" ? "删除这份资料" : "取消解析"
                  }
                  hitSlop={8}
                  onPress={() => onRemove?.(material.id)}
                >
                  <Label size={11} color={colors.error}>
                    {material.status === "FAILED" ? "删除" : "取消"}
                  </Label>
                </Pressable>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
      <Label size={11} muted style={{ lineHeight: 18 }}>
        解析完成后会出现在这里，去忙别的也没关系。
      </Label>
    </Panel>
  );
}
