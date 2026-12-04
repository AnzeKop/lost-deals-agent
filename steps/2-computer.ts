// STEP 2. Give it a computer.
// From here on, step 1's loop is runAgent, and every pattern is one option on it.
// The custom tool is gone. Watch it pull the whole deal itself, and work out how HubSpot stores one.
// Run: npm run step2
import { runAgent } from "../src/agent.ts";
import { hubspotReadKey } from "../src/hubspot.ts";
import { smart } from "../src/model.ts";

const wanted = process.argv.slice(2).join(" ") || "Northgate Utilities";

await runAgent({
  record: "2-computer",
  instructions: `You answer questions about deals in HubSpot.
You have your own computer. HubSpot's REST API is at $HUBSPOT_BASE and your key is in $HUBSPOT_TOKEN.
A deal has notes, calls, meetings and emails linked to it. Save what you pull to files and read it there.
Answer in under 200 words.`,
  task: `Why did we lose the ${wanted} deal?`,
  model: smart(),

  // NEW: a computer. A fresh Linux machine for this one job, destroyed afterwards.
  // The agent gets one tool, bash, and a HubSpot key that can only read.
  computer: { secrets: hubspotReadKey() },
});
