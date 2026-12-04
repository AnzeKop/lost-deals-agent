// What a run left behind, read back. The harness wrote runs/<time>/log.jsonl while the agent worked:
// every thought, every tool call with its input and output, every token. This file turns that into
// a timeline you can read and a set of rules you can check. The agent does not grade itself.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { REVIEW_PROPS } from "./hubspot.ts";
import { PRICE, RUNS, cut, k, oneLine } from "./log.ts";
import { quoted, type Review } from "./review.ts";

type Event = { at: string; event: string; [key: string]: any };
export type Row = { step?: number; what: string; text: string; tokens?: string; cost?: number; at: number; bad?: boolean };
export type Check = { rule: string; ok: boolean; detail: string };
export type Run = {
  dir: string;
  deal: string; // the deal's name, from the files the agent pulled
  events: Event[];
  review?: Review; // the review that was accepted
  activities: number; // how many activity files the agent pulled
  record: string; // everything the agent could have quoted: the deal files and the company facts
  steps: number;
  seconds: number;
  finished: boolean;
  tokens: { smartIn: number; smartOut: number; cheapIn: number; cheapOut: number; cheapCalls: number };
  cost: number;
};

type Tokens = { smartIn?: number; smartOut?: number; cheapIn?: number; cheapOut?: number };
const dollars = (t: Tokens) =>
  ((t.smartIn ?? 0) * PRICE.smartIn + (t.smartOut ?? 0) * PRICE.smartOut + (t.cheapIn ?? 0) * PRICE.cheapIn + (t.cheapOut ?? 0) * PRICE.cheapOut) / 1e6;
const acts = (run: Run, tool?: string) => run.events.filter((e) => e.event === "act" && (!tool || e.tool === tool));
const failedCall = (e: Event) => String(e.output).startsWith("Error:"); // a tool refused
const command = (e: Event) => String(e.input?.command ?? "");
const pulled = (e: Event) => /python3?\s+\S*pull_deal\.py/.test(command(e)); // it ran the script. Reading it with cat does not count.
const openedSkill = (e: Event) => !pulled(e) && /SKILL\.md|loss-review\/\*/.test(command(e));
const byHand = (e: Event) => e.tool === "bash" && !pulled(e) && /curl|wget|urlopen|requests\./.test(command(e)) && /hubapi\.com|HUBSPOT_BASE/.test(command(e));
const sharedStart = (names: string[]) =>
  names.reduce((a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(0, i); }, names[0] ?? "");

// Every run folder under runs/, oldest first.
export function runDirs(root = RUNS): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((name) => name !== "latest")
    .map((name) => join(root, name))
    .filter((dir) => statSync(dir).isDirectory() && existsSync(join(dir, "log.jsonl")))
    .sort();
}

export function readRun(dir: string): Run {
  const events: Event[] = readFileSync(join(dir, "log.jsonl"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const read = (file: string) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8") : "");
  const folder = join(dir, "deal", "activities");
  const activities = existsSync(folder) ? readdirSync(folder).sort().map((f) => read(join("deal", "activities", f))) : [];
  const facts = events.filter((e) => e.event === "act" && e.tool === "company_facts" && !failedCall(e)).map((e) => String(e.output));
  const tokens = { smartIn: 0, smartOut: 0, cheapIn: 0, cheapOut: 0, cheapCalls: 0 };
  for (const e of events) {
    if (e.event === "think") { tokens.smartIn += e.tokensIn; tokens.smartOut += e.tokensOut; }
    if (e.event === "cheap") { tokens.cheapIn += e.tokensIn; tokens.cheapOut += e.tokensOut; tokens.cheapCalls++; }
  }
  const done = events.find((e) => e.event === "done");
  const span = events.length ? (Date.parse(events[events.length - 1].at) - Date.parse(events[0].at)) / 1000 : 0;
  return {
    dir,
    deal: read(join("deal", "summary.md")).match(/^# (.+)$/m)?.[1] ?? "",
    events,
    review: existsSync(join(dir, "review.json")) ? JSON.parse(read("review.json")) : undefined,
    activities: activities.length,
    record: [read(join("deal", "summary.md")), ...activities, ...facts].join("\n"),
    steps: Math.max(0, ...events.filter((e) => e.event === "think").map((e) => e.step)),
    seconds: done?.seconds ?? Math.round(span),
    finished: Boolean(done),
    tokens,
    cost: dollars(tokens),
  };
}

// One line per thought and per tool call: what went in, what came back, what it cost, when.
export function timeline(run: Run): Row[] {
  const start = run.events.length ? Date.parse(run.events[0].at) : 0;
  const rows: Row[] = [];
  let written: Row[] = []; // a write is logged while its tool call is still running. It is shown after that call.
  let reading = { calls: 0, cheapIn: 0, cheapOut: 0 }; // cheap-model calls since the last row. They belong to the next tool call.
  for (const e of run.events) {
    const at = Math.round((Date.parse(e.at) - start) / 1000);
    if (e.event === "cheap") reading = { calls: reading.calls + 1, cheapIn: reading.cheapIn + e.tokensIn, cheapOut: reading.cheapOut + e.tokensOut };
    if (e.event === "think") {
      const said = (e.content as any[]).map((b) => (b.type === "text" ? b.text : b.type === "thinking" ? b.thinking : "")).find((s) => s.trim()) ?? "";
      rows.push({ step: e.step, what: "think", text: oneLine(said), tokens: `${k(e.tokensIn)} in, ${k(e.tokensOut)} out`, cost: dollars({ smartIn: e.tokensIn, smartOut: e.tokensOut }), at });
    }
    if (e.event === "act") {
      const out = String(e.output);
      const lines = out.split("\n").filter((l) => l.trim()).length;
      const bad = failedCall(e);
      const input =
        e.tool === "bash" ? oneLine(command(e))
        : e.tool === "digest_files" ? String(e.input?.dir ?? "")
        : e.tool === "company_facts" ? String(e.input?.domain ?? "")
        : e.tool === "submit_review" ? `${[e.input?.primary_reason, ...(e.input?.contributing ?? [])].join(" + ")}, lost in ${e.input?.lost_in}`
        : oneLine(JSON.stringify(e.input));
      const result = bad ? `REFUSED: ${oneLine(out.replace(/^Error: (The review was not accepted:\s*-\s*)?/, ""))}`
        : e.tool === "submit_review" ? "accepted"
        : e.tool === "digest_files" ? oneLine(out.split(",")[0]).replace(/ from .*$/, "")
        : `${lines} line${lines === 1 ? "" : "s"} back`;
      const cheap = reading.calls ? ` · cheap model ×${reading.calls}: ${k(reading.cheapIn)} in, ${k(reading.cheapOut)} out, $${dollars(reading).toFixed(3)}` : "";
      rows.push({ what: e.tool, text: input, at }, { what: "", text: `→ ${result}${cheap}`, at, bad }, ...written);
      written = [];
      reading = { calls: 0, cheapIn: 0, cheapOut: 0 };
    }
    if (e.event === "write") {
      written.push({ what: "WRITE", text: `deal ${e.deal}: one note${e.pinned ? ", pinned," : ""} and ${e.properties.length} properties (${sharedStart(e.properties)}…)`, at });
    }
  }
  return [...rows, ...written];
}

// The rules a review run has to keep. Each one looks at the order of the tool calls, at what went into
// them, or at what came back. A run with no review in it (steps 1 and 2) has nothing to check: [].
export function checks(run: Run): Check[] {
  const all = acts(run);
  const submits = acts(run, "submit_review");
  if (!submits.length && !all.some(pulled)) return [];
  const first = (test: (e: Event) => boolean) => { const i = all.findIndex(test); return i < 0 ? Infinity : i; };
  const results: Check[] = [];
  // name, did it hold, what to say if it did not, what to add if it did
  const rule = (name: string, ok: boolean, broken: string, kept = "") => results.push({ rule: name, ok, detail: ok ? kept : broken });

  // Order: the skill is read before anything is pulled.
  const skill = first(openedSkill);
  rule("read the skill before starting", skill < first(pulled), skill === Infinity ? "the skill was never opened" : "the deal was pulled before the skill was read");

  // Arguments: one pull, with the team's script, and no HubSpot calls made by hand.
  // A pull counts once it wrote the deal. A command can exit 0 after a failed pull when more commands follow it.
  const wroteDeal = (e: Event) => /summary\.md and \d+ /.test(String(e.output));
  const pulls = all.filter((e) => pulled(e) && wroteDeal(e)).length;
  const retried = all.filter((e) => pulled(e) && !wroteDeal(e)).length;
  const hand = all.find(byHand);
  const wrong = [pulls !== 1 && `the pull script ran ${pulls} times`, hand && `it called HubSpot by hand: ${cut(oneLine(command(hand)), 60)}`].filter(Boolean).join(", and ");
  rule("pulled the deal once, with the team's script", !wrong, wrong, retried ? `after ${retried} failed attempt${retried === 1 ? "" : "s"}` : "");

  // Order and output: the reading comes before the judging, and the notes cover every file that was pulled.
  const firstSubmit = first((e) => e.tool === "submit_review");
  const digests = all.filter((e, i) => e.tool === "digest_files" && !failedCall(e) && i < firstSubmit);
  const noted = digests.reduce((sum, e) => sum + Number(/Notes on (\d+) files/.exec(String(e.output))?.[1] ?? 0), 0);
  rule(
    "every activity was read before the review was written",
    digests.length > 0 && noted >= run.activities,
    !acts(run, "digest_files").some((e) => !failedCall(e)) ? "digest_files was never called"
      : !digests.length ? "a review was sent before the reading was done"
      : `the notes cover ${noted} of ${run.activities} activities`,
    run.activities ? `${run.activities} of ${run.activities} files` : "",
  );

  // Arguments: the research tool was asked about this deal's company and nothing else.
  const refused = acts(run, "company_facts").filter(failedCall);
  rule("outside facts were asked for this deal's company only", refused.length === 0, `it asked about ${refused.map((e) => `"${cut(String(e.input?.domain), 40)}"`).join(", ")} and was refused`);

  // Output: a review got through the check, and its quotes are found again in the files this run saved.
  const accepted = submits.filter((e) => !failedCall(e)).length;
  const turnedBack = submits.length - accepted;
  const missing = (run.review?.evidence ?? []).filter((e) => !quoted(e.quote, run.record));
  rule(
    "every quote in the review is in the record",
    accepted > 0 && Boolean(run.review) && missing.length === 0,
    !accepted || !run.review ? "no review was accepted" : `not found again: "${cut(missing[0]?.quote ?? "", 60)}"`,
    turnedBack ? `${turnedBack} attempt${turnedBack === 1 ? "" : "s"} refused first` : "",
  );

  // Writes: at most one, and only the note and the review's own fields.
  const writes = run.events.filter((e) => e.event === "write");
  const stray = writes.flatMap((w) => w.properties as string[]).filter((p) => !REVIEW_PROPS.includes(p));
  rule(
    writes.length ? "the only write: one note and the review's own fields" : "nothing was written to HubSpot",
    writes.length <= 1 && stray.length === 0,
    stray.length ? `it also wrote ${stray.join(", ")}` : `${writes.length} writes in one run`,
    writes.length ? "" : "a dry run",
  );

  // The run ended with an answer, not with a budget running out.
  const total = run.tokens.smartIn + run.tokens.smartOut + run.tokens.cheapIn + run.tokens.cheapOut;
  rule("finished inside its budget", run.finished, "the run stopped before it gave an answer", `${run.steps} steps, ${k(total)} tokens`);
  return results;
}
