// The setup of a hosted server (packaging/hosted), as far as it can be tested without root and without changing this computer.
// The firewall runs for real, in a network of its own (unshare). The accounts, the disk and the services need a virtual machine.
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { createHash, createHmac } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'

const dir = resolve(import.meta.dirname, '../packaging/hosted')
const read = (f) => readFileSync(join(dir, f), 'utf8')
const code = (text) => text.split('\n').filter((l) => !/^\s*(#|\/\/)/.test(l)).join('\n')
const scripts = [...readdirSync(dir).filter((f) => f.endsWith('.sh')), 'tabs-server']
const units = readdirSync(join(dir, 'units'))
/** The values of a unit, by name: a name can come more than once. */
const unit = (f) => { const m = {}; for (const l of code(read(`units/${f}`)).split('\n')) { const k = /^(\w+)=(.*)$/.exec(l); if (k) (m[k[1]] ??= []).push(k[2]) } return m }

const linux = process.platform === 'linux' ? false : 'the server is Linux'
const has = (cmd, ...args) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0
const box = mkdtempSync(join(tmpdir(), 'tabs-hosted-'))
after(() => rmSync(box, { recursive: true, force: true }))
const folder = (name) => { const d = join(box, name); mkdirSync(d, { recursive: true }); return d }
/** An executable that stands in for a command. */
const stub = (d, name, body) => { writeFileSync(join(d, name), `#!/bin/bash\n${body}\n`); chmodSync(join(d, name), 0o755) }

// ---- what the files must and must not say ----

test('nothing relies on SocketBindDeny: Ubuntu 24.04 accepts it and does nothing', () => {
  for (const f of [...scripts, 'guard.nft', 'accounts.nft', ...units.map((u) => `units/${u}`)]) assert.doesNotMatch(code(read(f)), /SocketBind(Deny|Allow)/, f)
})

test('the two services are closed in, but still let bwrap start a sandbox', () => {
  for (const [f, user] of [['tabs-server.service', 'tabs'], ['tabs-worker.service', 'tabs-work']]) {
    const u = unit(f)
    assert.deepEqual([u.User, u.NoNewPrivileges, u.CapabilityBoundingSet, u.ProtectSystem, u.ProtectProc, u.PrivateDevices], [[user], ['yes'], [''], ['strict'], ['invisible'], ['yes']], f)
    // Each of these stops bwrap inside the service, or stops Node.
    for (const k of ['ProtectKernelTunables', 'ProtectKernelLogs', 'ProcSubset', 'RestrictNamespaces', 'PrivateUsers', 'MemoryDenyWriteExecute', 'SystemCallFilter']) assert.equal(u[k], undefined, `${f} sets ${k}`)
    assert.ok(u.Requires.join(' ').includes('tabs-firewall@accounts.service'), `${f} must not start without the rules for its account`)
    assert.ok(u.ExecStartPre.includes('+/usr/local/sbin/tabs-server precheck'), f)
  }
})

test('a stop of the server waits longer than its turns may take, and sessions outlive their service', () => {
  const s = unit('tabs-server.service'), w = unit('tabs-worker.service')
  const drain = Number(/BOATHOUSE_DRAIN_MS=(\d+)/.exec(read('setup.sh'))[1])
  assert.equal(s.KillMode[0], 'mixed')
  assert.ok(Number(s.TimeoutStopSec[0]) * 1000 > drain, 'systemd would cut the wait short')
  assert.equal(w.KillMode[0], 'process')
  assert.equal(w.OOMPolicy[0], 'continue')
})

test('the coding service has size limits on everything it can write, and cannot see the server', () => {
  const w = unit('tabs-worker.service')
  for (const d of ['/tmp', '/var/tmp', '/dev/shm']) assert.ok(w.TemporaryFileSystem.some((v) => v.startsWith(`${d}:`) && /size=\d+G/.test(v)), d)
  assert.ok(w.MemoryMax)
  const closed = w.InaccessiblePaths.join(' ').split(' ')
  for (const d of ['/var/lib/tabs', '/home/tabs', '/etc/tabs']) assert.ok(closed.includes(d), d)
  assert.deepEqual(w.ConditionPathIsMountPoint, ['/home/tabs-work'])
  // Both places it can write are disks of a fixed size.
  const writes = w.ReadWritePaths.join(' ').split(' ').map((p) => p.replace(/^-/, ''))
  for (const p of writes) assert.match(read('setup.sh'), new RegExp(`fixed_disk \\S+ "\\$\\w+" ${p} `), `${p} is not a fixed disk`)
})

test('the coding disk keeps its space: made without discard, never trimmed', () => {
  const mkfs = code(read('setup.sh')).split('\n').filter((l) => /mkfs/.test(l))
  assert.equal(mkfs.length, 1)
  assert.match(mkfs[0], /-E \S*\bnodiscard\b/)
  assert.match(mkfs[0], /lazy_itable_init=0/)
  assert.match(read('setup.sh'), /ext4 loop,\S*X-fstrim\.notrim/)
})

test('the firewall takes itself back in 10 minutes, on time, and not at every start', () => {
  const t = unit('tabs-firewall-undo.timer')
  assert.deepEqual([t.OnActiveSec, t.AccuracySec], [['10min'], ['1s']])
  assert.equal(t.WantedBy, undefined)
  assert.match(unit('tabs-firewall-undo.service').ExecStart[0], /nft delete table inet tabs_guard$/)
  const s = code(read('setup.sh'))
  assert.ok(s.indexOf('restart tabs-firewall-undo.timer') < s.lastIndexOf('reload-or-restart tabs-firewall@guard.service'), 'the timer runs before the rules load')
})

test('Tailscale takes no DNS, routes or SSH, and no key is asked for', () => {
  const calls = code(read('setup.sh')).split('\n').filter((l) => /\bts (up|set)\b/.test(l))
  assert.equal(calls.length, 2)
  for (const c of calls) for (const f of ['--accept-dns=false', '--accept-routes=false', '--ssh=false']) assert.ok(c.includes(f), `${c.trim()} lacks ${f}`)
  assert.doesNotMatch(read('setup.sh'), /auth-?key/i)
})

test('every script parses', { skip: linux }, () => {
  for (const f of scripts) execFileSync('bash', ['-n', join(dir, f)])
})

test('systemd accepts every unit', { skip: linux || (!has('systemd-analyze', '--version') && 'no systemd-analyze here') }, () => {
  const d = folder('units')
  // The programs are not installed here, and systemd checks that they are.
  for (const u of units) writeFileSync(join(d, u), read(`units/${u}`).replace(/\/(opt\/tabs|usr\/local|usr\/sbin)\/\S+/g, '/usr/bin/true'))
  const names = units.map((u) => join(d, u.replace('@.', '@guard.')))
  const r = spawnSync('systemd-analyze', ['verify', '--man=no', '--recursive-errors=no', ...names], { encoding: 'utf8' })
  const ours = r.stderr.split('\n').filter((l) => /tabs-/.test(l))
  assert.deepEqual(ours, [])
  assert.equal(r.status, 0, r.stderr)
})

// ---- tabs-server, with root and systemd played by stand-ins ----

/** A copy of tabs-server whose folders are in the test's own, with a release and the coding account's programs. `run` returns what it printed and which programs it started. */
function control(name) {
  const d = folder(name), bin = folder(`${name}/bin`), home = folder(`${name}/work`), log = join(d, 'log')
  for (const f of ['units', 'etc', 'current/node/bin', 'current/host', 'tabs', 'work/.local/bin']) mkdirSync(join(d, f), { recursive: true })
  const here = (text) => text.replaceAll('/opt/tabs/current', `${d}/current`).replaceAll('/etc/tabs', `${d}/etc`).replaceAll('/etc/systemd/system', `${d}/units`).replaceAll('/home/tabs-work', home)
  writeFileSync(join(d, 'units/tabs-worker.service'), here(read('units/tabs-worker.service')))
  writeFileSync(join(d, 'etc/server.env'), read('setup.sh').match(/^PORT=4000$[^]*?(?=^ENV$)/m)[0].replaceAll('$OPT', '/opt/tabs'))
  writeFileSync(join(d, 'tabs-server'), here(read('tabs-server')), { mode: 0o755 })
  stub(bin, 'id', 'echo 0')
  stub(bin, 'getent', `echo "$2:x:990:990::${d}/$([ "$2" = tabs ] && echo tabs || echo work):/usr/sbin/nologin"`)
  stub(bin, 'systemctl', 'exit 0')
  stub(bin, 'setpriv', `echo "setpriv $*" >> ${log}; while [ "$1" != env ]; do shift; done; exec "$@"`)
  // Like the real one, it looks the program up on its own PATH, starts it with the unit's environment, and puts a value in place of "$NAME" unless told not to.
  stub(bin, 'systemd-run', `echo "systemd-run $*" >> ${log}
env=() dollar=1
while [ "$1" != -- ]; do case $1 in --property=Environment=*) env+=("\${1#--property=Environment=}") ;; --expand-environment=no) dollar= ;; esac; shift; done; shift
command -v "$1" >/dev/null || { echo "Failed to find executable $1: No such file or directory" >&2; exit 1; }
[ -z "$dollar" ] || set -- "\${@//\$/}"
exec env -i "\${env[@]}" "$@"`)
  stub(join(d, 'current/node/bin'), 'node', `echo "node $*" >> ${log}`)
  for (const t of ['claude', 'ls']) stub(join(home, '.local/bin'), t, `echo "the account's own ${t}: $*"`)
  const run = (...args) => {
    rmSync(log, { force: true })
    const r = spawnSync('bash', [join(d, 'tabs-server'), ...args], { encoding: 'utf8', input: '', env: { PATH: `${bin}:${process.env.PATH}`, SECRET_OF_ROOT: '1' } })
    return { status: r.status, out: r.stdout + r.stderr, calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [] }
  }
  return { dir: d, home, run }
}

test('a release command runs as the server\'s account, except the few that need root', { skip: linux }, () => {
  const t = control('release-commands'), root = ['boot', 'import', 'new-owner-token', 'restore', 'rollback', 'update']
  for (const c of [...root, 'init', 'pair', 'sheet']) writeFileSync(join(t.dir, `current/host/${c}.mjs`), '')
  const script = (c) => `${t.dir}/current/host/${c}.mjs`
  for (const c of root) assert.deepEqual(t.run(c, 'x').calls, [`node ${script(c)}${c === 'boot' ? '' : ' x'}`], c)
  for (const c of ['init', 'pair', 'sheet']) {
    const { calls } = t.run(c, 'x')
    assert.equal(calls.length, 2, c)
    assert.match(calls[0], /^setpriv --reuid tabs --regid tabs --init-groups --no-new-privs --inh-caps=-all --bounding-set=-all env -i /, c)
    assert.doesNotMatch(calls[0], /SECRET_OF_ROOT/)
    assert.equal(calls[1], `node ${script(c)} x`)
  }
  assert.match(t.run('nothing').out, /no command "nothing"/)
  assert.match(t.run('../../x').out, /not a command/)
})

test('work finds the coding account\'s own programs, under the limits of its service', { skip: linux }, () => {
  const t = control('work')
  const r = t.run('work', 'claude', 'auth', 'login')
  assert.deepEqual([r.status, r.out], [0, "the account's own claude: auth login\n"])
  const given = r.calls[0].split(' ')
  for (const l of ['--uid=tabs-work', '--property=NoNewPrivileges=yes', '--property=ProtectSystem=strict', '--property=MemoryMax=60%', '--property=InaccessiblePaths=/var/lib/tabs']) assert.ok(given.includes(l), l)
  for (const d of ['/tmp', '/var/tmp', '/dev/shm']) assert.ok(given.some((g) => g.startsWith(`--property=TemporaryFileSystem=${d}:`)), d)
  assert.equal(t.run('work', 'sh', '-c', 'x=kept; echo "$x"; exit 7').out, 'kept\n')
  assert.equal(t.run('work', 'sh', '-c', 'exit 7').status, 7)
  assert.equal(t.run('work', 'no-such-program').status, 127)
  writeFileSync(join(t.dir, 'units/tabs-worker.service'), '[Service]\nUser=tabs-work\n')
  const none = t.run('work', 'claude')
  assert.deepEqual([none.status, none.calls], [1, []], 'never without limits')
})

test('a check of the coding account\'s programs gets no terminal and a minute; "as" never starts one of them', { skip: linux }, () => {
  const t = control('check-work')
  const [call] = t.run('check-work', 'claude', '--version').calls
  assert.match(call, /--property=RuntimeMaxSec=60 .*--property=MemoryMax=/)
  assert.doesNotMatch(call, / --(pty|pipe) /)
  // It has its own "ls" in ~/.local/bin.
  const as = t.run('as', 'tabs-work', 'ls', '-d', '/')
  assert.deepEqual([as.status, as.out], [0, '/\n'])
})

/** Runs a script of this folder with every command that would look at or change this computer replaced. Returns what it printed, and the calls to `tabs-server` and the others. */
function pretend(name, script, stubs = {}) {
  const bin = folder(`${name}/pretend`), log = join(box, name, 'calls')
  rmSync(log, { force: true })
  for (const c of [...CHANGES, 'loginctl', 'mountpoint', 'mkdir', 'apt-config', 'sleep', ...Object.keys(stubs)]) stub(bin, c, `echo "${c} $*" >> ${log}\n${stubs[c] ?? 'exit 0'}`)
  const r = spawnSync('bash', ['-c', script, 'x', join(dir, 'setup.sh')], { encoding: 'utf8', input: '', env: { ...process.env, SUDO_USER: '', PATH: `${bin}:${process.env.PATH}` } })
  return { status: r.status, out: r.stdout + r.stderr, stdout: r.stdout, calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [] }
}
/** The names of the programs in these calls that `as tabs-work` starts. */
const asWork = (calls) => [...new Set(calls.map((c) => /^tabs-server as tabs-work (\S+)/.exec(c)?.[1]).filter(Boolean))]

test('doctor and setup start what the coding account can replace only under its limits', { skip: linux }, () => {
  const d = pretend('doctor', `bash ${join(dir, 'doctor.sh')}`)
  for (const c of ['node --version', 'pnpm --version', 'claude --version', 'codex --version', 'claude auth status', 'codex login status']) assert.ok(d.calls.includes(`tabs-server check-work ${c}`), c)
  assert.deepEqual(asWork(d.calls).sort(), ['loginctl', 'ls', 'python3'], 'Ubuntu\'s own')
  const s = pretend('tools', 'source "$1"; TMP=/nowhere; step_tools')
  assert.equal(s.status, 0, s.out)
  assert.deepEqual(s.calls.map((c) => c.split(' ').slice(0, 3).join(' ')), ['tabs-server work bash', ...['node', 'pnpm', 'claude', 'codex'].map((c) => `tabs-server check-work ${c}`)])
  assert.match(code(read('setup.sh')), /tabs-server work "\$release\/node\/bin\/node" "\$join" join/)
})

test('doctor names a timer that a later release brought and nobody turned on', { skip: linux }, () => {
  const d = folder('later'), units = folder('later/units')
  for (const [f, install] of [['tabs-later.timer', '[Install]\n'], ['tabs-firewall-undo.timer', '']]) writeFileSync(join(units, f), `[Timer]\nOnActiveSec=1h\n${install}`)
  writeFileSync(join(d, 'doctor.sh'), read('doctor.sh').replaceAll('/etc/systemd/system', units))
  const r = pretend('later', `bash ${join(d, 'doctor.sh')}`, { systemctl: 'case $* in *later*) exit 3 ;; esac' })
  assert.match(r.out, /^FAIL  tabs-later\.timer runs$/m)
  assert.match(r.out, /^ok    tabs-health\.timer runs$/m)
  assert.doesNotMatch(r.out, /tabs-firewall-undo\.timer runs/)
})

// ---- a second run of setup ----

/** setup.sh with its folders in the test's own, where it really writes: as the person who runs the test, who cannot give a file to root. */
const second = (d) => `source "$1"; ETC=${d}/etc UNITS=${d}/units OPT=${d}/opt LIB=${d}/lib TMP=$(mktemp -d ${d}/tmp.XXXX); command -p mkdir -p $ETC $UNITS $OPT $LIB
have_data() { echo 1; }; has_command() { true; }
folder() { mkdir -p "$3"; }; install() { command -p install -D -m "$3" "\${@: -2}"; }; mv() { command -p mv "$@"; }; mkdir() { command -p mkdir "$@"; }
`

test('a setting that a second run changes takes effect: the server restarts, and only then', { skip: linux }, () => {
  const d = folder('restart-second')
  const start = (since) => pretend('restart-second', `${second(d)}step_start`, { systemctl: `case $* in *ActiveEnterTimestamp*) echo @${since} ;; esac` }).calls.filter((c) => /systemctl restart/.test(c))
  const now = Math.round(Date.now() / 1000)
  mkdirSync(join(d, 'units'), { recursive: true })
  const unitFile = join(d, 'units/tabs-server.service')
  writeFileSync(unitFile, ''); utimesSync(unitFile, now - 9000, now - 9000)
  assert.deepEqual(start(now - 5000), ['systemctl restart tabs-server.service'], 'started before server.env was written')
  assert.match(readFileSync(join(d, 'etc/server.env'), 'utf8'), /^BOATHOUSE_EXEC=strict$/m)
  assert.deepEqual(start(now + 1000), [], 'started after it')
  utimesSync(unitFile, now + 2000, now + 2000)
  assert.deepEqual(start(now + 1000), ['systemctl restart tabs-server.service'], 'its service changed')
})

test('a second run without a release goes on with the one that is installed', { skip: linux }, () => {
  const d = folder('second-release')
  const go = (more = '') => pretend('second-release', `${second(d)}${more}step_release; echo went on`)
  const none = go()
  assert.equal(none.status, 1)
  assert.match(none.out, /give the release and its key/)
  mkdirSync(join(d, 'opt/releases/1.2.3'), { recursive: true })
  symlinkSync(join(d, 'opt/releases/1.2.3'), join(d, 'opt/current'))
  const r = go()
  assert.equal(r.status, 0, r.out)
  assert.match(r.out, /1\.2\.3 is installed\.\nwent on/)
  assert.match(go('RELEASE=/x; ').out, /give the release and its key/, 'half of the two is a mistake, not a second run')
})

test('--files puts every file in place, and turns on what is new and nothing that was turned off', { skip: linux }, () => {
  const d = folder('files'), from = folder('files/from')
  cpSync(dir, from, { recursive: true })
  for (const f of ['units', 'etc']) mkdirSync(join(d, f), { recursive: true })
  writeFileSync(join(d, 'etc/setup.env'), '')
  for (const u of units) writeFileSync(join(d, 'units', u), read(`units/${u}`))
  // One is new, one is new and does not start by itself, and one had no [Install] part before.
  writeFileSync(join(from, 'units/tabs-later.timer'), '[Timer]\nOnActiveSec=1h\n[Install]\nWantedBy=timers.target\n')
  writeFileSync(join(from, 'units/tabs-later.service'), '[Service]\nExecStart=/usr/bin/true\n')
  writeFileSync(join(d, 'units/tabs-nightly.timer'), '[Timer]\nOnCalendar=04:30\n')
  const r = pretend('files', `${second(d)}HERE=${from}; copy() { echo "copy $3"; case $3 in "$UNITS"/*) command cp "$4" "$3" ;; esac; }; main --files`, { id: 'echo 0', systemctl: 'case $* in *ActiveEnterTimestamp*) echo @0 ;; esac' })
  assert.equal(r.status, 0, r.out)
  assert.deepEqual(r.calls.filter((c) => /systemctl enable/.test(c)).sort(), ['systemctl enable --quiet --now tabs-later.timer', 'systemctl enable --quiet --now tabs-nightly.timer'])
  assert.ok(r.calls.indexOf('systemctl daemon-reload') < r.calls.indexOf('systemctl enable --quiet --now tabs-later.timer'))
  for (const f of ['/etc/apt/apt.conf.d/52tabs', '/etc/needrestart/conf.d/tabs.conf', '/etc/apparmor.d/tabs-bwrap', '/usr/local/sbin/tabs-server']) assert.ok(r.out.includes(`copy ${f}\n`), f)
  assert.ok(r.calls.includes('apparmor_parser -r /etc/apparmor.d/tabs-bwrap'))
  assert.match(r.out, /tabs-server\.service still runs with its old settings/)
})

test('only keys that are in force and without limits become keys of tabs-admin', { skip: linux || (!has('bash', '-c', 'command -v ssh-keygen') && 'no ssh-keygen here') }, () => {
  const d = folder('keys'), home = folder('keys/home/.ssh')
  const key = (n) => { execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', n, '-f', join(d, n)]); return readFileSync(join(d, `${n}.pub`), 'utf8').trim() }
  const [plain, cloud, stolen, old, robot, home2, ca] = ['laptop', 'cloud', 'stolen', 'old', 'backup-robot', 'from-home', 'authority'].map(key)
  writeFileSync(join(home, 'authorized_keys'), [
    '', `  ${plain}`,
    `no-port-forwarding,no-agent-forwarding,no-X11-forwarding,command="echo 'Please login as the user \\"ubuntu\\" rather than the user \\"root\\".';echo;sleep 10;exit 142" ${cloud}\r`,
    `# removed, laptop was stolen: ${stolen}`, `#${old}`, `# ${old}`,
    `restrict,from="10.1.1.1",command="/usr/bin/backup \\"a b\\"" ${robot}`, `from="198.51.100.1" ${home2}`, `cert-authority ${ca}`,
  ].join('\n'))
  const r = pretend('keys', 'source "$1"; login_keys 2>/dev/null', { getent: `echo "root:x:0:0:root:${d}/home:/bin/bash"` })
  assert.deepEqual(r.stdout.trim().split('\n'), [plain, cloud].sort())
  const told = pretend('keys', 'source "$1"; login_keys 2>&1 >/dev/null', { getent: `echo "root:x:0:0:root:${d}/home:/bin/bash"` }).stdout
  for (const n of ['backup-robot', 'from-home', 'authority']) assert.match(told, new RegExp(` ${n} \\(ED25519\\)`), n)
  assert.doesNotMatch(told, /stolen|old|laptop/)
})

test('once the server is tagged, setup does not print a policy with the wrong owner', { skip: linux }, () => {
  const d = folder('tagged')
  const status = (self, login) => ({ Self: { UserID: 5, ...self }, User: { 5: { LoginName: login } }, Peer: { a: { HostName: 'other-server', UserID: 5, TailscaleIPs: ['100.64.0.5'] } } })
  const go = (s) => { writeFileSync(join(d, 's.json'), JSON.stringify(s)); return pretend('tagged', `${second(d)}remember() { :; }; ts() { case $1 in ip) echo 100.64.0.1 ;; status) cat ${d}/s.json ;; esac; }; ANSWER=; ask() { ANSWER=\${2:-all}; echo "asked, offering: $2"; }; step_tailnet`) }
  const mine = go(status({}, 'owner@example.com'))
  assert.equal(mine.status, 0, mine.out)
  assert.match(mine.out, /"src": \["owner@example\.com"\]/)
  assert.match(mine.out, /offering: 100\.64\.0\.5/)
  const tagged = go(status({ Tags: ['tag:tabs'] }, 'tagged-devices'))
  assert.equal(tagged.status, 0, tagged.out)
  assert.doesNotMatch(tagged.out, /tagged-devices|Paste this|other-server/)
  assert.match(tagged.out, /policy is in place already/)
  const other = go(status({ Tags: ['tag:web'] }, 'tagged-devices')).out
  assert.match(other, /"src": \["you@example\.com"\]/)
  assert.doesNotMatch(other, /tagged-devices/)
})

// ---- a dry run ----

const CHANGES = ['apt-get', 'useradd', 'usermod', 'passwd', 'chown', 'install', 'mkfs.ext4', 'fallocate', 'mount', 'systemctl', 'timedatectl', 'apparmor_parser', 'tar', 'ln', 'nft', 'tailscale', 'curl', 'gpg', 'setpriv', 'systemd-run', 'tabs-server', 'mv', 'sshd']
const ONLY_LOOKS = /^(systemctl (is-enabled|is-active|show)|timedatectl show|passwd -S|tailscale (ip|status)) ?/

test('a dry run prints the changes and makes none', { skip: linux }, () => {
  const bin = folder('dry'), log = join(box, 'dry.log')
  for (const c of CHANGES) stub(bin, c, `echo "${c} $*" >> ${log}; exit 1`)
  const r = spawnSync('bash', [join(dir, 'setup.sh'), '--dry-run'], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, input: '' })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []
  assert.ok(calls.some((c) => c.startsWith('tailscale ip')), 'the stand-ins were used')
  assert.deepEqual(calls.filter((c) => !ONLY_LOOKS.test(c)), [])
  for (const want of [
    /\[13\/13\]/, /\+ useradd .* tabs-work/, /\+ mkfs\.ext4 .*nodiscard/, /\+ tailscale up .*--ssh=false/, /\+ systemctl restart tabs-firewall-undo\.timer/,
    /= \/etc\/ssh\/sshd_config\.d\/01-tabs\.conf/, /= \/etc\/systemd\/system\/tabs-server\.service .*, from units\/tabs-server\.service/, /\| BOATHOUSE_EXEC=strict/,
  ]) assert.match(r.stdout, want)
  for (const u of units) assert.ok(r.stdout.includes(`/etc/systemd/system/${u} `), `${u} is not installed`)
})

test('it does nothing without root, or with an option it does not know', { skip: linux || (process.getuid() === 0 && 'running as root') }, () => {
  const no = spawnSync('bash', [join(dir, 'setup.sh')], { encoding: 'utf8' })
  assert.equal(no.status, 1)
  assert.match(no.stderr, /with sudo/)
  assert.equal(spawnSync('bash', [join(dir, 'setup.sh'), '--dry-rnu'], { encoding: 'utf8' }).status, 1)
})

// ---- the release ----

test('only a release signed with the pinned key, with the archive it names, is accepted', { skip: linux || (!has('bash', '-c', 'command -v ssh-keygen') && 'no ssh-keygen here') }, () => {
  const d = folder('release'), key = join(box, 'key'), other = join(box, 'other'), archive = join(d, 'tabs-server-1.2.3-linux-x64.tar.gz')
  for (const k of [key, other]) execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'test', '-f', k])
  const make = (o = {}) => {
    writeFileSync(archive, 'an archive')
    writeFileSync(join(d, 'manifest.json'), JSON.stringify({ version: '1.2.3', archive: { sha256: createHash('sha256').update('an archive').digest('hex') }, ...o.manifest }))
    rmSync(join(d, 'manifest.json.sig'), { force: true })
    execFileSync('ssh-keygen', ['-q', '-Y', 'sign', '-f', o.key ?? key, '-n', o.namespace ?? 'tabs-release', join(d, 'manifest.json')], { stdio: 'ignore' })
  }
  const check = () => spawnSync('bash', ['-c', `source "$1"; TMP=$(mktemp -d "$2/check.XXXX"); check_release "$3" "$4"`, 'x', join(dir, 'setup.sh'), box, d, `${key}.pub`], { encoding: 'utf8' })
  const refused = (what, why) => { const r = check(); assert.equal(r.status, 1, what); assert.equal(r.stdout, '', what); assert.match(r.stderr, why, what) }
  make()
  const good = check()
  assert.deepEqual([good.status, good.stdout], [0, '1.2.3\n'], good.stderr)
  writeFileSync(archive, 'an archivf')
  refused('a changed archive', /not the one the signed manifest describes/)
  make()
  writeFileSync(join(d, 'manifest.json'), readFileSync(join(d, 'manifest.json'), 'utf8').replace('1.2.3', '1.2.4'))
  refused('a changed manifest', /not signed with that key/)
  make({ key: other })
  refused('another key', /not signed with that key/)
  make({ namespace: 'git' })
  refused('a signature made for something else', /not signed with that key/)
  make({ manifest: { version: '../../etc' } })
  refused('a version that is a path', /no usable version/)
  writeFileSync(join(d, 'tabs-server-9-linux-x64.tar.gz'), '')
  make()
  refused('two archives', /not exactly one/)
})

// ---- who may connect ----

const STATUS = { Self: { UserID: 1 }, Peer: { a: { HostName: 'Laptop', DNSName: 'laptop.example.ts.net.', UserID: 1, TailscaleIPs: ['100.64.0.7', 'fd7a:115c:a1e0::7'] }, b: { HostName: 'x }\nadd rule', UserID: 2, TailscaleIPs: ['100.64.0.9'] } } }
const devices = (...args) => spawnSync('python3', ['-I', join(dir, 'devices.py'), ...args], { encoding: 'utf8', input: JSON.stringify(STATUS) })

test('the device list takes names and addresses of the tailnet, and nothing else', { skip: linux }, () => {
  assert.equal(devices('--mine').stdout, 'laptop 100.64.0.7\n')
  const one = devices('laptop', '100.70.1.1').stdout
  assert.match(one, /^add element inet tabs_guard devices4 \{ 100\.64\.0\.7, 100\.70\.1\.1 \}$/m)
  assert.match(one, /^add element inet tabs_guard devices6 \{ fd7a:115c:a1e0::7 \}$/m)
  assert.match(devices('all').stdout, /devices4 \{ 100\.64\.0\.0\/10 \}/)
  for (const bad of ['10.0.0.1', '0.0.0.0/0', 'nobody', '100.64.0.7 }; flush ruleset']) assert.notEqual(devices(bad).status, 0, bad)
  // A device chooses its own name: it must stay inside its comment.
  assert.equal(devices('100.64.0.9').stdout, '# x add rule 100.64.0.9\nadd element inet tabs_guard devices4 { 100.64.0.9 }\n')
})

// ---- the firewall, with real connections ----

const net = linux || (!has('nft', '--version') && 'no nft here') || (!has('unshare', '-Urn', 'true') && 'this terminal may not make a network of its own (AppArmor); run it in the virtual machine')

/** Two computers joined by a tailnet and by the internet. `rules` load on the first. Returns which connections open.
 *  Every program here runs as account 0, so `server` and `work` say which account 0 is, and `listener` whose the listening programs are when not its own. */
function connections(rules, { server, work, from, listener }) {
  const d = folder(`net-${Math.random().toString(36).slice(2)}`)
  for (const f of ['guard', 'accounts']) writeFileSync(join(d, `${f}.nft`), read(`${f}.nft`).replace(/(chain own_replies [^]*?)"tabs-work"/, `$1${listener ?? work}`).replaceAll('"tabs-work"', String(work)).replaceAll('"tabs"', String(server)))
  writeFileSync(join(d, 'devices.nft'), devices('laptop').stdout)
  writeFileSync(join(d, 'c.py'), `
import json, socket, sys, threading, time
def listen(host, port):
    f = socket.AF_INET6 if ":" in host else socket.AF_INET
    s = socket.socket(f); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    if f == socket.AF_INET6: s.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
    s.bind((host, port)); s.listen(20)
    def run():
        while True:
            c, _ = s.accept()
            c.sendall(b"hi" * 50000); c.close()
    threading.Thread(target=run, daemon=True).start()
def reach(to, port, src=None):
    s = socket.socket(socket.AF_INET6 if ":" in to else socket.AF_INET); s.settimeout(1.5)
    try:
        if src: s.bind((src, 0))
        s.connect((to, port))
        n = 0
        while True:
            b = s.recv(65536)
            if not b: break
            n += len(b)
        return "open" if n == 100000 else "cut"
    except TimeoutError: return "nothing"
    except OSError: return "refused"
    finally: s.close()
if sys.argv[1] == "listen":
    for p in sys.argv[2:]: listen("0.0.0.0", int(p)); listen("::", int(p))
    print("up", flush=True); time.sleep(60)
else:
    print(json.dumps({" ".join(map(str, t)): reach(*t) for t in json.loads(sys.argv[2])}))
`)
  const script = `
set -eu
cd ${d}
trap 'kill $(jobs -p)' EXIT
ip link set lo up
unshare -n sleep 60 & far=$!
for i in $(seq 50); do [ "$(readlink /proc/$far/ns/net)" != "$(readlink /proc/$$/ns/net)" ] && break; sleep 0.05; done
there() { nsenter -t $far -n "$@"; }
ip link add tailscale0 type veth peer name ts0 netns $far
ip link add eth0 type veth peer name wan0 netns $far
ip addr add 100.64.0.1/10 dev tailscale0; ip -6 addr add fd7a:115c:a1e0::1/48 dev tailscale0 nodad; ip link set tailscale0 up
ip addr add 203.0.113.1/24 dev eth0; ip -6 addr add 2001:db8::1/64 dev eth0 nodad; ip link set eth0 up; ip route add default via 203.0.113.9
there ip link set lo up
for a in 7 9; do there ip addr add 100.64.0.$a/10 dev ts0; there ip -6 addr add fd7a:115c:a1e0::$a/48 dev ts0 nodad; done; there ip link set ts0 up
there ip addr add 203.0.113.9/24 dev wan0; there ip -6 addr add 2001:db8::9/64 dev wan0 nodad; there ip addr add 10.9.9.9/32 dev wan0; there ip addr add 169.254.169.254/32 dev wan0; there ip link set wan0 up
python3 c.py listen 22 80 3000 4000 > up1 &
nsenter -t $far -n python3 c.py listen 443 4000 > up2 & # not there(): that would leave it running
for i in $(seq 100); do [ -s up1 ] && [ -s up2 ] && break; sleep 0.05; done
${rules.map((r) => `nft -I . -f ${r}.nft; nft -I . -f ${r}.nft`).join('\n')}
${from === 'far' ? 'there ' : ''}python3 c.py try "$TRY"
`
  return (tries) => {
    const r = spawnSync('unshare', ['-Urn', 'bash', '-c', script], { encoding: 'utf8', timeout: 60_000, env: { ...process.env, TRY: JSON.stringify(tries) } })
    assert.equal(r.status, 0, r.stderr)
    return JSON.parse(r.stdout)
  }
}
const NOBODY = 4242 // in these runs everything runs as 0, so this is "the other account"

test('from outside, only a named device gets in, only over the tailnet, only on SSH and Tabs', { skip: net }, () => {
  const got = connections(['guard'], { server: NOBODY, work: NOBODY, from: 'far' })([
    ['100.64.0.1', 22, '100.64.0.7'], ['100.64.0.1', 4000, '100.64.0.7'], ['fd7a:115c:a1e0::1', 4000, 'fd7a:115c:a1e0::7'],
    ['100.64.0.1', 80, '100.64.0.7'], ['100.64.0.1', 4000, '100.64.0.9'], ['100.64.0.1', 22, '100.64.0.9'], ['fd7a:115c:a1e0::1', 22, 'fd7a:115c:a1e0::9'],
    ['203.0.113.1', 22, '203.0.113.9'], ['203.0.113.1', 4000, '203.0.113.9'], ['2001:db8::1', 22, '2001:db8::9'],
    ['203.0.113.1', 4000, '100.64.0.7'], // a tailnet address made up on the internet side
  ])
  assert.deepEqual(got, {
    '100.64.0.1 22 100.64.0.7': 'open', '100.64.0.1 4000 100.64.0.7': 'open', 'fd7a:115c:a1e0::1 4000 fd7a:115c:a1e0::7': 'open',
    '100.64.0.1 80 100.64.0.7': 'nothing', '100.64.0.1 4000 100.64.0.9': 'nothing', '100.64.0.1 22 100.64.0.9': 'nothing', 'fd7a:115c:a1e0::1 22 fd7a:115c:a1e0::9': 'nothing',
    '203.0.113.1 22 203.0.113.9': 'nothing', '203.0.113.1 4000 203.0.113.9': 'nothing', '2001:db8::1 22 2001:db8::9': 'nothing', '203.0.113.1 4000 100.64.0.7': got['203.0.113.1 4000 100.64.0.7'],
  })
  assert.notEqual(got['203.0.113.1 4000 100.64.0.7'], 'open')
})

test('from inside, the guard stops nothing', { skip: net }, () => {
  const got = connections(['guard'], { server: NOBODY, work: NOBODY })([['203.0.113.9', 443], ['2001:db8::9', 443], ['127.0.0.1', 80]])
  assert.deepEqual(Object.values(got), ['open', 'open', 'open'])
})

const CLOSED = [['10.9.9.9', 443], ['169.254.169.254', 443], ['100.64.0.7', 443], ['fd7a:115c:a1e0::7', 443], ['127.0.0.1', 22], ['203.0.113.1', 22]]

test('the server account reaches the internet, and no private, tailnet or metadata address', { skip: net }, () => {
  const run = connections(['guard', 'accounts'], { server: 0, work: NOBODY })
  assert.deepEqual(Object.values(run([['203.0.113.9', 443], ['2001:db8::9', 443], ['127.0.0.1', 4000], ['127.0.0.1', 80]])), ['open', 'open', 'open', 'open'])
  assert.deepEqual([...new Set(Object.values(run(CLOSED)))], ['refused'])
})

test('the server account answers the tailnet on port 4000', { skip: net }, () => {
  const run = connections(['guard', 'accounts'], { server: 0, work: NOBODY, from: 'far' })
  assert.deepEqual(Object.values(run([['100.64.0.1', 4000, '100.64.0.7']])), ['open'])
})

test('another account on port 4000 gets no connection, from here or from the tailnet', { skip: net }, () => {
  const near = connections(['guard', 'accounts'], { server: NOBODY, work: 0 })
  assert.deepEqual(Object.values(near([['127.0.0.1', 4000], ['::1', 4000]])), ['nothing', 'nothing'])
  const far = connections(['guard', 'accounts'], { server: NOBODY, work: 0, from: 'far' })
  assert.deepEqual(Object.values(far([['100.64.0.1', 4000, '100.64.0.7'], ['fd7a:115c:a1e0::1', 4000, 'fd7a:115c:a1e0::7']])), ['nothing', 'nothing'])
})

test('the coding account reaches its own programs and the internet, and nothing private', { skip: net }, () => {
  const run = connections(['guard', 'accounts'], { server: NOBODY, work: 0 })
  // Port 5 has no listener: a program that asks gets an answer, not a wait.
  assert.deepEqual(Object.values(run([['203.0.113.9', 443], ['127.0.0.1', 3000], ['::1', 3000], ['127.0.0.1', 5]])), ['open', 'open', 'open', 'refused'])
  assert.deepEqual([...new Set(Object.values(run(CLOSED)))], ['refused'])
})

test('the coding account reaches the Tabs server here, and no other port of another account', { skip: net }, () => {
  const run = connections(['guard', 'accounts'], { server: 0, work: 0, listener: NOBODY })
  assert.deepEqual(Object.values(run([['127.0.0.1', 4000], ['::1', 4000], ['127.0.0.1', 3000], ['::1', 3000], ['127.0.0.1', 80]])), ['open', 'open', 'nothing', 'nothing', 'nothing'])
})

// ---- the health check ----

const KEY = 'a'.repeat(64)
/** A server that answers like Tabs, a systemd that says what the test wants, and an outside check that writes down its calls. */
async function rig(t) {
  const d = mkdtempSync(join(box, 'health-'))
  const s = { ready: { status: 200, body: { state: 'running' } }, key: KEY, systemd: { ActiveState: 'active', guard: 'active', ActiveEnterTimestampMonotonic: -9e9 }, pings: [] }
  mkdirSync(join(d, 'run')); mkdirSync(join(d, 'state')); mkdirSync(join(d, 'data'))
  writeFileSync(join(d, 'data/cli.json'), JSON.stringify({ token: KEY }))
  const listen = (h, port = 0) => new Promise((r) => { const x = createServer(h).listen(port, '127.0.0.1', () => r(x)) })
  const answer = (q, a) => {
    const u = new URL(q.url, 'http://x')
    const send = (status, body) => a.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    if (u.pathname === '/health') return send(200, { ok: true, proof: createHmac('sha256', s.key).update(`tabs-health:${q.socket.localPort}:${u.searchParams.get('proof')}`).digest('hex') })
    if (u.pathname === '/ready' && s.ready) return send(s.ready.status, s.ready.body)
    send(404, {})
  }
  let server = await listen(answer)
  const port = server.address().port
  const outside = await listen((q, a) => { s.pings.push(q.url); a.end() })
  t.after(() => { server.close(); server.closeAllConnections(); outside.close() })
  const env = () => ({ PATH: process.env.PATH, PORT: String(port), BOATHOUSE_DATA_ROOT: join(d, 'data'), TABS_RUN: join(d, 'run'), RUNTIME_DIRECTORY: join(d, 'state'), TABS_SYSTEMCTL: join(d, 'systemctl'), HEALTH_PING_URL: `http://127.0.0.1:${outside.address().port}/check` })
  const check = () => new Promise((r) => {
    stub(d, 'systemctl', `case "$*" in is-active*) echo ${s.systemd.guard} ;; *ActiveState*) echo ${s.systemd.ActiveState} ;; *ActiveEnterTimestampMonotonic*) echo ${s.systemd.ActiveEnterTimestampMonotonic} ;; esac`)
    execFile('bash', [join(dir, 'health.sh')], { env: env() }, (e, out) => r({ code: e?.code ?? 0, line: out.trim() }))
  })
  return {
    ...s, s, check, dir: d,
    codes: async (n) => { const c = []; for (let i = 0; i < n; i++) c.push((await check()).code); return c },
    stop: () => new Promise((r) => { server.close(r); server.closeAllConnections() }),
    start: async () => { server = await listen(answer, port) },
    old: (f, minutes) => { const at = Date.now() / 1000 - minutes * 60; utimesSync(join(d, f), at, at) },
  }
}

test('health: a ready server is well, and the outside check hears it', { skip: linux }, async (t) => {
  const r = await rig(t)
  assert.deepEqual(await r.check(), { code: 0, line: 'ok running' })
  assert.deepEqual(r.s.pings, ['/check'])
  r.s.ready = null // a release from before /ready
  assert.match((await r.check()).line, /^ok it answers/)
})

test('health: a dead process is restarted once, after five checks', { skip: linux }, async (t) => {
  const r = await rig(t)
  await r.stop()
  assert.deepEqual(await r.codes(5), [0, 0, 0, 0, 10])
  assert.deepEqual(r.s.pings, ['/check/fail', '/check/fail', '/check/fail'], 'told from the third on')
  assert.deepEqual(await r.codes(8), Array(8).fill(0), 'not again within 30 minutes')
  r.old('state/asked', 31)
  assert.equal((await r.check()).code, 10, 'after 30 minutes it may try again')
  await r.start()
  assert.deepEqual(await r.check(), { code: 0, line: 'ok running' })
  await r.stop()
  r.old('state/asked', 31)
  assert.deepEqual(await r.codes(4), [0, 0, 0, 0], 'a good check starts the count again')
})

test('health: a server that just started gets ten minutes', { skip: linux }, async (t) => {
  const r = await rig(t)
  await r.stop()
  r.s.systemd.ActiveEnterTimestampMonotonic = Math.round(Number(readFileSync('/proc/uptime', 'utf8').split(' ')[0]) * 1e6) - 60e6
  assert.deepEqual(await r.codes(7), Array(7).fill(0))
  assert.match((await r.check()).line, /^wait it is starting/)
})

test('health: a full disk is reported and never restarted, also when it stops the scheduler', { skip: linux }, async (t) => {
  const r = await rig(t)
  r.s.ready = { status: 503, body: { state: 'running', reasons: [{ id: 'database', text: 'the database takes no write: the disk is full' }, { id: 'scheduler', text: 'the scheduler has not run' }] } }
  assert.deepEqual(await r.codes(7), Array(7).fill(0))
  assert.match((await r.check()).line, /^fault the database takes no write/)
  assert.ok(r.s.pings.every((p) => p === '/check/fail') && r.s.pings.length === 6)
})

test('health: a stopped scheduler alone is restarted', { skip: linux }, async (t) => {
  const r = await rig(t)
  r.s.ready = { status: 503, body: { state: 'running', reasons: ['scheduler: no tick for 5 minutes'] } }
  assert.deepEqual(await r.codes(6), [0, 0, 0, 0, 11, 0])
})

test('health: on hold, in maintenance and stopping are left alone; a forgotten marker is a fault', { skip: linux }, async (t) => {
  const r = await rig(t)
  r.s.ready = { status: 503, body: { state: 'hold' } }
  assert.deepEqual(await r.codes(6), Array(6).fill(0))
  await r.stop()
  writeFileSync(join(r.dir, 'run/maintenance'), '')
  assert.deepEqual(await r.check(), { code: 0, line: 'ok maintenance is on' })
  r.old('run/maintenance', 20)
  assert.deepEqual(await r.codes(6), Array(6).fill(0))
  assert.match((await r.check()).line, /^fault the marker "maintenance" has been there for 20 minutes/)
  rmSync(join(r.dir, 'run/maintenance'))
  r.s.systemd.ActiveState = 'deactivating'
  assert.match((await r.check()).line, /^ok it is stopping/)
  r.s.systemd.ActiveState = 'inactive'
  assert.deepEqual(await r.codes(6), Array(6).fill(0), 'a server someone turned off stays off')
})

test('health: something else on the port is named, and a restart is not tried', { skip: linux }, async (t) => {
  const r = await rig(t)
  r.s.key = 'b'.repeat(64)
  assert.deepEqual(await r.codes(6), Array(6).fill(0))
  assert.match((await r.check()).line, /^fault what answers on port \d+ is not the server that owns the data folder/)
  r.s.key = KEY
  r.s.systemd.guard = 'inactive'
  assert.match((await r.check()).line, /^fault the firewall is not loaded/)
})

test('health: the restart itself runs once in 30 minutes, only when asked, and not during an update', { skip: linux }, () => {
  const d = folder('restart'), log = join(d, 'log'), run = folder('restart/run')
  stub(d, 'id', 'echo 0')
  stub(d, 'sleep', 'true')
  // The process id changes once it was told to end.
  stub(d, 'systemctl', `echo "$*" >> ${log}; case "$*" in *MainPID*) grep -q -- --signal ${log} && echo 2 || echo 1 ;; esac`)
  const go = (status) => { rmSync(log, { force: true }); const r = spawnSync('bash', [join(dir, 'health.sh'), '--restart'], { encoding: 'utf8', env: { PATH: `${d}:${process.env.PATH}`, TABS_RUN: run, TABS_SYSTEMCTL: join(d, 'systemctl'), MONITOR_EXIT_STATUS: status } }); assert.equal(r.status, 0, r.stderr); return existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => /^(kill|restart)/.test(l)) : [] }
  assert.deepEqual(go('1'), [], 'the check failed for another reason')
  writeFileSync(join(run, 'hold'), '')
  assert.deepEqual(go('10'), [])
  rmSync(join(run, 'hold'))
  assert.deepEqual(go('10'), ['kill --kill-whom=main --signal=TERM tabs-server.service'])
  assert.deepEqual(go('10'), [], 'too soon')
  const at = Date.now() / 1000 - 31 * 60
  utimesSync(join(run, 'last-restart'), at, at)
  assert.deepEqual(go('11'), ['restart --no-block tabs-server.service'])
})

test('health: the account that holds the port is named', { skip: linux }, () => {
  // Nothing here can listen as another account, so the list of listeners is made up.
  const probe = /<<'PY'\n([\s\S]*?)\nPY\n/.exec(read('health.sh'))[1]
  const table = join(box, 'tcp')
  writeFileSync(table, `  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid\n   0: 0100007F:0FA0 00000000:0000 0A 00000000:00000000 00:00000000 00000000 ${userInfo().uid + 1} 0 1\n`)
  const r = spawnSync('python3', ['-I', '-c', probe.replace('/proc/net/tcp"', `${table}"`)], { encoding: 'utf8', env: { PATH: process.env.PATH, PORT: '4000', BOATHOUSE_DATA_ROOT: box } })
  assert.match(r.stdout, /^fault port 4000 is held by the account \S+/, r.stderr)
})
