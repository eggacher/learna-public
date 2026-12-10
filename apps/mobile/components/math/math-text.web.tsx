/** 网页数学富文本与原生端复用离线公式文档。 */
import { useMemo, useState } from "react";
import { useTheme } from "../../theme/ThemeProvider";
import { mathDocument } from "./math-html";
export function MathText({ text, bold, muted, size = 16 }: { text: string; bold?: boolean; muted?: boolean; size?: number }) {
  const { colors } = useTheme();
  const [height, setHeight] = useState(80);
  const html = useMemo(() => mathDocument(text, muted ? colors.onSurfaceVariant : colors.onSurface, bold, size), [text, muted, colors, bold, size]);
  // pointer-events:none：纯展示不吃触摸，与原生端 pointerEvents="none" 同口径
  return <iframe title="数学内容" srcDoc={html} sandbox="allow-same-origin"
    style={{ width: "100%", height, border: 0, pointerEvents: "none" }} onLoad={(event) => {
      const content = event.currentTarget.contentDocument?.getElementById("content");
      if (content) {
        new ResizeObserver(() => setHeight(Math.ceil(content.getBoundingClientRect().height) + 2)).observe(content);
      }
    }} />;
}
