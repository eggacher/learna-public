/** 错题详情控制器：组合服务端详情、图片状态与原题自测状态。 */
import { useMemo, useState } from "react";
import { useMistakeDetail } from "../../lib/use-mistakes";
import { useStudy } from "../../store/StudyProvider";

export function useMistakeDetailController(mistakeId: string) {
  const { child } = useStudy();
  const detail = useMistakeDetail(child.id, mistakeId);
  const [imageExpired, setImageExpired] = useState(false);
  const [reviewingOriginal, setReviewingOriginal] = useState(false);
  const [showOriginalAnswer, setShowOriginalAnswer] = useState(false);
  const [showReviewImage, setShowReviewImage] = useState(false);
  const currentScope = `${child.id}:${mistakeId}`;
  const [interactionScope, setInteractionScope] = useState(currentScope);
  if (interactionScope !== currentScope) {
    // 主从列表原位换题时清空自测和图片状态，不能把上一题的答案可见性带到新题。
    setInteractionScope(currentScope);
    setImageExpired(false);
    setReviewingOriginal(false);
    setShowOriginalAnswer(false);
    setShowReviewImage(false);
  }
  const record = detail.detail;
  const sources = useMemo(
    () => record ? [...record.sources].sort((first, second) => first.collectedAt.localeCompare(second.collectedAt)) : [],
    [record],
  );
  return {
    detail, record, sources,
    imageExpired, setImageExpired,
    reviewingOriginal, setReviewingOriginal,
    showOriginalAnswer, setShowOriginalAnswer,
    showReviewImage, setShowReviewImage,
  };
}
