/** 专注一轮到时后选择完成、休息或下一轮时长。 */
import React from "react";
import { Pressable, View } from "react-native";
import type { useTaskDetail } from "../../lib/use-task-detail";
import { useTheme } from "../../theme/ThemeProvider";
import { Button } from "../ui/Button";
import { Label } from "../ui/Label";
import { Row } from "../ui/Row";

export function TaskRoundEnded({
  controller,
}: {
  controller: ReturnType<typeof useTaskDetail>;
}) {
  const { colors } = useTheme();
  const {
    focus,
    complete,
    setSelectingTime,
    setRoundEnded,
    selectingTime,
    selectedMinutes,
    setSelectedMinutes,
    beginOrResume,
  } = controller;
  return (
    <View style={{ gap: 10 }}>
      <Label bold>这一轮专注结束啦，任务做完了吗？</Label>
      <Button
        title="做完了"
        disabled={focus.phase === "starting"}
        onPress={() => void complete()}
      />
      <Button
        secondary
        disabled={focus.phase === "starting"}
        title="还没做完，继续专注"
        onPress={() => setSelectingTime(true)}
      />
      <Button
        secondary
        disabled={focus.phase === "starting"}
        title="先休息一下"
        onPress={() => {
          setRoundEnded(false);
          setSelectingTime(false);
        }}
      />
      {selectingTime && (
        <View style={{ gap: 8 }}>
          <Label>选择下一轮时间</Label>
          <Row style={{ gap: 8 }}>
            {[
              ...new Set([
                5,
                10,
                15,
                25,
                ...(selectedMinutes ? [selectedMinutes] : []),
              ]),
            ]
              .sort((left, right) => left - right)
              .map((minutes) => (
                <Pressable
                  key={minutes}
                  accessibilityRole="button"
                  accessibilityLabel={`${minutes} 分钟`}
                  onPress={() => setSelectedMinutes(minutes)}
                  style={{
                    padding: 10,
                    borderWidth: 1,
                    borderColor:
                      selectedMinutes === minutes
                        ? colors.primary
                        : colors.outlineVariant,
                  }}
                >
                  <Label>{minutes} 分钟</Label>
                </Pressable>
              ))}
          </Row>
          <Button
            title="开始下一轮"
            disabled={focus.phase === "starting"}
            onPress={() => void beginOrResume()}
          />
          <Button
            secondary
            title="取消"
            disabled={focus.phase === "starting"}
            onPress={() => setSelectingTime(false)}
          />
        </View>
      )}
    </View>
  );
}
