// boathouse-ptt: global fn (Globe) hold. stderr lines: READY, DOWN, UP, NEED_INPUT, ERR <sentence>.
// NEED_INPUT until Input Monitoring is granted, then READY. Nothing here sends audio anywhere.
import Foundation
import CoreGraphics
import ApplicationServices

func say(_ s: String) {
  FileHandle.standardError.write((s + "\n").data(using: .utf8)!)
}

// die-with-parent:begin
// The app holds our stdin open; EOF means it is gone (quit, crash or SIGKILL), so exit instead of orphaning to PID 1.
Thread.detachNewThread {
  while true {
    var b = [UInt8](repeating: 0, count: 64)
    if read(0, &b, 64) <= 0 { exit(0) }
  }
}
// die-with-parent:end

func allowed() -> Bool { CGPreflightListenEventAccess() || AXIsProcessTrusted() }

let fnBit = CGEventFlags(rawValue: 1 << 23) // maskSecondaryFn, the fn / Globe modifier
let fnCode: Int64 = 63
var down = false
var port: CFMachPort?

func setDown(_ next: Bool) {
  if next == down { return }
  down = next
  say(next ? "DOWN" : "UP")
}

if !allowed() {
  _ = CGRequestListenEventAccess()
  say("NEED_INPUT")
  while !allowed() { sleep(2) }
}

let mask = CGEventMask((1 << CGEventType.flagsChanged.rawValue) | (1 << CGEventType.keyDown.rawValue) | (1 << CGEventType.keyUp.rawValue))
guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly, eventsOfInterest: mask, callback: { _, type, event, _ in
  if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput, let p = port { CGEvent.tapEnable(tap: p, enable: true) }
  let code = event.getIntegerValueField(.keyboardEventKeycode)
  let flags = event.flags
  if type == .keyDown || type == .keyUp {
    if code == fnCode { setDown(type == .keyDown) }
  } else if flags.contains(fnBit) || (code == fnCode && type == .flagsChanged && flags.contains(fnBit)) {
    setDown(true)
  } else if type == .flagsChanged && code == fnCode {
    setDown(false)
  } else if type == .flagsChanged && !flags.contains(fnBit) && down {
    setDown(false)
  }
  return Unmanaged.passUnretained(event)
}, userInfo: nil) else {
  say("NEED_INPUT")
  exit(0)
}
port = tap
let src = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
CFRunLoopAddSource(CFRunLoopGetCurrent(), src, .commonModes)
CGEvent.tapEnable(tap: tap, enable: true)
say("READY")
CFRunLoopRun()
