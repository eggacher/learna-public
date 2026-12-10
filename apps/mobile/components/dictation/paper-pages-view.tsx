/**
 * 听写「收页」态（S28）：拍完一张先攒着，孩子写了几页就拍几页，确认后一起批改。
 * 之前拍一张就提交，第二页的字会被当成「没写」判错。
 */
import { Image, ScrollView, View } from "react-native";
import { Button } from "../ui/Button";
import { Label } from "../ui/Label";
import { Panel } from "../ui/Panel";
import { colors } from "../../theme/tokens";

/** 单页上限：常见听写 1~2 页，4 页足够，也限制一次上传的总流量。 */
export const MAX_PAPER_PAGES = 4;

export function PaperPagesView({
  pages,
  busy,
  maxPages = MAX_PAPER_PAGES,
  onAddPage,
  onRetakeLast,
  onGrade,
  onBack,
}: {
  pages: { base64: string }[];
  busy: boolean;
  maxPages?: number;
  onAddPage: () => void;
  onRetakeLast: () => void;
  onGrade: () => void;
  onBack: () => void;
}) {
  const reachedLimit = pages.length >= maxPages;
  return (
    <Panel style={{ flex: 1, gap: 12, padding: 16 }}>
      <Label size={20} bold>
        {`已拍 ${pages.length} 页`}
      </Label>
      <Label size={13} muted style={{ lineHeight: 22 }}>
        还有下一页就继续拍，拍完再一起批改。只拍了一页也可以直接批改。
      </Label>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
        {pages.map((page, position) => (
          <View key={`paper-page-${position}`} style={{ gap: 6 }}>
            <Image
              source={{ uri: `data:image/jpeg;base64,${page.base64}` }}
              style={{ width: 104, height: 140, borderRadius: 8, backgroundColor: colors.background }}
            />
            <Label size={12} muted style={{ textAlign: "center" }}>
              {`第 ${position + 1} 页`}
            </Label>
          </View>
        ))}
      </ScrollView>
      {reachedLimit ? (
        <Label size={12} muted style={{ textAlign: "center" }}>{`最多 ${maxPages} 页，再多就先批改这两页`}</Label>
      ) : null}
      <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
        <Button title="📷 继续拍下一页" onPress={onAddPage} disabled={busy || reachedLimit} />
        <Button secondary title="重拍本页" onPress={onRetakeLast} disabled={busy} />
      </View>
      <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
        <Button title={busy ? "正在提交…" : "拍完，开始批改"} onPress={onGrade} disabled={busy} />
        <Button secondary title="返回" onPress={onBack} disabled={busy} />
      </View>
    </Panel>
  );
}
