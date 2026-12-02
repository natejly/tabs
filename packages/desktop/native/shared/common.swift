// Shared helper code, compiled into boathouse-computeruse (see scripts/build-sck.mjs). It was shared with the archived boathouse-act helper (git tag archive/voice-2026-11-26).
import Foundation
import CoreGraphics

func screenLocked() -> Bool {
  guard let d = CGSessionCopyCurrentDictionary() as? [String: Any] else { return false }
  return (d["CGSSessionScreenIsLocked"] as? Bool) == true || (d["CGSSessionScreenIsLocked"] as? Int) == 1
}

/// Locked, or this login session is not the one on the console (fast user switching): nothing may act on the screen then.
func screenUnavailable() -> Bool {
  if screenLocked() { return true }
  guard let d = CGSessionCopyCurrentDictionary() as? [String: Any] else { return false }
  return (d["kCGSSessionOnConsoleKey"] as? Bool) == false || (d["kCGSSessionOnConsoleKey"] as? Int) == 0
}
