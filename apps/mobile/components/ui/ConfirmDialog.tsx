/** 可取消的确认弹窗，遵循安全区和减少动态效果设置。 */
import React from "react";
import { Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MotiView } from "moti";
import { useReducedMotion } from "react-native-reanimated";
import { radius } from "../../constants/tokens";
import { useTheme } from "../../theme/ThemeProvider";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { Label } from "./Label";
import { Row } from "./Row";

interface ConfirmDialogProps {
  visible: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({
  visible,
  title,
  description,
  confirmLabel,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  return (
    <Modal
      visible={visible}
      transparent
      animationType={reducedMotion ? "none" : "fade"}
      onRequestClose={onCancel}
      statusBarTranslucent
    >
      <View
        style={{
          flex: 1,
          justifyContent: "center",
          paddingHorizontal: 24,
          paddingTop: insets.top + 16,
          paddingBottom: insets.bottom + 16,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="关闭提示"
          onPress={onCancel}
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            backgroundColor: "rgba(0, 0, 0, 0.5)",
          }}
        />
        <MotiView
          accessibilityViewIsModal
          accessibilityRole="alert"
          from={{
            opacity: reducedMotion ? 1 : 0,
            scale: reducedMotion ? 1 : 0.98,
          }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{
            opacity: { type: "timing", duration: 180 },
            scale: { type: "timing", duration: 180 },
          }}
          style={{
            width: "100%",
            maxWidth: 420,
            alignSelf: "center",
            backgroundColor: colors.surfaceContainerHigh,
            borderRadius: radius.extraLarge,
            padding: 24,
            gap: 16,
          }}
        >
          <Icon name="alert-circle-outline" size={28} color={colors.error} />
          <Label size={22} bold>
            {title}
          </Label>
          <Label size={14} muted>
            {description}
          </Label>
          <Row style={{ justifyContent: "flex-end", marginTop: 8 }}>
            <View style={{ flex: 1 }}>
              <Button secondary title="取消" onPress={onCancel} />
            </View>
            <View style={{ flex: 1 }}>
              <Button destructive title={confirmLabel} onPress={onConfirm} />
            </View>
          </Row>
        </MotiView>
      </View>
    </Modal>
  );
}
