/** 平板外框接管主导航时，隐藏标签导航器的底栏。 */
import { useFormFactor } from "../../theme/FormFactorProvider";

export function useTabletNavigation(): boolean {
  return useFormFactor() !== "compact";
}
