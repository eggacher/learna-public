import { useRouter } from "expo-router";
import { Button } from "../components/ui/Button";
import { Screen } from "../components/ui/Screen";
export default function NotFound() {
  const router = useRouter();
  return (
    <Screen title="这页暂时找不到" subtitle="回到今天，继续学习吧。">
      <Button title="回到今日" onPress={() => router.replace("/(tabs)")} />
    </Screen>
  );
}
