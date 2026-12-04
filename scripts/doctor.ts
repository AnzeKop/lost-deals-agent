// Checks everything the demo needs, one line each. Run it the day before and an hour before.
//   npm run doctor
import { spawnSync } from "node:child_process";
import "../src/env.ts";
import { hubspot, paths } from "../src/hubspot.ts";
import { cheap, smart, textOf } from "../src/model.ts";
import { IMAGE } from "../src/sandbox.ts";

let failures = 0;
async function check(name: string, test: () => Promise<string>, hint = "") {
  try {
    console.log(`PASS  ${name.padEnd(40)} ${await test()}`);
  } catch (error) {
    failures++;
    console.log(`FAIL  ${name.padEnd(40)} ${(error as Error).message.split("\n")[0].slice(0, 160)}${hint ? `\n      -> ${hint}` : ""}`);
  }
}
const need = (key: string) => {
  if (!process.env[key]) throw new Error(`${key} is not set in .env`);
  return process.env[key] as string;
};
const docker = (...args: string[]) => spawnSync("docker", args, { encoding: "utf8" });

await check("Node 20.6 or newer", async () => {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 20 || (major === 20 && minor < 6)) throw new Error(`found ${process.versions.node}`);
  return process.versions.node;
});

await check("Cheap model answers", async () => {
  need("ANTHROPIC_API_KEY");
  const model = cheap();
  const r = await model.ask({ system: "Reply with the single word: ok", messages: [{ role: "user", content: "ping" }] });
  return `${model.name}: "${textOf(r.content)}"`;
}, "Check ANTHROPIC_API_KEY and CHEAP_MODEL.");

await check("Smart model answers", async () => {
  need("ANTHROPIC_API_KEY");
  const model = smart();
  const r = await model.ask({ system: "Reply with the single word: ok", messages: [{ role: "user", content: "ping" }] });
  return `${model.name}: "${textOf(r.content)}"`;
}, "Check SMART_MODEL and SMART_EFFORT.");

const NORTHGATE = "Northgate Utilities";
let dealId = "";
await check("Agent key reads deals", async () => {
  const deal = await hubspot(need("HUBSPOT_TOKEN")).findDeal(NORTHGATE);
  if (!deal) throw new Error(`the key works, but there is no "${NORTHGATE}" deal`);
  dealId = deal.id;
  return `found "${deal.name}", the rep wrote "${deal.repReason || "(blank)"}"`;
}, 'A 403 names the missing scope. A 404 on every call: try HUBSPOT_API_VERSION=legacy. No deal: run "npm run seed", then wait a minute.');

// The agent reads everything around a deal. Each kind of record needs its own permission.
for (const kind of ["companies", "contacts", "notes", "calls", "meetings", "emails"]) {
  await check(`Agent key reads ${kind}`, async () => {
    const hs = hubspot(need("HUBSPOT_TOKEN"));
    const ids = dealId ? await hs.linked(dealId, kind) : [];
    await hs.call("POST", paths.objects(kind, "/batch/read"), { properties: ["hs_timestamp"], inputs: ids.slice(0, 5).map((id) => ({ id })) });
    return `${ids.length} on the Northgate deal`;
  }, kind === "emails"
    ? "Email activities need their own scope (often sales-email-read plus contacts read). Without it the agent still runs, minus the emails."
    : "The 403 names the scope to add to the agent's key.");
}

await check("Agent key cannot write", async () => {
  try {
    await hubspot(need("HUBSPOT_TOKEN")).call("PATCH", paths.objects("deals", "/0"), { properties: { dealname: "doctor" } });
  } catch (error) {
    if (/said 403/.test((error as Error).message)) return "HubSpot refused the write (403)";
    if (/said 404/.test((error as Error).message)) throw new Error("this key CAN write deals. Remove its write scopes.");
    throw error;
  }
  throw new Error("the write was accepted");
});

// Updating a record that does not exist: 404 means the key may write, 403 means it may not.
for (const kind of ["deals", "notes"]) {
  await check(`Harness key can write ${kind}`, async () => {
    try {
      // HubSpot answers an empty update with 400 before it looks at the record, so send one property.
      const property = kind === "deals" ? { dealname: "doctor" } : { hs_note_body: "doctor" };
      await hubspot(need("HUBSPOT_WRITE_TOKEN")).call("PATCH", paths.objects(kind, "/0"), { properties: property });
    } catch (error) {
      if (/said 404/.test((error as Error).message)) return "yes";
      throw error;
    }
    return "yes";
  }, "Step 5 only. The harness key needs to read and write deals, and to write notes.");
}

await check("Harness key finds unreviewed lost deals", async () => {
  const deals = await hubspot(need("HUBSPOT_WRITE_TOKEN")).unreviewedLostDeals({ limit: 100 });
  return `${deals.length} lost deal(s) without a review`;
}, 'Step 5 only. If HubSpot says a property does not exist: npm run setup');

await check("Docker is running", async () => {
  const r = docker("version", "--format", "{{.Server.Version}}");
  if (r.status !== 0) throw new Error("docker did not answer");
  return `server ${r.stdout.trim()}`;
}, "Start Docker Desktop.");

await check("Sandbox image is built", async () => {
  if (docker("image", "inspect", IMAGE).status !== 0) throw new Error(`no image called ${IMAGE}`);
  return IMAGE;
}, "npm run sandbox:build");

await check("Fences are up", async () => {
  const r = docker("inspect", "--format", "{{.State.Running}}", "ld-proxy");
  if (r.status !== 0 || r.stdout.trim() !== "true") throw new Error("the proxy is not running");
  return "proxy running";
}, "npm run fences up   then   npm run fences check");

console.log(failures ? `\n${failures} check(s) failed.` : "\nAll good.");
process.exit(failures ? 1 : 0);
