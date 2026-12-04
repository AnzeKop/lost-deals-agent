// Take a review off a deal, so you can run it again. For rehearsals.
//   npm run reset -- "Tidewater"            remove the review (note and properties)
//   npm run reset -- "Tidewater" --reopen   also move the deal back to an open stage and clear the rep's reason
//   npm run reset -- --all                  remove every review
//   npm run reset -- --memory               step 6's analyst forgets everything but the Q2 entry it ships with
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { env } from "../src/env.ts";
import { LOSS_MEMORY } from "../src/quarter.ts";
import { hubspot, REVIEW_PROPS, type Deal } from "../src/hubspot.ts";

const hs = hubspot(env("HUBSPOT_WRITE_TOKEN"));
const reopen = process.argv.includes("--reopen");
const name = process.argv.slice(2).filter((a) => !a.startsWith("--")).join(" ");

async function reset(deal: Deal) {
  if (deal.review.loss_review_note_id) await hs.deleteNote(deal.review.loss_review_note_id);
  await hs.updateDeal(deal.id, {
    ...Object.fromEntries(REVIEW_PROPS.map((p) => [p, ""])),
    ...(reopen ? { dealstage: process.env.HUBSPOT_OPEN_STAGE ?? "contractsent", closed_lost_reason: "" } : {}),
  });
  console.log(`Reset: ${deal.name}${reopen ? " (reopened)" : ""}`);
}

if (process.argv.includes("--memory")) {
  mkdirSync(dirname(LOSS_MEMORY), { recursive: true });
  copyFileSync("seed/memory-q2.md", LOSS_MEMORY);
  console.log(`Reset: ${LOSS_MEMORY} holds the Q2 entry only`);
} else if (process.argv.includes("--all")) {
  for (const deal of (await hs.lostDeals()).filter((d) => d.review.loss_review_date)) await reset(deal);
} else {
  const deal = name ? await hs.findDeal(name) : null;
  if (!deal) throw new Error('Which deal? For example: npm run reset -- "Tidewater" --reopen');
  await reset(deal);
}
