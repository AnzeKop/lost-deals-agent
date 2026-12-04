// Step 6's one tool: try a set of judging rules on the practice deals, and see what comes back wrong.
// It runs the judging evals with the cheap model, all practice deals at once. Code keeps the best rules,
// so the agent can try anything and lose nothing. Rules that name a deal are refused: they would only
// remember the practice deals, not learn from them.
import type { Tool } from "../loop.ts";
import type { Model } from "../model.ts";
import { runEvals, type Eval } from "../../evals/eval.ts";
import { cases, hardCases, judging, type Judging } from "../../evals/judge.ts";

const dealNames = [...cases, ...hardCases].map((c) => c.name.split(" ")[0]);

export function tryRulesTool({ on: practice, judge }: { on: Eval<Judging>[]; judge: Model }) {
  let best = { rules: "", right: -1 };

  const tool: Tool = {
    spec: {
      name: "try_rules",
      description:
        "Score a set of judging rules on the practice deals. Returns how many the reviewer got right, and what it said on each miss. " +
        "The best rules so far are kept. Rules must not name a deal or a company, and must stay under 2,000 characters.",
      input_schema: {
        type: "object",
        properties: { rules: { type: "string", description: "The full judging rules, as markdown bullets. An empty string means no rules." } },
        required: ["rules"],
      },
    },
    async run({ rules }) {
      const text = String(rules).trim();
      const named = dealNames.find((name) => new RegExp(`\\b${name}\\b`, "i").test(text));
      if (named) throw new Error(`Refused: the rules name a deal (${named}).`);
      if (text.length > 2000) throw new Error(`Refused: ${text.length} characters, the limit is 2,000.`);

      const results = await runEvals(practice, judging(text, judge));
      const right = results.filter((r) => r.passed).length;
      if (right > best.right) best = { rules: text, right };
      const misses = results.filter((r) => !r.passed).map((r) => `- ${r.description.split(":")[0]}: agreed ${r.checks[0]?.expected}, the reviewer said ${r.checks[0]?.value ?? r.error}`);
      return `Practice: ${right} of ${results.length} right. Best so far: ${best.right}.\n${misses.join("\n") || "No misses."}`;
    },
  };
  return { tool, best: () => best.rules };
}
