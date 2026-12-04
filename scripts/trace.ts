// The flight recorder, played back. Every step of one run: what the agent thought, which tool it called
// and with what, what came back, what it cost and when. Then the rules that run had to keep.
// Nothing here asks a model anything. It reads the log the harness wrote.
//   npm run trace                  (the latest run)
//   npm run trace -- 4-fences      (the newest run whose folder name contains this)
//   npm run trace -- runs/2026-…   (one folder)
import "../src/env.ts"; // first, so LOG_WIDTH, RUNS_DIR and the prices in .env apply
import { existsSync } from "node:fs";
import { join } from "node:path";
import { WIDTH, bold, cut, dim, green, k, orange } from "../src/log.ts";
import { checks, readRun, runDirs, timeline } from "../src/trace.ts";

const wanted = process.argv[2];
const dir = wanted && existsSync(join(wanted, "log.jsonl")) ? wanted : runDirs().filter((d) => !wanted || d.includes(wanted)).pop();
if (!dir) {
  console.log(wanted ? `No run found for "${wanted}".` : "No runs yet. Run a step first: npm run step4");
  process.exit(1);
}
const run = readRun(dir);

console.log(`\n${bold("TRACE")}  ${dir}${run.deal ? ` · ${run.deal}` : ""}\n`);
console.log(dim(`${"smart model tokens".padStart(WIDTH - 14)}  ${"cost".padStart(6)} ${"at".padStart(5)}`));
for (const row of timeline(run)) {
  const left = `${row.step ? String(row.step).padStart(3) : "   "}  ${row.what.padEnd(13)} `;
  if (!row.what) {
    console.log(left + (row.bad ? orange : dim)(cut(row.text, WIDTH - left.length))); // what came back: the whole width
    continue;
  }
  const at = `${row.at}s`.padStart(5);
  const right = row.tokens ? `${row.tokens.padStart(19)}  $${(row.cost ?? 0).toFixed(3)} ${at}` : at; // only a thought costs smart-model tokens
  const room = WIDTH - left.length - right.length - 1;
  const text = cut(row.text, room).padEnd(room);
  console.log(row.what === "WRITE" ? bold(`${left}${text} ${right}`) : `${left}${row.what === "think" ? dim(text) : text} ${dim(right)}`);
}
const t = run.tokens;
console.log(
  bold(`\nTOTAL  ${run.steps} steps · ${run.seconds}s · smart model ${k(t.smartIn)} in, ${k(t.smartOut)} out`) +
    bold(t.cheapCalls ? ` · cheap model ×${t.cheapCalls} ${k(t.cheapIn)} in, ${k(t.cheapOut)} out` : "") +
    bold(` · about $${run.cost.toFixed(2)}`),
);

const results = checks(run);
if (!results.length) {
  console.log(dim("\nNo review in this run, so there are no rules to check. The rules apply from step 3 on.\n"));
} else {
  console.log(`\n${bold("RULES")}  ${results.filter((r) => r.ok).length} of ${results.length} kept`);
  for (const r of results) {
    if (r.ok) console.log(`  ${green("PASS")}  ${r.rule}${r.detail ? dim(`  (${r.detail})`) : ""}`);
    else console.log(`  ${orange("FAIL")}  ${r.rule}\n        ${orange(cut(r.detail, WIDTH - 8))}`); // what broke it, on its own line
  }
  console.log("");
}
