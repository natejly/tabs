#!/usr/bin/env bash
# setup.sh: turn a fresh Ubuntu 24.04 server into a Tabs server that only your own devices can reach, over Tailscale.
#
#   1. Put your SSH key on the server, and sign in to the provider, Tailscale and your email with two-step sign-in.
#   2. From your checkout, copy this folder, the release and its public key over SSH:
#        scp -r packaging/hosted <release folder> release-key.pub <user>@<server>:
#   3. On the server:  sudo ./hosted/setup.sh --release <release folder> --key release-key.pub
#
# Do not run it on a computer you use for anything else: it takes over the firewall, the accounts and SSH.
# Every step looks before it changes anything, so it is safe to run again after a stop. Once a release is installed, run the copy it brought, without options:
#        sudo /opt/tabs/current/hosted/setup.sh
# An update brings newer files, and the folder you copied first would put the older ones back.
set -Eeuo pipefail

UBUNTU=24.04
TAILSCALE_KEY=2596A99EAAB33821893C0A79458CA832957F5868
CHROME_KEY=EB4C1BFD4F042F6DDDCCEC917721F63BD38B4796
# For the coding account. It can update them later; a second run of this script leaves what is there.
NODE_VERSION=22.23.5
NODE_SHA256=cdeb8670a0c81f51b4dc4ac61919f9b1ad917b304bf8221eb939570663d240f8
CLAUDE_VERSION=2.1.358
CODEX_VERSION=0.180.0
PNPM_VERSION=9.15.9
# What the release is signed as (ssh-keygen -Y sign -n tabs-release).
RELEASE_NAMESPACE=tabs-release
HANDOFF_GB=2
SPARE_GB=15

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ETC=/etc/tabs
LIB=/usr/local/lib/tabs
UNITS=/etc/systemd/system
OPT=/opt/tabs
LOG=/var/log/tabs-setup.log
LOCALTIME=/etc/localtime
SETUP=$OPT/current/hosted/setup.sh
DRY='' RELEASE='' KEY='' WORK_GB=40 NOT_FRESH='' FILES_ONLY=''
STEP=0 STEPS=13 NEW_UNITS=() TODO=() TMP=''

# ---- output, questions and changes ----

say() { printf '%s\n' "$*"; }
step() { STEP=$((STEP + 1)); printf '\n[%s/%s] %s\n' "$STEP" "$STEPS" "$*"; }
die() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }
later() { TODO+=("$*"); say "  Not done: $*"; }
failed() { printf '\nStopped in step %s: "%s" failed. Nothing after it was done. Fix the cause and run this again; finished steps are kept.\n' "$STEP" "$1" >&2; }

# Every change goes through run, put or copy, so --dry-run shows all of them.
run() {
  if [ -n "$DRY" ]; then [ "$1" != ts ] || set -- tailscale "${@:2}"; printf '  + %s\n' "$(printf '%q ' "$@")"; else "$@"; fi
}

# put <mode> <owner:group> <path>: the file gets what comes in on stdin. Leaves a file that is already so.
put() {
  local mode=$1 owner=$2 path=$3 new
  new=$(mktemp "$TMP/put.XXXXXX")
  cat >"$new"
  if cmp -s "$new" "$path" 2>/dev/null && [ "$(stat -c '%a %U:%G' "$path")" = "${mode#0} $owner" ]; then return 0; fi
  if [ -n "$DRY" ]; then
    printf '  = %s (%s, %s)\n' "$path" "$mode" "$owner"
    sed 's/^/    | /' "$new"
    return 0
  fi
  install -D -m "$mode" -o "${owner%:*}" -g "${owner#*:}" "$new" "$path.tabs-new"
  mv -T "$path.tabs-new" "$path"
}

# copy <mode> <owner:group> <path> <file>: the same for a file of this folder, which a dry run names instead of printing.
copy() {
  if [ -n "$DRY" ]; then cmp -s "$4" "$3" || printf '  = %s (%s, %s), from %s\n' "$3" "$1" "$2" "${4#"$HERE"/}"; else put "$1" "$2" "$3" <"$4"; fi
}

folder() { # <mode> <owner:group> <path>
  [ "$(stat -c '%a %U:%G' "$3" 2>/dev/null)" = "${1#0} $2" ] || run install -d -m "$1" -o "${2%:*}" -g "${2#*:}" "$3"
}

# ask <question> <default>: the answer is in $ANSWER.
ask() {
  ANSWER=$2
  if [ -n "$DRY" ]; then say "  ? $1 [$2]"; return; fi
  local typed
  printf '  %s%s: ' "$1" "${2:+ [$2]}"
  read -r typed || die 'nobody is here to answer. Run this in a terminal.'
  [ -z "$typed" ] || ANSWER=$typed
}

agree() { # <question>
  local typed
  if [ -n "$DRY" ]; then say "  ? $1 (yes)"; return 0; fi
  printf '  %s Type yes or no: ' "$1"
  read -r typed || die 'nobody is here to answer. Run this in a terminal.'
  [ "$typed" = yes ]
}

saved() { sed -n "s/^$1=//p" "$ETC/setup.env" 2>/dev/null || true; }
remember() { # <name> <value>
  { sed "/^$1=/d" "$ETC/setup.env" 2>/dev/null || true; printf '%s=%s\n' "$1" "$2"; } | put 0600 root:root "$ETC/setup.env"
}

# The one place that calls Tailscale, so a test can stand in for it.
ts() { tailscale "$@"; }

# outdated <unit> <file...>: the unit runs, and started before one of these files changed. "put" keeps the date of a file it leaves alone. Of a link, its own date counts.
# Not a variable that put sets: put mostly runs in a pipe, where that is lost.
outdated() {
  local since f
  systemctl is-active --quiet "$1" || return 1
  since=$(systemctl show --timestamp=unix -p ActiveEnterTimestamp --value "$1"); shift
  for f; do [ "$(stat -c %Y "$f" 2>/dev/null || echo 0)" -le "${since#@}" ] || return 0; done
  return 1
}

# ---- checks before anything changes ----

# Reasons this computer does not look like a fresh server, one a line.
not_fresh() {
  local names ports
  # Not "systemctl get-default": it says graphical.target on a server too.
  if [ -e /etc/systemd/system/display-manager.service ] || [ -e /etc/X11/default-display-manager ]; then say 'it has a desktop'; fi
  names=$(getent passwd | awk -F: '$3 >= 1000 && $3 < 60000 && $1 != "ubuntu" && $1 != "tabs-admin" { print $1 }' | paste -sd ' ')
  # Some providers name the first account after another system. One is fine when it is the one you are signed in with.
  if [ -n "$names" ] && [ "$names" != "${SUDO_USER:-}" ]; then say "it has other people's accounts: $names"; fi
  ports=$(ss -Hltn 2>/dev/null | awk '{ print $4 }' | grep -vE '^(127\.|\[::1\])|:22$' | paste -sd ' ' || true)
  if [ -n "$ports" ]; then say "other programs answer on the network: $ports"; fi
  if [ -d /var/lib/docker ] || [ -d /var/lib/postgresql ] || [ -d /var/lib/mysql ]; then say 'it runs Docker or a database'; fi
  if [ -d "$HOME/.boathouse" ] || [ -d "${SUDO_USER:+$(getent passwd "$SUDO_USER" | cut -d: -f6)/.boathouse}" ]; then say 'Tabs already keeps data here in a home folder'; fi
}

check_computer() {
  local reasons free stop=die r
  [ -z "$DRY" ] || stop='say A real run stops here:'
  # shellcheck disable=SC1091
  [ "$(. /etc/os-release && echo "$ID $VERSION_ID")" = "ubuntu $UBUNTU" ] || $stop "this needs Ubuntu $UBUNTU."
  [ "$(uname -m)" = x86_64 ] || $stop 'this needs an x64 (amd64) computer.'
  if [ ! -e "$ETC/setup.env" ]; then
    reasons=$(not_fresh)
    if [ -n "$reasons" ]; then
      say 'This does not look like a fresh server:'
      while IFS= read -r r; do say "  - $r"; done <<<"$reasons"
      [ -n "$NOT_FRESH" ] || $stop 'nothing was changed. Use a server that does nothing else, or add --not-fresh if you are sure.'
    fi
  fi
  free=$(($(df --output=avail -k /var/lib | tail -n 1) / 1048576))
  if [ ! -e /var/lib/tabs-work.img ] && [ "$free" -lt $((WORK_GB + HANDOFF_GB + SPARE_GB)) ]; then
    $stop "the disk has $free GB free. The coding account's disk is $WORK_GB GB and the server needs $((HANDOFF_GB + SPARE_GB)) more. Use a smaller --work-disk or a larger server."
  fi
}

# The folder that is run is not the one of the running release: say so before it puts older files back. --files does not ask: an update runs it, from the folder it needs.
check_folder() {
  local f
  [ -e "$SETUP" ] || return 0
  for f in "$HERE"/* "$HERE"/units/*; do
    [ -f "$f" ] || continue
    cmp -s "$f" "$OPT/current/hosted/${f#"$HERE"/}" && continue
    say "This folder is not the one of the running release (${f#"$HERE"/} is different). Its files may be older than the ones on this server."
    [ -z "$FILES_ONLY" ] || return 0
    agree 'Put them in place anyway?' || die "nothing was changed. The copy to run is: sudo $SETUP"
    return 0
  done
}

# ---- 1 to 3: the computer ----

step_time() {
  step 'Time zone'
  local now
  now=$(timedatectl show -p Timezone --value 2>/dev/null || echo Etc/UTC)
  while :; do
    ask 'Your time zone, such as America/New_York. Routines and the nightly restart use it' "$now"
    if [[ $ANSWER =~ ^[A-Za-z0-9_+/-]+$ ]] && [ -f "/usr/share/zoneinfo/$ANSWER" ]; then break; fi
    say "  \"$ANSWER\" is not a time zone. \"timedatectl list-timezones\" shows them."
  done
  [ "$(timedatectl show -p Timezone --value 2>/dev/null)" = "$ANSWER" ] || run timedatectl set-timezone "$ANSWER"
  # Not read again: the owner may change the zone by hand. From here on the file says that this server is being set up.
  remember TIMEZONE "$ANSWER"
}

apt_get() {
  local tries from cmd=(env LC_ALL=C DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a apt-get -y -o Dpkg::Options::=--force-confold -o DPkg::Lock::Timeout=600 "$@")
  if [ -n "$DRY" ]; then run "${cmd[@]}"; return; fi
  say "  apt-get $1..."
  for ((tries = 0; ; tries++)); do
    from=$(stat -c %s "$LOG" 2>/dev/null || echo 0)
    if "${cmd[@]}" >>"$LOG" 2>&1 </dev/null; then return; fi
    # The package list has a lock of its own, which that timeout does not wait for. A new server holds it while its first start refreshes the list. So 10 minutes here too.
    if [ "$tries" -ge 60 ] || ! grep -q 'Could not get lock .*/lists/lock' <(tail -c "+$((from + 1))" "$LOG"); then break; fi
    [ "$tries" != 0 ] || say '  Another program is refreshing the package list. Waiting for it, up to 10 minutes.'
    sleep 10
  done
  tail -n 25 "$LOG" >&2
  die "apt-get $1 failed. All of it is in $LOG"
}

# apt_source <name> <key address> <fingerprint> <repository line after the options>
apt_source() {
  local name=$1 url=$2 want=$3 repo=$4 ring=/usr/share/keyrings/tabs-$1.gpg got
  if [ ! -s "$ring" ]; then
    if [ -n "$DRY" ]; then
      say "  + fetch $url, check that its fingerprint is $want, save it as $ring"
    else
      curl -fsSL --proto '=https' "$url" -o "$TMP/$name.key"
      got=$(gpg --homedir "$TMP" --batch --show-keys --with-colons "$TMP/$name.key" | awk -F: '$1 == "pub" { p = 1 } p && $1 == "fpr" { print $10; p = 0 }')
      [ "$got" = "$want" ] || die "the $name package key is $got, not $want. Nothing from there was installed."
      if grep -q 'BEGIN PGP' "$TMP/$name.key"; then gpg --homedir "$TMP" --batch --yes --dearmor -o "$TMP/$name.gpg" "$TMP/$name.key"; else cp "$TMP/$name.key" "$TMP/$name.gpg"; fi
      put 0644 root:root "$ring" <"$TMP/$name.gpg"
    fi
  fi
  printf 'deb [arch=amd64 signed-by=%s] %s\n' "$ring" "$repo" | put 0644 root:root "/etc/apt/sources.list.d/$name.list"
}

# How packages update by themselves.
update_files() {
  copy 0644 root:root /etc/apt/apt.conf.d/52tabs "$HERE/apt.conf"
  copy 0644 root:root /etc/needrestart/conf.d/tabs.conf "$HERE/needrestart.conf"
}

step_packages() {
  step 'Updates and packages (a few minutes)'
  apt_get update
  apt_get install ca-certificates curl gnupg
  apt_source tailscale https://pkgs.tailscale.com/stable/ubuntu/noble.noarmor.gpg "$TAILSCALE_KEY" 'https://pkgs.tailscale.com/stable/ubuntu noble main'
  # Only for the first install. Chrome's package then sets up its own source and keeps that key up to date: Google replaces its signing keys, and a copy of ours would stop the updates one day.
  dpkg -s google-chrome-stable >/dev/null 2>&1 || apt_source google-chrome https://dl.google.com/linux/linux_signing_key.pub "$CHROME_KEY" 'https://dl.google.com/linux/chrome/deb/ stable main'
  update_files
  apt_get update
  apt_get full-upgrade
  # Chrome is Google's own package: Ubuntu's Chromium is a snap, which cannot run in the server's sandbox.
  apt_get install tailscale google-chrome-stable bubblewrap git gh python3 nftables apparmor openssh-server unattended-upgrades needrestart xz-utils build-essential
  if [ -e /etc/apt/sources.list.d/google-chrome.sources ] && [ -e /etc/apt/sources.list.d/google-chrome.list ]; then run rm /etc/apt/sources.list.d/google-chrome.list; fi
}

# The scripts, rules and units of this folder. A new one needs no change here: start_units turns on every unit with an [Install] part.
install_files() {
  local f
  folder 0755 root:root "$LIB"
  folder 0750 root:tabs "$ETC"
  folder 0755 root:root "$ETC/firewall"
  for f in "$HERE"/*.sh "$HERE"/*.py; do [ "$f" = "$HERE/setup.sh" ] || copy 0755 root:root "$LIB/${f##*/}" "$f"; done
  copy 0755 root:root /usr/local/sbin/tabs-server "$HERE/tabs-server"
  for f in accounts guard; do copy 0644 root:root "$ETC/firewall/$f.nft" "$HERE/$f.nft"; done
  # Nobody, until step 5 asks.
  [ -e "$ETC/firewall/devices.nft" ] || put 0644 root:root "$ETC/firewall/devices.nft" </dev/null
  read -ra NEW_UNITS <<<"$(saved NEW_UNITS)"
  for f in "$HERE"/units/*; do
    f=${f##*/}
    if starts_itself "$HERE/units/$f" && ! starts_itself "$UNITS/$f" && [[ " ${NEW_UNITS[*]} " != *" $f "* ]]; then NEW_UNITS+=("$f"); fi
  done
  # Written down before they are copied: a run that stops in between would leave them off, and the next one would not see that they are new.
  # Not in the first setup, which turns everything on at its end and must not do so earlier.
  if [ -e "$OPT/current" ] && [ "${NEW_UNITS[*]}" != "$(saved NEW_UNITS)" ]; then remember NEW_UNITS "${NEW_UNITS[*]}"; fi
  for f in "$HERE"/units/*; do copy 0644 root:root "$UNITS/${f##*/}" "$f"; done
  run systemctl daemon-reload
}

starts_itself() { grep -qs '^\[Install\]' "$1"; } # <unit file>

# start_units <unit...>: turns on those that start by themselves. A template (@) is turned on by name, where it is used.
start_units() {
  local f left=()
  for f; do
    case $f in *@.*) continue ;; esac
    if starts_itself "$HERE/units/$f"; then run systemctl enable --quiet --now "$f"; fi
  done
  # A unit that this folder does not have stays written down: after an update was undone, the next one brings it back.
  for f in $(saved NEW_UNITS); do [ -e "$HERE/units/$f" ] || left+=("$f"); done
  [ "${left[*]}" = "$(saved NEW_UNITS)" ] || remember NEW_UNITS "${left[*]}"
}

sandbox_profile() {
  copy 0644 root:root /etc/apparmor.d/tabs-bwrap "$HERE/bwrap.apparmor"
  run apparmor_parser -r /etc/apparmor.d/tabs-bwrap
}

account() { # <name> <home>
  if getent passwd "$1" >/dev/null; then
    [ "$(getent passwd "$1" | cut -d: -f6,7)" = "$2:/usr/sbin/nologin" ] || run usermod --home "$2" --shell /usr/sbin/nologin "$1"
  else
    run useradd --system --user-group --no-create-home --home-dir "$2" --shell /usr/sbin/nologin "$1"
  fi
}

# The keys that may sign in as tabs-admin: the ones you came in with. tabs-admin has sudo, so a key that is turned off or limited there does not come along.
login_keys() {
  local home line limits keys='' limited=''
  local form='^((([^"[:space:]]|"([^"\]|\\.)*")+)[[:space:]]+)?((ssh-(ed25519|rsa)|ecdsa-sha2-[a-z0-9-]+|sk-[a-z0-9@.-]+)[[:space:]]+[A-Za-z0-9+/]+=*([[:space:]].*)?)$'
  # The one limit that does not count: cloud images put this message before your own key on the account you should not use.
  local elsewhere="^(no-[A-Za-z0-9-]+,)*command=\"echo 'Please login as the user ([^\"\\]|\\\\.)*\"\$"
  home=$(getent passwd "${SUDO_USER:-root}" | cut -d: -f6)
  while read -r line; do
    [[ $line != '#'* && ${line%$'\r'} =~ $form ]] || continue
    limits=${BASH_REMATCH[2]} line=${BASH_REMATCH[5]}
    if [ -z "$limits" ] || [[ $limits =~ $elsewhere ]]; then keys+=$line$'\n'; else limited+=$line$'\n'; fi
  done < <(cat "$home/.ssh/authorized_keys" 2>/dev/null; echo)
  printf %s "$keys" | sort -u
  if [ -n "$limited" ]; then
    say "  Left out, because ~/.ssh/authorized_keys limits what these keys may do. To use one here, remove the limits in front of it:"
    ssh-keygen -lf - <<<"$limited" | sed 's/^/    /' || true
  fi >&2
}

admin_account() {
  local keys
  getent passwd tabs-admin >/dev/null || run useradd --create-home --shell /bin/bash --groups sudo tabs-admin
  if [ ! -s /home/tabs-admin/.ssh/authorized_keys ]; then
    keys=$(login_keys)
    if [ -z "$keys" ]; then
      [ -n "$DRY" ] || die 'there is no SSH key on this account. From your computer run: ssh-copy-id <user>@<server>. Then run this again.'
      keys='(the SSH keys of the account you are signed in with)'
    else
      say '  These keys will be the only way in over SSH, as tabs-admin:'
      ssh-keygen -lf - <<<"$keys" | sed 's/^/    /'
      agree 'Are they all yours?' || die 'remove the ones that are not from ~/.ssh/authorized_keys and run this again.'
    fi
    folder 0700 tabs-admin:tabs-admin /home/tabs-admin/.ssh
    put 0600 tabs-admin:tabs-admin /home/tabs-admin/.ssh/authorized_keys <<<"$keys"
  fi
  if [ "$(passwd -S tabs-admin 2>/dev/null | cut -d' ' -f2)" != P ]; then
    say "  Choose a password for tabs-admin. You need it for sudo, and in the provider's web console if Tailscale ever stops working. Keep it in your password manager."
    run passwd tabs-admin
  fi
}

# fixed_disk <image> <GB> <mount point> <owner:group> <mode>: a disk of its own for what the coding account writes, so it can never fill the server's.
fixed_disk() {
  local image=$1 gb=$2 at=$3 owner=$4 mode=$5 line
  # While it is not mounted nobody but root can write here, so nothing lands on the server's disk by mistake.
  mountpoint -q "$at" || folder 0700 root:root "$at"
  if [ ! -e "$image" ]; then
    run install -m 0600 /dev/null "$image.new"
    run fallocate -l "${gb}G" "$image.new"
    # nodiscard: the default gives the space back to the server's disk, and then it is no longer set aside. The other two do the zeroing now, which would otherwise punch holes later.
    run mkfs.ext4 -q -F -m 0 -E nodiscard,lazy_itable_init=0,lazy_journal_init=0 "$image.new"
    run fallocate -l "${gb}G" "$image.new"
    run mv -T "$image.new" "$image"
  fi
  if ! grep -qE "^[^#]+[[:space:]]${at}[[:space:]]" /etc/fstab; then
    # notrim: the weekly trim would give the space back too. nofail: a damaged disk must not keep the whole computer from starting.
    line="$image $at ext4 loop,nodev,nosuid,noatime,nofail,X-fstrim.notrim 0 0"
    if [ -n "$DRY" ]; then say "  = /etc/fstab, one line more: $line"; else { cat /etc/fstab; say "$line"; } | put 0644 root:root /etc/fstab; fi
    run systemctl daemon-reload
  fi
  mountpoint -q "$at" || run mount "$at"
  folder "$mode" "$owner" "$at"
}

step_accounts() {
  step 'Accounts, the coding disk and the sandbox'
  account tabs /home/tabs
  account tabs-work /home/tabs-work
  admin_account
  install_files

  # Neither account signs in or starts anything by itself later. AllowUsers in step 11 closes SSH.
  printf 'root\n' | put 0644 root:root /etc/cron.allow
  printf 'root\n' | put 0644 root:root /etc/at.allow
  # Without this either account could ask for a session of its own ("loginctl enable-linger"), outside its service and its limits.
  put 0644 root:root /etc/polkit-1/rules.d/10-tabs.rules <<'RULES'
polkit.addRule(function (action, subject) {
  if (subject.user == "tabs" || subject.user == "tabs-work") return polkit.Result.NO;
});
RULES
  printf '[Journal]\nSystemMaxUse=1G\n' | put 0644 root:root /etc/systemd/journald.conf.d/tabs.conf

  folder 0700 tabs:tabs /home/tabs
  folder 0700 tabs:tabs /var/lib/tabs
  folder 0750 tabs-admin:tabs /var/lib/tabs-incoming
  fixed_disk /var/lib/tabs-work.img "$WORK_GB" /home/tabs-work tabs-work:tabs-work 0700
  fixed_disk /var/lib/tabs-handoff.img "$HANDOFF_GB" /var/lib/tabs-handoff tabs-work:tabs 2750

  run systemctl enable --quiet tabs-firewall@accounts.service
  run systemctl reload-or-restart tabs-firewall@accounts.service

  sandbox_profile
  run tabs-server check-sandbox || die "a sandbox does not start inside the server's service, and Bots would then have none. Nothing private is on this server yet; do not go on."
}

# ---- 4 to 7: tools, tailnet and the release ----

step_tools() {
  step 'Coding tools, in the coding account'
  say "  Node $NODE_VERSION, pnpm $PNPM_VERSION, Claude Code $CLAUDE_VERSION, Codex $CODEX_VERSION"
  if [ -n "$DRY" ]; then say '  + as tabs-work: fetch Node, check its SHA-256, unpack it in ~/.local, npm install the other three there'; return; fi
  # Through cat, so npm, which the account may have replaced since the last run, does not hold this terminal.
  tabs-server work bash -s "$NODE_VERSION" "$NODE_SHA256" "@anthropic-ai/claude-code@$CLAUDE_VERSION" "@openai/codex@$CODEX_VERSION" "pnpm@$PNPM_VERSION" <<'TOOLS' 2>&1 | cat
set -euo pipefail
version=$1 sum=$2; shift 2
mkdir -p ~/.local/bin ~/.boathouse
chmod 700 ~/.boathouse
if ! [ -x ~/.local/node/bin/node ]; then
  curl -fsSL --proto '=https' "https://nodejs.org/dist/v$version/node-v$version-linux-x64.tar.xz" -o ~/.local/node.tar.xz
  echo "$sum  $HOME/.local/node.tar.xz" | sha256sum -c --quiet -
  rm -rf ~/.local/node.new; mkdir ~/.local/node.new
  tar -xJf ~/.local/node.tar.xz -C ~/.local/node.new --strip-components=1
  mv -T ~/.local/node.new ~/.local/node
  rm ~/.local/node.tar.xz
fi
for f in node npm npx; do ln -sfn ../node/bin/$f ~/.local/bin/$f; done
npm config set prefix "$HOME/.local"
missing=()
for p in "$@"; do
  name=${p##*/}; name=${name%@*}
  case $name in claude-code) bin=claude ;; *) bin=$name ;; esac
  [ -x ~/.local/bin/$bin ] || missing+=("$p")
done
[ ${#missing[@]} = 0 ] || npm install --global --no-audit --no-fund --loglevel=error "${missing[@]}"
TOOLS
  local t
  for t in node pnpm claude codex; do tabs-server check-work "$t" --version || die "$t does not start in the coding account."; done
}

# Who the firewall lets in now, in words that "tabs-server devices" takes. Read from the firewall's own list: the owner changes it with that command too.
listed() {
  local now
  now=$(sed -n 's/^add element .* { \(.*\) }$/\1/p' "$ETC/firewall/devices.nft" 2>/dev/null | tr -d , | paste -sd ' ' || true)
  case $now in 100.64.0.0/10*) echo all ;; *) echo "$now" ;; esac
}

step_tailnet() {
  step 'Tailscale'
  local address who login='' tag='' mine='' answer line
  address=$(ts ip -4 2>/dev/null | head -n 1 || true)
  # No DNS or routes from the tailnet, and no Tailscale SSH: a stolen Tailscale sign-in would then be root here.
  if [ -n "$address" ]; then
    run ts set --accept-dns=false --accept-routes=false --ssh=false
  else
    say '  Open the link below on your own computer and sign in. No key is typed or stored here.'
    run ts up --accept-dns=false --accept-routes=false --ssh=false
    address=$(ts ip -4 2>/dev/null | head -n 1 || true)
  fi
  if [ -z "$DRY" ]; then [ -n "$address" ] || die 'Tailscale has no address. Run this again when it is connected.'; else address=${address:-100.x.y.z}; fi
  say "  This server is $address on your tailnet."

  # A tagged computer belongs to its tag: the account Tailscale names for it is a placeholder, not you.
  who=$(ts status --json 2>/dev/null | python3 -I -c 'import json, sys; s = json.load(sys.stdin); t = s["Self"].get("Tags"); print("tag " + " ".join(t) if t else "login " + s["User"][str(s["Self"]["UserID"])]["LoginName"])' 2>/dev/null || true)
  case $who in tag\ *) tag=${who#tag } ;; login\ *) login=${who#login } ;; esac
  say
  if [[ " $tag " == *' tag:tabs '* ]]; then
    say '  It has the tag "tag:tabs", so the policy is in place already. Leave it as it is.'
  else
    say '  Paste this into https://login.tailscale.com/admin/acls, then tag this server "tag:tabs" on the Machines page.'
    say '  On a tailnet someone else runs, that person does this. The tag also stops the server from dropping off when its key expires.'
    say
    # Letters, digits and what an address uses only: the name goes into sed and onto the screen.
    if [[ ! $login =~ ^[A-Za-z0-9@._+-]+$ ]]; then login=you@example.com; fi
    sed "s/OWNER/$login/g; s/^/    /" "$HERE/tailnet-policy.hujson"
  fi
  say

  answer=$(listed)
  if [ -n "$answer" ]; then
    say '  On the list now:'
    sed -n 's/^#/   /p' "$ETC/firewall/devices.nft"
  else
    mine=$(ts status --json 2>/dev/null | python3 -I "$HERE/devices.py" --mine 2>/dev/null || true)
    if [ -n "$mine" ]; then
      say '  Your devices on this tailnet:'
      while IFS= read -r line; do say "    $line"; done <<<"$mine"
    fi
    answer=$(awk '{ print $2 }' <<<"$mine" | paste -sd ' ')
  fi
  say '  Which of them may connect to this server? Until the policy above is in place, the server lets in only these.'
  while :; do
    ask 'Their Tailscale addresses or names, or "all" when the policy is in place' "$answer"
    # shellcheck disable=SC2086 # words on purpose
    if [ -n "$DRY" ] || [ -n "$ANSWER" ] && run tabs-server devices $ANSWER; then break; fi
  done
}

# check_release <folder> <public key>: prints the version when the signature and the archive are right. Reads each file once, from a copy only root can change.
check_release() {
  local from=$1 key=$2 archive sum version
  archive=$(find "$from" -maxdepth 1 -name 'tabs-server-*-linux-x64.tar.gz')
  [ -f "$archive" ] || { say "there is not exactly one tabs-server-<version>-linux-x64.tar.gz in $from" >&2; return 1; }
  cp "$archive" "$TMP/release.tar.gz"
  cp "$from/manifest.json" "$from/manifest.json.sig" "$TMP/" || return 1
  printf 'tabs-release namespaces="%s" %s\n' "$RELEASE_NAMESPACE" "$(cut -d' ' -f1,2 "$key")" >"$TMP/signers"
  ssh-keygen -Y verify -f "$TMP/signers" -I tabs-release -n "$RELEASE_NAMESPACE" -s "$TMP/manifest.json.sig" <"$TMP/manifest.json" >&2 || { say 'the release is not signed with that key' >&2; return 1; }
  sum=$(sha256sum "$TMP/release.tar.gz" | cut -d' ' -f1)
  # The signed manifest must name this archive's hash.
  version=$(python3 -I - "$TMP/manifest.json" "$sum" <<'PY'
import json, re, sys

m = json.load(open(sys.argv[1]))

def names(v):
    return v == sys.argv[2] or any(map(names, v.values() if isinstance(v, dict) else v if isinstance(v, list) else ()))

if not names(m):
    raise SystemExit("the archive is not the one the signed manifest describes")
v = str(m.get("version", ""))
if not re.fullmatch(r"[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}", v):
    raise SystemExit("the manifest has no usable version")
print(v)
PY
  ) || return 1
  say "$version"
}

step_release() {
  step 'The Tabs release'
  local version to inner f
  if [ -z "$RELEASE$KEY" ] && [ -e "$OPT/current" ]; then
    say "  $(basename "$(readlink -f "$OPT/current")") is installed."
    return
  fi
  if [ -z "$RELEASE" ] || [ -z "$KEY" ]; then
    [ -n "$DRY" ] || die 'give the release and its key: --release <folder> --key release-key.pub'
    say '  + check the release against its key, unpack it in /opt/tabs/releases/<version>, point /opt/tabs/current at it'
    return
  fi
  say '  The key releases are checked against from now on:'
  ssh-keygen -lf "$KEY" | sed 's/^/    /'
  if [ -s "$ETC/release-key.pub" ]; then
    cmp -s "$KEY" "$ETC/release-key.pub" || die "that is not the key this server was set up with ($ETC/release-key.pub)."
  else
    agree 'Is this the fingerprint you noted when the key was made?' || die 'nothing was installed.'
  fi
  version=$(check_release "$RELEASE" "$KEY") || die 'the release was not installed.'
  put 0644 root:root "$ETC/release-key.pub" <"$KEY"
  to=$OPT/releases/$version
  if [ -e "$OPT/current" ] && [ "$(readlink -f "$OPT/current")" != "$to" ]; then
    say "  $(basename "$(readlink -f "$OPT/current")") is installed. To change to $version use: sudo tabs-server update"
    return
  fi
  if [ ! -d "$to" ]; then
    folder 0755 root:root "$OPT"
    folder 0755 root:root "$OPT/releases"
    run rm -rf "$to.partial"
    run install -d -m 0755 "$to.partial"
    run tar -xzf "$TMP/release.tar.gz" -C "$to.partial" --no-same-owner --no-same-permissions
    if [ -z "$DRY" ]; then
      # One folder inside the archive, or the files themselves.
      if [ ! -d "$to.partial/server" ]; then
        inner=$(find "$to.partial" -mindepth 2 -maxdepth 2 -name server -type d -printf '%h')
        [ -d "$inner" ] || die 'the archive does not hold a Tabs server.'
        run rm -rf "$to.inner"
        mv -T "$inner" "$to.inner"; rm -rf "$to.partial"; mv -T "$to.inner" "$to.partial"
      fi
      for f in node/bin/node server/server.mjs daemon/daemon.mjs hosted/setup.sh; do [ -f "$to.partial/$f" ] || die "the archive has no $f."; done
      chmod -R go-w "$to.partial"
      "$to.partial/node/bin/node" --version >/dev/null || die 'the Node in the release does not start here.'
    fi
    run mv -T "$to.partial" "$to"
  fi
  run ln -sfn "$to" "$OPT/current.new"
  run mv -T "$OPT/current.new" "$OPT/current"
  say "  Tabs $version is installed."
}

has_command() { [ -f "$OPT/current/host/$1.mjs" ]; }

server_env() { # <1 when there is data>
  cat <<ENV
# Written by setup.sh. A line you change here comes back at the next run.
PORT=4000
TABS_DATA_ROOT=/var/lib/tabs/data
TABS_RESOURCES=$OPT/current
PATH=/usr/local/bin:/usr/bin:/bin
TABS_EXEC=strict
TABS_DB_CORRUPT=stop
TABS_DRAIN_MS=600000
TABS_HOLD_FILE=/run/tabs/hold
TABS_TLS=1
TABS_TAILNET_IFACE=tailscale0
ENV
  # Only once there is data: with it, a server that finds an empty folder stops instead of starting over.
  [ -z "$1" ] || echo TABS_REQUIRE_DATA=1
}

have_data() { if [ -e /var/lib/tabs/data/server.db ]; then echo 1; fi; }

step_start() {
  step 'The data folder and the first start'
  server_env "$(have_data)" | put 0640 root:tabs "$ETC/server.env"
  if [ -n "$DRY" ]; then
    say '  + tabs-server init (as tabs): the empty data folder, the server key and the backup passphrase'
    say '  + then TABS_REQUIRE_DATA=1 in server.env'
    run systemctl enable --now tabs-server.service
    return
  fi
  if [ -z "$(have_data)" ] && has_command init; then
    tabs-server init
    server_env "$(have_data)" | put 0640 root:tabs "$ETC/server.env"
  fi
  # Node reads the computer's time zone once, when it starts.
  if outdated tabs-server.service "$ETC/server.env" "$UNITS/tabs-server.service" "$LOCALTIME"; then
    say '  Its settings or the time zone changed, so the server restarts. It first waits for running turns, up to 10 minutes.'
    systemctl restart tabs-server.service
  fi
  systemctl enable --quiet --now tabs-server.service
  local i
  for ((i = 0; i < 150; i++)); do
    if curl -fsS -m 5 -o /dev/null http://127.0.0.1:4000/health 2>/dev/null; then break; fi
    sleep 2
  done
  [ "$i" -lt 150 ] || die 'the server did not answer in 5 minutes. See: journalctl -u tabs-server'
  has_command init || later 'this release has no "init": there is no server key or backup passphrase yet'
  # For the next start.
  server_env "$(have_data)" | put 0640 root:tabs "$ETC/server.env"
  say '  The server answers.'
}

# ---- 8 and 9: alerts and recovery ----

step_alerts() {
  step 'Alerts and backups'
  local url
  url=$(sed -n 's/^HEALTH_PING_URL=//p' "$ETC/host.env" 2>/dev/null || true)
  if [ -n "$url" ]; then
    say '  The outside health check is set.'
  else
    say '  A service outside this server emails you when it goes quiet: make a check at https://healthchecks.io with a period of 1 minute and a grace time of 5.'
    while :; do
      ask 'Its ping address (https://...), or nothing to do this later' ''
      if [ -z "$ANSWER" ] || [[ $ANSWER =~ ^https://[A-Za-z0-9./_-]+$ ]]; then break; fi
      say '  That is not an https address.'
    done
    if [ -n "$ANSWER" ]; then
      printf 'url = "%s"\n' "$ANSWER" | run curl -K - -fsS -m 15 -o /dev/null || die 'that address did not answer. Run this again with the right one.'
      printf 'HEALTH_PING_URL=%s\n' "$ANSWER" | put 0640 root:tabs "$ETC/host.env"
    else
      later "no outside health check: nobody is told when this server goes down. Run this again with a ping address: sudo $SETUP"
    fi
  fi
  later 'in the app, turn on phone alerts and off-site backups, send a test alert, and run one backup'
}

step_sheet() {
  step 'Recovery sheet'
  if [ -n "$DRY" ]; then say '  + tabs-server sheet (as tabs): prints it and asks for two of its values'; return; fi
  if has_command sheet; then tabs-server sheet; else later 'this release has no "sheet": without the backup passphrase kept somewhere else, a lost server is lost data'; fi
}

# ---- 10 to 13: closing the public side ----

step_firewall() {
  step 'Close the public side'
  local address
  if systemctl is-enabled --quiet tabs-firewall@guard.service 2>/dev/null; then
    run systemctl reload-or-restart tabs-firewall@guard.service
    say '  Already closed.'
    return
  fi
  address=$(ts ip -4 2>/dev/null | head -n 1 || true)
  # The timer first: whatever happens next, the rules go away by themselves.
  run systemctl restart tabs-firewall-undo.timer
  run systemctl reload-or-restart tabs-firewall@guard.service
  say '  From now on only your devices, over Tailscale, can open a connection. This session stays.'
  say '  If you do nothing, the rules are taken back in 10 minutes.'
  say
  say '  Leave this open. In a NEW terminal on your computer, type:'
  say "    ssh tabs-admin@${address:-<address>}"
  say '    sudo tabs-server keep-firewall'
  say
  if [ -n "$DRY" ]; then return; fi
  say '  Waiting for that...'
  while ! systemctl is-enabled --quiet tabs-firewall@guard.service 2>/dev/null; do
    nft list table inet tabs_guard >/dev/null 2>&1 || die 'nobody confirmed, so the rules were taken back and SSH is open as before. Check that your computer is on the tailnet and in the list from step 5, then run this again.'
    sleep 2
  done
  say '  Confirmed.'
}

step_ssh() {
  step 'SSH: only tabs-admin, only with a key'
  local name status
  # 01: the first value wins, and the image's own file turns passwords on.
  put 0644 root:root /etc/ssh/sshd_config.d/01-tabs.conf <<'SSHD'
AllowUsers tabs-admin
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
SSHD
  if [ -z "$DRY" ]; then mkdir -p /run/sshd; sshd -t || { rm -f /etc/ssh/sshd_config.d/01-tabs.conf; die 'SSH refused its new settings, so they were removed.'; }; fi
  run systemctl try-reload-or-restart ssh.service
  # The provider's first password came by email. The web console takes tabs-admin's from now on.
  while IFS=: read -r name _; do
    status=$(passwd -S "$name" 2>/dev/null | cut -d' ' -f2 || true)
    if [ "$status" = P ] && [ "$name" != tabs-admin ]; then run passwd --quiet --lock "$name"; fi
  done < <(getent passwd)
}

step_pair() {
  step 'Pair the coding account, your computer and your phone'
  local out code release join
  release=$(readlink -f "$OPT/current" 2>/dev/null || true)
  join=$release/daemon/cli.mjs
  if [ -n "$DRY" ]; then
    say '  + tabs-server pair --runner, then as tabs-work: join http://127.0.0.1:4000 with that code'
    run systemctl enable --now tabs-worker.service
    say '  + tabs-server pair --owner, then tabs-server pair --phone'
  else
    if tabs-server as tabs-work test -s /home/tabs-work/.boathouse/daemon-servers.json; then
      say '  The coding account is paired.'
    elif ! has_command pair || [ ! -f "$join" ]; then
      later 'this release cannot pair the coding account, so coding sessions do not run yet'
    elif out=$(tabs-server pair --runner --bind --yes --label 'Coding account' 2>"$TMP/pair"); then
      code=$(sed -n 's/^ *Code: *\([0-9][0-9]*\) *$/\1/p' <<<"$out")
      # It ends with 3 when it saved the server and started nothing, which is what is wanted: systemd starts it.
      tabs-server work "$release/node/bin/node" "$join" join http://127.0.0.1:4000 "$code" --no-start </dev/null >"$TMP/join" 2>&1 || true
      tabs-server as tabs-work test -s /home/tabs-work/.boathouse/daemon-servers.json || { cat "$TMP/join" >&2; die 'the coding account could not pair.'; }
      say '  The coding account is paired.'
    else
      later "the coding account is not paired: $(head -n 1 "$TMP/pair")" # what it prints before it asks the server is on stdout
    fi
    # Sessions run on while it restarts.
    if outdated tabs-worker.service "$UNITS/tabs-worker.service"; then systemctl restart tabs-worker.service; fi
    systemctl enable --quiet --now tabs-worker.service
    if has_command pair; then
      say '  A code works once, for 5 minutes. Have Tabs open on your computer.'
      if agree 'Pair your computer now?'; then tabs-server pair --owner --bind; fi
      if agree 'Pair your phone now?'; then tabs-server pair --phone --bind; fi
    else
      later 'this release has no "pair", so no app can connect yet'
    fi
  fi
  # Everything else that starts by itself: the health check, the nightly restart, and what later releases add.
  local units=("$HERE"/units/*)
  start_units "${units[@]##*/}"
}

step_doctor() {
  step 'Check everything'
  later 'sign in to the coding tools: sudo tabs-server work claude auth login, and: sudo tabs-server work codex login --device-auth'
  run tabs-server doctor || true
  say
  say 'Still to do before real data goes on this server:'
  local t
  for t in "${TODO[@]}"; do say "  - $t"; done
  if [ -e /run/reboot-required ]; then say '  - an update wants a restart: it happens by itself at 04:30, or run: sudo reboot'; fi
}

main() {
  local u
  while [ $# -gt 0 ]; do
    case $1 in
      --dry-run) DRY=1 ;;
      --not-fresh) NOT_FRESH=1 ;;
      --files) FILES_ONLY=1 ;;
      --release) RELEASE=${2:?--release needs a folder}; shift ;;
      --key) KEY=${2:?--key needs a file}; shift ;;
      --work-disk) WORK_GB=${2:?--work-disk needs a number of GB}; shift ;;
      -h | --help) sed -n '2,/^set /p' "${BASH_SOURCE[0]}" | sed '$d; s/^# \{0,1\}//'; say 'Options: --dry-run (print every change, make none), --work-disk <GB> (default 40), --not-fresh, --files (after an update: only put this folder'"'"'s files in place and turn on what is new)'; return ;;
      *) die "unknown option $1. See --help." ;;
    esac
    shift
  done
  [[ $WORK_GB =~ ^[1-9][0-9]*$ ]] || die '--work-disk is a whole number of GB.'
  [ -n "$DRY" ] || [ "$(id -u)" = 0 ] || die 'run this with sudo.'
  trap 'failed "$BASH_COMMAND"' ERR
  trap 'rm -rf "$TMP"' EXIT
  TMP=$(mktemp -d)
  umask 022
  if [ -n "$DRY" ]; then say 'Dry run: this prints every change and makes none.'; fi

  if [ -n "$FILES_ONLY" ]; then
    [ -n "$DRY" ] || [ -e "$ETC/setup.env" ] || die 'this server was not set up yet. Run setup.sh without --files.'
    check_folder
    update_files
    install_files
    sandbox_profile
    run systemctl reload-or-restart tabs-firewall@accounts.service
    if systemctl is-enabled --quiet tabs-firewall@guard.service 2>/dev/null; then run systemctl reload-or-restart tabs-firewall@guard.service; fi
    # Only what this server did not have: a service that somebody turned off stays off.
    start_units "${NEW_UNITS[@]}"
    for u in tabs-server.service tabs-worker.service; do
      if [ -z "$DRY" ] && outdated "$u" "$UNITS/$u"; then say "$u still runs with its old settings. The new ones apply after: sudo systemctl restart $u"; fi
    done
    return
  fi

  check_folder
  check_computer
  step_time
  step_packages
  step_accounts
  step_tools
  step_tailnet
  step_release
  step_start
  step_alerts
  step_sheet
  step_firewall
  step_ssh
  step_pair
  step_doctor
}

# Sourced by its test, which calls the parts that need no root.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then main "$@"; fi
