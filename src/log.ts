// Every step goes to the screen (short, one frame per run) and to runs/<time>/log.jsonl (complete).
import { box, intro, log as screen, outro, spinner } from "@clack/prompts";
import { appendFileSync, existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { basename, join } from "node:path";
import type { Reply, ToolUse } from "./model.ts";

const color = !process.env.NO_COLOR && process.stdout.isTTY;
const live = Boolean(process.stdout.isTTY); // spinners only where someone is watching
const paint = (code: string, s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
export const dim = (s: string) => paint("2", s);
export const bold = (s: string) => paint("1", s);
export const blue = (s: string) => paint("38;5;75", s);
export const orange = (s: string) => paint("38;5;209", s);
export const green = (s: string) => paint("38;5;78", s);
export const WIDTH = Number(process.env.LOG_WIDTH ?? 100);

export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
export const cut = (s: string, n = WIDTH - 7) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
export const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

// A banner between the stages of step 6.
export const heading = (label: string, detail: string) => console.log(`\n${paint("1;30;48;5;75", ` ${label} `)}  ${bold(detail)}\n`);

// A result card: a review, the rules a model wrote, a score table.
export const card = (title: string, lines: string[]) => box(lines.join("\n"), ` ${title} `, { width: "auto", withGuide: false });

// One line for what a tool was given: the shell command, or its first text input.
const given = (input: Record<string, unknown>) => {
  if (typeof input?.command === "string") return input.command;
  const text = Object.values(input ?? {}).find((v) => typeof v === "string") as string | undefined;
  return text === undefined ? JSON.stringify(input) : text.trim() || "(empty)";
};

// One line for what came back. A refusal keeps its reason, which is on the second line.
const gotBack = (output: string, failed: boolean) => {
  const lines = output.replace(/^Error: /, "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (failed) return lines.slice(0, 2).join(" ");
  return lines.length > 1 ? `${lines[0]}  ${dim(`(+${lines.length - 1} lines)`)}` : (lines[0] ?? "(nothing)");
};

// Dollars per million tokens. Defaults are Anthropic's list prices in Nov 2026. Edit to match your models.
export const PRICE = {
  smartIn: Number(process.env.PRICE_SMART_IN ?? 2),
  smartOut: Number(process.env.PRICE_SMART_OUT ?? 10),
  cheapIn: Number(process.env.PRICE_CHEAP_IN ?? 0.1),
  cheapOut: Number(process.env.PRICE_CHEAP_OUT ?? 0.5),
};

// Where runs are kept. The offline tests point this at a scratch folder, so they never mix with your real runs.
export const RUNS = process.env.RUNS_DIR ?? "runs";

export type Log = ReturnType<typeof openLog>;

// quiet: nothing on screen, for many jobs at once. showAnswer false: the run's result card is the answer.
export function openLog(label: string, { quiet = false, task = "", showAnswer = true } = {}) {
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32);
  const name = `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}-${slug}`;
  let dir = join(RUNS, name);
  for (let n = 2; existsSync(dir); n++) dir = join(RUNS, `${name}-${n}`); // two runs in one second: each gets its own folder
  mkdirSync(dir, { recursive: true });
  try {
    rmSync(join(RUNS, "latest"), { force: true }); // runs/latest always points at the newest run
    symlinkSync(basename(dir), join(RUNS, "latest"));
  } catch {}
  const file = join(dir, "log.jsonl");
  const started = Date.now();
  const used = { smartIn: 0, smartOut: 0, cheapIn: 0, cheapOut: 0, cheapCalls: 0, steps: 0 };
  const write = (event: object) => appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...event }) + "\n");
  const tokens = () => used.smartIn + used.smartOut + used.cheapIn + used.cheapOut;
  const cost = () =>
    (used.smartIn * PRICE.smartIn + used.smartOut * PRICE.smartOut + used.cheapIn * PRICE.cheapIn + used.cheapOut * PRICE.cheapOut) / 1e6;

  let waiting: ReturnType<typeof spinner> | undefined;
  const wait = (message: string) => {
    if (quiet || !live) return;
    waiting = spinner({ indicator: "timer", withGuide: false });
    waiting.start(message);
  };
  const stopWaiting = () => {
    waiting?.clear();
    waiting = undefined;
  };

  if (!quiet) intro(`${bold(label)}  ${dim(cut(task.split("\n")[0], WIDTH - label.length - 8))}`);

  return {
    dir,
    tokens,
    cost,
    steps: () => used.steps,
    seconds: () => Math.round((Date.now() - started) / 1000),

    // The model's turn: a timer while it thinks, then one line of what it said it would do.
    async think(step: number, pending: Promise<Reply>): Promise<Reply> {
      wait("thinking");
      const reply = await pending.finally(stopWaiting);
      used.smartIn += reply.tokensIn;
      used.smartOut += reply.tokensOut;
      used.steps = step;
      write({ event: "think", step, tokensIn: reply.tokensIn, tokensOut: reply.tokensOut, content: reply.content });
      // A turn with no tool call is the answer, and done() shows that. Otherwise show what it said it would do.
      if (quiet || !reply.content.some((b) => b.type === "tool_use")) return reply;
      const text = reply.content.find((b) => b.type === "text" && b.text.trim());
      const thinking = reply.content.find((b) => b.type === "thinking" && b.thinking.trim());
      const said = text?.type === "text" ? text.text : thinking?.type === "thinking" ? thinking.thinking : "";
      if (said) screen.message(`${cut(oneLine(said), (WIDTH - 6) * 2)}  ${dim(`step ${step}`)}`, { symbol: blue("◇") });
      return reply;
    },

    // A tool is running: a timer with its name, until act() shows what came back.
    acting(call: ToolUse) {
      wait(`${call.name}  ${cut(oneLine(given(call.input)), WIDTH - 20 - call.name.length)}`);
    },

    act(call: ToolUse, output: string) {
      stopWaiting();
      write({ event: "act", tool: call.name, input: call.input, output });
      if (quiet) return;
      const failed = output.startsWith("Error:") || output.startsWith("Refused:");
      screen.message(
        [`${bold(call.name)}  ${cut(oneLine(given(call.input)), WIDTH - 10 - call.name.length)}`, (failed ? orange : dim)(`→ ${cut(gotBack(output, failed), (WIDTH - 8) * 2)}`)],
        { symbol: failed ? orange("▲") : "●" },
      );
    },

    // One call to the cheap model.
    cheap(tokensIn: number, tokensOut: number) {
      used.cheapIn += tokensIn;
      used.cheapOut += tokensOut;
      used.cheapCalls += 1;
      write({ event: "cheap", tokensIn, tokensOut });
    },

    // For the file only: what the job is, and what the harness wrote. "npm run trace" reads these back.
    record(event: string, data: object) {
      write({ event, ...data });
    },

    note(message: string, data: object = {}) {
      write({ event: "note", message, ...data });
      if (!quiet) screen.warn(message);
    },

    // The answer, then one line with what the whole run took.
    done(answer: string) {
      const seconds = Math.round((Date.now() - started) / 1000);
      write({ event: "done", answer, seconds, used, estimatedCostUsd: Number(cost().toFixed(4)) });
      if (quiet) return answer;
      if (showAnswer) screen.message(answer.replace(/\*\*/g, ""), { symbol: green("◆") });
      const reader = used.cheapCalls ? ` · cheap model ${used.cheapCalls} calls` : "";
      outro(`${bold("Done")}  ${used.steps} steps · ${seconds}s · smart model ${k(used.smartIn + used.smartOut)} tokens${reader} · about $${cost().toFixed(2)}`);
      console.log(dim(`   Full log: ${file}\n`));
      return answer;
    },
  };
}
