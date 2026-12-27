# Turns "which devices may connect" into the firewall's list. Input: `tailscale status --json`, or nothing when Tailscale does not answer.
#   devices.py all | <Tailscale address or name>...   prints devices.nft
#   devices.py --mine                                 prints the owner's other devices, one "name address" a line
import ipaddress
import json
import sys

V4 = ipaddress.ip_network("100.64.0.0/10")
V6 = ipaddress.ip_network("fd7a:115c:a1e0::/48")

try:
    status = json.load(sys.stdin)
except ValueError:
    status = {}


def name(peer):
    return (peer.get("DNSName") or "").split(".")[0] or peer.get("HostName") or "?"


def tailnet(text):
    try:
        a = ipaddress.ip_address(text)
    except ValueError:
        return None
    return a if a in (V4 if a.version == 4 else V6) else None


peers = [p for p in (status.get("Peer") or {}).values() if p.get("TailscaleIPs")]
args = sys.argv[1:]
if args == ["--mine"]:
    self = status.get("Self") or {}
    for p in peers:
        # A tagged computer belongs to a placeholder account, which every other tagged one shares: that says nothing about the owner.
        if not self.get("Tags") and p.get("UserID") == self.get("UserID"):
            print(name(p), p["TailscaleIPs"][0])
    raise SystemExit
if not args:
    raise SystemExit("devices.py: which devices?")

found, notes = [], []
if args == ["all"]:
    found = [V4, V6]
    notes = ["every device on the tailnet (its policy decides)"]
else:
    for a in args:
        address = tailnet(a)
        hits = [p for p in peers if (a in p["TailscaleIPs"] if address else a.lower() == name(p).lower())]
        if hits:
            # Both addresses of a device: a connection by name may use either.
            ips = [ipaddress.ip_address(x) for p in hits for x in p["TailscaleIPs"]]
            notes += [n for n in (" ".join([name(p), *p["TailscaleIPs"]]) for p in hits) if n not in notes]
        elif address:
            ips = [address]
            notes.append(f"{address} (not on the tailnet now)" if status else f"{address} (only this address: Tailscale did not answer)")
        elif not status:
            raise SystemExit(f'Tailscale did not answer, so "{a}" cannot be looked up. "sudo tailscale status" says why. Until it works, use Tailscale addresses (100.x.y.z).')
        else:
            raise SystemExit(f'"{a}" is not a device on your tailnet. Use its Tailscale address (100.x.y.z) or its name, or "all".')
        found += [i for i in ips if i not in found]

for n in notes:
    # Names come from the devices themselves; one line of plain characters, so nothing in them can become a rule.
    print("# " + "".join(c for c in n if c.isalnum() or c in " .:()-_,/"))
for v in (4, 6):
    group = [str(i) for i in found if i.version == v]
    if group:
        print(f"add element inet tabs_guard devices{v} {{ {', '.join(group)} }}")
