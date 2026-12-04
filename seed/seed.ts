// Puts the demo data into a HubSpot TEST account, or takes it out again.
//   npm run setup           create the deal properties the agent writes to (safe to run on any account)
//   npm run seed            setup, then 19 deals with their companies, contacts, notes, calls, meetings and emails
//   npm run seed -- --wipe  archive everything the seed created
// Needs HUBSPOT_SEED_TOKEN: a key that can write deals, companies, contacts, activities and deal properties.
// Delete that key when you are done.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { env } from "../src/env.ts";
import { chunks, html, hubspot, lostStages, paths, type HubSpot } from "../src/hubspot.ts";
import { CONFIDENCE, PHASES, reasons } from "../src/review.ts";
import type { Activity, SeedDeal } from "./generate.ts";

const MARKER = "seed:lost-deals-agent"; // goes in each deal's description, so --wipe can find them
const TO_DEAL = { note: 214, call: 206, meeting: 212, email: 210 }; // HubSpot's association types: activity to deal
const DEAL_TO_CONTACT = 3, DEAL_TO_COMPANY = 5, CONTACT_TO_COMPANY = 279;
const KINDS = ["notes", "calls", "meetings", "emails"] as const;
const pause = (ms: number) => new Promise((wait) => setTimeout(wait, ms));
const link = (id: string | undefined, type: number) => ({ to: { id }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: type }] });

// The properties the agent's review is written to, and three text fields for the deal team.
export async function setup(hs: HubSpot) {
  const options = (pairs: [string, string][]) => pairs.map(([value, label], i) => ({ value, label, displayOrder: i, hidden: false }));
  const reasonOptions = options(reasons().map((r) => [r.key, r.label]));
  const wanted = [
    { name: "loss_review_reason", label: "Loss review: primary reason", type: "enumeration", fieldType: "select", options: reasonOptions },
    { name: "loss_review_factors", label: "Loss review: contributing reasons", type: "enumeration", fieldType: "checkbox", options: reasonOptions },
    { name: "loss_review_phase", label: "Loss review: lost in", type: "enumeration", fieldType: "select", options: options(Object.entries(PHASES)) },
    { name: "loss_review_confidence", label: "Loss review: confidence", type: "enumeration", fieldType: "select", options: options(CONFIDENCE.map((c) => [c, c])) },
    { name: "loss_review_summary", label: "Loss review: summary", type: "string", fieldType: "textarea" },
    { name: "loss_review_date", label: "Loss review: date", type: "datetime", fieldType: "date" },
    { name: "loss_review_note_id", label: "Loss review: note ID", type: "string", fieldType: "text" },
    { name: "deal_bdr", label: "BDR", type: "string", fieldType: "text" },
    { name: "deal_ae", label: "Account executive", type: "string", fieldType: "text" },
    { name: "deal_sa", label: "Solution architect", type: "string", fieldType: "text" },
  ];
  let created = 0;
  for (const property of wanted) {
    const exists = await hs.call("GET", paths.properties("deals", `/${property.name}`)).then(() => true, (e: Error) => { if (/said 404/.test(e.message)) return false; throw e; });
    if (!exists) {
      await hs.call("POST", paths.properties("deals"), { groupName: "dealinformation", ...property });
      created++;
    } else if (property.options) {
      await hs.call("PATCH", paths.properties("deals", `/${property.name}`), { options: property.options }); // keep the options in step with reasons.json
    }
  }
  console.log(`Deal properties ready: ${created} created, ${wanted.length - created} already there.`);
}

async function seeded(hs: HubSpot): Promise<string[]> {
  const ids: string[] = [];
  let after: string | undefined;
  do {
    const page = await hs.call("POST", paths.objects("deals", "/search"), {
      filterGroups: [{ filters: [{ propertyName: "description", operator: "EQ", value: MARKER }] }],
      properties: ["dealname"], limit: 200, ...(after ? { after } : {}),
    });
    ids.push(...(page.results ?? []).map((d: any) => String(d.id)));
    after = page.paging?.next?.after;
    await pause(250);
  } while (after);
  return ids;
}

// Everything linked to the seeded deals, then the deals.
export async function wipe(hs: HubSpot) {
  const dealIds = await seeded(hs);
  const counts: string[] = [];
  for (const kind of [...KINDS, "contacts", "companies"]) {
    const ids = new Set<string>();
    for (const group of chunks(dealIds, 1000)) {
      const found = await hs.call("POST", paths.associations("deals", kind), { inputs: group.map((id) => ({ id })) });
      for (const row of found.results ?? []) for (const to of row.to ?? []) ids.add(String(to.toObjectId));
    }
    for (const group of chunks([...ids], 100)) await hs.call("POST", paths.objects(kind, "/batch/archive"), { inputs: group.map((id) => ({ id })) });
    counts.push(`${ids.size} ${kind}`);
  }
  for (const group of chunks(dealIds, 100)) await hs.call("POST", paths.objects("deals", "/batch/archive"), { inputs: group.map((id) => ({ id })) });
  console.log(`Archived ${dealIds.length} deals, ${counts.join(", ")}.`);
}

// Create a batch. If HubSpot refuses a property this account does not accept, try once more without it.
async function createBatch(hs: HubSpot, kind: string, inputs: any[], optional: string[] = []): Promise<any[]> {
  const results: any[] = [];
  for (const group of chunks(inputs, 100)) {
    let made;
    try {
      made = await hs.call("POST", paths.objects(kind, "/batch/create"), { inputs: group });
    } catch (error) {
      if (!optional.length || !/said 400/.test((error as Error).message)) throw error;
      console.log(`  ${kind}: retrying without ${optional.join(", ")} (${(error as Error).message.slice(0, 120)})`);
      const plain = group.map((input) => ({ ...input, properties: Object.fromEntries(Object.entries(input.properties).filter(([k]) => !optional.includes(k))) }));
      made = await hs.call("POST", paths.objects(kind, "/batch/create"), { inputs: plain });
    }
    results.push(...(made.results ?? []));
    await pause(300);
  }
  return results;
}

function activityInput(a: Activity, deal: SeedDeal, dealId: string) {
  const at = `${a.date}T${a.time}:00Z`;
  const person = (name: string) => {
    const [firstName, ...rest] = name.split(" ");
    return { email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@${a.direction === "in" ? deal.company.domain : "fieldplatform.example"}`, firstName, lastName: rest.join(" ") };
  };
  const properties: Record<string, string> =
    a.type === "note" ? { hs_note_body: html(a.body) }
    : a.type === "call" ? { hs_call_title: a.title, hs_call_body: html(a.body), hs_call_duration: String((a.minutes ?? 10) * 60_000), hs_call_direction: "OUTBOUND", hs_call_status: "COMPLETED" }
    : a.type === "meeting" ? { hs_meeting_title: a.title, hs_meeting_body: html(a.body), hs_meeting_start_time: at, hs_meeting_end_time: new Date(Date.parse(at) + (a.minutes ?? 60) * 60_000).toISOString(), hs_meeting_outcome: "COMPLETED" }
    : { hs_email_subject: a.title, hs_email_text: a.body, hs_email_direction: a.direction === "in" ? "INCOMING_EMAIL" : "EMAIL", hs_email_status: "SENT", hs_email_headers: JSON.stringify({ from: person(a.from ?? ""), to: [], cc: [], bcc: [] }) };
  return { properties: { hs_timestamp: at, ...properties }, associations: [link(dealId, TO_DEAL[a.type])] };
}

export async function seed(hs: HubSpot) {
  if ((await seeded(hs)).length > 0) {
    console.log('This account already has seeded deals. Run "npm run seed -- --wipe" first.');
    return;
  }
  await setup(hs);
  const deals: SeedDeal[] = JSON.parse(readFileSync("seed/world.json", "utf8"));

  const companies = await createBatch(hs, "companies", deals.map((d) => ({
    properties: { name: d.company.name, domain: d.company.domain, description: d.company.description, numberofemployees: String(d.company.employees), annualrevenue: String(d.company.revenue), city: d.company.city, country: d.company.country },
  })));
  const companyId = new Map<string, string>(companies.map((c) => [c.properties.domain, String(c.id)]));

  const contacts = await createBatch(hs, "contacts", deals.flatMap((d) => d.people.map((p) => ({
    properties: { firstname: p.first, lastname: p.last, jobtitle: p.title, company: d.company.name, hs_buying_role: p.role },
    associations: [link(companyId.get(d.company.domain), CONTACT_TO_COMPANY)],
  }))), ["hs_buying_role"]);
  const contactId = new Map<string, string>(contacts.map((c) => [`${c.properties.firstname} ${c.properties.lastname}`, String(c.id)]));

  const created = await createBatch(hs, "deals", deals.map((d) => ({
    properties: {
      dealname: d.name, amount: String(d.amount), closedate: `${d.closeDate}T12:00:00Z`, dealtype: "newbusiness",
      pipeline: process.env.HUBSPOT_PIPELINE ?? "default",
      dealstage: d.stage === "closedlost" ? lostStages()[0] : (process.env.HUBSPOT_OPEN_STAGE ?? "contractsent"),
      closed_lost_reason: d.repReason, description: MARKER, deal_bdr: d.team.bdr, deal_ae: d.team.ae, deal_sa: d.team.sa,
    },
    associations: [link(companyId.get(d.company.domain), DEAL_TO_COMPANY), ...d.people.map((p) => link(contactId.get(`${p.first} ${p.last}`), DEAL_TO_CONTACT))],
  })));
  const dealId = new Map<string, string>(created.map((d) => [d.properties.dealname, String(d.id)]));

  const activities = deals.flatMap((d) => d.activities.map((a) => ({ a, d })));
  let asNotes = 0;
  for (const kind of KINDS) {
    const inputs = activities.filter(({ a }) => `${a.type}s` === kind).map(({ a, d }) => activityInput(a, d, dealId.get(d.name)!));
    try {
      await createBatch(hs, kind, inputs, kind === "emails" ? ["hs_email_headers"] : []);
    } catch (error) {
      if (kind !== "emails" || !/said 403/.test((error as Error).message)) throw error;
      // This key cannot write email activities. Log them as notes, so the story is complete either way.
      console.log(`  emails: no access (${(error as Error).message.slice(0, 140)}). Logging them as notes.`);
      const notes = activities.filter(({ a }) => a.type === "email").map(({ a, d }) =>
        activityInput({ ...a, type: "note", body: `Email ${a.direction === "in" ? "received" : "sent"}${a.from ? ` (${a.from})` : ""}. Subject: ${a.title}\n\n${a.body}` }, d, dealId.get(d.name)!));
      await createBatch(hs, "notes", notes);
      asNotes = notes.length;
    }
  }
  console.log(`Created ${created.length} deals, ${companies.length} companies, ${contacts.length} contacts and ${activities.length} activities${asNotes ? ` (${asNotes} emails logged as notes)` : ""}.`);
  console.log("HubSpot's search needs a minute to index new records. Then: npm run doctor");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const hs = hubspot(env("HUBSPOT_SEED_TOKEN"));
  await (process.argv.includes("--wipe") ? wipe(hs) : process.argv.includes("--setup") ? setup(hs) : seed(hs));
}
