// boathouse-ptt: global fn (Globe) hold. stderr lines: READY, DOWN, UP, NEED_INPUT, ERR <sentence>.
// CGEventTap needs Accessibility. IOHIDRequestAccess prompts for Input Monitoring. Neither sends audio anywhere.
import Foundation
import CoreGraphics
import ApplicationServices

func say(_ s: String) {
  FileHandle.standardError.write((s + "\n").data(using: .utf8)!)
}

typealias HidReq = @convention(c) (Int32) -> Bool
if let h = dlopen("/System/Library/Frameworks/IOKit.framework/IOKit", RTLD_NOW),
   let sym = dlsym(h, "IOHIDRequestAccess") {
  _ = unsafeBitCast(sym, to: HidReq.self)(1) // kIOHIDRequestTypeListenEvent
}

let prompt = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
_ = AXIsProcessTrustedWithOptions(prompt)

let fnBit = CGEventFlags(rawValue: 1 << 23) // maskSecondaryFn, the fn / Globe modifier
let fnCode: Int64 = 63
var down = false
var port: CFMachPort?

func setDown(_ next: Bool) {
  if next == down { return }
  down = next
  say(next ? "DOWN" : "UP")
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
