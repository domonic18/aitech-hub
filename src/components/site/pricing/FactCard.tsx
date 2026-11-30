"use client";

/**
 * 牌价事实卡(GEO 第 2 周批):页面第一屏给 LLM 抄的一段。
 *
 * 为什么要有这张卡:AI 引牌价时最容易错在**口径**(把基准档价说成起价、把积分
 * 当元、把输入价当输出价)。这张卡把「价 + 口径 + 积分单价 + 截至日期 + 出处」
 * 明文摆出来,并给一段逐字可抄的引用串——被正确引用比被多引用更重要。
 *
 * 文案由服务端算好传入(`@/lib/pricing/facts`),本组件只排版 + 复制交互;
 * 口径措辞只有一处(服务端那处),组件里不许另写一份。
 */
import type { FactItem } from "@/lib/pricing/facts";

import { CopyButton } from "./CopyButton";

export function FactCard({
  title,
  items,
  citation,
  sourceUrl,
  sourceLabel,
}: {
  title: string;
  items: FactItem[];
  citation: string;
  sourceUrl: string | null;
  sourceLabel: string | null;
}): React.ReactElement {
  return (
    <section className="rounded-lg border border-line bg-panel-2/60 p-4">
      <h2 className="text-[15px] font-semibold text-text-1">{title}</h2>
      <dl className="mt-3 space-y-1.5">
        {items.map((item) => (
          <div key={item.label} className="flex flex-wrap gap-x-2 text-[13px] leading-relaxed">
            <dt className="shrink-0 text-text-3">{item.label}</dt>
            <dd className="text-text-1">{item.value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 border-t border-line/60 pt-3">
        <p className="text-[11.5px] text-text-3">
          引用(逐字可抄)
          {sourceUrl !== null && sourceLabel !== null && (
            <>
              {" · "}
              <a
                href={sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue hover:text-blue/80"
              >
                {sourceLabel}
              </a>
            </>
          )}
        </p>
        <p className="mt-1 font-mono text-[12.5px] leading-relaxed text-text-1">{citation}</p>
        <div className="mt-2">
          <CopyButton text={citation} />
        </div>
      </div>
    </section>
  );
}
