/** 仅观察进程异常，保留 Node 原有退出行为；退出前事件可能丢失。 */
import { reportProcessError } from './sender'

let monitorInstalled = false

export function installProcessErrorMonitor(): void {
  try {
    if (!monitorInstalled) {
      process.on('uncaughtExceptionMonitor', reportProcessError)
      monitorInstalled = true
    }
  } catch {
    // 观察器安装失败不能影响业务进程启动。
  }
}
