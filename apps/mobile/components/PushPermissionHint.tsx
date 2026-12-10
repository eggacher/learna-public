/**
 * 通知权限关闭时的温和引导（S9 C 步）：只提示、不拦截、每处只出现一次。
 *
 * 挂载面按切片卡口径选两处——「设置提醒」所在（今日页）与「首次注册推送」
 * 所在（我的页）。权限正常（granted）或读不出来（unknown）一律安静，
 * 读不出来的原因多半是还没登录/SDK 未初始化，此时提示只会制造困惑。
 * 「一次」按挂载面独立记忆：在今日页知道了，我的页还剩一次机会——
 * 用户可能当时没看懂，换个语境再说一遍就算引导，反复刷屏就成了打扰。
 */
import { useEffect, useState } from "react";
import { AppState, Linking } from "react-native";
import * as SecureStore from "expo-secure-store";
import { readPushPermission } from "../lib/push";
import { Card } from "./ui/Card";
import { Label } from "./ui/Label";
import { Row } from "./ui/Row";
import { TextAction } from "./ui/TextAction";

type Surface = "tasks" | "account";

const DISMISS_KEY_PREFIX = "push-perm-hint-dismissed-";

export function PushPermissionHint({ surface }: { surface: Surface }) {
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      const permission = await readPushPermission();
      if (cancelled || permission !== "denied") {
        return;
      }
      const dismissed = await SecureStore.getItemAsync(DISMISS_KEY_PREFIX + surface);
      if (!cancelled && !dismissed) {
        setDenied(true);
      }
    };
    // 首查可能在 JPush init 之前跑，isNotificationEnabled 那时不可信；
    // 短窗内重试覆盖 init 完成，另外每次回前台重查：
    // 用户去系统设置开了权限后回来，提示自己消失；关了则再出现。
    void check();
    const timers = [2_000, 5_000].map((delay) => {
      return setTimeout(() => void check(), delay);
    });
    const stateSub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void check();
      }
    });
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      stateSub.remove();
    };
  }, [surface]);

  if (!denied) {
    return null;
  }

  return (
    <Card style={{ padding: 14 }}>
      <Label size={13}>
        系统通知权限已关闭，复习提醒和周报提醒会收不到。想开了再去系统设置里允许就行，App
        里的功能不受影响。
      </Label>
      <Row style={{ gap: 20, marginTop: 2 }}>
        <TextAction
          title="去系统设置"
          onPress={() => {
            void Linking.openSettings();
          }}
        />
        <TextAction
          title="知道了"
          onPress={() => {
            setDenied(false);
            void SecureStore.setItemAsync(DISMISS_KEY_PREFIX + surface, "1");
          }}
        />
      </Row>
    </Card>
  );
}
