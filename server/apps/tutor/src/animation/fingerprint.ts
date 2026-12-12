/**
 * 动画产物的指纹（S18 拍板 #10）：模型名 + 归一化空格后的题面，sha256 后同一道题全网共用一份产物。
 *
 * 为什么单独一个文件：模板下线（S34）后，指纹仍然要跟着产物走——自由页道按
 * `free-page/模型/提示版本` 命名空间调用它，产物仓按指纹去重。放在这里避免自由页道
 * 反向依赖已经删掉的模板表。
 */
import { createHash } from 'node:crypto'

export function sceneFingerprint(model: string, problemText: string): string {
  return createHash('sha256').update(`${model}\n${normalizeProblemText(problemText)}`).digest('hex')
}

function normalizeProblemText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}
