/** S13 资料库：真实列表/上传/解析状态轮询（走 material 服务）；原型阶段的演示数据已退役。 */
import { useCallback, useState } from "react";
import { Pressable, ScrollView } from "react-native";
import { useRouter, useFocusEffect } from "expo-router";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { DemoNote } from "../components/ui/DemoNote";
import { Icon } from "../components/ui/Icon";
import { Label } from "../components/ui/Label";
import { Screen } from "../components/ui/Screen";
import { PageHeader } from "../components/layout/PageHeader";
import { MaterialsListPanel } from "../components/materials/materials-list-panel";
import { useStudy } from "../store/StudyProvider";
import { deleteMaterial, fetchMaterials } from "../lib/materials-api";
import { describeApiError } from "../lib/api";

/** 资料在库里的五个状态：排队解析 / 解析中 / 待确认 / 已入库 / 解析失败。 */
type MaterialStatus = "QUEUED" | "PROCESSING" | "DRAFT" | "CONFIRMED" | "FAILED";

interface MaterialRow {
  id: string;
  title: string;
  subject: string;
  status: MaterialStatus;
  entryCount: number;
  sectionCount: number;
  failureCode?: string;
}

/** 解析中的资料：轮询间隔与上限（门禁 fake 链路秒级完成，真链路 OCR 抽取约几十秒）。 */
const POLL_INTERVAL_MS = 3000;
const POLL_MAX_MINUTES = 5;

export default function MaterialsPage() {
  const router = useRouter();
  const { child, profilesPhase, refreshProfiles } = useStudy();
  const activeChildId = child.id;
  const [materials, setMaterials] = useState<MaterialRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeChildId) return;
    try {
      const result = await fetchMaterials(activeChildId);
      setMaterials(
        result.materials.map((material) => ({
          id: material.id,
          title: material.title,
          subject: material.subject,
          status: material.status,
          entryCount: material.entryCount,
          sectionCount: material.sectionCount,
          failureCode: material.failureCode,
        })),
      );
      setErrorText(null);
    } catch (error) {
      setErrorText(describeApiError(error));
    } finally {
      setLoading(false);
    }
  }, [activeChildId]);

  // Tab 页不重挂载：回到前台重取，避免解析完成后仍显示旧状态
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const hasProcessing = materials.some(
    (material) => material.status === "QUEUED" || material.status === "PROCESSING",
  );

  // 解析中的资料存在时轻轮询（3 秒一次，5 分钟封顶后停）
  useFocusEffect(
    useCallback(() => {
      if (!hasProcessing) return;
      const startedAt = Date.now();
      const timer = setInterval(() => {
        if (Date.now() - startedAt > POLL_MAX_MINUTES * 60_000) {
          clearInterval(timer);
          return;
        }
        void load();
      }, POLL_INTERVAL_MS);
      return () => clearInterval(timer);
    }, [hasProcessing, load]),
  );

  /** 解析前标题是临时 ULID：超长编号换行会撞坏右边的状态标签，截断显示更友好。 */
  function displayTitleOf(material: MaterialRow): string {
    return material.status === "CONFIRMED" || material.status === "DRAFT"
      ? material.title
      : "新资料（解析中自动命名）";
  }

  const pendingConfirmCount = materials.filter((material) => material.status === "DRAFT").length;

  async function removeMaterial(materialId: string) {
    if (!activeChildId) return;
    try {
      await deleteMaterial(activeChildId, materialId);
      await load();
    } catch (error) {
      setErrorText(describeApiError(error));
    }
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}>
        <PageHeader
          title="资料库"
          subtitle={
            activeChildId && profilesPhase === "ready"
              ? `${materials.length} 份资料${pendingConfirmCount > 0 ? ` · ${pendingConfirmCount} 待确认` : ""}`
              : undefined
          }
          actions={
            activeChildId && profilesPhase === "ready" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="录入资料"
                onPress={() => router.push("/material-source")}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  height: 44,
                  paddingHorizontal: 16,
                  borderRadius: 12,
                  backgroundColor: "#1E2A44",
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Icon name="add" size={20} color="#FFFFFF" />
                <Label size={14} bold color="#FFFFFF">
                  录入资料
                </Label>
              </Pressable>
            ) : undefined
          }
        />
        {errorText && (
          <DemoNote>
            {errorText}
          </DemoNote>
        )}
        {profilesPhase === "failed" ? (
          <Card style={{ gap: 10 }}>
            <Label muted>孩子档案加载失败，请重试。</Label>
            <Button title="重试" onPress={refreshProfiles} />
          </Card>
        ) : profilesPhase === "loading" ? (
          <Card>
            <Label muted>正在加载孩子档案…</Label>
          </Card>
        ) : !activeChildId ? (
          <Card>
            <Label muted>请先登录并选择或创建孩子档案，再使用资料库。</Label>
          </Card>
        ) : loading ? (
          <Card>
            <Label muted>加载中…</Label>
          </Card>
        ) : materials.length === 0 ? (
          <Card>
            <Label muted>
              还没有资料。把练习册、单词表、范文拍下来，或直接传 PDF/Word，
              小书童解析后就能答疑和听写。
            </Label>
          </Card>
        ) : (
          <MaterialsListPanel
            items={materials.map((material) => ({
              id: material.id,
              title: displayTitleOf(material),
              subject: material.subject,
              status: material.status,
              entryCount: material.entryCount,
              sectionCount: material.sectionCount,
              failureCode: material.failureCode,
            }))}
            loading={false}
            emptyHint="还没有资料。把练习册、单词表、范文拍下来，或直接传 PDF/Word，小书童解析后就能答疑和听写。"
            onOpen={(materialId) =>
              router.push(`/material-confirm?materialId=${materialId}`)
            }
            onRemove={(materialId) => void removeMaterial(materialId)}
          />
        )}
      </ScrollView>
    </Screen>
  );
}
