/**
 * 录入资料来源路由（S24 A②）：宽屏是资料库主从的右栏，窄屏是独立一页。
 * 上传完回到资料库看解析状态；中途取消也回资料库。
 */
import { useCallback } from "react";
import { ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import { MasterDetail } from "../components/layout/MasterDetail";
import { MaterialsListPanel } from "../components/materials/materials-list-panel";
import { SourcePickerPanel, type SourceKind } from "../components/materials/source-picker-panel";
import { Screen } from "../components/ui/Screen";
import { useStudy } from "../store/StudyProvider";
import { useMaterialsList } from "../lib/use-materials-list";
import { useMaterialUpload } from "../lib/use-material-upload";

export default function MaterialSourceRoute() {
  const router = useRouter();
  const { child } = useStudy();
  const materialList = useMaterialsList(child.id);

  const goBackToLibrary = useCallback(() => {
    router.replace("/materials");
  }, [router]);

  const upload = useMaterialUpload(child.id, goBackToLibrary);

  function pick(kind: SourceKind): void {
    if (kind === "documents") {
      void upload.pickDocuments();
      return;
    }
    void upload.pickImages(kind);
  }

  const panel = (
    <SourcePickerPanel
      uploadingText={upload.uploadingText}
      errorText={upload.errorText}
      onPick={pick}
      onCancel={goBackToLibrary}
    />
  );

  const master = (
    <ScrollView contentContainerStyle={{ padding: 20 }}>
      <MaterialsListPanel
        items={materialList.items}
        loading={materialList.loading}
        emptyHint="还没有资料。把练习册、单词表、范文拍下来，或直接传 PDF/Word。"
        onOpen={(materialId) => router.replace(`/material-confirm?materialId=${materialId}`)}
      />
    </ScrollView>
  );

  return (
    <MasterDetail testID="material-source-layout" master={master}>
      <Screen title="录入资料" back scroll={false}>
        <View style={{ flex: 1, minHeight: 0 }}>{panel}</View>
      </Screen>
    </MasterDetail>
  );
}
