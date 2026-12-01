/**
 * 模型页的「各家报价 + 完整档位」视图(纯服务端组件,RSC)。
 *
 * 一家一张卡:厂商 + 基准价 + 计价口径 + 数据截至 + 出处,下面折叠该家的完整
 * 档位表与逐字可抄的引用串。分卡不排队的原因:同一个模型在不同厂商的行,档位
 * 结构、计价单位、币种都可能不同(按秒/按张/每百万 tokens),一张表塞不下。
 *
 * 口径文案全部来自 `@/lib/pricing/facts`(服务端算好传入),本组件不另写一份。
 */
import type { PublicTierRow } from "@/lib/pricing/public";
import { formatPrice } from "@/lib/pricing/public";

/** 一家厂商的报价视图 */
export interface QuoteView {
  /** 厂商展示名 */
  providerName: string;
  /** 采集侧厂商原文(聚合源与官方源同名时区分) */
  vendor: string;
  /** 是否一手厂商价 */
  official: boolean;
  /** 行价(基准价)文本 */
  priceText: string;
  /** 计价口径句 */
  basisText: string;
  /** 积分口径句;null = 非积分计价 */
  creditText: string | null;
  /** 数据截至 */
  dataAsOf: string;
  /** 出处(官方牌价页) */
  sourceUrl: string;
  /** 该家的档位 */
  tiers: PublicTierRow[];
  /** 逐字可抄的引用串 */
  citation: string;
}

/** 档位表(该家的完整档位;空则不渲染) */
function TierTable({ tiers }: { tiers: PublicTierRow[] }): React.ReactElement | null {
  if (tiers.length === 0) return null;
  return (
    <table className="mt-2 w-full text-left text-[12.5px]">
      <thead>
        <tr className="text-text-3">
          <th className="py-1 pr-3 font-normal">档位</th>
          <th className="py-1 pr-3 font-normal">输入价</th>
          <th className="py-1 pr-3 font-normal">输出价</th>
          <th className="py-1 font-normal">单位</th>
        </tr>
      </thead>
      <tbody>
        {tiers.map((t) => (
          <tr key={t.tierLabel} className="border-t border-line/50">
            <td className="py-1 pr-3 text-text-1">{t.tierLabel}</td>
            <td className="py-1 pr-3 font-mono text-text-1">
              {formatPrice(t.inputPrice, t.currency, t.unit)}
            </td>
            <td className="py-1 pr-3 font-mono text-text-1">
              {formatPrice(t.outputPrice, t.currency, t.unit)}
            </td>
            <td className="py-1 text-text-3">
              {t.unit === "per_1m_tokens" ? "元/百万 tokens" : t.unit}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 各家报价卡列表 */
export function QuoteCards({ quotes }: { quotes: QuoteView[] }): React.ReactElement {
  return (
    <div className="space-y-3">
      {quotes.map((q) => (
        <article
          key={`${q.vendor}|${q.sourceUrl}`}
          className="rounded border border-line bg-panel/40 p-3"
        >
          <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-[14px] font-semibold text-text-1">{q.providerName}</span>
            {!q.official && (
              <span className="rounded border border-line bg-panel-2 px-1.5 py-px text-[10.5px] text-text-3">
                聚合平台挂牌价
              </span>
            )}
            <span className="font-mono text-[14px] text-text-1">{q.priceText}</span>
            <span className="ml-auto text-[11.5px] text-text-3">数据截至 {q.dataAsOf}</span>
          </header>
          <p className="mt-1 text-[12.5px] text-text-2">{q.basisText}</p>
          {q.creditText !== null && (
            <p className="mt-0.5 text-[12.5px] text-text-2">{q.creditText}</p>
          )}
          <p className="mt-1 text-[11.5px] text-text-3">
            出处:
            <a
              href={q.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue hover:text-blue/80"
            >
              官方牌价页
            </a>
          </p>
          <details className="mt-2">
            <summary className="cursor-pointer text-[12px] text-text-3">完整档位与引用串</summary>
            <TierTable tiers={q.tiers} />
            <p className="mt-2 text-[11.5px] text-text-3">引用(逐字可抄)</p>
            <p className="mt-1 font-mono text-[12px] leading-relaxed text-text-1">{q.citation}</p>
          </details>
        </article>
      ))}
    </div>
  );
}
