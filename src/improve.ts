// Step 6's overnight job: the practice deals the rule writer learns on, and the gate its rules must pass before they ship.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bold, card, dim, green, orange } from "./log.ts";
import { cheap } from "./model.ts";
import { runEvals, tagged } from "../evals/eval.ts";
import { dealFile, hardCases, judging, teamRules } from "../evals/judge.ts";
import judgingEvals from "../evals/judging.eval.ts";

export const practice = tagged(judgingEvals, "practice");

// Every practice deal file, with the answer the team agreed on. Step 6 gives these to the rule writer.
export const practiceDeals = hardCases
  .filter((c) => practice.some((e) => e.description === c.name))
  .map((c) => `### Agreed answer: ${c.expected.primary}\n\n${dealFile(c)}`)
  .join("\n\n---\n\n");

// The gate: the new rules ship only if they do at least as well as the team's on deals the agent never saw.
// Shipping means a proposed SKILL.md in the run folder. In production it would open a pull request.
export async function evalGate(rules: string, runDir: string) {
  const all = [...practice, ...tagged(judgingEvals, "held-out"), ...tagged(judgingEvals, "quarter")];
  const score = async (r: string) => {
    const results = await runEvals(all, judging(r, cheap()), { parallel: 12 });
    return (tag: string) => results.filter((x) => x.tags.includes(tag) && x.passed).length;
  };
  const [none, learned, team] = await Promise.all([score(""), score(rules), score(teamRules())]);

  const of = (tag: string) => all.filter((e) => e.tags.includes(tag)).length;
  const cell = (s: (tag: string) => number, tag: string, width: number) => `${s(tag)} of ${of(tag)}`.padStart(width);
  const row = (label: string, s: (tag: string) => number) => `${label.padEnd(20)} ${cell(s, "practice", 10)} ${cell(s, "held-out", 10)} ${cell(s, "quarter", 13)}`;
  card("THE RULES IT WROTE", (rules || "(none: nothing beat no rules)").split("\n"));
  card("SCORED ON DEALS IT NEVER SAW", [
    dim(`${"".padEnd(20)} ${"practice".padStart(10)} ${"held out".padStart(10)} ${"the quarter".padStart(13)}`),
    row("No rules", none),
    bold(row("The rules it wrote", learned)),
    row("Your team's rules", team),
  ]);

  const skill = readFileSync("skills/loss-review/SKILL.md", "utf8");
  const proposal = join(runDir, "SKILL.md");
  writeFileSync(proposal, `${skill.slice(0, skill.indexOf("## How to judge"))}## How to judge\n\n${rules}\n\n${skill.slice(skill.indexOf("## Rules"))}`);

  const passed = Boolean(rules) && learned("held-out") >= team("held-out") && learned("quarter") >= team("quarter");
  console.log(
    passed
      ? green(`${bold("GATE PASSED")}  held out and quarter at least as good as the team's. In production this opens a pull request:\n${dim(proposal)}`)
      : orange(`${bold("GATE BLOCKED")}  the new rules did worse than the team's on deals they never saw. Nothing ships.`),
  );
}
