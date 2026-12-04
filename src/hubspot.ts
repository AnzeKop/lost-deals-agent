// A small HubSpot REST client. Plain fetch, one key per client.
// Date-based API paths by default (2026-09). Set HUBSPOT_API_VERSION=legacy for /crm/v3.
import { env } from "./env.ts";

const base = () => process.env.HUBSPOT_BASE ?? "https://api.hubapi.com";
const version = () => process.env.HUBSPOT_API_VERSION ?? "2026-09";
const legacy = () => version() === "legacy";

export const paths = {
  objects: (type: string, rest = "") => (legacy() ? `/crm/v3/objects/${type}${rest}` : `/crm/objects/${version()}/${type}${rest}`),
  associations: (from: string, to: string) =>
    legacy() ? `/crm/v4/associations/${from}/${to}/batch/read` : `/crm/associations/${version()}/${from}/${to}/batch/read`,
  properties: (type: string, rest = "") => (legacy() ? `/crm/v3/properties/${type}${rest}` : `/crm/properties/${version()}/${type}${rest}`),
};

// What the harness needs to know about a deal. The agent reads the rest itself.
export type Deal = {
  id: string;
  name: string;
  amount: number;
  stage: string;
  closeDate: string; // YYYY-MM-DD
  repReason: string; // what the rep typed into "Closed lost reason"
  review: Record<string, string>; // the loss_review_* properties, when a review exists
};

export const REVIEW_PROPS = ["loss_review_reason", "loss_review_factors", "loss_review_phase", "loss_review_confidence", "loss_review_summary", "loss_review_date", "loss_review_note_id"];
const DEAL_PROPS = ["dealname", "amount", "dealstage", "closedate", "closed_lost_reason", "hs_lastmodifieddate", ...REVIEW_PROPS];
export const lostStages = () => (process.env.HUBSPOT_LOST_STAGES ?? "closedlost").split(",").map((s) => s.trim());
export const chunks = <T>(list: T[], size: number) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

const toDeal = (record: any): Deal => ({
  id: String(record.id),
  name: record.properties.dealname ?? "",
  amount: Number(record.properties.amount ?? 0),
  stage: record.properties.dealstage ?? "",
  closeDate: String(record.properties.closedate ?? "").slice(0, 10),
  repReason: record.properties.closed_lost_reason ?? "",
  review: Object.fromEntries(REVIEW_PROPS.map((p) => [p, record.properties[p] ?? ""])),
});

export type HubSpot = ReturnType<typeof hubspot>;

// What the agent's computer may know: where HubSpot is, and a key that can only read.
export const hubspotReadKey = () => ({ HUBSPOT_TOKEN: env("HUBSPOT_TOKEN"), HUBSPOT_BASE: base() });

export function hubspot(token: string) {
  async function call(method: string, path: string, body?: unknown): Promise<any> {
    const response = await fetch(base() + path, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) {
      let message = text.slice(0, 300);
      try {
        const error = JSON.parse(text);
        message = error.message ?? message;
        // On a 403, HubSpot lists the scopes the key is missing. Show them.
        const scopes = (error.errors ?? []).flatMap((e: any) => [...(e.context?.requiredGranularScopes ?? []), ...(e.context?.requiredScopes ?? [])]);
        if (scopes.length) message += ` Needs one of: ${[...new Set(scopes)].join(", ")}`;
      } catch {}
      throw new Error(`HubSpot said ${response.status} to ${method} ${path}: ${message}`);
    }
    return text ? JSON.parse(text) : {};
  }

  async function search(filters: object[], limit = 100, extra: object = {}): Promise<Deal[]> {
    const deals: Deal[] = [];
    let after: string | undefined;
    do {
      const page = await call("POST", paths.objects("deals", "/search"), {
        filterGroups: filters.length ? [{ filters }] : [],
        properties: DEAL_PROPS,
        limit: Math.min(limit - deals.length, 200),
        ...extra,
        ...(after ? { after } : {}),
      });
      deals.push(...(page.results ?? []).map(toDeal));
      after = page.paging?.next?.after;
    } while (after && deals.length < limit);
    return deals;
  }

  // IDs of the records of one kind linked to a deal.
  async function linked(dealId: string, kind: string): Promise<string[]> {
    const found = await call("POST", paths.associations("deals", kind), { inputs: [{ id: dealId }] });
    return (found.results ?? []).flatMap((row: any) => (row.to ?? []).map((to: any) => String(to.toObjectId)));
  }

  return {
    call,
    linked,

    async getDeal(id: string): Promise<Deal> {
      return toDeal(await call("GET", paths.objects("deals", `/${id}?properties=${DEAL_PROPS.join(",")}`)));
    },

    // A deal by its ID, or by (part of) its name.
    async findDeal(wanted: string): Promise<Deal | null> {
      if (/^\d+$/.test(wanted.trim())) return this.getDeal(wanted.trim());
      const page = await call("POST", paths.objects("deals", "/search"), { query: wanted, properties: DEAL_PROPS, limit: 10 });
      const deals: Deal[] = (page.results ?? []).map(toDeal);
      const lower = wanted.toLowerCase();
      return deals.find((d) => d.name.toLowerCase() === lower) ?? deals.find((d) => d.name.toLowerCase().includes(lower)) ?? deals[0] ?? null;
    },

    // The web domains of the companies on a deal.
    async companyDomains(dealId: string): Promise<string[]> {
      const ids = await linked(dealId, "companies");
      if (!ids.length) return [];
      const read = await call("POST", paths.objects("companies", "/batch/read"), { properties: ["domain"], inputs: ids.map((id) => ({ id })) });
      return (read.results ?? []).map((c: any) => String(c.properties?.domain ?? "").toLowerCase()).filter(Boolean);
    },

    // Closed-lost deals that have no loss review yet, least recently changed first.
    async unreviewedLostDeals(options: { modifiedSince?: number; limit?: number } = {}): Promise<Deal[]> {
      return search(
        [
          { propertyName: "dealstage", operator: "IN", values: lostStages() },
          { propertyName: "loss_review_date", operator: "NOT_HAS_PROPERTY" },
          ...(options.modifiedSince ? [{ propertyName: "hs_lastmodifieddate", operator: "GTE", value: String(options.modifiedSince) }] : []),
        ],
        options.limit ?? 100,
        { sorts: [{ propertyName: "hs_lastmodifieddate", direction: "ASCENDING" }] },
      );
    },

    async dealNamed(name: string): Promise<Deal> {
      const deal = await this.findDeal(name);
      if (!deal) throw new Error(`No deal found for "${name}".`);
      return deal;
    },

    async lostDeals(): Promise<Deal[]> {
      return search([{ propertyName: "dealstage", operator: "IN", values: lostStages() }], 1000);
    },

    async updateDeal(id: string, properties: Record<string, string>) {
      return call("PATCH", paths.objects("deals", `/${id}`), { properties });
    },

    // A note on the deal's timeline. 214 is HubSpot's association type "note to deal".
    async createNote(dealId: string, html: string): Promise<string> {
      const note = await call("POST", paths.objects("notes"), {
        properties: { hs_timestamp: new Date().toISOString(), hs_note_body: html },
        associations: [{ to: { id: dealId }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: 214 }] }],
      });
      return String(note.id);
    },

    async deleteNote(id: string) {
      await call("DELETE", paths.objects("notes", `/${id}`)).catch(() => {}); // already gone is fine
    },
  };
}

// Plain text to the simple HTML HubSpot shows in notes, calls and meetings.
export function html(text: string) {
  const safe = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return safe
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`)
    .join("");
}
