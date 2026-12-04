// The only way the agent's work leaves its computer. It runs in the harness.
// Code checks the review: its shape, then every guardrail. Only then is it accepted, and only then saved.
// The agent never holds a key that can write.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context, Guardrail } from "../agent.ts";
import type { Tool } from "../loop.ts";
import { check, CONFIDENCE, PHASES, reasons, type Review } from "../review.ts";

export const submitReviewTool = (ctx: Context, guardrails: Guardrail<Review>[], accept: (review: Review) => Promise<string>): Tool => ({
  spec: {
    name: "submit_review",
    description:
      "Hand in the finished loss review for this deal. It is checked before it is accepted: reasons must be keys from reasons.json" +
      (guardrails.length ? `, and ${guardrails.map((g) => g.rule).join(", and ")}` : "") +
      ". Call it once, when the review is done.",
    input_schema: {
      type: "object",
      properties: {
        primary_reason: { type: "string", enum: reasons().map((r) => r.key), description: "The one reason that mattered most" },
        contributing: { type: "array", items: { type: "string", enum: reasons().map((r) => r.key) }, description: "Up to three other real reasons. May be empty." },
        lost_in: { type: "string", enum: Object.keys(PHASES), description: "The phase where the deal was really lost" },
        summary: { type: "string", description: "What happened, for a sales leader. Plain sentences, under 600 characters." },
        evidence: {
          type: "array",
          description: "Two to six items",
          items: {
            type: "object",
            properties: {
              date: { type: "string", description: "YYYY-MM-DD" },
              source: { type: "string", description: "For example: call, meeting, email, note, company facts" },
              quote: { type: "string", description: "Exact words from the record" },
            },
            required: ["date", "source", "quote"],
          },
        },
        unknown: { type: "string", description: "What the record does not show" },
        next_step: { type: "string", description: "One thing to do about this account" },
        confidence: { type: "string", enum: CONFIDENCE },
      },
      required: ["primary_reason", "contributing", "lost_in", "summary", "evidence", "confidence"],
    },
  },
  async run(input) {
    const review = check(input);
    const problems = (await Promise.all(guardrails.map((g) => g.check(review, ctx)))).filter(Boolean);
    if (problems.length) throw new Error(`The review was not accepted:\n- ${problems.join("\n- ")}\nFix this and call submit_review again.`);
    const outcome = await accept(review);
    writeFileSync(join(ctx.log.dir, "review.json"), JSON.stringify(review, null, 2) + "\n");
    return `Review accepted. ${outcome}`;
  },
});
