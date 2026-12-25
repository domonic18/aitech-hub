/**
 * 牌价命中卡:模型 × 厂商一条牌价行(口径摘要来自 facts.ts,与事实卡一字不差)。
 * 站内链指向模型页(无可用 slug 回落 /pricing/)。RSC 纯展示。
 */
import Link from "next/link";

import { formatCnDate } from "@/lib/datetime";
import { FREE_TIER_LABEL } from "@/lib/pricing/facts";
import type { PricingSearchHit } from "@/lib/search/search-view";
import Marked from "./Marked";
import { HitMeta, HitSummary, HitTitle, HitTop, HIT_CARD_CLASS } from "./HitChrome";

export default function PricingHit({
  hit,
  terms,
}: {
  hit: PricingSearchHit;
  terms: string[];
}): React.ReactElement {
  return (
    <Link href={hit.href} className={HIT_CARD_CLASS}>
      <HitTop
        chip={
          <span className="whitespace-nowrap rounded border border-green/30 bg-green/10 px-[9px] py-px font-mono text-[11px] text-green-hi">
            牌价
          </span>
        }
        date={hit.dateIso ? formatCnDate(new Date(hit.dateIso)) : ""}
        hitPct={hit.hitPct}
        semanticOnly={hit.semanticOnly}
      />
      <HitTitle>
        <Marked text={hit.title} terms={terms} />
      </HitTitle>
      {hit.snippet && (
        <HitSummary>
          <Marked text={hit.snippet} terms={terms} />
        </HitSummary>
      )}
      <HitMeta>
        <span>{hit.providerName}</span>
        {hit.freeTier !== null && hit.freeTier.trim() !== "" && (
          <span>
            {FREE_TIER_LABEL}:{hit.freeTier}
          </span>
        )}
        {hit.isFree && <span>完全免费</span>}
        {hit.contextWindow !== null && hit.contextWindow !== "" && (
          <span>上下文 {hit.contextWindow}</span>
        )}
      </HitMeta>
    </Link>
  );
}
