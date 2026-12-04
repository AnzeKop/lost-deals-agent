// A fresh computer for one job. Start it, use it, throw it away.
// Driver "docker" is the real one. Driver "local" has no isolation and exists for tests and offline mode.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

export type Sandbox = {
  id: string;
  exec(command: string, timeoutMs?: number): Promise<{ code: number; out: string }>;
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
  save(path: string, toDir: string): Promise<boolean>; // copy a file or folder out before the computer is destroyed
  stop(): Promise<void>;
};

export type SandboxOptions = {
  env?: Record<string, string>; // what the agent's computer is allowed to know
  internet?: boolean;           // false = only the hosts on the allowlist (see scripts/fences.ts)
  skills?: string;              // a skills folder, put on its disk read-only
};

export const IMAGE = process.env.SANDBOX_IMAGE ?? "lost-deals-sandbox";
export const FENCED_NETWORK = "ld-fenced";
export async function startSandbox(options: SandboxOptions = {}): Promise<Sandbox> {
  return (process.env.SANDBOX ?? "docker") === "local" ? local(options) : docker(options);
}

async function docker({ env = {}, internet = true, skills }: SandboxOptions): Promise<Sandbox> {
  const id = `ld-${Date.now().toString(36)}`;
  const fenced = internet === false;
  if (fenced) Object.assign(env, { HTTPS_PROXY: "http://proxy:8080", https_proxy: "http://proxy:8080" });

  const started = await run("docker", [
    "run", "--detach", "--rm", "--name", id,
    "--memory", "1g", "--cpus", "2", "--pids-limit", "256",      // a small computer
    "--cap-drop", "ALL", "--security-opt", "no-new-privileges",  // with no special powers
    ...(fenced ? ["--network", FENCED_NETWORK] : []),            // and, when fenced, no open internet
    ...(skills ? ["--volume", `${resolve(skills)}:/skills:ro`, "--env", "SKILLS=/skills"] : []), // skills, read-only
    ...Object.entries(env).flatMap(([key, value]) => ["--env", `${key}=${value}`]),
    IMAGE, "sleep", "3600",
  ]);
  if (started.code !== 0) {
    throw new Error(
      `Could not start the sandbox: ${started.out.trim()}\n` +
        `Is Docker running? Did you run "npm run sandbox:build"${fenced ? ' and "npm run fences up"' : ""}?`,
    );
  }

  // Ctrl-C mid-run still destroys the computer.
  const onInterrupt = () => {
    spawnSync("docker", ["rm", "--force", id]);
    process.exit(130);
  };
  process.once("SIGINT", onInterrupt);

  const inside = (command: string, input?: string, timeoutMs = 120_000) =>
    run("docker", ["exec", ...(input === undefined ? [] : ["--interactive"]), id, "bash", "-c", command], { input, timeoutMs });

  return {
    id,
    exec: (command, timeoutMs) => inside(command, undefined, timeoutMs),
    read: async (path) => must(await inside(`cat "${path}"`), `read ${path}`),
    write: async (path, content) => void must(await inside(`cat > "${path}"`, content), `write ${path}`),
    save: async (path, toDir) => (await run("docker", ["cp", `${id}:/work/${path}`, join(toDir, basename(path))])).code === 0,
    stop: async () => {
      process.off("SIGINT", onInterrupt);
      await run("docker", ["rm", "--force", id]);
    },
  };
}

async function local({ env = {}, internet = true, skills }: SandboxOptions): Promise<Sandbox> {
  const dir = mkdtempSync(join(tmpdir(), "ld-"));
  console.log(`[sandbox] LOCAL driver: commands run on this machine in ${dir}. No isolation${internet ? "" : ", fences NOT enforced"}.`);
  // The agent writes $SKILLS unquoted, so it gets a path with no spaces, whatever folder the repo is in.
  const links = mkdtempSync(join(tmpdir(), "ld-skills-"));
  if (skills) symlinkSync(resolve(skills), join(links, "skills"));
  const shell = (command: string, input?: string, timeoutMs = 120_000) =>
    run("bash", ["-c", command], { input, timeoutMs, cwd: dir, env: { ...process.env, ...env, ...(skills ? { SKILLS: join(links, "skills") } : {}) } as Record<string, string> });
  const at = (path: string) => (path.startsWith("/") ? path : join(dir, path));
  return {
    id: basename(dir),
    exec: (command, timeoutMs) => shell(command, undefined, timeoutMs),
    read: async (path) => (path.includes("$") ? must(await shell(`cat "${path}"`), `read ${path}`) : readFileSync(at(path), "utf8")),
    write: async (path, content) => writeFileSync(at(path), content),
    save: async (path, toDir) => existsSync(at(path)) && (cpSync(at(path), join(toDir, basename(path)), { recursive: true }), true),
    stop: async () => {
      rmSync(dir, { recursive: true, force: true });
      rmSync(links, { recursive: true, force: true }); // removes the link, not the skills folder
    },
  };
}

function must(result: { code: number; out: string }, what: string) {
  if (result.code !== 0) throw new Error(`Could not ${what}: ${result.out.trim().slice(0, 300)}`);
  return result.out;
}

// Run a program, collect stdout and stderr together, never throw.
function run(
  program: string,
  args: string[],
  options: { input?: string; timeoutMs?: number; cwd?: string; env?: Record<string, string> } = {},
): Promise<{ code: number; out: string }> {
  return new Promise((done) => {
    const child = spawn(program, args, { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    const timer = setTimeout(() => {
      out += `\n[stopped after ${Math.round((options.timeoutMs ?? 120_000) / 1000)}s]`;
      child.kill("SIGKILL");
    }, options.timeoutMs ?? 120_000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", (error) => {
      clearTimeout(timer);
      done({ code: 127, out: String(error.message) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code: code ?? 1, out });
    });
    child.stdin.on("error", () => {}); // a fast command can exit before it reads its input
    child.stdin.end(options.input ?? "");
  });
}
