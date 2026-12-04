// If you can't score it, don't ship it.
// The judging evals on the quarter: 18 lost deals where we know the reasons, because we planted them.
// The team's judging rules from the skill, the reasons from reasons.json, and the primary reason must match.
// Run: npm run score                    Edit skills/loss-review/reasons.json or SKILL.md, run it again, compare.
//      npm run score -- --cheap         the same evals with the cheap model doing the judging
//      npm run score -- --hard          the 16 hard deals instead
import "../src/env.ts";
import { cheap, smart } from "../src/model.ts";
import { runEvals, tagged } from "./eval.ts";
import { judging, teamRules } from "./judge.ts";
import judgingEvals from "./judging.eval.ts";

const model = process.argv.includes("--cheap") ? cheap() : smart();
const evals = process.argv.includes("--hard") ? [...tagged(judgingEvals, "practice"), ...tagged(judgingEvals, "held-out")] : tagged(judgingEvals, "quarter");

const started = Date.now();
const results = await runEvals(evals, judging(teamRules(), model));

for (const r of results.filter((r) => !r.passed)) {
  const [primary] = r.checks;
  console.log(`MISS  ${r.description.split(":")[0].padEnd(32)} planted: ${String(primary?.expected ?? "").padEnd(19)} got: ${primary?.value ?? r.error}`);
}
const soft = (i: number) => results.filter((r) => r.checks[i]?.ok).length;
console.log(`\nPrimary reason right: ${results.filter((r) => r.passed).length} of ${results.length}   (${model.name}, ${Math.round((Date.now() - started) / 1000)}s)`);
console.log(`Contributing reasons all found: ${soft(1)} of ${results.length}   Phase right: ${soft(2)} of ${results.length}`);
