// Loads .env into process.env. No dependency, ten lines.
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || line.trimStart().startsWith("#")) continue;
    const value = m[2].replace(/\s+#.*$/, "").replace(/^["']|["']$/g, ""); // drop a trailing "# comment"
    if (process.env[m[1]] === undefined && value !== "") process.env[m[1]] = value;
  }
}

export function env(key: string, fallback?: string): string {
  const value = process.env[key] ?? fallback;
  if (value === undefined || value === "") throw new Error(`Missing ${key}. Add it to .env (see .env.example).`);
  return value;
}

export const today = () => new Date().toISOString().slice(0, 10);

// The command line. isMain: this file was run, not imported.
export const isMain = (moduleUrl: string) => moduleUrl === pathToFileURL(process.argv[1] ?? "").href;
export const flag = (name: string) => process.argv.includes(name);
export const option = (name: string) => (flag(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
