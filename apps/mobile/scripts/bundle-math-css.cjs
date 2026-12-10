/** 将 KaTeX 字体内嵌到样式，保证公式无需联网加载字体。更新 KaTeX 后重新运行。 */
const fs = require('node:fs');
const path = require('node:path');
const root = path.dirname(require.resolve('katex/package.json'));
const css = fs.readFileSync(path.join(root, 'dist/katex.min.css'), 'utf8').replace(/src:[^;]+;/g, (source) => {
  const font = /url\(([^)]+\.woff2)\)/.exec(source);
  if (!font) return source;
  const data = fs.readFileSync(path.join(root, 'dist', font[1]));
  return `src:url(data:font/woff2;base64,${data.toString('base64')}) format('woff2');`;
});
fs.writeFileSync(path.join(__dirname, '../components/math/bundled-css.ts'), '/** 自动生成的离线公式字体；由 scripts/bundle-math-css.cjs 生成。 */\nexport const mathCss = ' + JSON.stringify(css) + ';\n');
