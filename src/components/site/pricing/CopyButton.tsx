"use client";

/**
 * 复制按钮(纯客户端):把一段文本(事实卡的引用串等)复制到剪贴板。
 *
 * 为什么单独成文件:引用串是**给人抄、也给机器抄**的一段话——页面把它明文渲染
 * (爬虫要读得到),复制按钮只给人用。剪贴板不可用(非安全上下文)时静默失败,
 * 不弹窗打断阅读。
 */
import { useState } from "react";

export function CopyButton({
  text,
  label = "复制",
  className = "",
}: {
  text: string;
  label?: string;
  className?: string;
}): React.ReactElement {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={`rounded border border-line bg-panel-2 px-2 py-1 text-[11.5px] leading-none text-text-2 transition-colors hover:border-line-hover hover:text-text-1 ${className}`}
      onClick={() => {
        void navigator.clipboard
          .writeText(text)
          .then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
          .catch(() => undefined);
      }}
    >
      {copied ? "已复制" : label}
    </button>
  );
}
