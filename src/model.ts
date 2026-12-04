// The only file that knows which model provider we use.
// Swap this file and nothing else changes.
import Anthropic from "@anthropic-ai/sdk";

export type ToolSpec = { name: string; description: string; input_schema: Record<string, unknown> };
export type ToolUse = { type: "tool_use"; id: string; name: string; input: any };
export type Block =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string; signature: string }
  | ToolUse;
export type Reply = { content: Block[]; stop: string; tokensIn: number; tokensOut: number };
export type Ask = { system: string; messages: any[]; tools?: ToolSpec[]; maxTokens?: number };
export type Model = { name: string; ask(request: Ask): Promise<Reply> };

export const SMART = process.env.SMART_MODEL ?? "claude-sonnet-5-5";
export const CHEAP = process.env.CHEAP_MODEL ?? "claude-haiku-5-5";

let client: Anthropic | undefined;
const api = () => (client ??= new Anthropic({ maxRetries: 4 }));

// The smart model plans, writes code and writes the answer.
export function smart(model = SMART): Model {
  if (process.env.FAKE_MODEL) return testDouble("smart");
  return {
    name: model,
    async ask({ system, messages, tools }) {
      const r = await api().messages.create({
        model,
        max_tokens: 16000,
        system,
        messages,
        ...(tools?.length ? { tools: tools as any } : {}),
        thinking: { type: "adaptive", display: "summarized" },
        output_config: { effort: (process.env.SMART_EFFORT ?? "medium") as "medium" },
      });
      if (r.stop_reason === "max_tokens") throw new Error("The model ran out of output tokens mid-step.");
      return reply(r);
    },
  };
}

// The cheap model does one small reading job at a time. No thinking, a short answer.
export function cheap(model = CHEAP): Model {
  if (process.env.FAKE_MODEL) return testDouble("cheap");
  return {
    name: model,
    async ask({ system, messages, maxTokens }) {
      const r = await api().messages.create({
        model,
        max_tokens: maxTokens ?? 300,
        system,
        messages,
        thinking: { type: "disabled" },
        output_config: { effort: "low" },
      });
      return reply(r);
    },
  };
}

const reply = (r: Anthropic.Message): Reply => ({
  content: r.content as Block[],
  stop: r.stop_reason ?? "",
  tokensIn: r.usage.input_tokens,
  tokensOut: r.usage.output_tokens,
});

export const textOf = (content: Block[]) =>
  content.filter((b): b is { type: "text"; text: string } => b.type === "text").map((b) => b.text).join("\n").trim();

// A model with web search and nothing else: none of our tools, none of our data.
// It gets a question about a company and returns public facts with their sources.
export async function searchWeb(question: string, model = CHEAP): Promise<{ text: string; searches: number; tokensIn: number; tokensOut: number }> {
  if (process.env.FAKE_MODEL) {
    const r = await testDouble("research").ask({ system: "", messages: [{ role: "user", content: question }] });
    return { text: textOf(r.content), searches: 1, tokensIn: r.tokensIn, tokensOut: r.tokensOut };
  }
  const messages: any[] = [{ role: "user", content: question }];
  const used = { searches: 0, tokensIn: 0, tokensOut: 0 };
  for (let turn = 0; turn < 4; turn++) {
    const r = await api().messages.create({
      model,
      max_tokens: 1500,
      messages,
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 4 }] as any,
      thinking: { type: "disabled" },
      output_config: { effort: "low" },
    });
    used.searches += (r.usage as any).server_tool_use?.web_search_requests ?? 0;
    used.tokensIn += r.usage.input_tokens;
    used.tokensOut += r.usage.output_tokens;
    if (r.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: r.content }); // a long search turn: hand it back unchanged and carry on
      continue;
    }
    const blocks = r.content as any[];
    const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    const sources = [...new Set(blocks.flatMap((b) => (b.citations ?? []).map((c: any) => c.url)).filter(Boolean))].slice(0, 6);
    return { text: sources.length ? `${text}\n\nSources: ${sources.join(", ")}` : text, ...used };
  }
  throw new Error("The web search did not finish.");
}

// Tests run without an API key: FAKE_MODEL points at a scripted stand-in.
function testDouble(kind: "smart" | "cheap" | "research"): Model {
  return {
    name: `fake-${kind}`,
    ask: async (request) => (await import(process.env.FAKE_MODEL as string)).ask(kind, request),
  };
}
