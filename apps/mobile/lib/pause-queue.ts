/**
 * 暂停补报队列：切后台/锁屏时先本地暂停、再把暂停时刻排队上报。
 * FIFO 且同一时刻只允许一个冲洗在飞——否则「继续」会抢在暂停上报前到达服务端，顺序被打乱。
 */
import { ApiError } from "./api";
import type { FocusPauseReason } from "@learna/contracts";

export interface PendingPause {
  reason: FocusPauseReason;
  seq: number;
  occurredAt: string;
}

export class PauseQueue {
  private items: PendingPause[] = [];
  private inflight: Promise<void> | null = null;

  constructor(private readonly send: (pending: PendingPause) => Promise<void>) {}

  push(pending: PendingPause): void {
    this.items.push(pending);
  }

  snapshot(): PendingPause[] {
    return [...this.items];
  }

  get size(): number {
    return this.items.length;
  }

  clear(): void {
    this.items = [];
  }

  /** 逐个补报；网络失败就停手保留队列，等服务恢复再冲。 */
  async flush(): Promise<void> {
    if (this.inflight) {
      await this.inflight;
      return;
    }
    const run = this.drain();
    this.inflight = run;
    try {
      await run;
    } finally {
      this.inflight = null;
    }
  }

  private async drain(): Promise<void> {
    while (this.items.length > 0) {
      const pending = this.items[0];
      try {
        await this.send(pending);
        this.items.shift();
      } catch (error) {
        // 会话已收口（例如任务被完成）时丢弃，避免队列卡住后续操作。
        if (error instanceof ApiError && error.problem.type === "TASK_SESSION_STATE_INVALID") {
          this.items.shift();
          continue;
        }
        return;
      }
    }
  }
}
