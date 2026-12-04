// STEP 1. An agent is a model in a loop, with tools.
// This file is the whole idea. From step 2 on, the same loop lives in src/loop.ts, and runAgent wraps it.
// Run: npm run step1              (the Northgate Utilities deal)
//      npm run step1 -- "Alder"   (any other deal, by name)
import { env } from "../src/env.ts";
import { hubspot } from "../src/hubspot.ts";
import { openLog } from "../src/log.ts";
import type { Tool } from "../src/loop.ts";
import { smart, textOf, type ToolUse } from "../src/model.ts";

const wanted = process.argv.slice(2).join(" ") || "Northgate Utilities";
const crm = hubspot(env("HUBSPOT_TOKEN"));

// A tool: a name, a description the model reads, the input it takes, and code that runs here, not in the model.
// This one is narrow on purpose. It returns the deal's own fields and nothing around them.
const findDeal: Tool = {
  spec: {
    name: "find_deal",
    description: "Look up one deal in HubSpot by name. Returns its name, amount, stage, close date and the closed-lost reason the rep entered.",
    input_schema: { type: "object", properties: { name: { type: "string", description: "The deal or company name" } }, required: ["name"] },
  },
  async run({ name }) {
    const deal = await crm.findDeal(String(name));
    if (!deal) return `No deal found for "${name}".`;
    return JSON.stringify({ name: deal.name, amount: `EUR ${deal.amount.toLocaleString("en-US")}`, stage: deal.stage, close_date: deal.closeDate, closed_lost_reason: deal.repReason });
  },
};

const model = smart();
const system = "You answer questions about deals in HubSpot. Answer in under 100 words.";
const messages: any[] = [{ role: "user", content: `Why did we lose the ${wanted} deal?` }];
const log = openLog("1-loop", { task: messages[0].content }); // every step on screen, and in full in runs/

for (let step = 1; step <= 8; step++) {
  // THINK: the model reads the whole conversation so far and decides what to do next.
  const reply = await log.think(step, model.ask({ system, messages, tools: [findDeal.spec] }));
  messages.push({ role: "assistant", content: reply.content });

  // DONE: it asked for no tool, so this is its answer.
  const calls = reply.content.filter((block): block is ToolUse => block.type === "tool_use");
  if (calls.length === 0) {
    log.done(textOf(reply.content));
    break;
  }

  // ACT: run the tool it asked for. LOOK: hand back what came out, and go round again.
  const results = [];
  for (const call of calls) {
    const output = await findDeal.run(call.input);
    log.act(call, output);
    results.push({ type: "tool_result", tool_use_id: call.id, content: output });
  }
  messages.push({ role: "user", content: results });
}
