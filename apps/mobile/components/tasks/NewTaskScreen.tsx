/** 新建任务：滚轮选择预计用时，按需开启每日打卡。 */
import { Pressable, Text, View } from "react-native";
import { TASK_SUBJECTS } from "@learna/contracts";
import { MinutePicker } from "../MinutePicker";
import { Skeleton } from "../ui/Skeleton";
import { StateCard } from "../ui/StateCard";
import { Toggle } from "../ui/Toggle";
import { MasterDetail } from "../layout/MasterDetail";
import { TaskMasterList } from "./TaskMasterList";
import { TimePicker } from "../TimePicker";
import { useNewTask } from "../../lib/use-new-task";
import { useTheme } from "../../theme/ThemeProvider";
import { useRouter } from "expo-router";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { Label } from "../ui/Label";
import { Row } from "../ui/Row";
import { Screen } from "../ui/Screen";
export default function NewTask() {
  const router = useRouter();
  const {
    child,
    profilesPhase,
    refreshProfiles,
    tasks,
    tasksLoading,
    tasksError,
    refreshTasks,
    reviewRemaining,
    title,
    setTitle,
    subject,
    setSubject,
    daily,
    setDaily,
    minutes,
    setMinutes,
    reminderTime,
    setReminderTime,
    showTimePicker,
    setShowTimePicker,
    error,
    saving,
    saveTask,
  } = useNewTask();
  const { colors } = useTheme();

  if (profilesPhase === "loading") {
    return (
      <Screen back title="安排一件小事">
        <Skeleton accessibilityLabel="正在读取孩子档案" />
      </Screen>
    );
  }
  if (profilesPhase === "failed") {
    return (
      <Screen back title="安排一件小事">
        <StateCard
          title="档案没读出来"
          description="请检查网络后重试。"
          onRetry={refreshProfiles}
        />
      </Screen>
    );
  }
  if (!child.id) {
    return (
      <Screen back title="安排一件小事">
        <StateCard
          title="先创建孩子档案，再安排任务。"
          retryLabel="前往孩子档案"
          onRetry={() => router.replace("/(tabs)/profile")}
        />
      </Screen>
    );
  }
  return (
    <MasterDetail
      master={
        <TaskMasterList
          tasks={tasks}
          loading={tasksLoading}
          error={tasksError}
          reviewRemaining={reviewRemaining}
          onRetry={() => void refreshTasks()}
          onSelect={(id) =>
            router.push({ pathname: "/task/[id]", params: { id } })
          }
          onOpenReview={() => router.navigate("/(tabs)/mistakes")}
        />
      }
    >
      <Screen
        back
        keyboardAware
        title="安排一件小事"
        subtitle="任务不用多，清楚就很好。"
        footer={
          <View style={{ gap: 8 }}>
            {!!error && <Label>{error}</Label>}
            <Button
              title={saving ? "保存中…" : "保存任务"}
              disabled={saving}
              onPress={() => {
                void saveTask().then((saved) => {
                  if (saved) {
                    router.back();
                  }
                });
              }}
            />
          </View>
        }
      >
        <Button
          secondary
          title="拍照添加任务"
          onPress={() => router.push("/task/photo")}
        />
        <Label bold>要做什么？</Label>
        <Field
          value={title}
          onChangeText={setTitle}
          placeholder="例如：完成数学练习册第 12 页"
          maxLength={60}
        />
        <Label bold>选择学科</Label>
        <View
          style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
          accessibilityRole="radiogroup"
          accessibilityLabel="选择学科"
        >
          {TASK_SUBJECTS.map((item) => (
            <Pressable
              key={item.value}
              accessibilityRole="radio"
              accessibilityLabel={item.label}
              // RN Web 对 radio 的 selected 状态不输出 aria-selected；显式声明，读屏才分得清选中项。
              accessibilityChecked={subject === item.label}
              accessibilityState={{ selected: subject === item.label, checked: subject === item.label }}
              onPress={() => setSubject(item.label)}
              style={{
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: subject === item.label ? colors.primary : colors.outline,
                backgroundColor: subject === item.label ? colors.primaryContainer : colors.surfaceContainerLowest,
              }}
            >
              <Text
                style={{
                  fontSize: 14,
                  fontWeight: subject === item.label ? "700" : "500",
                  color: subject === item.label ? colors.onPrimaryContainer : colors.onSurface,
                }}
              >
                {item.label}
              </Text>
            </Pressable>
          ))}
        </View>
        <Row style={{ justifyContent: "space-between", alignItems: "center" }}>
          <Label bold>提醒时间（可选）</Label>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              showTimePicker ? "收起提醒时间选择器" : "展开提醒时间选择器"
            }
            onPress={() => setShowTimePicker(!showTimePicker)}
            style={{ paddingVertical: 4, paddingHorizontal: 8 }}
          >
            <Label size={13} color={colors.primary}>
              {showTimePicker ? "收起" : reminderTime ? "修改" : "选择时间"}
            </Label>
          </Pressable>
        </Row>
        <Field
          accessibilityLabel="提醒时间"
          value={reminderTime}
          onChangeText={(text) => {
            setReminderTime(text);
            if (text) setShowTimePicker(true);
          }}
          onFocus={() => setShowTimePicker(true)}
          placeholder="例如：19:30"
          maxLength={5}
        />
        {showTimePicker && (
          <TimePicker
            value={reminderTime}
            onChange={(time) => setReminderTime(time)}
          />
        )}
        <Label muted size={13}>
          设置后到点将在手机上发送本地通知。
        </Label>
        <View style={{ gap: 10 }}>
          <Label bold>预计用时（分钟）</Label>
          <MinutePicker value={minutes} onChange={setMinutes} />
        </View>
        <View style={{ gap: 10 }}>
          <Row style={{ gap: 10 }}>
            <Label bold>每日打卡</Label>
            <Toggle
              role="checkbox"
              label="每日打卡"
              value={daily}
              onChange={setDaily}
            />
          </Row>
          <Label muted size={13}>
            {daily
              ? "不设结束日期。每天完成一次，不补打卡；删除任务后不再出现。"
              : "今天没完成，明天会带着“延期”标识继续保留。"}
          </Label>
        </View>
      </Screen>
    </MasterDetail>
  );
}
