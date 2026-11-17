// Shared by boathouse-act and boathouse-computeruse (compiled together, see scripts/build-sck.mjs and appleStt.ts).
import Foundation
import CoreGraphics

func screenLocked() -> Bool {
  guard let d = CGSessionCopyCurrentDictionary() as? [String: Any] else { return false }
  return (d["CGSSessionScreenIsLocked"] as? Bool) == true || (d["CGSSessionScreenIsLocked"] as? Int) == 1
}
