// A custom tool: public facts about the company on the deal.
// This is how the agent gets outside data without getting the internet. The tool runs in the harness.
// It takes one input, a web domain, and it only answers for the company on the deal under review.
// Whatever the agent has read, the only thing it can send out through this door is that domain.
import { existsSync, readFileSync } from "node:fs";
import type { Context } from "../agent.ts";
import { env } from "../env.ts";
import { hubspot, type Deal } from "../hubspot.ts";
import type { Tool } from "../loop.ts";
import { searchWeb } from "../model.ts";

type Facts = { name: string; profile: string; events: { date: string; headline: string; source: string }[] };

// Where the facts come from. COMPANY_DATA=demo reads the file that ships with the demo data, because the
// demo companies are invented. COMPANY_DATA=web asks a model with web search, and nothing else, about a real company.
export async function lookup(domain: string): Promise<string> {
  if ((process.env.COMPANY_DATA ?? "demo") === "web") {
    const found = await searchWeb(
      `Find public facts about the company with the web domain ${domain} from the last 18 months that could explain a change in its spending: ` +
        `financial results, profit warnings, spending or hiring freezes, layoffs, acquisitions, changes of CEO or CFO, new regulation. ` +
        `Reply with one line saying what the company is, then at most eight facts, one per line, each starting with a date as YYYY-MM-DD ` +
        `(use the first of the month if only the month is known). Facts only, no advice. If you find nothing, say so.`,
    );
    return found.text || `Nothing found on the web for ${domain}.`;
  }
  const file = process.env.COMPANY_FACTS_FILE ?? "seed/company-facts.json";
  const all: Record<string, Facts> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const facts = all[domain];
  if (!facts) return `No public facts on file for ${domain}.`;
  const events = facts.events.length ? facts.events.map((e) => `${e.date}: ${e.headline} (${e.source})`) : ["No notable public events in the period."];
  return [facts.profile, ...events].join("\n");
}

// The research option: the tool, for the company on this deal and no other.
export const companyFacts = (deal: Deal) => async (ctx: Context) =>
  companyFactsTool(await hubspot(env("HUBSPOT_TOKEN")).companyDomains(deal.id), ctx);

export const companyFactsTool = (domains: string[], ctx: Context): Tool => ({
  spec: {
    name: "company_facts",
    description:
      "Public facts about the company on this deal: what it is, its size, and dated outside events such as results, freezes, " +
      "acquisitions and leadership changes. Takes the company's web domain and nothing else. " +
      `The company on this deal: ${domains.join(", ") || "none is linked"}.`,
    input_schema: {
      type: "object",
      properties: { domain: { type: "string", description: "The company's web domain, for example acme.example" } },
      required: ["domain"],
    },
  },
  async run({ domain }) {
    const asked = String(domain).toLowerCase().trim().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
    // The fence, in code: a domain, and only the domain of the company on this deal.
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(asked) || !domains.includes(asked)) {
      throw new Error(`company_facts only answers for the company on this deal: ${domains.join(", ") || "none is linked"}.`);
    }
    const facts = await lookup(asked);
    ctx.outside.push(facts);
    return facts;
  },
});
