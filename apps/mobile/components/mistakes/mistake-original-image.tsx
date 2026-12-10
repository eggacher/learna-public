/**
 * 原题照片：嵌在「原题」卡片里，紧贴题干（2026-12-08 用户确认 B）。
 *
 * 为什么不再单独占一张卡：照片就是题目本身，题干和原图对着看才方便核对；
 * 没有照片或还在留存时也只用一行说明，不把档案信息挤到题目前面。
 * 自测时照片可能带着之前的作答，默认遮住，孩子主动点开才显示。
 */
import type { ReactElement } from "react";
import { Image } from "react-native";
import type { MistakeDetailView } from "@learna/contracts";
import { Button } from "../ui/Button";
import { Label } from "../ui/Label";

/** 签名链接的时效提示：过期后重新打开本页即可换新地址。 */
const EXPIRY_HINT = "图片地址有有效期，过期后重新打开本页即可。";

export function MistakeOriginalImage({
  record,
  hiddenForSelfTest,
  imageExpired,
  onShowImage,
  onImageExpired,
  onReload,
}: {
  record: MistakeDetailView;
  hiddenForSelfTest: boolean;
  imageExpired: boolean;
  onShowImage: () => void;
  onImageExpired: () => void;
  onReload: () => void;
}) {
  function renderHidden(): ReactElement {
    return (
      <>
        <Label size={12} muted>
          原题照片可能包含之前的作答，自测时暂时隐藏。
        </Label>
        <Button secondary title="查看原题照片" onPress={onShowImage} />
      </>
    );
  }

  function renderPhoto(imageUrl: string): ReactElement {
    return (
      <>
        <Image
          accessibilityLabel="原题照片"
          source={{ uri: imageUrl }}
          resizeMode="contain"
          style={{ width: "100%", height: 220, borderRadius: 12 }}
          onError={onImageExpired}
        />
        <Label size={10} muted>
          {EXPIRY_HINT}
        </Label>
      </>
    );
  }

  /** 没有可用照片时如实说清是「留存中」还是「没有」，题干与作答已保存不受影响。 */
  function renderUnavailable(): ReactElement {
    const pending = record.imageStatus === "PENDING";
    return (
      <>
        <Label size={12} muted>
          {imageExpired
            ? `图片链接已过期。${EXPIRY_HINT}`
            : pending
              ? "原题照片正在留存：暂时没取到照片，后台会继续尝试；题干与作答已保存。"
              : "这道题没有留存照片，题干与作答仍然完整，可以正常复习。"}
        </Label>
        {(imageExpired || pending) && <Button secondary title="刷新图片状态" onPress={onReload} />}
      </>
    );
  }

  if (hiddenForSelfTest && record.imageUrl) {
    return renderHidden();
  }
  if (record.imageUrl && !imageExpired) {
    return renderPhoto(record.imageUrl);
  }
  return renderUnavailable();
}
