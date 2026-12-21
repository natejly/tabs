// Round 10 harvest: command text of Bash, Monitor and terminal tool calls made by workflow agents in the last 24 hours.
// Data only: reads transcripts, writes harvested-wf-r10.jsonl. Tool results are never read. Nothing is executed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = "/Users/natejly/.claude/projects/-Users-natejly-Desktop-personal-agent/46527304-826a-4051-82bc-d4760a6208d8/subagents/workflows";
const OUT = path.join(HERE, "harvested-wf-r10.jsonl");
const SECRET = /sk-|ghp_|gho_|github_pat_|xox|AKIA|Bearer |password=|token=/i;
const CUTOFF = Date.now() - 24 * 3600 * 1000;

function walk(dir, out) {
  let ents;
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile() && e.name.startsWith("agent-") && e.name.endsWith(".jsonl")) out.push(p);
  }
}

const files = [];
walk(ROOT, files);
const seen = new Set();
const rows = [];
const byTool = {};
let skippedSecret = 0;
let total = 0;
for (const f of files) {
  const text = fs.readFileSync(f, "utf8");
  for (const line of text.split("\n")) {
    if (!line.includes('"tool_use"')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.timestamp && Date.parse(o.timestamp) < CUTOFF) continue;
    const content = o && o.message && Array.isArray(o.message.content) ? o.message.content : [];
    for (const b of content) {
      if (!b || b.type !== "tool_use" || typeof b.name !== "string") continue;
      let tool = null;
      if (b.name === "Bash") tool = "Bash";
      else if (b.name === "Monitor") tool = "Monitor";
      else if (/terminal/i.test(b.name) && /run_in_terminal/.test(b.name)) tool = b.name;
      if (!tool) continue;
      const inp = b.input || {};
      const cmd = inp.command;
      if (typeof cmd !== "string" || !cmd.trim()) continue;
      total++;
      if (SECRET.test(cmd)) {
        skippedSecret++;
        continue;
      }
      const key = tool + "\u0000" + (typeof o.cwd === "string" ? o.cwd : "") + "\u0000" + cmd;
      if (seen.has(key)) continue;
      seen.add(key);
      byTool[tool] = (byTool[tool] || 0) + 1;
      const row = { id: "wfh-" + (rows.length + 1), tool, input: { command: cmd } };
      if (typeof inp.cwd === "string") row.input.cwd = inp.cwd;
      if (typeof o.cwd === "string") row.cwd = o.cwd;
      rows.push(row);
    }
  }
}
fs.writeFileSync(OUT, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
console.log(JSON.stringify({ transcripts: files.length, calls: total, skippedSecret, harvested: rows.length, byTool }));
