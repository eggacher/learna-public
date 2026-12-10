/** S13 资料确认页（一级）：目录书页风格——大标题 + 单元目录列表；条目纠错拆到二级页 material-section。 */
import { useCallback, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Button } from "../components/ui/Button";
import { DemoNote } from "../components/ui/DemoNote";
import { Field } from "../components/ui/Field";
import { Label } from "../components/ui/Label";
import { Screen } from "../components/ui/Screen";
import { MasterDetail } from "../components/layout/MasterDetail";
import { MaterialsListPanel } from "../components/materials/materials-list-panel";
import { useMaterialsList } from "../lib/use-materials-list";
import { useTheme } from "../theme/ThemeProvider";
import { useStudy } from "../store/StudyProvider";
import { confirmMaterial, fetchMaterialDetail, updateMaterial } from "../lib/materials-api";
import { describeApiError } from "../lib/api";
import { KIND_LABELS } from "../lib/material-entry-view";
import type { MaterialEntryKind, MaterialSubject } from "@learna/contracts";

/** 一级页只展示板块概览：label + 各类型条数（隐藏零项），点击进二级页纠错。 */
interface SectionOverview {
  id: string;
  label: string;
  kindCounts: { kind: MaterialEntryKind; count: number }[];
  total: number;
}

const SUBJECT_LABELS: Record<MaterialSubject, string> = {
  CHINESE: "语文",
  MATH: "数学",
  ENGLISH: "英语",
  UNKNOWN: "综合",
};

/** 目录序号（01/02…）：大号浅色，是「书页目录」结构的视觉锚点。 */
function catalogIndexOf(index: number): string {
  return String(index + 1).padStart(2, "0");
}

export default function MaterialConfirmPage() {
  const { colors } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ materialId?: string }>();
  const materialId = params.materialId ?? "";
  const { child } = useStudy();
  // 宽屏主从：左侧资料列表原地换选，窄屏只看详情（列表在资料库首页）。
  const materialList = useMaterialsList(child.id);

  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState<MaterialSubject>("UNKNOWN");
  const [sections, setSections] = useState<SectionOverview[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const load = useCallback(async () => {
    if (!materialId) return;
    try {
      const detail = await fetchMaterialDetail(child.id, materialId);
      setTitle(detail.title);
      setSubject(detail.subject);
      setConfirmed(detail.status === "CONFIRMED");
      const kindOrder: MaterialEntryKind[] = ["WORD", "PHRASE", "SENTENCE", "POINT", "PASSAGE"];
      const overviews = detail.sections
        .slice()
        .sort((a, b) => a.order - b.order)
        .map((section) => {
          const counts = new Map<MaterialEntryKind, number>();
          for (const entry of section.entries) {
            counts.set(entry.kind, (counts.get(entry.kind) ?? 0) + 1);
          }
          return {
            id: section.id,
            label: section.label,
            total: section.entries.length,
            kindCounts: kindOrder
              .map((kind) => ({ kind, count: counts.get(kind) ?? 0 }))
              .filter((item) => item.count > 0),
          };
        });
      setSections(overviews);
      setErrorText(null);
    } catch (error) {
      setErrorText(describeApiError(error));
    } finally {
      setLoading(false);
    }
  }, [child.id, materialId]);

  // 二级页的实时保存会改服务端数据：回到本页必须重取，统计摘要才同步
  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      void load();
    }, [load]),
  );

  /** 标题失焦即存：编辑分散到各页后，「确认入库」不再负责全量保存。 */
  async function saveTitleOnBlur() {
    const trimmed = title.trim();
    if (trimmed === "" || confirmed) return;
    try {
      await updateMaterial(child.id, materialId, { title: trimmed });
    } catch (error) {
      setErrorText(describeApiError(error));
    }
  }

  async function confirmDraft() {
    setSaving(true);
    try {
      await confirmMaterial(child.id, materialId);
      setConfirmed(true);
      setErrorText(null);
    } catch (error) {
      setErrorText(describeApiError(error));
    } finally {
      setSaving(false);
    }
  }

  const totalEntries = sections.reduce((sum, section) => sum + section.total, 0);

  const master = (
    <ScrollView contentContainerStyle={{ padding: 20 }}>
      <MaterialsListPanel
        items={materialList.items}
        selectedId={materialId}
        loading={materialList.loading}
        emptyHint="还没有资料。把练习册、单词表、范文拍下来，或直接传 PDF/Word。"
        onOpen={(nextId) => {
          if (nextId !== materialId) {
            router.setParams({ materialId: nextId });
          }
        }}
      />
    </ScrollView>
  );

  if (loading) {
    return (
      <MasterDetail testID="material-confirm-layout" master={master}>
        <Screen title="确认解析结果" back scroll={false}>
          <ScrollView contentContainerStyle={{ padding: 28 }}>
            <Label muted>加载中…</Label>
          </ScrollView>
        </Screen>
      </MasterDetail>
    );
  }

  return (
    <MasterDetail testID="material-confirm-layout" master={master}>
    <Screen title="确认解析结果" back scroll={false}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 30, paddingTop: 26, paddingBottom: 56, gap: 26 }}>
        {errorText && <DemoNote>{errorText}</DemoNote>}

        <View style={{ gap: 10 }}>
          <Label size={12} muted>
            {confirmed ? "已入库" : "待确认"} · {SUBJECT_LABELS[subject]}
          </Label>
          <Field
            accessibilityLabel="资料标题，解析自动生成，可改"
            value={title}
            onChangeText={setTitle}
            onBlur={() => void saveTitleOnBlur()}
            editable={!confirmed}
            multiline
            style={{
              fontSize: 26,
              fontWeight: "700",
              lineHeight: 38,
              color: colors.onSurface,
              backgroundColor: "transparent",
              borderWidth: 0,
              borderRadius: 0,
              paddingHorizontal: 0,
              paddingVertical: 0,
              minHeight: 38,
            }}
          />
          <Label size={13} muted>
            {sections.length} 个单元 · {totalEntries} 条 ·{" "}
            {confirmed ? "条目已冻结" : "都看过了再确认入库"}
          </Label>
        </View>

        <View style={{ height: 1, backgroundColor: colors.onSurface, opacity: 0.6 }} />

        {sections.map((section, index) => (
          <Pressable
            key={section.id}
            accessibilityRole="button"
            accessibilityLabel={`查看单元 ${section.label}`}
            onPress={() =>
              router.push({
                pathname: "/material-section",
                params: { materialId, sectionId: section.id, readonly: confirmed ? "1" : "0" },
              })
            }
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 22,
              paddingVertical: 16,
              borderBottomWidth: 1,
              borderBottomColor: colors.outlineVariant,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Label size={30} muted style={{ opacity: 0.5 }}>
              {catalogIndexOf(index)}
            </Label>
            <View style={{ flex: 1, gap: 5 }}>
              <Label size={17} bold>
                {section.label}
              </Label>
              <Label size={12} muted>
                {section.kindCounts
                  .map((item) => `${KIND_LABELS[item.kind]} ${item.count}`)
                  .join(" · ")}
              </Label>
            </View>
            <Label size={16} muted>
              ›
            </Label>
          </Pressable>
        ))}

        {sections.length === 0 && (
          <Label muted>
            所有单元的条目都删掉了，这份资料可以直接删除重传。
          </Label>
        )}

        {confirmed ? (
          <Label muted size={13}>
            小书童解惑可检索全部条目（篇章按段落切块），听写取「单元 + 类型」两级过滤后的词表。
          </Label>
        ) : (
          <Button
            title={saving ? "确认中…" : `确认入库（${totalEntries} 条）`}
            disabled={totalEntries === 0 || saving}
            onPress={() => void confirmDraft()}
          />
        )}
      </ScrollView>
    </Screen>
    </MasterDetail>
  );
}
