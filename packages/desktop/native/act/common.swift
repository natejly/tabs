// Shared by boathouse-act and boathouse-computeruse (compiled together, see scripts/build-sck.mjs and appleStt.ts).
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
