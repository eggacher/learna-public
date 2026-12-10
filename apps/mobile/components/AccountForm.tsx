/**
 * 登录/注册共用页面（S24 A①）：宽屏左边品牌、右边表单卡片；窄屏品牌压成顶部横幅，表单在下方滚动。
 * 校验、请求与跳转仍在这里，视觉拆到 components/auth 两件。
 */
import React, { useEffect, useState } from "react";
import { Keyboard, View, useWindowDimensions } from "react-native";
import { useRouter } from "expo-router";
import { KeyboardScrollView } from "./layout/KeyboardScrollView";
import { AuthBrand } from "./auth/auth-brand";
import { AuthFormPanel, type AuthFormFields } from "./auth/auth-form-panel";
import { useFormFactor } from "../theme/FormFactorProvider";
import { colors } from "../theme/tokens";
import { useSession } from "../lib/session";
import { describeApiError } from "../lib/api";

const EMPTY_FIELDS: AuthFormFields = { username: "", password: "", confirmation: "" };

export function AccountForm({ register = false }: { register?: boolean }) {
  const router = useRouter();
  const formFactor = useFormFactor();
  // 登录页在路由栈里没有固定高度（Stack 容器按内容撑），
  // 分栏要铺满窗口就用窗口高度兜底，否则深色品牌栏只包住自己的内容。
  const { height: windowHeight } = useWindowDimensions();
  const expanded = formFactor === "expanded";
  // 键盘高度：这台平板上系统不缩窗口，只能自己收窄根容器，输入框才不会被盖住
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", (event) => {
      const next = Math.round(event.endCoordinates.height);
      // 高度抖动会让内容容器尺寸反复变化，真机上表现为整屏黑（Surface 重排被放弃）
      setKeyboardHeight((prev) => (Math.abs(prev - next) <= 1 ? prev : next));
    });
    const hidden = Keyboard.addListener("keyboardDidHide", () => setKeyboardHeight(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  // 根容器保持满高：在这台平板（Android 16）上把根高度改小会让 Surface 重排失败、整屏变黑
  // （logcat 里是反复的 handleResized abandoned）。所以改为「容器不动 + 内容留出键盘空间 +
  // 聚焦时把输入框滚进视野」，稳且对两端一致。
  const rootSize = { flex: 1 as const, minHeight: windowHeight };
  const { login, register: registerAccount } = useSession();
  const [fields, setFields] = useState<AuthFormFields>(EMPTY_FIELDS);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  function changeField(key: keyof AuthFormFields, value: string): void {
    setFields((previous) => ({ ...previous, [key]: value }));
    setError("");
  }

  async function submit(): Promise<void> {
    const username = fields.username.trim();
    // 先本地校验，少跑一趟网络；后端仍兜底校验
    if (!username) {
      setError("请输入用户名。");
      return;
    }
    if (username.length < 3) {
      setError("用户名需为 3-32 个字符。");
      return;
    }
    if (!fields.password) {
      setError("请输入密码。");
      return;
    }
    if (register && fields.password.length < 8) {
      setError("密码至少需要 8 位。");
      return;
    }
    if (register && fields.password !== fields.confirmation) {
      setError("两次输入的密码不一致，请重新输入。");
      return;
    }
    setError("");
    setPending(true);
    try {
      if (register) {
        // 注册成功即登录：后端直接返回令牌对，无需再走登录
        await registerAccount(username, fields.password);
      } else {
        await login(username, fields.password);
      }
      router.replace("/(tabs)");
    } catch (cause) {
      setError(describeApiError(cause));
    } finally {
      setPending(false);
    }
  }

  const form = (
    <AuthFormPanel
      dense={keyboardHeight > 0}
      register={register}
      fields={fields}
      error={error}
      pending={pending}
      onChangeField={changeField}
      onSubmit={() => void submit()}
      onSwitchMode={() => router.replace(register ? "/account" : "/register")}
    />
  );

  if (expanded) {
    return (
      <View style={[{ flexDirection: "row", backgroundColor: colors.background }, rootSize]}>
        <View style={{ flex: 1.15, minWidth: 0 }}>
          <AuthBrand expanded />
        </View>
        <View
          style={{
            flex: 1,
            minWidth: 0,
            alignItems: "center",
            // 键盘弹起：顶端对齐 + 小上边距，让三个输入框和主按钮都留在键盘上方
            justifyContent: keyboardHeight > 0 ? "flex-start" : "center",
            padding: 24,
            paddingTop: keyboardHeight > 0 ? 8 : 24,
          }}
        >
          {form}
        </View>
      </View>
    );
  }

  return (
    <View style={[{ backgroundColor: colors.background }, rootSize]}>
      <AuthBrand expanded={false} />
      <KeyboardScrollView contentContainerStyle={{ padding: 20, paddingBottom: 32 }}>
        {form}
      </KeyboardScrollView>
    </View>
  );
}
