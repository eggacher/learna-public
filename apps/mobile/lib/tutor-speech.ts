/**
 * 朗读文本处理（拍板 #6/#13）：把 Markdown 源文变成「念出来不别扭」的纯文本。
 *
 * 公式一律念作「公式」而不是念 LaTeX 源码——念 `\frac{1}{2}` 只是噪音，
 * 孩子要听的是讲解思路，公式可以回头在屏幕上自己看。
 */

/** 连续多个公式只念一次「公式」，否则一句话里会听到一串重复。 */
export function toSpeakableText(markdown: string): string {
  const withoutFormulas = markdown
    .replace(/\$\$[\s\S]+?\$\$/g, '公式')
    .replace(/\\\[[\s\S]+?\\\]/g, '公式')
    .replace(/\$[^$\n]+?\$/g, '公式')
    .replace(/\\\([\s\S]+?\\\)/g, '公式')
    .replace(/(公式)([\s、，。]*公式)+/g, '公式')

  return (
    withoutFormulas
      // 结构标记去掉，只留内容
      .replace(/^ {0,3}#{1,6}\s+/gm, '')
      .replace(/^\s*>\s?/gm, '')
      .replace(/^\s*[-*+]\s+/gm, '')
      .replace(/^\s*\d+[.)]\s+/gm, '')
      .replace(/^\s*-{3,}\s*$/gm, '')
      // 行内格式：加粗只留文字，表格竖线变停顿
      .replace(/\*\*([^*\n]+)\*\*/g, '$1')
      .replace(/\|/g, '，')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{2,}/g, '\n')
      .trim()
  )
}
