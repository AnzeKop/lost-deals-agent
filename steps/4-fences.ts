// STEP 4. Run it safely.
// Your CRM is full of text written by strangers, and the agent reads all of it. Three new options.
// Watch the answer change: outside facts explain why the buyer went quiet.
// Before: npm run fences up     Prove it: npm run fences check
// Run:    npm run step4
import { runAgent } from "../src/agent.ts";
import { env } from "../src/env.ts";
import { hubspot, hubspotReadKey } from "../src/hubspot.ts";
import { cheap, smart } from "../src/model.ts";
import { lossReview, quotesFromTheRecord, readBeforeJudging } from "../src/review.ts";
import { companyFacts } from "../src/tools/company-facts.ts";

const wanted = process.argv.slice(2).join(" ") || "Northgate Utilities";
const deal = await hubspot(env("HUBSPOT_TOKEN")).dealNamed(wanted);

await runAgent({
  record: "4-fences",
  instructions: "You review lost deals in HubSpot. You have your own computer. Your HubSpot key is in $HUBSPOT_TOKEN. It can read and nothing else.",
  task: `Review this lost deal: "${deal.name}" (HubSpot deal ID ${deal.id}).`,
  model: smart(),

  // NEW: internet false. The computer can reach HubSpot and nothing else.
  // Whatever an email tells it to do, there is nowhere to send the data.
  computer: { secrets: hubspotReadKey(), keep: "deal", internet: false },

  skills: "skills",
  reader: { model: cheap(), parallel: 8 },
  output: lossReview(deal),
  guardrails: [readBeforeJudging, quotesFromTheRecord],

  // NEW: research. Outside facts through one narrow door: a tool that takes this company's web address
  // and answers for this company only. The agent never gets the internet.
  research: companyFacts(deal),

  // NEW: a budget. When the job stops, and what one job may cost.
  budget: { steps: 25, tokens: 300_000 },
});
