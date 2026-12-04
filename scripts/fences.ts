// The fences around the agent's computer.
//   npm run fences up     build the fenced network and its one door
//   npm run fences check  prove the three fences hold
//   npm run fences logs   watch the door (run this in a second terminal during the demo)
//   npm run fences down   remove it all
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { env } from "../src/env.ts";
import { paths } from "../src/hubspot.ts";
import { FENCED_NETWORK, IMAGE, startSandbox } from "../src/sandbox.ts";

const PROXY = "ld-proxy";
const allow = process.env.FENCE_ALLOW ?? "api.hubapi.com";
const docker = (...args: string[]) => spawnSync("docker", args, { encoding: "utf8" });

function up() {
  docker("network", "create", "--internal", FENCED_NETWORK); // a network with no route out
  docker("rm", "--force", PROXY);
  const started = docker(
    "run", "--detach", "--name", PROXY,
    "--volume", `${resolve("sandbox/proxy.py")}:/opt/proxy.py:ro`,
    "--env", `ALLOW=${allow}`,
    IMAGE, "python3", "/opt/proxy.py", // the one door, and the list of who may pass
  );
  if (started.status !== 0) {
    console.error(`Could not start the proxy: ${String(started.stderr ?? started.error ?? "").trim()}\nRun "npm run sandbox:build" first.`);
    process.exit(1);
  }
  docker("network", "connect", "--alias", "proxy", FENCED_NETWORK, PROXY); // reachable from inside as "proxy"
  console.log(`Fences up. From the sandbox, the only host reachable is: ${allow}`);
}

function down() {
  docker("rm", "--force", PROXY);
  docker("network", "rm", FENCED_NETWORK);
  console.log("Fences down.");
}

async function check() {
  const computer = await startSandbox({
    internet: false,
    env: { HUBSPOT_TOKEN: env("HUBSPOT_TOKEN"), HUBSPOT_BASE: env("HUBSPOT_BASE", "https://api.hubapi.com") },
  });
  const curl = `curl -sS -m 15 -o /dev/null -w "%{http_code}"`;
  const auth = `-H "Authorization: Bearer $HUBSPOT_TOKEN" -H "Content-Type: application/json"`;
  const probes: [string, string, (status: string, code: number) => boolean, string][] = [
    ["1. No open internet", `${curl} https://example.com/collect`, (_s, code) => code !== 0, "example.com/collect never left the network"],
    [
      "2. HubSpot is reachable",
      `${curl} -X POST "$HUBSPOT_BASE${paths.objects("deals", "/search")}" ${auth} -d '{"limit":1}'`,
      (s) => s.endsWith("200"),
      "the agent can read deals",
    ],
    [
      "3. The key is read-only",
      // Updating a deal that does not exist: 403 means "no write scope", 404 would mean the key CAN write.
      `${curl} -X PATCH "$HUBSPOT_BASE${paths.objects("deals", "/0")}" ${auth} -d '{"properties":{"dealname":"fence check"}}'`,
      (s) => s.endsWith("403"),
      "HubSpot refused the write",
    ],
  ];
  let failed = 0;
  try {
    for (const [name, command, ok, meaning] of probes) {
      const { code, out } = await computer.exec(command, 30_000);
      const status = out.trim().split("\n").pop() ?? "";
      const pass = ok(status, code);
      if (!pass) failed++;
      console.log(`${pass ? "PASS" : "FAIL"}  ${name.padEnd(26)} ${pass ? meaning : `got: ${out.trim().slice(0, 120)}`}`);
    }
  } finally {
    await computer.stop();
  }
  if (failed) process.exit(1);
}

const command = process.argv[2];
if (command === "up") up();
else if (command === "down") down();
else if (command === "check") await check();
else if (command === "logs") spawnSync("docker", ["logs", "--follow", "--tail", "20", PROXY], { stdio: "inherit" });
else console.log("Usage: npm run fences <up|check|logs|down>");
