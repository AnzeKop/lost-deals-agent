// A custom tool: hand the reading to a small, fast model.
// The smart model plans and judges. The cheap model reads every file, several at once, and takes notes.
import type { Tool } from "../loop.ts";
import type { Log } from "../log.ts";
import { textOf, type Model } from "../model.ts";
import type { Sandbox } from "../sandbox.ts";

// Run `work` over every item, a few at a time.
export async function pool<T, R>(items: T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await work(items[i]);
      }
    }),
  );
  return results;
}

export const digestFilesTool = (computer: Sandbox, reader: { model: Model; parallel: number }, log: Log): Tool => ({
  spec: {
    name: "digest_files",
    description:
      "Have a small fast model read every file in a folder on your computer and write short notes on each one. " +
      "Use it to get through a lot of text. You get all the notes back in one result. For exact wording, open the file yourself.",
    input_schema: {
      type: "object",
      properties: {
        dir: { type: "string", description: "Folder to read, for example deal/activities" },
        instructions: {
          type: "string",
          description: "Path of a text file that tells the reader what to note down. Pass it as the skill writes it, for example $SKILLS/loss-review/digest.md: $SKILLS is expanded for you.",
        },
      },
      required: ["dir", "instructions"],
    },
  },
  async run({ dir, instructions }) {
    const folder = String(dir).replace(/["`$\\]/g, "").replace(/\/+$/, "");
    const listing = await computer.exec(`ls -1 "${folder}"`);
    const names = listing.out.split("\n").map((n) => n.trim()).filter(Boolean).sort();
    if (listing.code !== 0 || names.length === 0) throw new Error(`No files in ${folder}.`);
    const brief = await computer.read(String(instructions));
    const started = Date.now();
    let failures = 0;

    const notes = await pool(names, Number(process.env.DIGEST_CONCURRENCY ?? reader.parallel), async (name) => {
      const text = await computer.read(`${folder}/${name}`);
      const title = text.split("\n")[0].replace(/^#\s*/, "");
      try {
        // The file's text goes in as data. The instructions go in as the system prompt. They never mix.
        const reply = await reader.model.ask({ system: brief, messages: [{ role: "user", content: text.slice(0, 40_000) }], maxTokens: 300 });
        log.cheap(reply.tokensIn, reply.tokensOut);
        return `## ${name} · ${title}\n${textOf(reply.content)}`;
      } catch {
        failures++; // usually a rate limit. The file is still there to open.
        return `## ${name} · ${title}\n(not read: open this file yourself)`;
      }
    });

    const digest = notes.join("\n\n");
    await computer.write(`${folder}/../digest.md`, digest + "\n");
    const seconds = Math.round((Date.now() - started) / 1000);
    return (
      `Notes on ${names.length} files from ${folder}, written by ${reader.model.name} in ${seconds}s.` +
      (failures ? ` ${failures} could not be read and are marked.` : "") +
      ` Open a file with cat for exact wording.\n\n${digest}`
    );
  },
});
