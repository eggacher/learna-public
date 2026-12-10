/** 错题详情路由：宽屏复用主列表，窄屏展示单题详情。 */
import { ScrollView } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { MasterDetail } from "../../components/layout/MasterDetail";
import { MistakesMasterList } from "../../components/mistakes/mistakes-master-list";
import { MistakeDetailContent } from "../../components/mistakes/mistake-detail-content";
import { useMistakesController } from "../../components/mistakes/use-mistakes-controller";

export default function Detail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const controller = useMistakesController();
  return (
    <MasterDetail
      testID="mistake-detail-layout"
      master={
        <ScrollView contentContainerStyle={{ padding: 20 }}>
          <MistakesMasterList
            controller={controller}
            selectedId={id}
            onOpenMistake={(mistakeId) => {
              if (mistakeId !== id) {
                router.setParams({ id: mistakeId });
              }
            }}
          />
        </ScrollView>
      }
    >
      <MistakeDetailContent id={id ?? ""} />
    </MasterDetail>
  );
}
