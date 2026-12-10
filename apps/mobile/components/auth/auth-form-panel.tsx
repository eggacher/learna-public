/**
 * 登录/注册表单面板（S24 A①）：原型右栏那颗卡片，标题、输入、主按钮、切换与说明。
 * 校验与请求留在 AccountForm，这里只管展示与回调，文案逐条沿用现有实现（用例按字面量定位）。
 */
import { Pressable, View } from "react-native";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { Label } from "../ui/Label";
import { Panel } from "../ui/Panel";
import { colors } from "../../theme/tokens";

export interface AuthFormFields {
  username: string;
  password: string;
  confirmation: string;
}

export function AuthFormPanel({
  register,
  fields,
  error,
  pending,
  onChangeField,
  onSubmit,
  onSwitchMode,
  onFocusField,
  onFieldLayout,
  dense = false,
}: {
  register: boolean;
  fields: AuthFormFields;
  error: string;
  pending: boolean;
  onChangeField: (key: keyof AuthFormFields, value: string) => void;
  onSubmit: () => void;
  onSwitchMode: () => void;
  /** 聚焦字段时由页面把该字段滚到键盘上方（原生窗口不会因键盘 resize） */
  onFocusField?: (key: "username" | "password" | "confirmation") => void;
  /** 记录字段在滚动内容里的位置，供聚焦滚动使用 */
  onFieldLayout?: (key: "username" | "password" | "confirmation", offset: number) => void;
  /** 键盘弹起时压紧内边距、行距与输入框高度，并收起副标题/提示/切换入口，让三个字段与主按钮都留在键盘上方 */
  dense?: boolean;
}) {
  return (
    <Panel
      style={{
        width: "100%",
        maxWidth: 440,
        // 键盘弹起时可用高度只剩约 390dp：行距、内边距与输入框一起压紧才放得下三个字段
        gap: dense ? 8 : 18,
        padding: dense ? 16 : 28,
      }}
    >
      <View style={{ gap: dense ? 2 : 6 }}>
        <Label size={dense ? 20 : 26} bold>
          {register ? "创建学习账号" : "欢迎回来"}
        </Label>
        {dense ? null : (
          <Label size={13} muted style={{ lineHeight: 21 }}>
            {register ? "一个账号，记录每个孩子的学习与成长。" : "登录账号，接着走好今天的每一小步。"}
          </Label>
        )}
      </View>

      <View
        style={{ gap: dense ? 4 : 8 }}
        onLayout={(event) => onFieldLayout?.("username", event.nativeEvent.layout.y)}
      >
        <Label size={13} bold>
          用户名
        </Label>
        <Field
          accessibilityLabel="用户名"
          placeholder="请输入用户名"
          autoCapitalize="none"
          autoCorrect={false}
          value={fields.username}
          onChangeText={(value) => onChangeField("username", value)}
          onFocus={() => onFocusField?.("username")}
          style={dense ? { minHeight: 44 } : undefined}
        />
      </View>

      <View
        style={{ gap: dense ? 4 : 8 }}
        onLayout={(event) => onFieldLayout?.("password", event.nativeEvent.layout.y)}
      >
        <Label size={13} bold>
          密码
        </Label>
        <Field
          accessibilityLabel="密码"
          placeholder={register ? "请设置至少 8 位密码" : "请输入密码"}
          secureTextEntry
          value={fields.password}
          onChangeText={(value) => onChangeField("password", value)}
          onFocus={() => onFocusField?.("password")}
          style={dense ? { minHeight: 44 } : undefined}
        />
        {register && !dense ? (
          <Label size={12} muted>
            使用至少 8 位字符。
          </Label>
        ) : null}
      </View>

      {register ? (
        <View
          style={{ gap: dense ? 4 : 8 }}
          onLayout={(event) => onFieldLayout?.("confirmation", event.nativeEvent.layout.y)}
        >
          <Label size={13} bold>
            确认密码
          </Label>
          <Field
            accessibilityLabel="确认密码"
            placeholder="请再次输入密码"
            secureTextEntry
            value={fields.confirmation}
            onChangeText={(value) => onChangeField("confirmation", value)}
            onFocus={() => onFocusField?.("confirmation")}
            style={dense ? { minHeight: 44 } : undefined}
          />
        </View>
      ) : null}

      {error ? (
        <Label color={colors.error} accessibilityRole="alert">
          {error}
        </Label>
      ) : null}

      <Button
        title={register ? "创建账号" : "登录"}
        disabled={pending}
        onPress={onSubmit}
      />

      {/* 键盘弹起时收起切换入口与脚注：把可视区留给输入框和主按钮 */}
      {dense ? null : (
      <View style={{ flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 4 }}>
        <Label size={13} muted>
          {register ? "已有账号？" : "还没有账号？"}
        </Label>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={register ? "去登录" : "创建账号"}
          onPress={onSwitchMode}
          style={({ pressed }) => ({
            paddingVertical: 10,
            paddingHorizontal: 4,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Label size={13} bold color={colors.accent}>
            {register ? "去登录" : "创建账号"}
          </Label>
        </Pressable>
      </View>

      )}
      {dense ? null : (
        <Label size={11} muted style={{ textAlign: "center", lineHeight: 18 }}>
          无需手机号。首版暂不提供 App 内自助找回密码。
        </Label>
      )}
    </Panel>
  );
}
