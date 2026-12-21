// Extract invoked skill bodies from Claude Code transcripts (read-only on sources).
const fs = require("fs");
const path = require("path");
const root = "/Users/natejly/.claude/projects/-Users-natejly-Desktop-personal-agent";
const out = "/Users/natejly/Desktop/personal-agent/audit-1219/recovery/found/skills";
fs.mkdirSync(out, { recursive: true });
function walk(d, acc) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (e.name.endsWith(".jsonl")) acc.push(p);
  }
  return acc;
}
const best = {}; // key -> {content, src}
const listings = new Set();
for (const f of walk(root, [])) {
  for (const line of fs.readFileSync(f, "utf8").split("\n")) {
    if (!line.includes("invoked_skills")) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const a = o.attachment;
    if (!a || a.type !== "invoked_skills") continue;
    for (const s of a.skills) {
      const key = s.path + "|" + s.name;
      if (!best[key] || s.content.length > best[key].content.length) best[key] = { ...s, src: f };
    }
  }
}
for (const [key, s] of Object.entries(best)) {
  const safe = s.path.replace(/[^A-Za-z0-9._-]+/g, "_");
  const file = path.join(out, safe + ".md");
  fs.writeFileSync(file, s.content);
  console.log(s.path, s.content.length, "->", file, "from", path.basename(s.src));
}
