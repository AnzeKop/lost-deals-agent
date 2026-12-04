// STEP 5. HubSpot in the loop. Nobody types to this agent.
// A deal moving to Closed Lost is the prompt, and the review lands on the deal.
// Run: npm run step5                         wait for deals to be closed as lost (Ctrl-C to stop)
//      npm run step5 -- --once               review the next one, then stop
//      npm run step5 -- --deal "Tidewater"   review this deal now
import { runAgent } from "../src/agent.ts";
import { env, flag, isMain, option } from "../src/env.ts";
import { hubspot, hubspotReadKey, type Deal } from "../src/hubspot.ts";
import { cheap, smart } from "../src/model.ts";
import { lossReview, quotesFromTheRecord, readBeforeJudging } from "../src/review.ts";
import { companyFacts } from "../src/tools/company-facts.ts";

// Two keys. The agent's computer gets the one that can only read. This one can write, and it never leaves this process.
const writer = hubspot(env("HUBSPOT_WRITE_TOKEN"));

// The step 4 agent, with one change.
export const reviewDeal = (deal: Deal, { quiet = false } = {}) =>
  runAgent({
    record: `5-${deal.name.split(":")[0]}`,
    instructions: "You review lost deals in HubSpot. You have your own computer. Your HubSpot key is in $HUBSPOT_TOKEN. It can read and nothing else.",
    task: `Review this lost deal: "${deal.name}" (HubSpot deal ID ${deal.id}).`,
    model: smart(),
    computer: { secrets: hubspotReadKey(), keep: "deal", internet: false },
    skills: "skills",
    reader: { model: cheap(), parallel: 8 },

    // NEW: the review is saved on the deal: a pinned note and the agent's own fields. The harness writes it, not the agent.
    // No approval step, because that is all it can write. Not the stage, not the amount, not what the rep wrote.
    output: lossReview(deal, { saveTo: writer }),

    guardrails: [readBeforeJudging, quotesFromTheRecord],
    research: companyFacts(deal),
    budget: { steps: 25, tokens: 300_000 },
    quiet,
  });

// NEW: the trigger. Ask HubSpot every four seconds for a deal that just moved to Closed Lost, and review it.
// In production this is a webhook into a queue. Deals that were already lost when it started are left for the batch.
async function watchForLostDeals({ once }: { once: boolean }) {
  const started = Date.now();
  const alreadyLost = new Set((await writer.unreviewedLostDeals({ limit: 1000 })).map((d) => d.id));
  console.log(`Watching HubSpot for deals that move to Closed Lost …${alreadyLost.size ? ` (${alreadyLost.size} older lost deals have no review: npm run batch)` : ""}`);

  for (;;) {
    const found = (await writer.unreviewedLostDeals({ modifiedSince: started - 60_000 })).find((d) => !alreadyLost.has(d.id));
    if (found) {
      alreadyLost.add(found.id);
      const deal = await writer.getDeal(found.id); // read it fresh: HubSpot's search can lag behind the record
      console.log(`\nClosed lost: ${deal.name}. The rep wrote: "${deal.repReason || "(nothing)"}"`);
      await reviewDeal(deal).catch((error) => console.log(`\nThe review did not finish: ${(error as Error).message.split("\n")[0]}`));
      if (once) return;
      console.log("\nWatching for the next one …");
    }
    await new Promise((wait) => setTimeout(wait, Number(process.env.POLL_MS ?? 4000)));
  }
}

if (isMain(import.meta.url)) {
  const name = option("--deal");
  if (name) await reviewDeal(await writer.dealNamed(name));
  else await watchForLostDeals({ once: flag("--once") });
}
