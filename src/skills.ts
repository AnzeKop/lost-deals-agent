// A skill is a folder: instructions, plus the scripts and data that go with them.
// The model sees one line per skill. It opens the folder only when the job needs it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function skillIndex(dir = "skills"): string {
  const lines: string[] = [];
  for (const name of readdirSync(dir)) {
    const file = join(dir, name, "SKILL.md");
    if (!existsSync(file)) continue;
    const description = readFileSync(file, "utf8").match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? "";
    lines.push(`- ${name}: ${description}`);
  }
  return `Skills are folders of instructions and scripts for jobs this team does often.
Before you use one, read it: cat $SKILLS/<name>/SKILL.md
Available skills:
${lines.join("\n")}`;
}
