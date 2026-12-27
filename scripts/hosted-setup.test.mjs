// The setup of a hosted server (packaging/hosted), as far as it can be tested without root and without changing this computer.
// The firewall runs for real, in a network of its own (unshare). The accounts, the disk and the services need a virtual machine.
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash, createHmac } from 'node:crypto'
import { chmodSync, cpSync, existsSync, lutimesSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { runInNewContext } from 'node:vm'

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
  const drain = Number(/TABS_DRAIN_MS=(\d+)/.exec(read('setup.sh'))[1])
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

/** The text between <<'NAME' and NAME in setup.sh. */
const heredoc = (name) => new RegExp(`<<'${name}'\\n([^]*?)\\n${name}$`, 'm').exec(read('setup.sh'))[1]
/** A value that setup.sh sets at its top. */
const pinned = (name) => new RegExp(`^${name}=(\\S+)$`, 'm').exec(read('setup.sh'))[1]

test('the two accounts may ask the system for nothing, and nobody else is limited', () => {
  let rule
  const polkit = { Result: { NO: 'no', YES: 'yes', AUTH_ADMIN: 'auth_admin' }, addRule: (f) => { rule = f } }
  runInNewContext(heredoc('RULES'), { polkit })
  assert.deepEqual(['tabs', 'tabs-work', 'tabs-admin', 'root'].map((user) => rule({ id: 'org.freedesktop.login1.set-self-linger' }, { user })), ['no', 'no', undefined, undefined])
})

test('a hint to run setup again names the copy of the running release, which every release must bring', () => {
  for (const f of scripts) {
    assert.doesNotMatch(code(read(f)), /setup\.sh again/i, f)
    for (const [, path] of code(read(f)).matchAll(/sudo (\/\S*setup\.sh)/g)) assert.equal(path, '/opt/tabs/current/hosted/setup.sh', f)
  }
  assert.match(read('setup.sh').split('\nset -E')[0], /sudo \/opt\/tabs\/current\/hosted\/setup\.sh/, 'also in --help')
  assert.match(read('setup.sh'), /^SETUP=\$OPT\/current\/hosted\/setup\.sh$/m)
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
  for (const f of ['units', 'etc/firewall', 'current/node/bin', 'current/host', 'tabs', 'work/.local/bin']) mkdirSync(join(d, f), { recursive: true })
  const here = (text) => text.replaceAll('/opt/tabs/current', `${d}/current`).replaceAll('/etc/tabs', `${d}/etc`).replaceAll('/etc/systemd/system', `${d}/units`).replaceAll('/home/tabs-work', home).replaceAll('/usr/local/lib/tabs', dir)
  writeFileSync(join(d, 'units/tabs-worker.service'), here(read('units/tabs-worker.service')))
  writeFileSync(join(d, 'etc/server.env'), read('setup.sh').match(/^PORT=4000$[^]*?(?=^ENV$)/m)[0].replaceAll('$OPT', '/opt/tabs'))
  writeFileSync(join(d, 'tabs-server'), here(read('tabs-server')), { mode: 0o755 })
  stub(bin, 'id', 'echo 0')
  stub(bin, 'getent', `echo "$2:x:990:990::${d}/$([ "$2" = tabs ] && echo tabs || echo work):/usr/sbin/nologin"`)
  for (const f of ['guard.nft', 'accounts.nft']) writeFileSync(join(d, 'etc/firewall', f), read(f))
  stub(bin, 'systemctl', `echo "systemctl $*" >> ${log}`)
  // Without the owner, which only root can give away.
  stub(bin, 'install', 'exec /usr/bin/install -m 0644 "${@: -2}"')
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
  const env = { PATH: `${bin}:${process.env.PATH}`, SECRET_OF_ROOT: '1' }
  const start = (command, ...args) => {
    rmSync(log, { force: true })
    const r = spawnSync(command, args, { encoding: 'utf8', input: '', env })
    return { status: r.status, out: r.stdout + r.stderr, calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [] }
  }
  return { dir: d, bin, log, env, home, start, run: (...args) => start('bash', join(d, 'tabs-server'), ...args) }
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

test('work ends its command when it is stopped itself', { skip: linux }, async () => {
  const t = control('interrupted')
  stub(t.bin, 'systemd-run', `echo "systemd-run $*" >> ${t.log}; exec sleep 60`)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    rmSync(t.log, { force: true })
    // A group of its own, so the signal reaches all of it, as from a terminal.
    const p = spawn('bash', [join(t.dir, 'tabs-server'), 'work', 'claude'], { env: t.env, stdio: 'ignore', detached: true })
    const ended = new Promise((r) => p.on('close', r))
    for (let i = 0; i < 500 && !existsSync(t.log); i++) await new Promise((r) => setTimeout(r, 20))
    process.kill(-p.pid, signal)
    await ended
    const calls = readFileSync(t.log, 'utf8').trim().split('\n')
    assert.match(calls[0], new RegExp(`--unit=tabs-work-run-${p.pid} `), signal)
    assert.equal(calls[1], `systemctl stop tabs-work-run-${p.pid}.service`, signal)
  }
})

test('nothing starts when someone other than root can change what root runs, or others can open the data', { skip: linux }, () => {
  const d = folder('precheck'), me = userInfo()
  const files = ['etc/server.env', 'lib/health.sh', 'sbin/tabs-server', 'units/tabs-server.service', 'opt/releases/1/server/server.mjs']
  for (const f of files) { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), '') }
  mkdirSync(join(d, 'data'))
  symlinkSync(join(d, 'opt/releases/1'), join(d, 'opt/current'))
  let text = read('tabs-server')
  for (const [from, to] of [['/etc/tabs', 'etc'], ['/usr/local/lib/tabs', 'lib'], ['/usr/local/sbin/tabs-server', 'sbin/tabs-server'], ['/etc/systemd/system', 'units'], ['/opt/tabs', 'opt'], ['/var/lib/tabs', 'data']]) text = text.replaceAll(from, `${d}/${to}`)
  const bin = folder('precheck/bin'), script = join(bin, 'tabs-server')
  stub(bin, 'id', 'echo 0')
  const check = (owner = me.uid) => {
    // Only root can make a file of root's, so here the person who runs the test plays root.
    writeFileSync(script, text.replaceAll('-user root', `-user ${owner}`).replace("'tabs 700'", `'${me.username} 700'`))
    const r = spawnSync('bash', [script, 'precheck'], { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}` } })
    return { status: r.status, out: r.stdout + r.stderr }
  }
  execFileSync('chmod', ['-R', 'u=rwX,go=rX', d]); chmodSync(join(d, 'data'), 0o700)
  assert.deepEqual(check(), { status: 0, out: '' })
  for (const f of [...files, 'opt', 'opt/releases', 'opt/releases/1/server', 'etc', 'lib']) for (const mode of ['g+w', 'o+w']) {
    execFileSync('chmod', [mode, join(d, f)])
    const r = check()
    assert.equal(r.status, 1, `${f} ${mode}`)
    assert.ok(r.out.includes(`someone other than root can change ${join(d, f)}; not starting`), r.out)
    execFileSync('chmod', [mode.replace('+', '-'), join(d, f)])
  }
  assert.match(check(me.uid + 1).out, /someone other than root can change/, 'also when they own it')
  for (const mode of [0o750, 0o701]) { chmodSync(join(d, 'data'), mode); assert.match(check().out, /must belong to tabs with mode 700/) }
  chmodSync(join(d, 'data'), 0o700)
  assert.equal(check().status, 0)
})

test('a new device list is loaded at once, unless the firewall refuses it', { skip: linux }, () => {
  const t = control('devices'), list = join(t.dir, 'etc/firewall/devices.nft'), now = () => readFileSync(list, 'utf8')
  writeFileSync(list, '')
  writeFileSync(join(t.dir, 'status.json'), JSON.stringify(STATUS))
  stub(t.bin, 'tailscale', `cat ${t.dir}/status.json`)
  stub(t.bin, 'nft', 'exit 0')
  assert.deepEqual(t.run('devices'), { status: 0, out: 'Nobody is on the list.\n', calls: [] })
  const set = t.run('devices', 'laptop')
  assert.deepEqual([set.status, set.out], [0, '# laptop 100.64.0.7 fd7a:115c:a1e0::7\n'])
  assert.deepEqual(set.calls, ['systemctl is-active --quiet tabs-firewall@guard.service', 'systemctl reload tabs-firewall@guard.service'])
  assert.equal(now(), devices('laptop').stdout)
  stub(t.bin, 'nft', 'exit 1')
  const refused = t.run('devices', 'all')
  assert.deepEqual([refused.status, refused.calls], [1, []])
  assert.match(refused.out, /the firewall refused that list; nothing was changed/)
  assert.equal(now(), devices('laptop').stdout)
  stub(t.bin, 'nft', 'exit 0')
  stub(t.bin, 'systemctl', `echo "systemctl $*" >> ${t.log}; exit 3`)
  assert.deepEqual(t.run('devices', '100.64.0.9').calls, ['systemctl is-active --quiet tabs-firewall@guard.service'], 'before step 10 there is nothing to reload')
})

test('without an answer from Tailscale the device list still takes addresses, and says what it cannot do', { skip: linux }, () => {
  const t = control('no-tailscale'), list = join(t.dir, 'etc/firewall/devices.nft')
  writeFileSync(list, '')
  stub(t.bin, 'tailscale', 'echo "failed to connect to local tailscaled; is it running?" >&2; exit 1')
  stub(t.bin, 'nft', 'exit 0')
  const name = t.run('devices', 'laptop')
  assert.equal(name.status, 1)
  assert.match(name.out, /^Tailscale did not answer, so "laptop" cannot be looked up\. "sudo tailscale status" says why/)
  assert.equal(readFileSync(list, 'utf8'), '')
  const address = t.run('devices', '100.64.0.7')
  assert.deepEqual([address.status, address.out], [0, '# 100.64.0.7 (only this address: Tailscale did not answer)\n'])
  assert.match(readFileSync(list, 'utf8'), /devices4 \{ 100\.64\.0\.7 \}/)
  assert.equal(t.run('devices', 'all').status, 0)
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
  assert.ok(d.out.includes('\n        run again: sudo /opt/tabs/current/hosted/setup.sh\n'), 'what to do says which copy to run')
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
const second = (d) => `source "$1"; ETC=${d}/etc UNITS=${d}/units OPT=${d}/opt LIB=${d}/lib LOCALTIME=${d}/localtime SETUP=${d}/opt/current/hosted/setup.sh TMP=$(mktemp -d ${d}/tmp.XXXX); command -p mkdir -p $ETC $UNITS $OPT $LIB
have_data() { echo 1; }; has_command() { true; }
folder() { mkdir -p "$3"; }; install() { if [ "$1" = -d ]; then mkdir -p "\${@: -1}"; else command -p install -D -m "$3" "\${@: -2}"; fi; }; mv() { command -p mv "$@"; }; mkdir() { command -p mkdir "$@"; }
`

test('a setting that a second run changes takes effect: the server restarts, and only then', { skip: linux }, () => {
  const d = folder('restart-second')
  const start = (since) => pretend('restart-second', `${second(d)}step_start`, { systemctl: `case $* in *ActiveEnterTimestamp*) echo @${since} ;; esac` }).calls.filter((c) => /systemctl restart/.test(c))
  const now = Math.round(Date.now() / 1000)
  mkdirSync(join(d, 'units'), { recursive: true })
  const unitFile = join(d, 'units/tabs-server.service')
  writeFileSync(unitFile, ''); utimesSync(unitFile, now - 9000, now - 9000)
  assert.deepEqual(start(now - 5000), ['systemctl restart tabs-server.service'], 'started before server.env was written')
  assert.match(readFileSync(join(d, 'etc/server.env'), 'utf8'), /^TABS_EXEC=strict$/m)
  assert.deepEqual(start(now + 1000), [], 'started after it')
  utimesSync(unitFile, now + 2000, now + 2000)
  assert.deepEqual(start(now + 1000), ['systemctl restart tabs-server.service'], 'its service changed')
  utimesSync(unitFile, now - 9000, now - 9000)
  // Like the real one: a link, with the date of the change, to a file that is old.
  const zone = join(d, 'localtime')
  symlinkSync(unitFile, zone); lutimesSync(zone, now, now)
  assert.deepEqual(start(now + 1000), [], 'the time zone is the one it started with')
  lutimesSync(zone, now + 2000, now + 2000)
  assert.deepEqual(start(now + 1000), ['systemctl restart tabs-server.service'], 'the time zone changed')
})

test('the coding service restarts when it changed, and only then', { skip: linux }, () => {
  const d = folder('worker-second'), now = Math.round(Date.now() / 1000), unitFile = join(d, 'units/tabs-worker.service')
  mkdirSync(join(d, 'units')); writeFileSync(unitFile, '')
  const pair = (changed) => {
    utimesSync(unitFile, now + changed, now + changed)
    const r = pretend('worker-second', `${second(d)}agree() { false; }; start_units() { :; }; step_pair`, { systemctl: `case $* in *ActiveEnterTimestamp*) echo @${now} ;; esac` })
    assert.equal(r.status, 0, r.out)
    return r.calls.filter((c) => /^systemctl (restart|enable)/.test(c))
  }
  assert.deepEqual(pair(60), ['systemctl restart tabs-worker.service', 'systemctl enable --quiet --now tabs-worker.service'])
  assert.deepEqual(pair(-60), ['systemctl enable --quiet --now tabs-worker.service'])
})

test('setup says why the coding account was not paired, not what the command shows before it asks', { skip: linux }, () => {
  const d = folder('unpaired')
  mkdirSync(join(d, 'opt/current/daemon'), { recursive: true }); writeFileSync(join(d, 'opt/current/daemon/cli.mjs'), '')
  const r = pretend('unpaired', `${second(d)}agree() { false; }; start_units() { :; }; step_pair`, { 'tabs-server': `case $1 in
  as) exit 1 ;;
  pair) printf '\\n  Server:   127.0.0.1:4000\\n'; echo 'Tailscale is not installed on this box.' >&2; exit 1 ;;
esac` })
  assert.equal(r.status, 0, r.out)
  assert.match(r.out, /^  Not done: the coding account is not paired: Tailscale is not installed on this box\.$/m)
})

test('a second run offers the devices and the time zone that are in force, not the ones from the first run', { skip: linux }, () => {
  const d = folder('second-offer')
  mkdirSync(join(d, 'etc/firewall'), { recursive: true })
  writeFileSync(join(d, 'etc/setup.env'), 'TIMEZONE=America/New_York\nDEVICES=100.64.0.7 100.64.0.8\n')
  writeFileSync(join(d, 's.json'), JSON.stringify(STATUS))
  // Enter at every question.
  const go = (step) => { const r = pretend('second-offer', `${second(d)}ts() { case $1 in ip) echo 100.64.0.1 ;; status) cat ${d}/s.json ;; esac; }; ask() { ANSWER=$2; echo "offered: $2"; }; ${step}`, { timedatectl: 'echo Europe/Berlin' }); assert.equal(r.status, 0, r.out); return r }
  for (const [listed, offered] of [[['100.64.0.9'], '100.64.0.9'], [['laptop', '100.70.1.1'], '100.64.0.7 100.70.1.1 fd7a:115c:a1e0::7'], [['all'], 'all']]) {
    const list = devices(...listed).stdout
    writeFileSync(join(d, 'etc/firewall/devices.nft'), list)
    const r = go('step_tailnet')
    assert.ok(r.out.includes(`offered: ${offered}\n`), r.out)
    assert.ok(r.calls.includes(`tabs-server devices ${offered}`))
    assert.ok(r.out.includes(`On the list now:\n    ${/^# (.*)/.exec(list)[1]}\n`), 'by name too')
    assert.equal(devices(...offered.split(' ')).stdout, list, 'the same list comes back')
  }
  writeFileSync(join(d, 'etc/firewall/devices.nft'), '')
  assert.match(go('step_tailnet').out, /Your devices on this tailnet:\n    laptop 100\.64\.0\.7\n[^]*offered: 100\.64\.0\.7\n/, 'nobody yet: the owner\'s own')
  const zone = go('step_time')
  assert.match(zone.out, /offered: Europe\/Berlin\n/)
  assert.deepEqual(zone.calls.filter((c) => /set-timezone/.test(c)), [])
})

test('a folder that is not the one of the running release asks before it replaces anything', { skip: linux }, () => {
  const d = folder('older'), from = folder('older/from'), theirs = join(d, 'opt/releases/1/hosted')
  cpSync(dir, from, { recursive: true })
  const go = (here, answer = 'no') => pretend('older', `${second(d)}HERE=${here}; agree() { echo "asked: $1"; [ ${answer} = yes ]; }; check_computer() { echo went on; exit 0; }; main`, { id: 'echo 0' })
  const files = (here) => pretend('older', `${second(d)}HERE=${here}; echo > $ETC/setup.env; update_files() { echo placed; exit 0; }; main --files`, { id: 'echo 0' })
  assert.match(go(from).out, /^went on\n$/, 'no release yet')
  cpSync(dir, theirs, { recursive: true })
  symlinkSync(join(d, 'opt/releases/1'), join(d, 'opt/current'))
  assert.match(go(from).out, /^went on\n$/, 'the same files')
  for (const f of ['units/tabs-server.service', 'setup.sh']) {
    writeFileSync(join(theirs, f), `${read(f)}# newer\n`)
    const r = go(from)
    assert.equal(r.status, 1)
    assert.ok(r.out.includes(`(${f} is different)`), r.out)
    assert.ok(r.out.includes(`nothing was changed. The copy to run is: sudo ${d}/opt/current/hosted/setup.sh\n`), r.out)
    assert.deepEqual(r.calls, ['id -u'])
    assert.match(go(from, 'yes').out, /asked: [^]*went on\n$/)
    assert.match(go(join(d, 'opt/current/hosted')).out, /^went on\n$/, 'the release\'s own never asks')
    assert.match(files(from).out, new RegExp(`^This folder is not the one of the running release \\(${f} is different\\)[^\n]*\nplaced\n$`), 'an update cannot answer, so --files only says it')
    cpSync(join(dir, f), join(theirs, f))
  }
})

test('a release without the setup files is not installed', { skip: linux }, () => {
  const d = folder('no-hosted'), stage = folder('no-hosted/stage')
  mkdirSync(join(d, 'etc')); for (const f of ['key.pub', 'etc/release-key.pub']) writeFileSync(join(d, f), 'the key')
  for (const f of ['node/bin/node', 'server/server.mjs', 'daemon/daemon.mjs', 'hosted/setup.sh']) { mkdirSync(join(stage, f, '..'), { recursive: true }); stub(join(stage, f, '..'), f.split('/').at(-1), 'exit 0') }
  const go = () => {
    execFileSync('tar', ['-czf', join(d, 'release.tar.gz'), '-C', stage, '.'])
    return pretend('no-hosted', `${second(d)}cp ${d}/release.tar.gz $TMP/; ssh-keygen() { :; }; check_release() { echo 1.2.3; }; tar() { command -p tar "$@"; }; ln() { command -p ln "$@"; }; RELEASE=/x KEY=${d}/key.pub; step_release`)
  }
  rmSync(join(stage, 'hosted'), { recursive: true })
  const without = go()
  assert.equal(without.status, 1)
  assert.match(without.out, /the archive has no hosted\/setup\.sh/)
  assert.equal(existsSync(join(d, 'opt/current')), false)
  mkdirSync(join(stage, 'hosted')); stub(join(stage, 'hosted'), 'setup.sh', 'exit 0')
  const r = go()
  assert.equal(r.status, 0, r.out)
  assert.ok(existsSync(join(d, 'opt/current/hosted/setup.sh')))
})

test('a second run takes no release of another key', { skip: linux }, () => {
  const d = folder('other-key')
  mkdirSync(join(d, 'etc')); writeFileSync(join(d, 'etc/release-key.pub'), 'the key'); writeFileSync(join(d, 'same.pub'), 'the key'); writeFileSync(join(d, 'other.pub'), 'another key')
  const go = (key) => pretend('other-key', `${second(d)}ssh-keygen() { :; }; agree() { echo "asked: $1"; }; check_release() { echo checked >&2; return 1; }; RELEASE=/x KEY=${d}/${key}; step_release`)
  const other = go('other.pub')
  assert.equal(other.status, 1)
  assert.match(other.out, /that is not the key this server was set up with/)
  assert.doesNotMatch(other.out, /^(asked|checked)/m, 'nobody can wave it through')
  assert.equal(readFileSync(join(d, 'etc/release-key.pub'), 'utf8'), 'the key')
  assert.match(go('same.pub').out, /^checked$/m)
})

test('a computer that is in use is left alone, unless the owner says so', { skip: linux }, () => {
  const d = folder('in-use'), pc = folder('in-use/pc'), script = join(d, 'setup.sh')
  // What it looks at on this computer, moved into the test.
  writeFileSync(script, read('setup.sh').replace(/\/(?=etc\/os-release|etc\/systemd\/system\/display-manager|etc\/X11|var\/lib\/(docker|postgresql|mysql)\b)/g, `${pc}/`))
  const go = (o = {}) => {
    rmSync(pc, { recursive: true, force: true })
    for (const f of ['etc/os-release', ...(o.files ?? [])]) { mkdirSync(join(pc, f, '..'), { recursive: true }); writeFileSync(join(pc, f), 'ID=ubuntu VERSION_ID=24.04\n') }
    for (const f of ['home', ...(o.folders ?? [])]) mkdirSync(join(pc, f), { recursive: true })
    return pretend('in-use', `${second(d).replace('"$1"', script)}HOME=${pc}/home; check_folder() { :; }; step_time() { echo went on; exit 0; }; main ${o.args ?? ''}`, {
      id: 'echo 0', uname: 'echo x86_64', df: 'printf "Avail\\n999999999\\n"',
      getent: `printf '%s\\n' root:x:0:0::/root:/bin/bash ubuntu:x:1000:1000::/home/ubuntu:/bin/bash ${o.account ?? ''}`,
      ss: `printf 'LISTEN 0 1 %s 0.0.0.0:*\\n' 0.0.0.0:22 127.0.0.53%lo:53 ${o.port ?? ''}`,
    })
  }
  const fresh = go()
  assert.deepEqual([fresh.status, fresh.out], [0, 'went on\n'])
  for (const [used, why] of [
    [{ files: ['etc/systemd/system/display-manager.service'] }, 'it has a desktop'], [{ files: ['etc/X11/default-display-manager'] }, 'it has a desktop'],
    [{ account: 'sam:x:1001:1001::/home/sam:/bin/bash' }, "it has other people's accounts: sam"], [{ port: '0.0.0.0:443' }, 'other programs answer on the network: 0.0.0.0:443'],
    [{ folders: ['var/lib/docker'] }, 'it runs Docker or a database'], [{ folders: ['var/lib/postgresql'] }, 'it runs Docker or a database'], [{ folders: ['home/.boathouse'] }, 'Tabs already keeps data here in a home folder'],
  ]) {
    const r = go(used)
    assert.equal(r.status, 1, why)
    assert.ok(r.out.includes(`\n  - ${why}\n`) && r.out.includes('Stopped: nothing was changed.'), r.out)
    assert.deepEqual(r.calls.filter((c) => !/^(id|uname|df|getent|ss) /.test(c)), [], why)
    assert.match(go({ ...used, args: '--not-fresh' }).out, /went on\n$/, why)
  }
  // A second run: by then its own programs answer, and its own accounts are there.
  mkdirSync(join(d, 'etc'), { recursive: true }); writeFileSync(join(d, 'etc/setup.env'), '')
  assert.equal(go({ port: '0.0.0.0:443' }).out, 'went on\n')
})

test('setup waits while another program refreshes the package list, and for nothing else', { skip: linux }, () => {
  const d = folder('apt'), held = 'E: Could not get lock /var/lib/apt/lists/lock. It is held by process 812 (apt-get)'
  const go = (times, says, what = 'update') => {
    for (const f of ['log', 'tries']) rmSync(join(d, f), { force: true })
    writeFileSync(join(d, 'log'), `${held}\n`) // of an earlier run
    return pretend('apt', `source "$1"; LOG=${d}/log; apt_get ${what}; echo went on`, { 'apt-get': `echo >> ${d}/tries; [ $(wc -l < ${d}/tries) -gt ${times} ] || { echo "${says}" >&2; exit 100; }` })
  }
  const tries = (r) => r.calls.filter((c) => /^apt-get/.test(c)).length
  const r = go(3, held)
  assert.deepEqual([r.status, tries(r), r.calls.filter((c) => /^sleep/.test(c)).length], [0, 4, 3])
  assert.equal(r.out, '  apt-get update...\n  Another program is refreshing the package list. Waiting for it, up to 10 minutes.\nwent on\n')
  const never = go(1000, held)
  assert.deepEqual([never.status, tries(never)], [1, 61])
  assert.match(never.out, /held by process 812 [^]*Stopped: apt-get update failed/)
  const other = go(1, 'E: The repository is not signed.')
  assert.deepEqual([other.status, tries(other)], [1, 1])
  assert.deepEqual(tries(go(1, 'E: Unable to locate package', 'install git')), 1)
})

test('a package source is added only with the key that is pinned for it', { skip: linux }, () => {
  const good = { tailscale: pinned('TAILSCALE_KEY'), 'google-chrome': pinned('CHROME_KEY') }, wrong = 'F'.repeat(40)
  const go = (keys) => pretend('keys-of-packages', `source "$1"; TMP=$(mktemp -d ${folder('keys-of-packages')}/tmp.XXXX); LOG=$TMP/log; put() { echo "put $3"; cat > /dev/null; }; step_packages`, {
    dpkg: 'exit 1', rm: 'exit 0', curl: 'echo "BEGIN PGP" > "${@: -1}"',
    gpg: `case $* in ${Object.entries(keys).map(([n, k]) => `*--show-keys*/${n}.key) printf 'pub:-:\\nfpr:::::::::%s:\\nsub:-:\\nfpr:::::::::${'0'.repeat(40)}:\\n' ${k} ;;`).join(' ')} *--dearmor*) echo > "\${@: -2:1}" ;; esac`,
  })
  const r = go(good)
  assert.equal(r.status, 0, r.out)
  for (const n of Object.keys(good)) assert.ok(r.out.includes(`put /usr/share/keyrings/tabs-${n}.gpg\nput /etc/apt/sources.list.d/${n}.list\n`), r.out)
  for (const n of Object.keys(good)) for (const k of [wrong, `${good[n]} ${wrong}`]) { // another key, and the right one with another beside it
    const no = go({ ...good, [n]: k })
    assert.equal(no.status, 1, n)
    assert.ok(no.out.includes(`the ${n} package key is `), no.out)
    assert.ok(!no.out.includes(`tabs-${n}.gpg`) && !no.out.includes(`${n}.list`), n)
    assert.ok(!no.calls.some((c) => /^apt-get .*google-chrome-stable/.test(c)), n)
  }
})

test('the Node of the coding account is unpacked only when it is the one that was pinned', { skip: linux }, () => {
  const d = folder('node'), sum = createHash('sha256').update('an archive\n').digest('hex')
  const go = (more) => {
    rmSync(join(d, 'home'), { recursive: true, force: true }); mkdirSync(join(d, 'home'))
    const r = pretend('node', `source "$1"; ${more}step_tools`, {
      'tabs-server': `case $1 in work) shift; exec env HOME=${d}/home "$@" ;; esac`, curl: 'echo "an archive" > "${@: -1}"', npm: 'exit 0',
      mkdir: 'exec /bin/mkdir "$@"', mv: 'exec /bin/mv "$@"', ln: 'exec /bin/ln "$@"', tar: '/bin/mkdir "$4/bin"; echo "#!/bin/bash" > "$4/bin/node"; /bin/chmod +x "$4/bin/node"',
    })
    return { ...r, node: existsSync(join(d, 'home/.local/node/bin/node')) }
  }
  const r = go(`NODE_SHA256=${sum}; `)
  assert.deepEqual([r.status, r.node], [0, true], r.out)
  assert.match(pinned('NODE_SHA256'), /^[0-9a-f]{64}$/)
  const no = go('')
  assert.deepEqual([no.status, no.node, no.calls.filter((c) => /^(tar|npm)/.test(c))], [1, false, []], no.out)
  assert.match(no.out, /node\.tar\.xz: FAILED/)
})

test('setup does not go on when a sandbox does not start', { skip: linux }, () => {
  const go = (exit) => pretend('sandbox', 'source "$1"; for f in account admin_account install_files folder fixed_disk copy; do eval "$f() { :; }"; done; put() { cat > /dev/null; }; step_accounts; echo went on', { 'tabs-server': `[ "$1" != check-sandbox ] || exit ${exit}` })
  const r = go(0)
  assert.deepEqual([r.status, /went on/.test(r.out)], [0, true], r.out)
  const no = go(1)
  assert.equal(no.status, 1)
  assert.match(no.out, /a sandbox does not start inside the server's service/)
  assert.doesNotMatch(no.out, /went on/)
})

test('the coding account is paired as a runner, and never with the owner\'s rights', { skip: linux }, () => {
  const d = folder('pair'), saved = join(d, 'saved')
  mkdirSync(join(d, 'opt/releases/1/daemon'), { recursive: true }); writeFileSync(join(d, 'opt/releases/1/daemon/cli.mjs'), ''); symlinkSync(join(d, 'opt/releases/1'), join(d, 'opt/current'))
  const r = pretend('pair', `${second(d)}agree() { false; }; start_units() { :; }; outdated() { false; }; step_pair`, { 'tabs-server': `case "$1 $2" in 'as tabs-work') [ -e ${saved} ] ;; 'pair --runner') echo '  Code: 123456' ;; 'pair '*) echo '  Code: 999999' ;; work*) touch ${saved}; exit 3 ;; esac` })
  assert.equal(r.status, 0, r.out)
  assert.match(r.out, /The coding account is paired\./)
  const release = join(d, 'opt/releases/1')
  assert.deepEqual(r.calls.filter((c) => /^tabs-server (pair|work)/.test(c)), [
    'tabs-server pair --runner --bind --yes --label Coding account',
    `tabs-server work ${release}/node/bin/node ${release}/daemon/cli.mjs join http://127.0.0.1:4000 123456 --no-start`,
  ])
})

test('SSH takes only keys and only tabs-admin, and the passwords of other accounts are locked', { skip: linux }, () => {
  const d = folder('ssh')
  const r = pretend('ssh', `${second(d)}mkdir() { :; }; put() { echo "$1 $2 $3"; cat; }; step_ssh`, { getent: "printf '%s:x:1:1::/:/bin/sh\\n' root ubuntu tabs-admin", passwd: 'echo "$2 P"' })
  assert.equal(r.status, 0, r.out)
  // The first value wins, and cloud images turn passwords on in 50-cloud-init.conf.
  assert.match(r.out, /^0644 root:root \/etc\/ssh\/sshd_config\.d\/01-tabs\.conf\nAllowUsers tabs-admin\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\n/m)
  assert.deepEqual(r.calls.filter((c) => /^(passwd --|sshd|systemctl)/.test(c)), ['sshd -t', 'systemctl try-reload-or-restart ssh.service', 'passwd --quiet --lock root', 'passwd --quiet --lock ubuntu'])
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

test('--files turns on what is new also when a run before it stopped half way', { skip: linux }, () => {
  const d = folder('files-stopped'), later = folder('files-stopped/later'), older = folder('files-stopped/older')
  for (const f of ['units', 'etc', 'opt/current']) mkdirSync(join(d, f), { recursive: true })
  writeFileSync(join(d, 'etc/setup.env'), 'TIMEZONE=Etc/UTC\n')
  for (const u of units) writeFileSync(join(d, 'units', u), read(`units/${u}`))
  for (const f of [later, older]) cpSync(dir, f, { recursive: true })
  for (const u of ['tabs-later.timer', 'tabs-later.service']) writeFileSync(join(later, 'units', u), '[Install]\nWantedBy=timers.target\n')
  const go = (from, stops) => {
    const r = pretend('files-stopped', `${second(d)}HERE=${from}; copy() { case $3 in "$UNITS"/*) command cp "$4" "$3" ;; esac; }; main --files`, { id: 'echo 0', apparmor_parser: stops ? 'exit 1' : 'exit 0', systemctl: 'case $* in *ActiveEnterTimestamp*) echo @9999999999 ;; esac' })
    assert.equal(r.status, stops ? 1 : 0, r.out)
    return r.calls.filter((c) => /systemctl enable/.test(c)).map((c) => c.split(' ').at(-1)).sort()
  }
  const both = ['tabs-later.service', 'tabs-later.timer']
  assert.deepEqual(go(later, true), [])
  assert.deepEqual(go(older), [], 'the update was undone')
  assert.deepEqual(go(later, true), [])
  assert.deepEqual(go(later), both)
  assert.deepEqual(go(later), [], 'once: after that, one that somebody turned off stays off')
  assert.match(readFileSync(join(d, 'etc/setup.env'), 'utf8'), /^TIMEZONE=Etc\/UTC\nNEW_UNITS=\n$/)
  // A first setup that stopped before the release: turning the server on is for its end.
  rmSync(join(d, 'opt/current'), { recursive: true }); rmSync(join(d, 'units'), { recursive: true }); writeFileSync(join(d, 'etc/setup.env'), '')
  pretend('files-stopped', `${second(d)}HERE=${later}; copy() { case $3 in "$UNITS"/*) command cp "$4" "$3" ;; esac; }; install_files`)
  assert.ok(existsSync(join(d, 'units/tabs-server.service')))
  assert.deepEqual(go(later), [])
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
  assert.deepEqual(r.stdout.trim().split('\n').sort(), [plain, cloud].sort()) // the script's order follows the computer's language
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
    /= \/etc\/ssh\/sshd_config\.d\/01-tabs\.conf/, /= \/etc\/systemd\/system\/tabs-server\.service .*, from units\/tabs-server\.service/, /\| TABS_EXEC=strict/,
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
    to, _, dev = to.partition("%")
    s = socket.socket(socket.AF_INET6 if ":" in to else socket.AF_INET); s.settimeout(1.5)
    try:
        if src: s.bind((src, 0))
        s.connect((to, port, 0, socket.if_nametoindex(dev)) if dev else (to, port))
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
there ip addr add 203.0.113.9/24 dev wan0; there ip -6 addr add 2001:db8::9/64 dev wan0 nodad; for a in ${HIDDEN4.join(' ')}; do there ip addr add $a/32 dev wan0; done; for a in ${HIDDEN6.join(' ')}; do there ip -6 addr add $a/128 dev wan0 nodad; done; there ip link set wan0 up
ip -6 addr add fe80::1/64 dev eth0 nodad; ip -6 route add default via 2001:db8::9; there ip -6 route add default via 2001:db8::1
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
// Private addresses on the internet side, which is where a provider's own network is. The first and the last of a range, so a smaller one shows.
const HIDDEN4 = ['10.0.0.9', '10.9.9.9', '10.255.255.9', '172.16.0.9', '172.31.255.9', '192.168.0.9', '192.168.255.9', '169.254.169.254', '198.18.0.9', '198.19.255.9']
const HIDDEN6 = ['fc00::9', 'fd00::9', 'fdff:ffff::9', 'fe80::9', '64:ff9b:1::9']
const HIDDEN = [...HIDDEN4, ...HIDDEN6].map((a) => [a.startsWith('fe80') ? `${a}%eth0` : a, 443])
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

test('the rules are kept only from a session that they would let in again', { skip: net }, () => {
  const t = control('keep'), KEPT = ['systemctl stop tabs-firewall-undo.timer', 'systemctl enable --quiet tabs-firewall@guard.service']
  // The shell between the two is the one that sshd starts: its environment names the connection. sudo hides that from the command.
  const keep = (list, from, to, load = `nft -I ${t.dir}/etc/firewall -f ${t.dir}/etc/firewall/guard.nft`) => {
    writeFileSync(join(t.dir, 'etc/firewall/devices.nft'), devices(...list).stdout)
    return t.start('unshare', '-Urn', 'bash', '-c', `${load}; env "SSH_CONNECTION=${from} 50000 ${to} 22" bash -c 'env -u SSH_CONNECTION bash ${t.dir}/tabs-server keep-firewall; exit $?'`)
  }
  for (const [list, from, to] of [[['laptop'], '100.64.0.7', '100.64.0.1'], [['laptop'], 'fd7a:115c:a1e0::7', 'fd7a:115c:a1e0::1'], [['all'], '100.99.3.4', '100.64.0.1']]) {
    const r = keep(list, from, to)
    assert.deepEqual([r.status, r.calls], [0, KEPT], `${from}: ${r.out}`)
  }
  for (const [list, from, to, why] of [
    [['laptop'], '100.64.0.9', '100.64.0.1', /100\.64\.0\.9, the computer you typed this on, is not on the list/],
    [['100.64.0.7'], 'fd7a:115c:a1e0::9', 'fd7a:115c:a1e0::1', /is not on the list/],
    [['laptop'], '100.64.0.7', '203.0.113.1', /came in at 203\.0\.113\.1, the public side/],
    [['laptop'], '198.51.100.7', '203.0.113.1', /the public side/],
    [['laptop'], '100.64.0.7', '100.128.0.1', /the public side/],
  ]) {
    const r = keep(list, from, to)
    assert.deepEqual([r.status, r.calls], [1, []], `${from} to ${to}`)
    assert.match(r.out, why)
  }
  assert.match(keep(['laptop'], '100.64.0.7', '100.64.0.1', ':').out, /the 10 minutes ran out\. Run setup again: sudo /)
})

test('from inside, the guard stops nothing', { skip: net }, () => {
  const got = connections(['guard'], { server: NOBODY, work: NOBODY })([['203.0.113.9', 443], ['2001:db8::9', 443], ['127.0.0.1', 80], ...HIDDEN])
  assert.deepEqual(Object.entries(got).filter(([, v]) => v !== 'open'), [], 'also: what the next tests find refused is there to be reached')
})

/** Which of them were not refused at once. The refusal itself does not find its way back to a link-local address: there the program waits, and still gets no connection. */
const notClosed = (got) => Object.entries(got).filter(([to, v]) => v !== 'refused' && !(to.startsWith('fe80') && v === 'nothing'))
const CLOSED = [...HIDDEN, ['100.64.0.7', 443], ['fd7a:115c:a1e0::7', 443], ['127.0.0.1', 22], ['203.0.113.1', 22]]

test('the server account reaches the internet, and no private, tailnet or metadata address', { skip: net }, () => {
  const run = connections(['guard', 'accounts'], { server: 0, work: NOBODY })
  assert.deepEqual(Object.values(run([['203.0.113.9', 443], ['2001:db8::9', 443], ['127.0.0.1', 4000], ['127.0.0.1', 80]])), ['open', 'open', 'open', 'open'])
  assert.deepEqual(notClosed(run(CLOSED)), [])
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
  assert.deepEqual(notClosed(run(CLOSED)), [])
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
  const s = { ready: { status: 200, body: { state: 'running' } }, key: KEY, systemd: { ActiveState: 'active', SubState: 'running', NRestarts: 0, guard: 'active', ActiveEnterTimestampMonotonic: -9e9 }, pings: [] }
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
  const env = () => ({ PATH: process.env.PATH, PORT: String(port), TABS_DATA_ROOT: join(d, 'data'), TABS_RUN: join(d, 'run'), RUNTIME_DIRECTORY: join(d, 'state'), TABS_SYSTEMCTL: join(d, 'systemctl'), HEALTH_PING_URL: `http://127.0.0.1:${outside.address().port}/check` })
  // Nothing here can listen as another account, so for that the list of listeners is made up.
  writeFileSync(join(d, 'tcp'), `  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid\n   0: 0100007F:${port.toString(16).toUpperCase().padStart(4, '0')} 00000000:0000 0A 00000000:00000000 00:00000000 00000000 ${userInfo().uid + 1} 0 1\n`)
  const check = (...args) => new Promise((r) => {
    stub(d, 'systemctl', `case "$*" in is-active*) echo ${s.systemd.guard} ;; ${Object.keys(s.systemd).filter((k) => k !== 'guard').map((k) => `*${k}*) echo ${s.systemd[k]} ;;`).join(' ')} esac`)
    writeFileSync(join(d, 'health.sh'), s.held ? read('health.sh').replace('"/proc/net/tcp"', `"${join(d, 'tcp')}"`) : read('health.sh'))
    execFile('bash', [join(d, 'health.sh'), ...args], { env: env() }, (e, out) => r({ code: e?.code ?? 0, line: out.trim() }))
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

test('health: the account that holds the port is named, also between two tries of the server to start', { skip: linux }, async (t) => {
  const r = await rig(t), held = /^fault port \d+ is held by the account .+, not by the server/
  r.s.held = true
  assert.match((await r.check()).line, held)
  // It cannot take the port and ends, and systemd waits 5 seconds before the next try.
  Object.assign(r.s.systemd, { ActiveState: 'activating', SubState: 'auto-restart', NRestarts: 7 })
  assert.match((await r.check('--show')).line, held)
  assert.match((await r.check()).line, held)
})

test('health: a server that ends again and again is not "starting"', { skip: linux }, async (t) => {
  const r = await rig(t), stops = (n) => new RegExp(`^fault the server keeps stopping, and is started again each time \\(${n} so far\\); "sudo tabs-server logs" says why`)
  await r.stop()
  const now = Math.round(Number(readFileSync('/proc/uptime', 'utf8').split(' ')[0]) * 1e6)
  const is = (ActiveState, SubState, NRestarts) => Object.assign(r.s.systemd, { ActiveState, SubState, NRestarts, ActiveEnterTimestampMonotonic: now })
  is('activating', 'start-pre', 0)
  assert.match((await r.check()).line, /^wait it is starting/)
  is('activating', 'auto-restart', 1)
  assert.match((await r.check('--show')).line, stops(1))
  assert.match((await r.check()).line, stops(1))
  is('active', 'running', 9) // up for a moment, before it ends the next time
  assert.match((await r.check('--show')).line, stops(9))
  assert.match((await r.check()).line, stops(9))
  assert.deepEqual(r.s.pings, ['/check/fail'], 'the outside check is told from the third on')
  assert.match((await r.check()).line, /^wait it is starting/, 'no new restart since the last check: this start takes long')
  assert.deepEqual(await r.codes(6), Array(6).fill(0), 'and no restart is asked for')
})
