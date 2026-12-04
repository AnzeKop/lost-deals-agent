// A stand-in for the HubSpot API. It starts empty and is filled by the same seed script as a real account.
// For tests, and for the stage if the real API or the Wi-Fi lets you down.
//   npm run mock   then set HUBSPOT_BASE=http://localhost:8787, HUBSPOT_TOKEN=mock-read, HUBSPOT_WRITE_TOKEN=mock-write
// It answers both path styles: /crm/objects/2026-09/... and /crm/v3/objects/...
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";

type Rec = { id: string; properties: Record<string, string> };
const TYPES = ["deals", "companies", "contacts", "notes", "calls", "meetings", "emails"];
const singular = (type: string) => (type === "companies" ? "company" : type.replace(/s$/, ""));

export async function startMock(port = 8787) {
  const store = new Map<string, Rec[]>(TYPES.map((t) => [t, []]));
  const typeOf = new Map<string, string>(); // record id -> type
  const links = new Map<string, Set<string>>(); // "deals:123:notes" -> ids
  const properties = new Map<string, any>(); // "deals:loss_review_reason" -> definition
  let nextId = 5000;

  const link = (aType: string, aId: string, bType: string, bId: string) => {
    for (const [key, id] of [[`${aType}:${aId}:${bType}`, bId], [`${bType}:${bId}:${aType}`, aId]]) {
      links.set(key, (links.get(key) ?? new Set()).add(id));
    }
  };
  const create = (type: string, input: any): Rec => {
    const now = new Date().toISOString();
    const record: Rec = { id: String(nextId++), properties: { createdate: now, hs_lastmodifieddate: now, ...(input.properties ?? {}) } };
    record.properties.hs_object_id = record.id;
    store.get(type)!.push(record);
    typeOf.set(record.id, type);
    for (const association of input.associations ?? []) {
      const to = String(association.to?.id ?? "");
      if (typeOf.has(to)) link(type, record.id, typeOf.get(to)!, to);
    }
    return record;
  };
  const remove = (type: string, id: string) => {
    const list = store.get(type)!;
    const at = list.findIndex((r) => r.id === id);
    if (at < 0) return false;
    list.splice(at, 1);
    typeOf.delete(id);
    for (const [key, ids] of links) {
      if (key.startsWith(`${type}:${id}:`)) links.delete(key);
      else ids.delete(id);
    }
    return true;
  };

  const number = (raw: string) => (/^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : Date.parse(raw));
  const matches = (record: Rec, filters: any[]) =>
    filters.every((f) => {
      const raw = record.properties[f.propertyName] ?? "";
      switch (f.operator) {
        case "EQ": return raw === String(f.value);
        case "IN": return (f.values ?? []).includes(raw);
        case "HAS_PROPERTY": return raw !== "";
        case "NOT_HAS_PROPERTY": return raw === "";
        case "BETWEEN": return number(raw) >= Number(f.value) && number(raw) <= Number(f.highValue);
        case "GTE": return raw !== "" && number(raw) >= Number(f.value);
        case "LTE": return raw !== "" && number(raw) <= Number(f.value);
        default: return true;
      }
    });

  function search(list: Rec[], body: any) {
    const groups: any[] = body.filterGroups?.length ? body.filterGroups : [{ filters: [] }];
    const words = String(body.query ?? "").toLowerCase();
    const found = list
      .filter((r) => groups.some((g) => matches(r, g.filters ?? [])))
      .filter((r) => !words || `${r.properties.dealname ?? ""} ${r.properties.name ?? ""}`.toLowerCase().includes(words));
    const sort = body.sorts?.[0];
    if (sort) {
      const sign = sort.direction === "DESCENDING" ? -1 : 1;
      found.sort((a, b) => sign * String(a.properties[sort.propertyName] ?? "").localeCompare(String(b.properties[sort.propertyName] ?? "")));
    }
    const limit = Math.min(Number(body.limit ?? 10), 200);
    const start = Number(body.after ?? 0);
    const page = found.slice(start, start + limit).map((r) => ({
      id: r.id,
      properties: Object.fromEntries(["hs_object_id", ...(body.properties ?? [])].map((p: string) => [p, r.properties[p] || null])),
    }));
    return { total: found.length, results: page, ...(start + limit < found.length ? { paging: { next: { after: String(start + limit) } } } : {}) };
  }

  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const send = (status: number, body?: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(body === undefined ? "" : JSON.stringify(body));
    };
    const missing = (what: string) => send(404, { status: "error", message: what, category: "OBJECT_NOT_FOUND" });
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const path = (request.url ?? "").split("?")[0];
    const method = request.method ?? "GET";

    // For tests: everything in the store, no key needed.
    if (path === "/__state") return send(200, Object.fromEntries([...store].map(([type, list]) => [type, list])));

    const key = (request.headers.authorization ?? "").replace(/^Bearer /, "");
    if (key !== "mock-read" && key !== "mock-write") {
      return send(401, { status: "error", message: "Authentication credentials not found.", category: "INVALID_AUTHENTICATION" });
    }
    const forbidden = () => send(403, { status: "error", message: "This app hasn't been granted all required scopes to make this call.", category: "MISSING_SCOPES" });

    const association = path.match(/^\/crm\/(?:v4\/associations|associations\/[^/]+)\/([a-z]+)\/([a-z]+)\/batch\/read$/);
    if (association && method === "POST") {
      const [, from, to] = association;
      const results = (body.inputs ?? [])
        .map((input: any) => ({ id: String(input.id), ids: [...(links.get(`${from}:${input.id}:${to}`) ?? [])] }))
        .filter((row: any) => row.ids.length)
        .map((row: any) => ({ from: { id: row.id }, to: row.ids.map((id: string) => ({ toObjectId: Number(id), associationTypes: [] })) }));
      return send(200, { status: "COMPLETE", results });
    }

    const property = path.match(/^\/crm\/(?:v3\/properties|properties\/[^/]+)\/([a-z]+)(?:\/([a-z0-9_]+))?$/);
    if (property) {
      const [, type, name] = property;
      if (method === "GET") return properties.has(`${type}:${name}`) ? send(200, properties.get(`${type}:${name}`)) : missing(`Property ${name} does not exist`);
      if (key !== "mock-write") return forbidden();
      const id = `${type}:${name ?? body.name}`;
      properties.set(id, { ...(properties.get(id) ?? {}), ...body });
      return send(method === "POST" ? 201 : 200, properties.get(id));
    }

    const object = path.match(new RegExp(`^/crm/(?:v3/objects|objects/[^/]+)/(${TYPES.join("|")})(/.*)?$`));
    if (!object) return send(404, { status: "error", message: `No route for ${method} ${path}`, category: "NOT_FOUND" });
    const [, type, rest = ""] = object;
    const list = store.get(type)!;

    const isRead = method === "GET" || (method === "POST" && (rest === "/search" || rest === "/batch/read"));
    if (!isRead && key !== "mock-write") return forbidden();

    if (method === "POST" && rest === "/search") return send(200, search(list, body));
    if (method === "POST" && rest === "/batch/read") {
      const wanted = new Set((body.inputs ?? []).map((i: any) => String(i.id)));
      return send(200, { status: "COMPLETE", results: list.filter((r) => wanted.has(r.id)) });
    }
    if (method === "POST" && rest === "/batch/create") return send(201, { status: "COMPLETE", results: (body.inputs ?? []).map((input: any) => create(type, input)) });
    if (method === "POST" && rest === "/batch/archive") {
      for (const input of body.inputs ?? []) remove(type, String(input.id));
      return send(204);
    }
    if (method === "POST" && rest === "") return send(201, create(type, body));

    const record = list.find((r) => r.id === rest.slice(1));
    if (!record) return missing(`No ${singular(type)} with ID ${rest.slice(1)}`);
    if (method === "GET") return send(200, record);
    if (method === "PATCH") {
      Object.assign(record.properties, body.properties ?? {}, { hs_lastmodifieddate: new Date().toISOString() });
      return send(200, record);
    }
    if (method === "DELETE") {
      remove(type, record.id);
      return send(204);
    }
    return send(404, { status: "error", message: `No route for ${method} ${path}`, category: "NOT_FOUND" });
  });

  await new Promise<void>((ready) => server.listen(port, "127.0.0.1", ready));
  return { url: `http://127.0.0.1:${port}`, close: () => server.close() };
}

// npm run mock: start it, and load the demo data through the real seed script.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const mock = await startMock(Number(process.env.PORT ?? 8787));
  process.env.HUBSPOT_BASE = mock.url;
  const { hubspot } = await import("../src/hubspot.ts");
  const { seed } = await import("../seed/seed.ts");
  await seed(hubspot("mock-write"));
  console.log(`\nMock HubSpot on ${mock.url}  keys: mock-read (read-only), mock-write`);
}
