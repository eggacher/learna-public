/**
 * 次级断点：展开态且窗口宽度达到 minWidth 时才显示侧栏。
 * 形态判断集中在这里，页面只拿布尔值决定要不要挂侧栏，不重复读窗口。
 */
import { useWindowDimensions } from "react-native";
import { useFormFactor } from "../../theme/FormFactorProvider";

export function useSideColumn(minWidth: number): boolean {
  const formFactor = useFormFactor();
  const { width } = useWindowDimensions();
  return formFactor === "expanded" && width >= minWidth;
}

/** 展开态判定：页面需要"宽屏用带文字的按钮"这类形态差异时用它。 */
export function useExpandedForm(): boolean {
  return useFormFactor() === "expanded";
}
