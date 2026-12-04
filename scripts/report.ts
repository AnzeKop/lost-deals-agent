// The counting. No model here: once every lost deal has a written reason, this is a report.
// (In HubSpot it is a deal report grouped by "Loss review: primary reason".)
//   npm run report
import { env } from "../src/env.ts";
import { hubspot } from "../src/hubspot.ts";
import { PHASES, reasons } from "../src/review.ts";

const label = (key: string) => reasons().find((r) => r.key === key)?.label ?? key;
const deals = await hubspot(env("HUBSPOT_TOKEN")).lostDeals();
const reviewed = deals.filter((d) => d.review.loss_review_reason);
if (!reviewed.length) {
  console.log(`${deals.length} lost deals, none reviewed yet. Run: npm run batch`);
  process.exit(0);
}

type Row = [string, number, number];
function tally(pick: (d: (typeof deals)[number]) => string[]): Row[] {
  const rows = new Map<string, Row>();
  for (const d of reviewed) for (const key of pick(d)) {
    const row = rows.get(key) ?? [key, 0, 0];
    rows.set(key, [key, row[1] + 1, row[2] + d.amount]);
  }
  return [...rows.values()].sort((a, b) => b[1] - a[1] || b[2] - a[2]);
}
function table(title: string, rows: Row[]) {
  const most = Math.max(...rows.map((r) => r[1]));
  const width = Math.max(30, ...rows.map((r) => r[0].length));
  console.log(`\n${title}`);
  for (const [name, count, amount] of rows) {
    console.log(`  ${name.padEnd(width)} ${String(count).padStart(3)}  ${"█".repeat(Math.max(1, Math.round((count / most) * 24))).padEnd(25)} EUR ${amount.toLocaleString("en-US").padStart(10)}`);
  }
}

const dates = reviewed.map((d) => d.closeDate).sort();
const total = reviewed.reduce((n, d) => n + d.amount, 0);
console.log(`${reviewed.length} lost deals with a review (of ${deals.length}), closed ${dates[0]} to ${dates[dates.length - 1]}, EUR ${total.toLocaleString("en-US")}`);
table("What the rep entered", tally((d) => [d.repReason.trim() || "(left blank)"]));
table("What the record says: primary reason", tally((d) => [label(d.review.loss_review_reason)]));
table("Contributing reasons (a deal can have several)", tally((d) => d.review.loss_review_factors.split(";").filter(Boolean).map(label)));
table("Where the deal was really lost", tally((d) => [PHASES[d.review.loss_review_phase] ?? d.review.loss_review_phase]));

const price = reviewed.filter((d) => /price/i.test(d.repReason));
const really = price.filter((d) => d.review.loss_review_reason === "price");
if (price.length) console.log(`\nThe rep entered "Price" on ${price.length} deals. The review agrees on ${really.length}.`);
const several = reviewed.filter((d) => d.review.loss_review_factors.split(";").filter(Boolean).length > 0);
console.log(`${several.length} of ${reviewed.length} deals were lost for more than one reason.`);
