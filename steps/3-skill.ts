// STEP 3. The right context, and a smart model in the right place.
// Four new options. Watch the cheap model read every activity, and code check the review before it is accepted.
// Run: npm run step3
import { runAgent } from "../src/agent.ts";
import { env } from "../src/env.ts";
import { hubspot, hubspotReadKey } from "../src/hubspot.ts";
import { cheap, smart } from "../src/model.ts";
import { lossReview, quotesFromTheRecord, readBeforeJudging } from "../src/review.ts";

const wanted = process.argv.slice(2).join(" ") || "Northgate Utilities";
const deal = await hubspot(env("HUBSPOT_TOKEN")).dealNamed(wanted);

await runAgent({
  record: "3-skill",
  instructions: "You review lost deals in HubSpot. You have your own computer. Your HubSpot key is in $HUBSPOT_TOKEN.",
  task: `Review this lost deal: "${deal.name}" (HubSpot deal ID ${deal.id}).`,
  model: smart(),
  computer: { secrets: hubspotReadKey(), keep: "deal" },

  // NEW: skills. A folder with how my team reviews a lost deal: one page, a list of reasons, a script that pulls a deal.
  // The agent sees one line about it, and opens it when the job needs it.
  skills: "skills",

  // NEW: a second model. A cheap one reads every call, note and email, eight at a time, and takes notes.
  // The smart model only reads the notes and the few files that matter.
  reader: { model: cheap(), parallel: 8 },

  // NEW: one way out. The agent hands in a review in a fixed shape: reasons from the team's list, dates, quotes.
  // This is a dry run: nothing is written to HubSpot yet.
  output: lossReview(deal),

  // NEW: guardrails, checked in code before the review is accepted, so the agent cannot talk its way past them.
  // The cheap model must have read every activity, and every quote must be in the record, word for word.
  guardrails: [readBeforeJudging, quotesFromTheRecord],
});
