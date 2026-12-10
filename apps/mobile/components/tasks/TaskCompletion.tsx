/** 任务完成后的可选检查与返回动作。 */
import React from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { useTheme } from "../../theme/ThemeProvider";
import { BookMark } from "../ui/BookMark";
import { Button } from "../ui/Button";
import { Enter } from "../ui/Enter";
import { Icon } from "../ui/Icon";
import { Label } from "../ui/Label";
import { Row } from "../ui/Row";
import { Screen } from "../ui/Screen";

export function TaskCompletion() {
  const router = useRouter();
  const { colors } = useTheme();
  return (
    <Screen>
      <Enter>
        <View
          accessible
          accessibilityLabel="任务完成庆祝：这一件，完成啦！作业已经完成，检查是可选的。"
          style={{
            alignItems: "center",
            justifyContent: "center",
            paddingHorizontal: 20,
            paddingVertical: 44,
            gap: 24,
            borderBottomWidth: 1,
            borderBottomColor: colors.outlineVariant,
          }}
        >
          <View style={{ transform: [{ rotate: "-5deg" }] }}>
            <BookMark large />
          </View>
          <View style={{ alignItems: "center", gap: 10 }}>
            <Label
              accessibilityRole="header"
              size={30}
              bold
              style={{ textAlign: "center", lineHeight: 40 }}
            >
              这一件，完成啦！
            </Label>
            <Label muted style={{ textAlign: "center" }}>
              给自己的认真点个赞。作业已经完成，检查是可选的。
            </Label>
          </View>
          <Row style={{ gap: 6 }}>
            <Icon name="checkmark-circle" size={18} color={colors.primary} />
            <Label size={13} bold color={colors.primary}>
              认真 +1
            </Label>
          </Row>
        </View>
      </Enter>
      <Enter delay={110}>
        <View style={{ gap: 12 }}>
          <Button
            title="拍照检查作业"
            onPress={() => router.replace("/check")}
          />
          <Button
            secondary
            title="不用检查，回到今日"
            onPress={() => router.dismissTo("/(tabs)")}
          />
        </View>
      </Enter>
    </Screen>
  );
}
