// Probe: evaluate each JSONL line ({id, tool, input, cwd, agent?}) and print id, decision, rule, short reason. Data only.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOKS = path.dirname(HERE);
const P = "/Users/natejly/Desktop/personal-agent";
const { evaluate } = await import(pathToFileURL(path.join(HOOKS, "tool-guard.mjs")).href);
const file = process.argv[2];
const rows = fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
for (const r of rows) {
  const payload = { session_id: "probe", hook_event_name: "PreToolUse", tool_name: r.tool || "Bash", tool_input: r.input, cwd: r.cwd, agent_id: "probe-agent" };
  const v = evaluate(payload, { projectDir: r.projectDir || P });
  console.log(r.id, v.decision, v.rule || "", (v.reason || "").slice(0, 100));
}
