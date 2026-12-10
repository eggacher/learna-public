/** 按窗口尺寸划分界面形态；设备型号和方向锁定不参与判断。 */
export type FormFactor = "compact" | "medium" | "expanded";

export const TABLET_SHORT_SIDE = 600;
export const EXPANDED_MIN_WIDTH = 1000;

export function classifyFormFactor(width: number, height: number): FormFactor {
  if (Math.min(width, height) < TABLET_SHORT_SIDE) {
    return "compact";
  }
  if (width < EXPANDED_MIN_WIDTH) {
    return "medium";
  }
  return "expanded";
}
