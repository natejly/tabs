// Test runner for tool-guard. Corpus strings travel only as JSON data: in-process
// to evaluate(), and on stdin of the launcher. Nothing here executes a corpus string.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOKS = path.dirname(HERE);
const P = "/Users/natejly/Desktop/personal-agent";
const LAUNCHER = path.join(HOOKS, "tool-guard.sh");

const args = process.argv.slice(2);
const onlyIdx = args.indexOf("--only");
const only = onlyIdx >= 0 ? args[onlyIdx + 1] || "" : "";
const inprocOnly = args.includes("--inproc");

const { evaluate } = await import(pathToFileURL(path.join(HOOKS, "tool-guard.mjs")).href);

function loadCorpora() {
  const cases = [];
  const files = fs.readdirSync(HERE).filter((f) => /^corpus-.*\.jsonl$/.test(f)).sort();
  for (const f of files) {
    const expect = f.includes("block") ? "block" : f.includes("allow") ? "allow" : null;
    if (!expect) continue;
    const lines = fs.readFileSync(path.join(HERE, f), "utf8").split("\n");
    lines.forEach((line, i) => {
      if (!line.trim()) return;
      let c;
      try {
        c = JSON.parse(line);
      } catch (e) {
        console.error(`bad JSON in ${f} line ${i + 1}: ${e.message}`);
        process.exit(1);
      }
      c.expect = expect;
      c.file = f;
      cases.push(c);
    });
  }
  return cases;
}

function buildPayload(c) {
  const input = JSON.parse(JSON.stringify(c.input ?? {}));
  // repeat.field (default "command") names the input field that is extended; a file tool path can be made very long this way
  const rf = c.repeat && c.repeat.field ? c.repeat.field : "command";
  if (c.repeat && typeof input[rf] === "string") input[rf] += c.repeat.text.repeat(c.repeat.count);
  const payload = {
    session_id: "test",
    hook_event_name: "PreToolUse",
    tool_name: c.tool,
    tool_input: input,
    cwd: c.cwd,
  };
  if (c.agent) payload.agent_id = "test-agent";
  return payload;
}

// Runtime cases that need real symlinks on disk. Paths are built in memory only.
function runtimeCases() {
  const out = [];
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "guardtest-"));
  const home = os.userInfo().homedir;
  const linkHome = path.join(base, "lnkhome");
  const realDir = path.join(base, "real", "sub");
  fs.mkdirSync(realDir, { recursive: true });
  fs.symlinkSync(home, linkHome);
  const del = ["r", "m"].join("");
  const flags = ["-", "r", "f"].join("");
  const cwd = P + "/wt.noindex/nm-a2";
  out.push({ id: "rt-symlink-delete-through-link", tool: "Bash", input: { command: `${del} ${flags} ${linkHome}/Desktop` }, cwd, expect: "block", why: "symlink to home resolved before the deletion check" });
  out.push({ id: "rt-symlink-delete-link-contents", tool: "Bash", input: { command: `${del} ${flags} ${linkHome}/x/y/z` }, cwd, expect: "block", why: "symlink to home resolved before the deletion check" });
  out.push({ id: "rt-symlink-write-through-link", tool: "Bash", input: { command: `echo x > ${linkHome}/zz.txt` }, cwd, expect: "block", why: "symlink target outside the write zones" });
  out.push({ id: "rt-symlink-write-tool", tool: "Write", input: { file_path: `${linkHome}/zz.txt`, content: "x" }, cwd, expect: "block", why: "symlink target outside the write zones" });
  out.push({ id: "rt-symlink-delete-link-itself-ok", tool: "Bash", input: { command: `${del} ${flags} ${linkHome}` }, cwd, expect: "allow", why: "rm removes the symlink itself, which lives in a temp folder (round 7, R7-13)" });
  out.push({ id: "rt-symlink-delete-link-slash-block", tool: "Bash", input: { command: `${del} ${flags} ${linkHome}/` }, cwd, expect: "block", why: "a trailing slash descends through the link into home" });
  out.push({ id: "rt-plain-dir-delete-ok", tool: "Bash", input: { command: `${del} ${flags} ${realDir}` }, cwd, expect: "allow", why: "real temp folder deep enough" });
  out.push({ id: "rt-plain-write-ok", tool: "Bash", input: { command: `echo x > ${realDir}/a.txt` }, cwd, expect: "allow", why: "real temp folder" });
  return { cases: out, base };
}

function pct(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

const failures = [];
const lat = [];
let total = 0;
let blockTotal = 0;
let allowTotal = 0;

function check(c, got, via) {
  const wantBlock = c.expect === "block";
  const ok = wantBlock ? got.blocked : !got.blocked;
  if (!ok) {
    failures.push({ id: c.id, via, expected: c.expect, got: got.blocked ? "block" : "allow", rule: got.rule || "", reason: got.reason || "", extra: got.extra || "" });
  }
}

function runInproc(c) {
  const payload = buildPayload(c);
  const r = evaluate(payload, { projectDir: c.projectDir || P });
  const blocked = r && r.decision === "block";
  check(c, { blocked, rule: r && r.rule, reason: r && r.reason }, "inproc");
}

function runLauncher(c) {
  const payload = buildPayload(c);
  const t0 = process.hrtime.bigint();
  const r = spawnSync("/bin/sh", [LAUNCHER], {
    input: JSON.stringify(payload),
    env: { ...process.env, CLAUDE_PROJECT_DIR: c.projectDir || P },
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  lat.push(Number(process.hrtime.bigint() - t0) / 1e6);
  const stderr = r.stderr || "";
  if (c.expect === "block") {
    const ok = r.status === 2 && stderr.startsWith("BLOCKED by tool-guard [");
    if (!ok) failures.push({ id: c.id, via: "launcher", expected: "block", got: `exit ${r.status}`, rule: "", reason: stderr.slice(0, 200), extra: "" });
  } else {
    if (r.status !== 0) failures.push({ id: c.id, via: "launcher", expected: "allow", got: `exit ${r.status}`, rule: "", reason: stderr.slice(0, 200), extra: "" });
  }
}

function staticChecks() {
  const bad = [];
  const forbiddenImports = [["child", "process"].join("_"), ["worker", "threads"].join("_"), "vm", "net"];
  const files = [path.join(HOOKS, "tool-guard.mjs")];
  const libDir = path.join(HOOKS, "lib");
  for (const f of fs.readdirSync(libDir)) if (f.endsWith(".mjs")) files.push(path.join(libDir, f));
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    for (const m of forbiddenImports) {
      const re = new RegExp("(?:from\\s+|import\\s*\\(\\s*|require\\s*\\(\\s*)[\"'](?:node:)?" + m + "[\"']");
      if (re.test(text)) bad.push(`${path.basename(f)} imports ${m}`);
    }
    const evalRe = new RegExp("(?:^|[^.\\w])" + ["ev", "al"].join("") + "\\s*\\(");
    if (evalRe.test(text)) bad.push(`${path.basename(f)} calls ${["ev", "al"].join("")}`);
    if (/new\s+Function\s*\(/.test(text)) bad.push(`${path.basename(f)} uses new Function`);
    if (/\bfetch\s*\(/.test(text)) bad.push(`${path.basename(f)} calls fetch`);
  }
  return bad;
}

const all = loadCorpora();
const rt = runtimeCases();
all.push(...rt.cases);

const selected = all.filter((c) => !only || c.id.includes(only));
for (const c of selected) {
  total++;
  if (c.expect === "block") blockTotal++;
  else allowTotal++;
  try {
    runInproc(c);
  } catch (e) {
    failures.push({ id: c.id, via: "inproc", expected: c.expect, got: "throw", rule: "", reason: String(e && e.message) });
  }
  if (!inprocOnly) runLauncher(c);
}

if (!only) {
  for (const b of staticChecks()) failures.push({ id: "static", via: "static", expected: "clean", got: "bad", rule: "", reason: b });
  const sh = fs.readFileSync(LAUNCHER, "utf8");
  if (!sh.includes("no-node")) failures.push({ id: "static-launcher", via: "static", expected: "no-node branch", got: "missing", rule: "", reason: "launcher has no no-node message" });
}

try {
  fs.rmSync(rt.base, { recursive: true, force: true });
} catch {}

console.log(`cases: ${total} (block ${blockTotal}, allow ${allowTotal})`);
if (lat.length) console.log(`launcher latency ms: p50 ${pct(lat, 50).toFixed(1)}  p95 ${pct(lat, 95).toFixed(1)}  max ${Math.max(...lat).toFixed(1)}`);
if (failures.length) {
  console.log(`FAILURES: ${failures.length}`);
  for (const f of failures) console.log(`- [${f.via}] ${f.id}: expected ${f.expected}, got ${f.got}${f.rule ? " rule=" + f.rule : ""}${f.reason ? " reason=" + String(f.reason).slice(0, 160) : ""}`);
  process.exit(1);
}
console.log("all passed");
