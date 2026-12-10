/**
 * 「我的」页面（S24 步 7）：左侧孩子档案，右侧档案资料、复习节奏与账号。
 * 设置页已并入本页；结构与可见文案照原型，无障碍名称沿用旧写法。
 */
import { Pressable, View } from "react-native";
import type { GradeLevel } from "@learna/contracts";
import { PushPermissionHint } from "../PushPermissionHint";
import { PageHeader } from "../layout/PageHeader";
import { Columns } from "../layout/Columns";
import { Column } from "../layout/Column";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { Field } from "../ui/Field";
import { Label } from "../ui/Label";
import { Row } from "../ui/Row";
import { Screen } from "../ui/Screen";
import { TextAction } from "../ui/TextAction";
import { colors } from "../../theme/tokens";
import { GRADE_OPTIONS, gradeLabel } from "../../lib/child-profile";
import { useProfileController } from "../../lib/use-profile-controller";
import { useSession } from "../../lib/session";

/** 题量步进：±10 并夹在接口允许的 10–100 之间，避免家长点出界再吃一次错误提示。 */
function stepLimit(
  controller: ReturnType<typeof useProfileController>,
  current: string,
  delta: number,
): void {
  const parsed = Number.parseInt(current, 10);
  const base = Number.isFinite(parsed) ? parsed : 10;
  const next = Math.min(100, Math.max(10, base + delta));
  controller.setLimitInput(String(next));
}

/** 描边圆形步进按钮：与原型 −/＋ 一致，点击区域 40×40 便于触屏。 */
function StepButton({
  label,
  symbol,
  onPress,
}: {
  label: string;
  symbol: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 40,
        height: 40,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.card,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Label size={18} bold>
        {symbol}
      </Label>
    </Pressable>
  );
}

/** 年级选择：建档与编辑共用。 */
function GradePicker({
  value,
  onChange,
}: {
  value: GradeLevel;
  onChange: (grade: GradeLevel) => void;
}) {
  return (
    <Row style={{ flexWrap: "wrap", gap: 6 }}>
      {GRADE_OPTIONS.map(([gradeLevel, label]) => {
        const active = value === gradeLevel;
        return (
          <Pressable
            key={gradeLevel}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected: active }}
            onPress={() => onChange(gradeLevel)}
            style={{
              minHeight: 40,
              paddingHorizontal: 12,
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 1,
              borderColor: active ? colors.ink : colors.border,
              borderRadius: 10,
              backgroundColor: active ? colors.accentSoft : colors.card,
            }}
          >
            <Label size={13} bold={active}>
              {label}
            </Label>
          </Pressable>
        );
      })}
    </Row>
  );
}

export function ProfileScreen() {
  const controller = useProfileController();
  const { username } = useSession();
  const {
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
  } = controller;

  const childList = (
    <Panel style={{ gap: 10 }}>
      <Row style={{ justifyContent: "space-between", alignItems: "baseline" }}>
        <Label size={16} bold>
          孩子档案
        </Label>
        <Label size={12} muted>
          {`${children?.length ?? 0} 个档案`}
        </Label>
      </Row>
      {children === null ? <Label muted>正在读取档案…</Label> : null}
      {!!loadError && (
        <View style={{ gap: 8 }}>
          <Label color={colors.error}>{loadError}</Label>
          <TextAction title="重试加载" onPress={() => void controller.loadChildren()} />
        </View>
      )}
      {children?.length === 0 && (
        <Label muted>还没有孩子档案。先创建一个，再开始安排今天的学习。</Label>
      )}
      {(children ?? []).map((child) => {
        const current = child.childId === selected?.childId;
        return (
          <Pressable
            key={child.childId}
            accessibilityRole="button"
            accessibilityLabel={`${child.nickname} · ${gradeLabel(child.gradeLevel)}`}
            accessibilityState={{ selected: current }}
            onPress={() => controller.selectProfile(child)}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              minHeight: 52,
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: current ? colors.ink : "transparent",
              backgroundColor: current ? colors.background : "transparent",
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <View
              style={{
                width: 34,
                height: 34,
                borderRadius: 17,
                borderWidth: 1,
                borderColor: colors.ink,
                backgroundColor: colors.accentSoft,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Label bold size={13}>
                {child.nickname.slice(-1)}
              </Label>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Label size={15} bold>
                {child.nickname}
              </Label>
              <Label size={11} muted>
                {`${gradeLabel(child.gradeLevel)}${current ? " · 当前孩子档案" : ""}`}
              </Label>
            </View>
          </Pressable>
        );
      })}
      <Button
        secondary
        icon="add"
        title="添加孩子档案"
        onPress={() => {
          controller.setAdding(!adding);
          controller.setEditing(false);
        }}
      />
      <Label size={11} muted style={{ lineHeight: 18 }}>
        任务、错题、复习、学情和周报都按孩子各自保存。切换后，各页面显示这个孩子的数据。
      </Label>
    </Panel>
  );

  const detail = adding ? (
    <Panel style={{ gap: 14 }}>
      <Label size={20} bold>
        添加孩子档案
      </Label>
      <Field
        value={nickname}
        onChangeText={controller.setNickname}
        placeholder="孩子昵称"
        maxLength={16}
        accessibilityLabel="孩子昵称"
        style={{ minHeight: 44, fontSize: 15, borderRadius: 12 }}
      />
      <GradePicker value={addGrade} onChange={controller.setAddGrade} />
      <Row style={{ gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Button
            title="创建档案"
            disabled={!nickname.trim()}
            onPress={() => void controller.submitCreateChild()}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            secondary
            title="取消"
            onPress={() => controller.setAdding(false)}
          />
        </View>
      </Row>
    </Panel>
  ) : editing && selected ? (
    <Panel style={{ gap: 14 }}>
      <Label size={20} bold>
        编辑档案资料
      </Label>
      <Field
        value={editNickname}
        onChangeText={controller.setEditNickname}
        placeholder="孩子昵称"
        maxLength={16}
        accessibilityLabel="编辑孩子昵称"
        style={{ minHeight: 44, fontSize: 15, borderRadius: 12 }}
      />
      <GradePicker value={editGrade} onChange={controller.setEditGrade} />
      <Row style={{ gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Button
            title="保存修改"
            onPress={() => void controller.submitEditChild()}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            secondary
            title="取消"
            onPress={() => controller.setEditing(false)}
          />
        </View>
      </Row>
    </Panel>
  ) : selected ? (
    <Panel style={{ gap: 18 }}>
      <Row style={{ gap: 14, alignItems: "center" }}>
        <View
          style={{
            width: 56,
            height: 56,
            borderRadius: 28,
            borderWidth: 1,
            borderColor: colors.ink,
            backgroundColor: colors.accentSoft,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Label bold size={22}>
            {selected.nickname.slice(-1)}
          </Label>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Label size={24} bold>
            {`${selected.nickname}的学习空间`}
          </Label>
          <Label size={12} muted>
            {`${gradeLabel(selected.gradeLevel)} · 每个孩子，都有自己的节奏`}
          </Label>
        </View>
        <Button secondary title="编辑档案资料" onPress={controller.startEdit} />
      </Row>

      <View style={{ gap: 10 }}>
        <Label size={14} bold>
          按自己的节奏复习
        </Label>
        <Row style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <Label size={14} style={{ flex: 1 }}>
            {`${selected.nickname} · 每天最多`}
          </Label>
          {/* 逐档调整配合输入框：步进器避免手机上弹数字键盘，输入框保留手改 */}
          <StepButton
            label="减少 10 道"
            symbol="−"
            onPress={() => stepLimit(controller, limitInput, -10)}
          />
          <Field
            keyboardType="number-pad"
            value={limitInput}
            onChangeText={controller.setLimitInput}
            accessibilityLabel="每天复习题量"
            style={{
              minHeight: 40,
              width: 64,
              fontSize: 16,
              fontWeight: "700",
              textAlign: "center",
              borderRadius: 10,
            }}
          />
          <StepButton
            label="增加 10 道"
            symbol="＋"
            onPress={() => stepLimit(controller, limitInput, 10)}
          />
          <Label size={12} muted>
            道
          </Label>
          <Button
            compact
            title="保存题量设置"
            onPress={() => void controller.submitReviewLimit()}
          />
        </Row>
        <Label size={11} muted>
          可设置 10–100 道整数，修改后次日生效。
        </Label>
        {selected.pendingReviewLimit !== null && (
          <Label size={12} color={colors.warning}>
            {`待生效：每天 ${selected.pendingReviewLimit} 道`}
          </Label>
        )}
        {!!limitNotice && (
          <Label size={11} muted>
            {limitNotice}
          </Label>
        )}
        {!!limitError && (
          <Label size={11} color={colors.error}>
            {limitError}
          </Label>
        )}
      </View>

    </Panel>
  ) : (
    <Panel>
      <Label muted>先创建一个孩子档案，再开始安排今天的学习。</Label>
    </Panel>
  );

  const accountPanel = (
    <Panel style={{ gap: 10 }}>
      <Label size={14} bold>
        账号
      </Label>
      <Label size={13}>
        {username ? `登录账号 · ${username}` : "登录账号"}
      </Label>
      <Label size={11} muted>
        同一账号可以在手机和平板上同时登录，记录在后台同步。
      </Label>
      <View style={{ alignSelf: "flex-start" }}>
        <Button
          secondary
          icon="log-out-outline"
          title="退出登录"
          onPress={() => controller.setConfirmingLogout(true)}
        />
      </View>
    </Panel>
  );

  return (
    <Screen maxContentWidth={1400}>
      <PushPermissionHint surface="account" />
      <PageHeader title="我的" subtitle="档案、复习节奏与账号" />
      {(!!notice || !!actionError) && (
        <View style={{ gap: 4 }}>
          {!!notice && (
            <Label size={12} muted>
              {notice}
            </Label>
          )}
          {!!actionError && (
            <Label size={12} color={colors.error}>
              {actionError}
            </Label>
          )}
        </View>
      )}
      <Columns style={{ width: "100%", alignItems: "flex-start" }}>
        <Column weight={0.42}>{childList}</Column>
        <Column>
          {detail}
          {accountPanel}
        </Column>
      </Columns>
      <ConfirmDialog
        visible={confirmingLogout}
        title="退出登录？"
        description="退出后需要重新输入用户名和密码。档案与学习记录都会保留。"
        confirmLabel="退出"
        onCancel={() => controller.setConfirmingLogout(false)}
        onConfirm={() => void controller.confirmLogout()}
      />
    </Screen>
  );
}
