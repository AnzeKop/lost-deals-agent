// A loss review: what the agent hands over, how code checks it, and how it lands on the deal.
// The agent never writes to HubSpot. It submits a review. This file decides what gets through.
import { readFileSync } from "node:fs";
import type { Context, Guardrail, Output } from "./agent.ts";
import { html, type Deal, type HubSpot } from "./hubspot.ts";
import { bold, card, dim, green, WIDTH, type Log } from "./log.ts";
import { submitReviewTool } from "./tools/submit-review.ts";

export type Reason = { key: string; label: string; when: string };
export type Evidence = { date: string; source: string; quote: string };
export type Review = {
  primary_reason: string;
  contributing: string[];
  lost_in: string;
  summary: string;
  evidence: Evidence[];
  unknown: string;
  next_step: string;
  confidence: string;
};

// The output of a loss review. Without saveTo it is a dry run. With it, the harness writes the review on the deal.
export function lossReview(deal: Deal, { saveTo }: { saveTo?: HubSpot } = {}): Output<Review> {
  let accepted: Review | undefined;
  let outcome = "";
  return {
    tool: (ctx, guardrails) =>
      submitReviewTool(ctx, guardrails, async (review) => {
        outcome = saveTo ? await saveReview(saveTo, deal, review, ctx.log) : "Dry run: nothing was written to HubSpot.";
        accepted = review;
        return outcome;
      }),
    result: () => accepted,
    print: () => {
      if (accepted) printReview(deal, accepted, outcome);
    },
  };
}

// Guardrails on a review. Code checks them, so the agent cannot talk its way past them.
const recordText = async (ctx: Context) =>
  (await ctx.computer!.exec("cat deal/summary.md deal/activities/*.md 2>/dev/null")).out + "\n" + ctx.outside.join("\n");

export const readBeforeJudging: Guardrail<Review> = {
  rule: "the cheap model read every activity before the review was written",
  async check(_, ctx) {
    const read = (await ctx.computer!.exec("test -s deal/digest.md")).code === 0;
    return read ? undefined : "the activities have not been read. Call digest_files on deal/activities first, then submit again";
  },
};

export const quotesFromTheRecord: Guardrail<Review> = {
  rule: "every quote is in the record, word for word",
  async check(review, ctx) {
    const text = await recordText(ctx);
    const invented = review.evidence.filter((e) => !quoted(e.quote, text));
    return invented.length ? invented.map((e) => `this quote is not in the record, word for word: "${e.quote.slice(0, 90)}"`).join("\n- ") : undefined;
  },
};

export const reasons = (): Reason[] => JSON.parse(readFileSync("skills/loss-review/reasons.json", "utf8"));
export const reasonsText = () => reasons().map((r) => `- ${r.key}: ${r.when}`).join("\n");
export const PHASES: Record<string, string> = {
  qualification: "Qualification (BDR)",
  discovery: "Discovery (account executive)",
  validation: "Validation (solution architect)",
  commercial: "Commercial (pricing, procurement, contract)",
  external: "External (outside our control)",
};
export const CONFIDENCE = ["high", "medium", "low"];
export const REVIEW_MARK = "Loss review ·"; // the agent's note starts with this. pull_deal.py skips such notes.

const squash = (s: string) =>
  s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();

// Is this quote really in the record? Checked by code, not by the model. "…" may join two exact pieces.
export function quoted(quote: string, record: string): boolean {
  const pieces = squash(quote).split(/\.{3}|…/).map((p) => p.replace(/^["' ]+|["' .,;:]+$/g, "")).filter((p) => p.length >= 12);
  return pieces.length > 0 && pieces.every((piece) => squash(record).includes(piece));
}

// The shape, in code. Whatever the model sends, only a well-formed review gets through.
export function check(input: any): Review {
  const known = new Set(reasons().map((r) => r.key));
  const problems: string[] = [];
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const review: Review = {
    primary_reason: text(input?.primary_reason),
    contributing: Array.isArray(input?.contributing) ? [...new Set<string>(input.contributing.map(text))] : [],
    lost_in: text(input?.lost_in),
    summary: text(input?.summary),
    evidence: Array.isArray(input?.evidence) ? input.evidence.map((e: any) => ({ date: text(e?.date), source: text(e?.source), quote: text(e?.quote) })) : [],
    unknown: text(input?.unknown),
    next_step: text(input?.next_step),
    confidence: text(input?.confidence),
  };

  if (!known.has(review.primary_reason)) problems.push(`primary_reason "${review.primary_reason}" is not a key in reasons.json`);
  for (const key of review.contributing) if (!known.has(key)) problems.push(`contributing reason "${key}" is not a key in reasons.json`);
  if (review.contributing.includes(review.primary_reason)) problems.push("the primary reason is also listed as contributing");
  if (review.contributing.length > 3) problems.push("more than three contributing reasons");
  if (!PHASES[review.lost_in]) problems.push(`lost_in must be one of: ${Object.keys(PHASES).join(", ")}`);
  if (!CONFIDENCE.includes(review.confidence)) problems.push(`confidence must be one of: ${CONFIDENCE.join(", ")}`);
  if (review.summary.length < 40 || review.summary.length > 700) problems.push(`the summary is ${review.summary.length} characters. Keep it between 40 and 700`);
  if (review.unknown.length > 400 || review.next_step.length > 300) problems.push("unknown or next_step is too long");
  if (review.evidence.length < 2 || review.evidence.length > 6) problems.push("give two to six pieces of evidence");
  for (const e of review.evidence) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) problems.push(`evidence date "${e.date}" is not YYYY-MM-DD`);
  }
  if (problems.length) throw new Error(`The review was not accepted:\n- ${problems.join("\n- ")}\nFix this and call submit_review again.`);
  return review;
}

const label = (key: string) => reasons().find((r) => r.key === key)?.label ?? key;
const wrap = (s: string, width: number) => s.split(/\s+/).reduce<string[]>((lines, word) => {
  if (lines.length && (lines[lines.length - 1] + " " + word).length <= width) lines[lines.length - 1] += " " + word;
  else lines.push(word);
  return lines;
}, []);

// The review, as a card on the terminal.
export function printReview(deal: Deal, r: Review, footer: string) {
  const width = WIDTH - 8;
  card(`LOSS REVIEW · ${deal.name.split(":")[0]} · EUR ${deal.amount.toLocaleString("en-US")}`, [
    `${dim("The rep wrote:")}   ${deal.repReason || "(left blank)"}`,
    `${dim("Primary reason:")}  ${bold(label(r.primary_reason))}`,
    `${dim("Also:")}            ${r.contributing.map(label).join(" · ") || "none"}`,
    `${dim("Lost in:")}         ${PHASES[r.lost_in]}`,
    `${dim("Confidence:")}      ${r.confidence}`,
    "",
    ...wrap(r.summary, width),
    "",
    bold("Evidence"),
    ...r.evidence.flatMap((e) => wrap(`${e.date}  ${e.source}: "${e.quote}"`, width).map((line, i) => (i ? `            ${line}` : line))),
    ...(r.unknown ? ["", ...wrap(`Unknown: ${r.unknown}`, width)] : []),
    ...(r.next_step ? ["", ...wrap(`Next step: ${r.next_step}`, width)] : []),
    "",
    green(footer),
  ]);
}

// The review, as a note on the deal.
export function noteHtml(deal: Deal, r: Review): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return [
    `<p><strong>${REVIEW_MARK} written by the loss-review agent on ${new Date().toISOString().slice(0, 10)}</strong></p>`,
    `<p><strong>Primary reason:</strong> ${esc(label(r.primary_reason))}<br>` +
      `<strong>Also:</strong> ${esc(r.contributing.map(label).join(", ") || "none")}<br>` +
      `<strong>Lost in:</strong> ${esc(PHASES[r.lost_in])}<br>` +
      `<strong>Confidence:</strong> ${esc(r.confidence)}<br>` +
      `<strong>The rep wrote:</strong> ${esc(deal.repReason || "(left blank)")}</p>`,
    html(r.summary),
    `<p><strong>Evidence</strong></p><ul>${r.evidence.map((e) => `<li>${esc(e.date)}, ${esc(e.source)}: "${esc(e.quote)}"</li>`).join("")}</ul>`,
    r.unknown ? `<p><strong>Unknown:</strong> ${esc(r.unknown)}</p>` : "",
    r.next_step ? `<p><strong>Next step:</strong> ${esc(r.next_step)}</p>` : "",
  ].join("");
}

// The only write the system makes: a note on the deal, and the agent's own properties.
// It never touches the stage, the amount, the owner or the rep's reason.
export async function saveReview(hs: HubSpot, deal: Deal, r: Review, log?: Log): Promise<string> {
  if (deal.review.loss_review_note_id) await hs.deleteNote(deal.review.loss_review_note_id); // one review per deal
  const noteId = await hs.createNote(deal.id, noteHtml(deal, r));
  const properties = {
    loss_review_reason: r.primary_reason,
    loss_review_factors: r.contributing.join(";"),
    loss_review_phase: r.lost_in,
    loss_review_confidence: r.confidence,
    loss_review_summary: r.summary,
    loss_review_date: new Date().toISOString(),
    loss_review_note_id: noteId,
  };
  let pinned = true;
  try {
    await hs.updateDeal(deal.id, { ...properties, hs_pinned_engagement_id: noteId }); // pinned: it stays at the top of the timeline
  } catch {
    pinned = false;
    await hs.updateDeal(deal.id, properties);
  }
  log?.record("write", { deal: deal.id, note: noteId, pinned, properties: Object.keys(properties) }); // the write, on file
  return `Saved on the deal in HubSpot: the review as a note${pinned ? ", pinned to the top of the timeline," : ""} and five "Loss review" properties.`;
}
