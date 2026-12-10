/**
 * 把带 LaTeX 定界符的源文压成纯文本（列表摘录 / teaser 专用）。
 *
 * 错题本的摘录是服务端截断的一行预览：`$` 常被截成半截，KaTeX 配不了对，
 * 走 MathText 照样露符号，一行一个 WebView 又太重。这里把常见的 LaTeX 写法
 * 换成可读字符（分数、根号、希腊字母与运算符），再压掉多余空白；完整排版留给详情页。
 *
 * 「2\frac{1}{4}」是带分数：直接拼成 21/4 会被读成二十一分之四，所以按中文写法压成「2又1/4」。
 */

/**
 * 记号替换表。先剥定界符再套这张表：带分数要看前一个字符是不是数字
 * （`2$\frac{1}{4}$` 去掉 `$` 之后才连得上），运算符连带的空格一并吃掉。
 */
const PLAIN_NOTATIONS: [RegExp, string][] = [
  [/\\(?:left|right)\s*/g, ""],
  // 带分数：数字紧跟分数，按「2又1/4」写，避免拼成 21/4
  [/(\d)\s*\\(?:d?frac)\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "$1又$2/$3"],
  [/\\(?:d?frac)\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "$1/$2"],
  [/\\sqrt\s*\{([^{}]*)\}/g, "√$1"],
  [/([\^_])\s*\{([^{}]*)\}/g, "$1$2"],
  [/\\pi(?![a-zA-Z])\s*/g, "π"],
  [/\\times\s*/g, "×"],
  [/\\div\s*/g, "÷"],
  [/\\cdot\s*/g, "·"],
  [/\\pm\s*/g, "±"],
  [/\\angle\s*/g, "∠"],
  [/\\(?:le|leq)(?![a-zA-Z])\s*/g, "≤"],
  [/\\(?:ge|geq)(?![a-zA-Z])\s*/g, "≥"],
  [/\\(?:ne|neq)(?![a-zA-Z])\s*/g, "≠"],
];

export function plainFormulaText(source: string): string {
  const undelimited = source
    .replace(/\$\$?/g, "")
    .replace(/\\\(|\\\)|\\\[|\\\]/g, "");
  const plain = PLAIN_NOTATIONS.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), undelimited);
  return plain.replace(/\s+/g, " ").trim();
}
