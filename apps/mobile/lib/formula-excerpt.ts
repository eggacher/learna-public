/** 判断截断后的题目摘要是否可以安全交给数学排版组件。 */
import katex from "katex";

/** 与数学组件使用相同的定界符；摘要不完整时不能让 KaTeX 显示错误。 */
const FORMULA_PATTERN = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g;

export function hasRenderableFormulaExcerpt(source: string): boolean {
  let offset = 0;
  let hasFormula = false;
  for (const match of source.matchAll(FORMULA_PATTERN)) {
    const plainPart = source.slice(offset, match.index);
    // 截断的定界符和裸命令都不能混入数学组件，否则会把源码露给孩子。
    if (/\$|\\[a-zA-Z]+|\\[()[\]]/.test(plainPart)) {
      return false;
    }
    try {
      katex.renderToString(match[1] ?? match[2] ?? match[3] ?? match[4], {
        throwOnError: true,
        trust: false,
        maxExpand: 200,
      });
    } catch {
      return false;
    }
    hasFormula = true;
    offset = match.index! + match[0].length;
  }
  return hasFormula && !/\$|\\[a-zA-Z]+|\\[()[\]]/.test(source.slice(offset));
}
