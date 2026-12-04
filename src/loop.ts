// An agent is a model in a loop. This file is the loop: step 1's, plus a token budget and tool errors handed back.
import { textOf, type Model, type ToolSpec, type ToolUse } from "./model.ts";
import type { Log } from "./log.ts";

export type Tool = { spec: ToolSpec; run(input: any): Promise<string> };

export type Job = {
  model: Model;       // which model does the thinking
  system: string;     // the rules it works under
  task: string;       // the job
  tools: Tool[];      // what it may touch
  maxSteps?: number;  // when it stops
  maxTokens?: number; // what one job may cost
  log: Log;           // and every step is logged
};

export async function runLoop(job: Job): Promise<string> {
  const { model, system, tools, log } = job;
  const maxSteps = job.maxSteps ?? 30;
  const maxTokens = job.maxTokens ?? 500_000;
  const messages: any[] = [{ role: "user", content: job.task }];

  for (let step = 1; step <= maxSteps; step++) {
    // THINK: the model reads everything so far and decides what to do next.
    const reply = await log.think(step, model.ask({ system, messages, tools: tools.map((t) => t.spec) }));
    messages.push({ role: "assistant", content: reply.content });

    const calls = reply.content.filter((b): b is ToolUse => b.type === "tool_use");
    if (calls.length === 0) return log.done(textOf(reply.content)); // DONE: no more tools, this is the answer

    // ACT: run what it asked for. LOOK: hand back what happened.
    const results = [];
    for (const call of calls) {
      const tool = tools.find((t) => t.spec.name === call.name);
      let output: string;
      let failed = false;
      log.acting(call);
      try {
        output = tool ? await tool.run(call.input) : `There is no tool called ${call.name}.`;
      } catch (error) {
        output = `Error: ${(error as Error).message}`;
        failed = true;
      }
      log.act(call, output);
      results.push({ type: "tool_result", tool_use_id: call.id, content: output, is_error: failed });
    }
    messages.push({ role: "user", content: results });

    if (log.tokens() > maxTokens) throw new Error(`Token budget used up: ${log.tokens()} of ${maxTokens}.`);
  }
  throw new Error(`Step budget used up: ${maxSteps} steps and no answer.`);
}
