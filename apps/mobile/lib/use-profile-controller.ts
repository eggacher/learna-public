/**
 * 「我的」控制器：孩子档案的读取/建档/编辑、复习节奏与退出登录。
 * 设置页已并入本页（S24 决策 7），所有状态与请求留在这里，页面只决定排布。
 */
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "expo-router";
import type { ChildProfile, GradeLevel } from "@learna/contracts";
import { apiFetch, describeApiError } from "./api";
import { toStudyProfile } from "./child-profile";
import { useSession } from "./session";
import { useStudy } from "../store/StudyProvider";

const DEFAULT_GRADE: GradeLevel = "GRADE_6";

interface ChildrenResponse {
  children: ChildProfile[];
}

export function useProfileController() {
  const router = useRouter();
  const { logout } = useSession();
  const { syncChildProfile, child: activeChild } = useStudy();

  const [children, setChildren] = useState<ChildProfile[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");

  const [adding, setAdding] = useState(false);
  const [nickname, setNickname] = useState("");
  const [addGrade, setAddGrade] = useState<GradeLevel>(DEFAULT_GRADE);

  const [editing, setEditing] = useState(false);
  const [editNickname, setEditNickname] = useState("");
  const [editGrade, setEditGrade] = useState<GradeLevel>(DEFAULT_GRADE);

  const [limitInput, setLimitInput] = useState("");
  const [limitError, setLimitError] = useState("");
  const [limitNotice, setLimitNotice] = useState("");
  const [confirmingLogout, setConfirmingLogout] = useState(false);

  const selected =
    children?.find((child) => child.childId === selectedId) ?? null;

  const selectProfile = useCallback(
    (profile: ChildProfile) => {
      setSelectedId(profile.childId);
      setLimitInput(String(profile.reviewLimit));
      syncChildProfile(toStudyProfile(profile));
      setNotice("");
      setActionError("");
      setLimitError("");
      setLimitNotice("");
    },
    [syncChildProfile],
  );

  const loadChildren = useCallback(async () => {
    setLoadError("");
    try {
      const response = await apiFetch<ChildrenResponse>("/api/v1/children");
      setChildren(response.children);
      if (response.children.length > 0) {
        selectProfile(
          response.children.find(
            (profile) => profile.childId === activeChild.id,
          ) ?? response.children[0],
        );
      }
    } catch (cause) {
      setChildren([]);
      setLoadError(describeApiError(cause));
    }
  }, [selectProfile, activeChild.id]);

  // 仅挂载时加载一次：loadChildren 的依赖链含 StudyProvider 回调（未 memo），
  // 依赖它会在 provider 重渲染后重复拉取并把选中/输入重置回服务器值。
  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) {
        return loadChildren();
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitCreateChild = async () => {
    const name = nickname.trim();
    if (!name) {
      setActionError("请填写孩子昵称。");
      return;
    }
    setActionError("");
    try {
      const created = await apiFetch<ChildProfile>("/api/v1/children", {
        method: "POST",
        body: { nickname: name, gradeLevel: addGrade },
      });
      setChildren((previous) => [...(previous ?? []), created]);
      selectProfile(created);
      setAdding(false);
      setNickname("");
      setNotice("档案已创建。");
    } catch (cause) {
      setActionError(describeApiError(cause));
    }
  };

  const startEdit = () => {
    if (!selected) {
      return;
    }
    setEditNickname(selected.nickname);
    setEditGrade(selected.gradeLevel);
    setEditing(true);
    setActionError("");
  };

  const submitEditChild = async () => {
    if (!selected) {
      return;
    }
    const name = editNickname.trim();
    if (!name) {
      setActionError("请填写孩子昵称。");
      return;
    }
    setActionError("");
    try {
      const updated = await apiFetch<ChildProfile>(
        `/api/v1/children/${selected.childId}`,
        { method: "PATCH", body: { nickname: name, gradeLevel: editGrade } },
      );
      setChildren((previous) =>
        (previous ?? []).map((child) =>
          child.childId === updated.childId ? updated : child,
        ),
      );
      selectProfile(updated);
      setEditing(false);
      setNotice("档案资料已更新。");
    } catch (cause) {
      setActionError(describeApiError(cause));
    }
  };

  const submitReviewLimit = async () => {
    if (!selected) {
      return;
    }
    if (
      !/^\d+$/.test(limitInput) ||
      Number(limitInput) < 10 ||
      Number(limitInput) > 100
    ) {
      setLimitNotice("");
      setLimitError("请输入 10–100 的整数。");
      return;
    }
    setLimitError("");
    try {
      const updated = await apiFetch<ChildProfile>(
        `/api/v1/children/${selected.childId}/review-limit`,
        { method: "PATCH", body: { value: Number(limitInput) } },
      );
      setChildren((previous) =>
        (previous ?? []).map((child) =>
          child.childId === updated.childId ? updated : child,
        ),
      );
      setLimitNotice("已保存，将从明天开始生效。");
      syncChildProfile(toStudyProfile(updated));
    } catch (cause) {
      setLimitError(describeApiError(cause));
    }
  };

  const confirmLogout = async () => {
    setConfirmingLogout(false);
    await logout();
    router.replace("/account");
  };

  return {
    children,
    selected,
    loadError,
    actionError,
    notice,
    adding,
    nickname,
    addGrade,
    editing,
    editNickname,
    editGrade,
    limitInput,
    limitError,
    limitNotice,
    confirmingLogout,
    setNickname,
    setAddGrade,
    setEditNickname,
    setEditGrade,
    setLimitInput,
    setConfirmingLogout,
    setAdding,
    setEditing,
    selectProfile,
    loadChildren,
    submitCreateChild,
    startEdit,
    submitEditChild,
    submitReviewLimit,
    confirmLogout,
  };
}
