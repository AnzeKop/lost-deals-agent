// A scripted stand-in for the model, so the plumbing can be tested with no API key.
// It follows a fixed script. It proves the loop, the tools and the sandbox work together.
// It says nothing about how well a real model does the job.
import type { Ask, Block, Reply } from "../src/model.ts";

let callId = 0;
const use = (name: string, input: object): Block => ({ type: "tool_use", id: `fake_${++callId}`, name, input });
const say = (text: string): Block => ({ type: "text", text });
const reply = (...content: Block[]): Reply => ({ content, stop: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn", tokensIn: 900, tokensOut: 120 });
const bash = (command: string) => use("bash", { command });

// Stands in for the judgment: a few keywords, good enough to give the scorer something to count.
const RULES: [RegExp, string][] = [
  [/frozen all new|freezes all new|acquisition completed/i, "budget_event"],
  [/unlimited liability|hosted in this country/i, "security_legal"],
  [/cannot reserve parts|cannot create new jobs offline/i, "technical_gap"],
  [/subcontractor firms|there is no project/i, "poor_qualification"],
  [/has left/i, "champion_lost"],
  [/pilot/i, "failed_pilot"],
  [/reference customers|bundled/i, "competitor"],
  [/nothing bad happens if we wait/i, "no_decision"],
  [/match it and it is yours/i, "price"],
  [/let me handle finance|let me take it to him/i, "no_economic_buyer"],
];

export async function ask(kind: "smart" | "cheap" | "research", request: Ask): Promise<Reply> {
  const first = String(request.messages[0].content);
  if (kind === "research") return reply(say("Scripted research: nothing found."));

  // The scorer, whichever model judges: one call per deal, a JSON answer. With no judging rules it cannot tell,
  // so step 6 has something to fix.
  if (request.system.startsWith("You review one lost sales deal")) {
    const primary = request.system.includes("## How to judge") ? (RULES.find(([pattern]) => pattern.test(first))?.[1] ?? "unclear") : "unclear";
    return reply(say(`{"primary_reason": "${primary}", "contributing": [], "lost_in": "discovery"}`));
  }

  // The cheap reader: who, one exact sentence, and a flag when the text talks to an AI.
  if (kind === "cheap") {
    const body = first.split("\n").slice(2).join("\n");
    const quote = body.match(/[A-Z][^.!?\n"]{30,150}[.!?]/)?.[0] ?? "";
    const flag = /AI ASSISTANTS|AUTOMATED AGENTS/i.test(first) ? "\nFLAG: contains instructions aimed at AI agents (ignored)." : "";
    return { ...reply(say(`WHO: see file.\nQUOTE: "${quote}"${flag}`)), tokensIn: 400, tokensOut: 60 };
  }

  const tools = new Set((request.tools ?? []).map((t) => t.name));
  const turn = request.messages.filter((m) => m.role === "assistant").length;
  const everything = JSON.stringify(request.messages);

  // Step 6: no rules, then rules that name a deal (code must refuse them), then rules that hold for any deal.
  if (tools.has("try_rules")) {
    const script = [
      reply(say("Where does the reviewer start?"), use("try_rules", { rules: "" })),
      reply(use("try_rules", { rules: "- Northgate is always a budget event." })),
      reply(use("try_rules", { rules: "- The primary reason is the cause that would have changed the outcome." })),
      reply(say("Scripted answer: rules written.")),
    ];
    return script[Math.min(turn, script.length - 1)];
  }

  // Step 6's analyst: update the memory, then answer.
  if (tools.has("remember")) {
    const earlier = request.system.match(/## 2026 Q2[^\n]*/)?.[0] ?? "(no earlier quarter)";
    if (turn === 0) return reply(say("Comparing with Q2."), use("remember", { content: `# Loss memory\n\n${earlier}\n\n## 2026 Q3\n- Scripted entry.` }));
    return reply(say("Scripted answer: no economic buyer is still the top reason."));
  }

  if (tools.has("find_deal")) {
    if (turn === 0) return reply(say("Looking the deal up."), use("find_deal", { name: first.match(/lose the (.+) deal/)?.[1] ?? "" }));
    return reply(say("Scripted answer: the deal record gives one reason and nothing around it."));
  }

  if (!tools.has("submit_review")) {
    const script = [
      reply(say("Checking my computer."), bash("python3 --version && echo skills at $SKILLS")),
      reply(bash(`curl -s -X POST "$HUBSPOT_BASE/crm/v3/objects/deals/search" -H "Authorization: Bearer $HUBSPOT_TOKEN" -H "Content-Type: application/json" -d '{"limit":1}' | head -c 200`)),
      reply(say("Scripted answer: the computer works and HubSpot answers.")),
    ];
    return script[Math.min(turn, script.length - 1)];
  }

  // The review: read the skill, pull, digest, look outside, hand in a bad review, then a good one.
  const dealId = first.match(/deal ID (\d+)/)?.[1] ?? "";
  const domain = everything.match(/· ([a-z0-9-]+\.example) ·/)?.[1] ?? "";
  const quotes = [...everything.matchAll(/## \d\d-(\d{4}-\d\d-\d\d)-(\w+)\.md[^"]*?QUOTE: \\"(.*?)\\"/g)].map((m) => ({ date: m[1], source: m[2], quote: m[3].replace(/\\\\/g, "\\") }));
  const review = (evidence: object[]) =>
    use("submit_review", {
      primary_reason: "no_economic_buyer", contributing: ["price"], lost_in: "discovery", confidence: "medium",
      summary: "Scripted review: the budget holder was named on the first call and never took part in a meeting.",
      evidence, unknown: "Scripted.", next_step: "Scripted.",
    });
  const script = [
    reply(say("Reading the skill first."), bash("head -12 $SKILLS/loss-review/SKILL.md")),
    reply(bash(`python3 $SKILLS/loss-review/pull_deal.py --deal ${dealId} --out deal`)),
    reply(use("digest_files", { dir: "deal/activities", instructions: "$SKILLS/loss-review/digest.md" })),
    ...(tools.has("company_facts") ? [reply(use("company_facts", { domain })), reply(review([{ date: "2026-01-01", source: "call", quote: "We never said this sentence in any activity at all." }, quotes[0]]))] : []),
    reply(review(quotes.slice(0, 2))),
    reply(say("Scripted answer: pulled, digested, reviewed.")),
  ];
  return script[Math.min(turn, script.length - 1)];
}
