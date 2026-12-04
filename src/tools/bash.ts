// "Give it a computer." One tool: run a command on the agent's own machine.
import type { Tool } from "../loop.ts";
import type { Sandbox } from "../sandbox.ts";

const LIMIT = 10_000;

// Long output is cut in the middle. The model sees the start and the end, and its context stays small.
const clip = (text: string) =>
  text.length <= LIMIT
    ? text
    : `${text.slice(0, 7000)}\n[… ${text.length - LIMIT} characters cut. Write big results to a file. …]\n${text.slice(-3000)}`;

export const bashTool = (computer: Sandbox): Tool => ({
  spec: {
    name: "bash",
    description:
      "Run a shell command on your own computer: a fresh Linux machine, working directory /work, " +
      "Python 3, curl and jq. Files you write stay there for later commands. " +
      "Output over 10,000 characters is cut, so save big results to a file and read the part you need.",
    input_schema: {
      type: "object",
      properties: { command: { type: "string", description: "The command to run" } },
      required: ["command"],
    },
  },
  async run({ command }) {
    const { code, out } = await computer.exec(String(command));
    return clip(out.trim() || "(no output)") + (code === 0 ? "" : `\n[exit code ${code}]`);
  },
});
