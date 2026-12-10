/** 错题本路由：宽屏主从原位换题，窄屏保留列表与详情路由。 */
import { useState } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { Card } from "../../components/ui/Card";
import { Label } from "../../components/ui/Label";
import { Screen } from "../../components/ui/Screen";
import { MistakesMasterList } from "../../components/mistakes/mistakes-master-list";
import { MistakeDetailContent } from "../../components/mistakes/mistake-detail-content";
import { useMistakesController } from "../../components/mistakes/use-mistakes-controller";
import { useFormFactor } from "../../theme/FormFactorProvider";

export default function Mistakes() {
  const router = useRouter();
  const formFactor = useFormFactor();
  const controller = useMistakesController();
  const [selection, setSelection] = useState<{ childId: string; mistakeId: string } | null>(null);
  const expanded = formFactor === "expanded";
  const items = controller.list.phase === "ready" ? controller.list.items : [];
  const selectedId = selection?.childId === controller.child.id && items.some((item) => item.mistakeId === selection.mistakeId)
    ? selection.mistakeId
    : items[0]?.mistakeId;

  return (
    <View testID="mistake-home-layout" style={{ flex: 1, flexDirection: expanded ? "row" : "column", gap: expanded ? 20 : 0 }}>
      <View style={expanded ? { width: 420, minWidth: 0 } : { flex: 1, minWidth: 0 }}>
        <Screen>
          <MistakesMasterList
            controller={controller}
            selectedId={expanded ? selectedId : undefined}
            onOpenMistake={(mistakeId) => {
              if (expanded) {
                setSelection({ childId: controller.child.id, mistakeId });
              } else {
                router.push(`/mistake/${mistakeId}`);
              }
            }}
          />
        </Screen>
      </View>
      {expanded && (
        <View style={{ flex: 1, minWidth: 0 }}>
          {selectedId ? (
            <MistakeDetailContent id={selectedId} showBack={false} />
          ) : (
            <Screen>
              <Card>
                <Label muted>
                  {controller.profilesPhase === "failed" || controller.list.phase === "failed"
                    ? "暂时读不到错题，请在左侧重试。"
                    : controller.list.phase === "loading"
                      ? "正在读取错题本…"
                      : !controller.child.id
                        ? "创建孩子档案后，这里会显示题目详情。"
                        : controller.list.subject
                          ? "换个学科查看已收录的题。"
                          : "收录题目后，可以在这里查看详情。"}
                </Label>
              </Card>
            </Screen>
          )}
        </View>
      )}
    </View>
  );
}
