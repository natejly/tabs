// Run evaluate() over harvested-bash.jsonl and write harvest-report.json. Data only; nothing is executed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOKS = path.dirname(HERE);
const P = "/Users/natejly/Desktop/personal-agent";
const { evaluate } = await import(pathToFileURL(path.join(HOOKS, "tool-guard.mjs")).href);

const rows = fs
  .readFileSync(path.join(HERE, "harvested-bash.jsonl"), "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));

const blocked = [];
const byRule = {};
for (const r of rows) {
  const payload = { session_id: "harvest", hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: r.input, cwd: r.cwd };
  const v = evaluate(payload, { projectDir: P });
  if (v.decision === "block") {
    byRule[v.rule] = (byRule[v.rule] || 0) + 1;
    blocked.push({ id: r.id, rule: v.rule, reason: v.reason, cwd: r.cwd, command: r.input.command.slice(0, 300) });
  }
}
const report = { total: rows.length, blocked: blocked.length, allowed: rows.length - blocked.length, byRule, blockedCommands: blocked };
fs.writeFileSync(path.join(HERE, "harvest-report.json"), JSON.stringify(report, null, 1));
console.log(JSON.stringify({ total: report.total, blocked: report.blocked, byRule }));
