/**
 * 资料库列表控制器：给「确认解析结果」「单元详情」两页提供左侧主列表。
 * 只取摘要列表，不碰详情；回到页面时重取，保证解析状态与计数是最新的。
 */
import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import type { MaterialSubject } from "@learna/contracts";
import { describeApiError } from "./api";
import { deleteMaterial, fetchMaterials } from "./materials-api";
import type { MaterialSummaryRow } from "../components/materials/materials-list-panel";

const SUBJECT_LABELS: Record<MaterialSubject, string> = {
  CHINESE: "语文",
  MATH: "数学",
  ENGLISH: "英语",
  UNKNOWN: "综合",
};

export interface MaterialsListState {
  items: MaterialSummaryRow[];
  loading: boolean;
  errorText: string | null;
  reload: () => Promise<void>;
  remove: (materialId: string) => Promise<void>;
}

export function useMaterialsList(childId: string): MaterialsListState {
  const [items, setItems] = useState<MaterialSummaryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!childId) {
      setItems([]);
      setLoading(false);
      return;
    }
    try {
      const response = await fetchMaterials(childId);
      setItems(
        response.materials.map((material) => ({
          id: material.id,
          title: material.title,
          subject: SUBJECT_LABELS[material.subject],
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
  }, [childId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const remove = useCallback(
    async (materialId: string) => {
      if (!childId) {
        return;
      }
      try {
        await deleteMaterial(childId, materialId);
        await load();
      } catch (error) {
        setErrorText(describeApiError(error));
      }
    },
    [childId, load],
  );

  return { items, loading, errorText, reload: load, remove };
}
