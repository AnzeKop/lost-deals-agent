// Review every closed-lost deal that has no loss review yet. The same agent as step 5, a few deals at a time.
// Run it the day before the talk, so the whole quarter has reviews for the report.
//   npm run batch                         (three at a time)
//   npm run batch -- --limit 5 --concurrency 2
import { log as screen } from "@clack/prompts";
import { env, isMain, option } from "../src/env.ts";
import { hubspot, type Deal } from "../src/hubspot.ts";
import { bold, dim } from "../src/log.ts";
import type { Reviewed } from "../src/quarter.ts";
import { PHASES, reasons } from "../src/review.ts";
import { pool } from "../src/tools/digest-files.ts";
import { reviewDeal } from "../steps/5-hubspot.ts";

const label = (key: string) => reasons().find((r) => r.key === key)?.label ?? key;

// Fan out: one agent per deal, each on its own computer. One line per deal as it finishes.
export async function reviewMany(deals: Deal[], { parallel }: { parallel: number }) {
  const reviewed: Reviewed[] = [];
  let cost = 0;
  const started = Date.now();
  await pool(deals, parallel, async (deal) => {
    try {
      const run = await reviewDeal(deal, { quiet: true });
      cost += run.cost;
      if (!run.result) throw new Error("the agent finished without a review");
      const r = run.result;
      reviewed.push({ deal, review: r });
      const where = dim(`${PHASES[r.lost_in].split(" ")[0]} · ${run.seconds}s`);
      screen.success(`${deal.name.split(":")[0].padEnd(30)} ${dim("rep:")} ${(deal.repReason || "(blank)").padEnd(18)} → ${bold(label(r.primary_reason).padEnd(20))} ${where}`);
    } catch (error) {
      screen.error(`${deal.name.split(":")[0].padEnd(30)} ${(error as Error).message.split("\n")[0].slice(0, 100)}`);
    }
  });
  const each = reviewed.length ? ` ($${(cost / reviewed.length).toFixed(2)} a review)` : "";
  console.log(bold(`\n${reviewed.length} reviewed, ${deals.length - reviewed.length} failed, ${Math.round((Date.now() - started) / 1000)}s, about $${cost.toFixed(2)}${each}.`));
  return reviewed;
}

if (isMain(import.meta.url)) {
  const deals = await hubspot(env("HUBSPOT_WRITE_TOKEN")).unreviewedLostDeals({ limit: Number(option("--limit") ?? 100) });
  console.log(`${deals.length} lost deal(s) without a review.`);
  const reviewed = await reviewMany(deals, { parallel: Number(option("--concurrency") ?? 3) });
  console.log("Now: npm run report, then npm run checks");
  process.exit(reviewed.length === deals.length ? 0 : 1);
}
