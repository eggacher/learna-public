/** 自由页字幕的保守数字检查：拒绝子串命中与明确否定，不推断自然语言语义。 */
import { equalExact, evaluateExact } from './exact-number'

/** 规范化可见写法；π 的隐式乘号统一为显式乘号。 */
function normalizeCaption(text: string): string {
  return text.normalize('NFKC').replace(/\s+/g, '').replace(/−/g, '-').replace(/π/g, 'pi').replace(/(\d)(?=pi)/g, '$1*')
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 只检查有明确完整数字的字幕；否定字出现时宁可误拒，也不猜语义。 */
export function captionContainsValue(captions: string[], value: string): boolean {
  const target = normalizeCaption(value)
  if (!target || target.length > 128) {
    return false
  }
  const fraction = /^(\d+)\/(\d+)$/.exec(target)
  const direct = new RegExp(`(?<![\\d./-])(?<!分之)${escapeRegex(target)}(?![\\d./])(?!分之)`)
  const fractionSpoken = fraction
    ? new RegExp(`(?<![\\d./-])${fraction[2]}分之${fraction[1]}(?![\\d./])`)
    : null
  let numericTarget: ReturnType<typeof evaluateExact> | null = null
  if (/^\d+(?:\.\d+)?$/.test(target)) {
    try {
      numericTarget = evaluateExact(target)
    } catch {
      return false
    }
  }
  for (const raw of captions) {
    const caption = normalizeCaption(raw)
    if (/[不没错非假≠]/.test(caption) || caption.includes('!=')) {
      continue
    }
    if (direct.test(caption) || fractionSpoken?.test(caption)) {
      return true
    }
    if (numericTarget) {
      for (const match of caption.matchAll(/(?<![\d./-])(?<!分之)\d+(?:\.\d+)?(?![\d./])(?!分之)/g)) {
        try {
          if (equalExact(numericTarget, evaluateExact(match[0]))) {
            return true
          }
        } catch {
          // 字幕中的长数字或不支持的写法不能作为通过依据。
        }
      }
    }
  }
  return false
}
