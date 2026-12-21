// Extract instruction file paths and skill listings from the transcript (read-only on source).
const fs = require("fs");
const src = "/Users/natejly/.claude/projects/-Users-natejly-Desktop-personal-agent/46527304-826a-4051-82bc-d4760a6208d8.jsonl";
const outDir = "/Users/natejly/Desktop/personal-agent/audit-1219/recovery/found";
fs.mkdirSync(outDir, { recursive: true });
const L = fs.readFileSync(src, "utf8").split("\n");
const instr = new Set();
let bestListing = "";
const listingLines = new Set();
L.forEach((l) => {
  let o;
  try { o = JSON.parse(l); } catch { return; }
  const a = o.attachment;
  if (!a) return;
  if (a.type === "instructions") for (const f of a.files) instr.add(f.type + " " + f.path);
  if (a.type === "skill_listing") {
    if (a.content.length > bestListing.length) bestListing = a.content;
    for (const ln of a.content.split("\n")) listingLines.add(ln);
  }
});
console.log("instruction files seen:\n" + [...instr].join("\n"));
fs.writeFileSync(outDir + "/skill-listing-largest.txt", bestListing);
const all = [...listingLines];
fs.writeFileSync(outDir + "/skill-listing-union.txt", all.join("\n"));
const hits = all.filter((x) => /graphify|be-more-ambitious|userSettings|\.claude\/skills/.test(x) && !/^- wt/.test(x));
console.log("listing lines of interest:\n" + hits.map((h) => h.slice(0, 400)).join("\n"));
console.log("union lines:", all.length);
