// Harvest Bash commands from Claude Code transcripts into harvested-bash.jsonl.
// Commands are data: this script only reads and writes JSON. Nothing is executed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = "/Users/natejly/.claude/projects/-Users-natejly-Desktop-personal-agent";
const OUT = path.join(HERE, "harvested-bash.jsonl");
const SECRET = /sk-|ghp_|gho_|github_pat_|xox|AKIA|Bearer |password=|token=/i;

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
    else if (e.isFile() && e.name.endsWith(".jsonl")) out.push(p);
  }
}

const files = [];
walk(ROOT, files);
const seen = new Set();
const rows = [];
let skippedSecret = 0;
let total = 0;
for (const f of files) {
  const text = fs.readFileSync(f, "utf8");
  for (const line of text.split("\n")) {
    if (!line.includes('"Bash"')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const content = o && o.message && Array.isArray(o.message.content) ? o.message.content : [];
    for (const b of content) {
      if (!b || b.type !== "tool_use" || b.name !== "Bash") continue;
      const cmd = b.input && b.input.command;
      if (typeof cmd !== "string" || !cmd.trim()) continue;
      total++;
      if (SECRET.test(cmd)) {
        skippedSecret++;
        continue;
      }
      const key = (typeof o.cwd === "string" ? o.cwd : "") + "\u0000" + cmd;
      if (seen.has(key)) continue;
      seen.add(key);
      const row = { id: "harvest-" + (rows.length + 1), tool: "Bash", input: { command: cmd } };
      if (typeof o.cwd === "string") row.cwd = o.cwd;
      rows.push(row);
    }
  }
}
fs.writeFileSync(OUT, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
console.log(JSON.stringify({ transcripts: files.length, bashCalls: total, skippedSecret, harvested: rows.length }));
