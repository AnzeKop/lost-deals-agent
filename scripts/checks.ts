// The whole agent, checked across many runs. "npm run score" tests the judging on its own.
// This tests what the agent did: for every deal, the newest run that tried to review it.
// Was the answer right, for the deals where we know it (evals/cases.json)? Did the run keep its rules? What did it cost?
// No model is asked anything. It reads the logs in runs/.
//   npm run checks                (every review run under runs/)
//   npm run checks -- 5-          (only runs whose folder name contains this: step 5 and the batch)
//   npm run checks -- --strict    (exit with an error if a rule was broken, for a build pipeline)
import "../src/env.ts"; // first, so LOG_WIDTH, RUNS_DIR and the prices in .env apply
import { existsSync, readFileSync } from "node:fs";
import { bold, cut, dim, green, orange } from "../src/log.ts";
import { checks, readRun, runDirs, type Check, type Run } from "../src/trace.ts";

type Case = { name: string; expected: { primary: string } };
const planted = new Map<string, string>(
  (existsSync("evals/cases.json") ? (JSON.parse(readFileSync("evals/cases.json", "utf8")) as Case[]) : []).map((c) => [c.name, c.expected.primary]),
);
const only = process.argv.slice(2).find((a) => !a.startsWith("--"));

// The newest review run per deal.
const latest = new Map<string, { run: Run; rules: Check[] }>();
for (const dir of runDirs()) {
  if (only && !dir.includes(only)) continue;
  const run = readRun(dir);
  const rules = checks(run);
  if (rules.length) latest.set(run.deal || dir, { run, rules });
}
if (!latest.size) {
  console.log("No review runs found in runs/. Run npm run step4, npm run step5 or npm run batch first.");
  process.exit(1);
}

let right = 0, known = 0, kept = 0, total = 0, cost = 0, steps = 0;
const broken: string[] = [];
console.log(`\n${dim(`      ${"deal".padEnd(32)} ${"the review says".padEnd(19)} ${"known answer".padEnd(19)} rules  steps   cost`)}`);
for (const [name, { run, rules }] of latest) {
  const answer = run.review?.primary_reason ?? "(no review)";
  const truth = planted.get(run.deal);
  const ok = rules.filter((r) => r.ok).length;
  if (truth) known++;
  if (truth && truth === answer) right++;
  kept += ok;
  total += rules.length;
  cost += run.cost;
  steps += run.steps;
  const mark = !truth ? dim("  –  ") : truth === answer ? green("OK   ") : orange("MISS ");
  console.log(
    `${mark} ${cut(name.split(":")[0], 32).padEnd(32)} ${answer.padEnd(19)} ${(truth ?? "not in the test set").padEnd(19)} ` +
      `${ok === rules.length ? `${ok}/${rules.length}` : orange(`${ok}/${rules.length}`)}    ${String(run.steps).padStart(3)}  $${run.cost.toFixed(2)}`,
  );
  for (const r of rules.filter((r) => !r.ok)) broken.push(`${name.split(":")[0]}: ${r.rule}${r.detail ? ` (${r.detail})` : ""}`);
}

const n = latest.size;
console.log(bold(`\n${n} review${n === 1 ? "" : "s"} · answers right ${right} of ${known} · rules kept ${kept} of ${total}`));
console.log(bold(`about $${cost.toFixed(2)} in all · $${(cost / n).toFixed(2)} and ${Math.round(steps / n)} steps a review`));
if (broken.length) console.log(`\n${orange("Rules broken")}\n${broken.map((b) => `  ${b}`).join("\n")}`);
console.log("");
process.exit(broken.length && process.argv.includes("--strict") ? 1 : 0);
