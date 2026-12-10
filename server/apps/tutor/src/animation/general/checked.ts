/**
 * 通用演示里算核调用的结果形态：算核对非法输入直接抛错，在工具边界收成结果对象，原因原样交给模型。
 */
export type Checked<T> = { ok: true; value: T } | { ok: false; reason: string }

export function checkedOf<T>(run: () => T): Checked<T> {
  try {
    return { ok: true, value: run() }
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) }
  }
}
