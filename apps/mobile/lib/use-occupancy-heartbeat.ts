/** 占用心跳：会话存续期间每 30 秒续租一次，对应服务端 60 秒到期。 */
import { useEffect } from "react";
import { ApiError } from "./api";

const HEARTBEAT_INTERVAL_MS = 30_000;

const LOST_TYPES = new Set(["TASK_OCCUPIED", "TASK_OCCUPANCY_NOT_FOUND"]);

export function useOccupancyHeartbeat(input: {
  active: boolean;
  beat: () => Promise<unknown>;
  onLost: () => void;
}): void {
  const { active, beat, onLost } = input;

  useEffect(() => {
    if (!active) {
      return;
    }
    const timer = setInterval(() => {
      void (async () => {
        try {
          await beat();
        } catch (error) {
          // 占用已被接管或过期：继续计时只会写脏数据，直接收手并告知用户。
          if (error instanceof ApiError && LOST_TYPES.has(error.problem.type)) {
            onLost();
          }
        }
      })();
    }, HEARTBEAT_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [active, beat, onLost]);
}
