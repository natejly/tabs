// usage: node peek.js <jsonl> <regex> [context chars]
const fs = require("fs");
const [f, re, ctx] = [process.argv[2], new RegExp(process.argv[3]), parseInt(process.argv[4] || "300")];
fs.readFileSync(f, "utf8").split("\n").forEach((l, i) => {
  let o; try { o = JSON.parse(l); } catch { return; }
  const s = JSON.stringify(o);
  const m = re.exec(s);
  if (m) console.log(i, o.type, (o.attachment && o.attachment.type) || "", s.length, "::", s.slice(Math.max(0, m.index - ctx), m.index + ctx));
});
