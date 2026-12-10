/** S13 板块详情页（二级）：条目按类型分组的文档流；宽屏右栏编辑、窄屏就地展开，改动实时保存。 */
import { useCallback, useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { DemoNote } from "../components/ui/DemoNote";
import { Field } from "../components/ui/Field";
import { Label } from "../components/ui/Label";
import { Screen } from "../components/ui/Screen";
import { MasterDetail } from "../components/layout/MasterDetail";
import { MaterialsListPanel } from "../components/materials/materials-list-panel";
import { EntryEditor, type EditableEntryView } from "../components/materials/entry-editor";
import { SectionEntryList, type EntryGroup } from "../components/materials/section-entry-list";
import { useMaterialsList } from "../lib/use-materials-list";
import { useTheme } from "../theme/ThemeProvider";
import { useFormFactor } from "../theme/FormFactorProvider";
import { useStudy } from "../store/StudyProvider";
import { fetchMaterialDetail, updateMaterial } from "../lib/materials-api";
import { describeApiError } from "../lib/api";
import {
  KIND_ORDER,
  entryToView,
  viewToPayload,
  type EntryKind,
} from "../lib/material-entry-view";

/** 循环切换条目类型：点类型标签纠正抽取归类。换类型后 main/detail 原样保留，孩子再手动微调。 */
function nextKindOf(kind: EntryKind): EntryKind {
  const index = KIND_ORDER.indexOf(kind);
  return KIND_ORDER[(index + 1) % KIND_ORDER.length]!;
}

export default function MaterialSectionPage() {
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ materialId?: string; sectionId?: string; readonly?: string }>();
  const materialId = params.materialId ?? "";
  const sectionId = params.sectionId ?? "";
  const locked = params.readonly === "1";
  const { child } = useStudy();
  const router = useRouter();
  const expanded = useFormFactor() === "expanded";
  // 宽屏主从：左侧资料列表，换选另一份资料的当前单元入口；窄屏只看详情。
  const materialList = useMaterialsList(child.id);

  const [sectionLabel, setSectionLabel] = useState("");
  const [materialTitle, setMaterialTitle] = useState("");
  const [entries, setEntries] = useState<EditableEntryView[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [collapsedKinds, setCollapsedKinds] = useState<Set<EntryKind>>(new Set());

  const load = useCallback(async () => {
    if (!materialId || !sectionId) return;
    try {
      const detail = await fetchMaterialDetail(child.id, materialId);
      const section = detail.sections.find((item) => item.id === sectionId);
      if (!section) {
        setErrorText("单元不存在，可能已被删除。");
        setEntries([]);
        return;
      }
      setMaterialTitle(detail.title);
      setSectionLabel(section.label);
      setEntries(
        section.entries
          .slice()
          .sort((a, b) => a.order - b.order)
          .map((entry) => ({
            id: entry.id,
            kind: entry.kind,
            ...entryToView(entry.kind, entry.payload as never),
          })),
      );
      setErrorText(null);
    } catch (error) {
      setErrorText(describeApiError(error));
    } finally {
      setLoading(false);
    }
  }, [child.id, materialId, sectionId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  /** 类型分组视图：固定顺序、只留非空组；折叠状态单独记，翻面即切。 */
  const groups: EntryGroup[] = useMemo(() => {
    return KIND_ORDER.map((kind) => ({
      kind,
      entries: entries.filter((entry) => entry.kind === kind),
    })).filter((group) => group.entries.length > 0);
  }, [entries]);

  function toggleGroup(kind: EntryKind) {
    setCollapsedKinds((current) => {
      const next = new Set(current);
      if (next.has(kind)) {
        next.delete(kind);
      } else {
        next.add(kind);
      }
      return next;
    });
  }

  function updateEntry(entryId: string, patch: Partial<EditableEntryView>) {
    setEntries((current) =>
      current.map((entry) => (entry.id === entryId ? { ...entry, ...patch } : entry)),
    );
  }

  /** 板块名失焦即存：一级页回到前台会重取，两侧始终同步。 */
  async function saveSectionLabelOnBlur() {
    const trimmed = sectionLabel.trim();
    if (trimmed === "" || locked) return;
    try {
      await updateMaterial(child.id, materialId, {
        sectionLabels: { [sectionId]: trimmed },
      });
    } catch (error) {
      setErrorText(describeApiError(error));
    }
  }

  /** 编辑完成即存单条：分散保存后无需整页「保存」按钮，中途退出也不丢改动。 */
  async function saveEntry(entry: EditableEntryView) {
    setEditingEntryId(null);
    try {
      await updateMaterial(child.id, materialId, {
        entryUpdates: [
          { id: entry.id, kind: entry.kind, payload: viewToPayload(entry.kind, entry.main, entry.detail) },
        ],
      });
      setErrorText(null);
    } catch (error) {
      setErrorText(describeApiError(error));
    }
  }

  async function deleteEntry(entryId: string) {
    setEditingEntryId(null);
    setEntries((current) => current.filter((entry) => entry.id !== entryId));
    try {
      await updateMaterial(child.id, materialId, { entryDeletes: [entryId] });
    } catch (error) {
      setErrorText(describeApiError(error));
      void load();
    }
  }

  const master = (
    <ScrollView contentContainerStyle={{ padding: 20 }}>
      <MaterialsListPanel
        items={materialList.items}
        selectedId={materialId}
        loading={materialList.loading}
        emptyHint="还没有资料。把练习册、单词表、范文拍下来，或直接传 PDF/Word。"
        onOpen={(nextId) => {
          if (nextId !== materialId) {
            router.setParams({ materialId: nextId, sectionId: "" });
          }
        }}
      />
    </ScrollView>
  );

  const editingEntry = entries.find((entry) => entry.id === editingEntryId) ?? null;

  const header = (
    <View style={{ gap: 8 }}>
      <Label size={12} muted>
        {materialTitle}
      </Label>
      <Field
        accessibilityLabel="单元名称，来自资料原文标题"
        value={sectionLabel}
        onChangeText={setSectionLabel}
        onBlur={() => void saveSectionLabelOnBlur()}
        editable={!locked}
        multiline
        style={{
          fontSize: 24,
          fontWeight: "700",
          lineHeight: 34,
          color: colors.onSurface,
          backgroundColor: "transparent",
          borderWidth: 0,
          borderRadius: 0,
          paddingHorizontal: 0,
          paddingVertical: 0,
          minHeight: 34,
        }}
      />
      {!locked ? (
        <Label size={12} muted>
          点条目「编辑」可改内容、切类型或删除；改动即时保存。
        </Label>
      ) : null}
    </View>
  );

  const renderEditor = (entry: EditableEntryView) => (
    <EntryEditor
      entry={entry}
      onChange={(patch) => updateEntry(entry.id, patch)}
      onCycleKind={() => updateEntry(entry.id, { kind: nextKindOf(entry.kind) })}
      onDelete={() => void deleteEntry(entry.id)}
      onDone={() => void saveEntry(entry)}
    />
  );

  const entryList = (
    <SectionEntryList
      groups={groups}
      collapsedKinds={collapsedKinds}
      editingEntryId={editingEntryId}
      locked={locked}
      onToggleGroup={toggleGroup}
      onStartEdit={setEditingEntryId}
      // 窄屏编辑器就地展开；宽屏在右栏，列表这里留空
      renderInlineEditor={expanded ? undefined : renderEditor}
    />
  );

  if (loading) {
    return (
      <MasterDetail testID="material-section-layout" master={master}>
        <Screen title="单元详情" back scroll={false}>
          <ScrollView contentContainerStyle={{ padding: 28 }}>
            <Label muted>加载中…</Label>
          </ScrollView>
        </Screen>
      </MasterDetail>
    );
  }

  const documentFlow = (
    <>
      {errorText && <DemoNote>{errorText}</DemoNote>}
      {header}
      {entryList}
      {entries.length === 0 && <Label muted>这个单元的条目都删掉了。</Label>}
    </>
  );

  return (
    <MasterDetail masterWidth={340} testID="material-section-layout" master={master}>
      <Screen title="单元详情" back scroll={false}>
        {expanded && editingEntry ? (
          <View
            style={{
              flex: 1,
              minHeight: 0,
              flexDirection: "row",
              gap: 20,
              paddingHorizontal: 24,
              paddingTop: 12,
              paddingBottom: 24,
            }}
          >
            <ScrollView contentContainerStyle={{ gap: 20, paddingBottom: 24 }} style={{ flex: 1, minWidth: 320 }}>
              {documentFlow}
            </ScrollView>
            <ScrollView contentContainerStyle={{ paddingBottom: 24 }} style={{ width: 380 }}>
              {renderEditor(editingEntry)}
            </ScrollView>
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 12, paddingBottom: 48, gap: 20 }}
          >
            {documentFlow}
          </ScrollView>
        )}
      </Screen>
    </MasterDetail>
  );
}
