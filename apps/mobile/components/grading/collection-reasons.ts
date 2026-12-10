/** 主动加入复习时使用的已定原因，供单题和批量选题共用。 */
import type { MistakeCollectionReason } from "@learna/contracts";

export const PRACTICE_REASONS: { value: MistakeCollectionReason; label: string }[] = [
  { value: "CORRECTED", label: "曾做错，已经订正" },
  { value: "NEEDED_HELP", label: "需要提示才会" },
  { value: "PRACTICE", label: "还不熟，想再练练" },
];
