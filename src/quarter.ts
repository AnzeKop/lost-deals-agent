// Step 6's analyst: the quarter it is given. The counting is code, so the agent never counts.
import type { Deal } from "./hubspot.ts";
import type { Review } from "./review.ts";

export type Reviewed = { deal: Deal; review: Review };

export const LOSS_MEMORY = process.env.MEMORY_FILE ?? "memory/losses.md";

export function quarterBrief(quarter: string, reviewed: Reviewed[]) {
  const eur = (n: number) => `EUR ${n.toLocaleString("en-US")}`;
  const tally = (pick: (r: Reviewed) => string) => {
    const rows = new Map<string, { deals: number; amount: number }>();
    for (const r of reviewed) {
      const key = pick(r) || "(blank)";
      const row = rows.get(key) ?? { deals: 0, amount: 0 };
      rows.set(key, { deals: row.deals + 1, amount: row.amount + r.deal.amount });
    }
    return [...rows].sort((a, b) => b[1].deals - a[1].deals).map(([key, row]) => `${key} ${row.deals} (${eur(row.amount)})`).join(", ");
  };
  const total = reviewed.reduce((sum, r) => sum + r.deal.amount, 0);

  return `This quarter: ${quarter}.

## Counts
- ${reviewed.length} lost deals, ${eur(total)}.
- The reps entered: ${tally((r) => r.deal.repReason)}.
- The reviews found: ${tally((r) => r.review.primary_reason)}.
- Where they were really lost: ${tally((r) => r.review.lost_in)}.

## The reviews
${reviewed.map(({ deal, review }) => `- ${deal.name.split(":")[0]} (${eur(deal.amount)}, rep: ${deal.repReason || "blank"}): ${review.primary_reason}${review.contributing.length ? ` + ${review.contributing.join(", ")}` : ""}, lost in ${review.lost_in}. ${review.summary}`).join("\n")}`;
}
