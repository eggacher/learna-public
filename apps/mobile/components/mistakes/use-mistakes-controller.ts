/** 错题本控制器：组合孩子档案、服务端筛选和分页状态，不负责页面布局。 */
import { useCallback, useEffect, useRef } from "react";
import { useFocusEffect } from "expo-router";
import { useMistakeList } from "../../lib/use-mistakes";
import { useStudy } from "../../store/StudyProvider";
import { FILTERS } from "./mistakes-constants";

export function useMistakesController() {
  const { child, profilesPhase, refreshProfiles } = useStudy();
  const list = useMistakeList(child.id);
  const refreshRef = useRef(list.refresh);
  useEffect(() => {
    refreshRef.current = list.refresh;
  }, [list.refresh]);
  // Tab 返回不会重挂：收录或复习后回到错题本需要重新读取当前筛选。
  useFocusEffect(useCallback(() => {
    void refreshRef.current();
  }, []));
  // 断网读不到档案与确实没有档案是两种状态，不能显示成同一个空态。
  const noChild = profilesPhase !== "failed" && !child.id;
  const activeKey = FILTERS.find((item) => item.subject === list.subject)?.key ?? "all";
  return { child, profilesPhase, refreshProfiles, list, noChild, activeKey };
}
