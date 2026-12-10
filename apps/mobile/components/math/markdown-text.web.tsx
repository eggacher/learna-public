/** 网页端富文本：与原生端复用同一份离线文档，只是把 WebView 换成 iframe。 */
import { useMemo, useState } from "react";
import { useTheme } from "../../theme/ThemeProvider";
import { markdownDocument } from "./markdown-html";

export function MarkdownText({ text }: { text: string }) {
  const { colors } = useTheme();
  const [height, setHeight] = useState(48);
  const html = useMemo(() => markdownDocument(text, colors.onSurface), [text, colors.onSurface]);
  return (
    <iframe
      title="小书童消息"
      srcDoc={html}
      sandbox="allow-same-origin"
      style={{ width: "100%", height, border: 0 }}
      onLoad={(event) => {
        const content = event.currentTarget.contentDocument?.getElementById("content");
        if (content) {
          new ResizeObserver(() => setHeight(Math.ceil(content.getBoundingClientRect().height) + 2)).observe(content);
        }
      }}
    />
  );
}
