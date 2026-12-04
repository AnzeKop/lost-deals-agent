// The harness around the loop. Every option is one pattern, and each step turns one more on.
// Leave an option out and that pattern is not there: no computer, no skills, no second model, no checks.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { today } from "./env.ts";
import { runLoop, type Tool } from "./loop.ts";
import { openLog, type Log } from "./log.ts";
import type { Model } from "./model.ts";
import { startSandbox, type Sandbox } from "./sandbox.ts";
import { skillIndex } from "./skills.ts";
import { bashTool } from "./tools/bash.ts";
import { digestFilesTool } from "./tools/digest-files.ts";

// What the harness shares with the tools it adds.
export type Context = {
  computer?: Sandbox;
  log: Log;
  outside: string[]; // what came in from outside the record, so quotes from it can be checked too
};

// A rule the result must pass before it is accepted. It returns what is wrong, or nothing.
export type Guardrail<T> = { rule: string; check(result: T, ctx: Context): Promise<string | undefined> };

// The one way out: a tool the agent hands its result to, checked in code before it is accepted.
export type Output<T> = {
  tool(ctx: Context, guardrails: Guardrail<T>[]): Tool;
  result(): T | undefined;
  print(): void;
};

export type Agent<T> = {
  record: string;                       // the flight recorder: every step goes to runs/<time>-<record>/log.jsonl
  instructions: string;                 // the rules it works under
  task: string;                         // the job
  model: Model;                         // who thinks
  tools?: Tool[];                       // custom tools that run in the harness
  computer?: {                          // a fresh machine for this job, destroyed afterwards. Adds the bash tool.
    secrets?: Record<string, string>;
    internet?: boolean;                 // false: it reaches HubSpot and nothing else
    keep?: string;                      // a folder to copy into the run before the machine is destroyed
  };
  skills?: string;                      // a folder of skills: on the computer, read-only, and listed in the instructions
  reader?: { model: Model; parallel: number }; // a second, cheaper model that reads files, many at once
  research?: (ctx: Context) => Promise<Tool>; // outside data through one narrow door
  memory?: string;                      // a file it keeps between runs: read at the start, rewritten with the remember tool
  output?: Output<T>;
  guardrails?: Guardrail<T>[];
  budget?: { steps?: number; tokens?: number };
  quiet?: boolean;                      // nothing on screen, for many jobs at once
};

export async function runAgent<T>(agent: Agent<T>) {
  const log = openLog(agent.record, { quiet: agent.quiet, task: agent.task, showAnswer: !agent.output });
  const computer = agent.computer
    ? await startSandbox({ env: agent.computer.secrets, internet: agent.computer.internet, skills: agent.skills })
    : undefined;
  const ctx: Context = { computer, log, outside: [] };

  const tools = [
    ...(agent.tools ?? []),
    ...(computer ? [bashTool(computer)] : []),
    ...(computer && agent.reader ? [digestFilesTool(computer, agent.reader, log)] : []),
    ...(agent.research ? [await agent.research(ctx)] : []),
    ...(agent.output ? [agent.output.tool(ctx, agent.guardrails ?? [])] : []),
    ...(agent.memory ? [rememberTool(agent.memory)] : []),
  ];
  const remembered = agent.memory && existsSync(agent.memory) ? readFileSync(agent.memory, "utf8").trim() : "(nothing yet)";
  const system = [
    `${agent.instructions} Today is ${today()}.`,
    agent.skills ? skillIndex(agent.skills) : "",
    agent.memory ? `## What you remember from earlier runs\n${remembered}` : "",
  ].filter(Boolean).join("\n\n");

  try {
    const answer = await runLoop({ model: agent.model, system, task: agent.task, tools, maxSteps: agent.budget?.steps, maxTokens: agent.budget?.tokens, log });
    if (!agent.quiet) agent.output?.print();
    return { answer, result: agent.output?.result(), cost: log.cost(), seconds: log.seconds(), log };
  } finally {
    if (computer && agent.computer?.keep) await computer.save(agent.computer.keep, log.dir);
    await computer?.stop();
  }
}

// Memory: the agent rewrites the whole file, so it decides what is worth keeping. Code only caps the size.
const rememberTool = (file: string): Tool => ({
  spec: {
    name: "remember",
    description: "Replace your memory file with new content. It is read back at the start of your next run. Keep what is still useful from earlier runs.",
    input_schema: { type: "object", properties: { content: { type: "string", description: "The whole memory, as markdown" } }, required: ["content"] },
  },
  async run({ content }) {
    const text = String(content).trim();
    if (text.length > 6000) throw new Error(`Refused: ${text.length} characters, the limit is 6,000.`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text + "\n");
    return `Saved ${text.length} characters to ${file}.`;
  },
});
