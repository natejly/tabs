import CoreGraphics
import XCTest
@testable import NotchCore

final class WireLayoutTests: XCTestCase {
  func member(_ id: String, _ state: String = "running", extra: String = "") -> String {
    let card = state == "needs" ? "\"approvalId\":\"ap_\(id)\",\"approvals\":2" : "\"approvalId\":null,\"approvals\":0"
    return "{\"id\":\"\(id)\",\"name\":\"Name \(id)\",\"shape\":\"drop\",\"color\":\"#5DB4F6\",\"mood\":\"working\",\"state\":\"\(state)\",\"phrase\":\"Reading the web\",\"startedAt\":1700000000000,\"endedAt\":null,\"workers\":1,\(card)\(extra)}"
  }
  func state(crew: [String] = [], voice: String = "{\"mode\":\"off\"}", v: Int = 2) -> String {
    "{\"v\":\(v),\"op\":\"state\",\"voice\":\(voice),\"meeting\":{\"recording\":false,\"transcribing\":false,\"startedAt\":null},\"crew\":[\(crew.joined(separator: ","))]}"
  }

  func testDecodesV2State() {
    guard case .state(let s)? = Wire.decode(state(crew: [member("a"), member("b", "needs")], voice: "{\"mode\":\"call\",\"muted\":true,\"level\":0.4,\"partial\":\"turn it up\"}")) else { return XCTFail("did not decode") }
    XCTAssertEqual(s.crew.map(\.id), ["a", "b"])
    XCTAssertEqual(s.crew[1].state, .needs)
    XCTAssertEqual(s.crew[1].approvalId, "ap_b")
    XCTAssertEqual(s.crew[0].workers, 1)
    XCTAssertEqual(s.voice, VoiceInfo(mode: .call, muted: true, level: 0.4, partial: "turn it up"))
  }

  func testCrewmateFieldsDecodeWithDefaults() {
    guard case .state(let s)? = Wire.decode(state(crew: [member("a"), member("b").replacingOccurrences(of: "\"shape\":\"drop\",\"color\":\"#5DB4F6\",\"mood\":\"working\",", with: ""), member("c", "needs").replacingOccurrences(of: "\"mood\":\"working\"", with: "\"mood\":\"warp\"").replacingOccurrences(of: "\"drop\"", with: "\"cube\""), member("d").replacingOccurrences(of: "\"shape\":\"drop\",\"color\":\"#5DB4F6\",\"mood\":\"working\",", with: "\"avatar\":{\"color\":\"#f08a7e\",\"pattern\":\"chevron\"},")])) else { return XCTFail("did not decode") }
    XCTAssertEqual(s.crew[0].shape, .drop)
    XCTAssertEqual(s.crew[0].mood, .working)
    XCTAssertEqual(s.crew[0].color, "#5DB4F6")
    // an old sender: lavender squircle, mood from state
    XCTAssertEqual(s.crew[1].shape, .squircle)
    XCTAssertEqual(s.crew[1].mood, .working)
    XCTAssertEqual(s.crew[1].color, CrewMember.defaultColor)
    // unknown shape and mood from a newer sender fall back instead of dropping the Bot
    XCTAssertEqual(s.crew[2].shape, .squircle)
    XCTAssertEqual(s.crew[2].mood, .waiting)
    // the v1 avatar color still colors the character
    XCTAssertEqual(s.crew[3].color, "#f08a7e")
    XCTAssertNil(Wire.decode(state(crew: [member("a").replacingOccurrences(of: "\"mood\":\"working\"", with: "\"mood\":\"working\",\"x\":1").replacingOccurrences(of: "#5DB4F6", with: "blue")])))
  }

  func testEveryVoiceModeDecodes() {
    for m in ["off", "listening", "speaking", "call", "dictating", "wake-armed"] {
      guard case .state(let s)? = Wire.decode(state(voice: "{\"mode\":\"\(m)\"}")) else { return XCTFail(m) }
      XCTAssertEqual(s.voice.mode.rawValue, m)
    }
  }

  func testVersionMismatchFailsSafe() {
    XCTAssertEqual(Wire.decode(state(v: 1)), .versionMismatch)
    XCTAssertEqual(Wire.decode("{\"v\":3,\"op\":\"quit\"}"), .versionMismatch)
    XCTAssertEqual(Wire.decode("{\"v\":2,\"op\":\"quit\"}"), .quit)
  }

  func testRejectsBadFields() {
    XCTAssertNil(Wire.decode("not json"))
    XCTAssertNil(Wire.decode("{\"op\":\"quit\"}"))
    XCTAssertNil(Wire.decode(state(voice: "{\"mode\":\"shout\"}")))
    XCTAssertNil(Wire.decode(state(voice: "{\"mode\":\"call\",\"level\":2}")))
    XCTAssertNil(Wire.decode(state(voice: "{\"mode\":\"call\",\"partial\":\"a\\nb\"}")))
    XCTAssertNil(Wire.decode(state(crew: [member("a", "napping")])))
    XCTAssertNil(Wire.decode(state(crew: [member("a"), member("a")])))
    XCTAssertNil(Wire.decode(state(crew: (0..<7).map { member("b\($0)") })))
    XCTAssertNil(Wire.decode(state(crew: [member("a").replacingOccurrences(of: "#5DB4F6", with: "red")])))
    XCTAssertNil(Wire.decode(state(crew: [member("a").replacingOccurrences(of: "\"phrase\":\"Reading the web\"", with: "\"phrase\":\"\"")])))
    XCTAssertNil(Wire.decode(state(crew: [member("a", "needs").replacingOccurrences(of: "\"approvals\":2", with: "\"approvals\":0")])))
    XCTAssertNil(Wire.decode("{\"v\":2,\"op\":\"state\",\"voice\":{\"mode\":\"off\"},\"meeting\":{\"recording\":false,\"transcribing\":false,\"startedAt\":null}}")) // v1-shaped: no crew
    XCTAssertNil(Wire.decode("{\"v\":2,\"op\":\"flash\",\"text\":\"hi\",\"ms\":-1}"))
    XCTAssertNil(Wire.decode("{\"v\":2,\"op\":\"status\",\"text\":\"a\\u2028b\"}"))
  }

  func testOtherOps() {
    XCTAssertEqual(Wire.decode("{\"v\":2,\"op\":\"settings\",\"hideFullscreen\":true,\"fallback\":false,\"display\":\"12\"}"), .settings(hideFullscreen: true, fallback: false, display: "12"))
    XCTAssertEqual(Wire.decode("{\"v\":2,\"op\":\"flash\",\"text\":\"Opened Calendar\",\"ms\":9999999}"), .flash("Opened Calendar", ms: 120_000))
    XCTAssertEqual(Wire.decode("{\"v\":2,\"op\":\"status\",\"text\":\"Listening\"}"), .status("Listening"))
    XCTAssertEqual(Wire.decode("{\"v\":2,\"op\":\"reply\",\"text\":\"On it.\"}"), .reply("On it."))
  }

  func crew(_ states: [CrewState]) -> [CrewMember] {
    states.enumerated().map { CrewMember(id: "b\($0.offset)", name: "B\($0.offset)", state: $0.element, phrase: "x", startedAt: 1000, approvalId: $0.element == .needs ? "a" : nil, approvals: $0.element == .needs ? 1 : 0) }
  }

  func testSectionsCapAtFourWithMore() {
    let s = CrewLayout.sections(crew([.running, .running, .running, .running, .running, .done]))
    XCTAssertEqual(s.working.rows.count, 4)
    XCTAssertEqual(s.working.more, 1)
    XCTAssertEqual(s.finished.rows.count, 1)
    XCTAssertTrue(s.needs.rows.isEmpty)
    XCTAssertTrue(CrewLayout.sections([]).isEmpty)
  }

  func testRowsKeepPlaceWhileFrozen() {
    let a = crew([.running, .running, .running])
    let prev = a.map(\.id)
    var changed = a
    changed.swapAt(0, 2) // main re-sorted
    XCTAssertEqual(CrewLayout.ordered(previous: prev, crew: changed, frozen: true).map(\.id), prev)
    XCTAssertEqual(CrewLayout.ordered(previous: prev, crew: changed, frozen: false).map(\.id), changed.map(\.id))
    // A row added: re-sorts even when frozen.
    let added = changed + [CrewMember(id: "new", name: "N", state: .running, phrase: "x")]
    XCTAssertEqual(CrewLayout.ordered(previous: prev, crew: added, frozen: true).map(\.id), added.map(\.id))
  }

  func testRightIndicatorPriority() {
    let live = VoiceInfo(mode: .call, level: 0.3)
    let meet = MeetingInfo(recording: true, startedAt: 5)
    XCTAssertEqual(CrewLayout.rightIndicator(crew: crew([.needs, .running]), voice: live, meeting: meet), .needs(1))
    XCTAssertEqual(CrewLayout.rightIndicator(crew: crew([.needs]), voice: live, meeting: meet, flash: "Opened Calendar"), .text("Opened Calendar", dot: false))
    XCTAssertEqual(CrewLayout.rightIndicator(crew: [], voice: VoiceInfo(), meeting: MeetingInfo(), status: "Listening"), .text("Listening", dot: true))
    XCTAssertEqual(CrewLayout.rightIndicator(crew: crew([.running]), voice: live, meeting: meet), .voice(level: 0.3, live: true))
    XCTAssertEqual(CrewLayout.rightIndicator(crew: crew([.running]), voice: VoiceInfo(), meeting: meet), .meeting(startedAt: 5))
    XCTAssertEqual(CrewLayout.rightIndicator(crew: crew([.running]), voice: VoiceInfo(mode: .wakeArmed), meeting: MeetingInfo()), .work(bots: 1))
    XCTAssertEqual(CrewLayout.rightIndicator(crew: crew([.running, .running, .done]), voice: VoiceInfo(), meeting: MeetingInfo()), .work(bots: 2))
    XCTAssertEqual(CrewLayout.rightIndicator(crew: crew([.done]), voice: VoiceInfo(), meeting: MeetingInfo()), .finished(error: false))
    XCTAssertEqual(CrewLayout.rightIndicator(crew: crew([.error]), voice: VoiceInfo(), meeting: MeetingInfo()), .finished(error: true))
    XCTAssertEqual(CrewLayout.rightIndicator(crew: crew([.error, .done]), voice: VoiceInfo(), meeting: MeetingInfo()), .finished(error: false))
    XCTAssertEqual(CrewLayout.rightIndicator(crew: [], voice: VoiceInfo(), meeting: MeetingInfo()), .none)
    XCTAssertEqual(EarLayout.words(.needs(2)), "Needs you")
    XCTAssertEqual(EarLayout.words(.work(bots: 3)), "Working 3")
  }

  func testNothingToShowMeansHidden() {
    XCTAssertFalse(CrewLayout.hasContent(crew: [], voice: VoiceInfo(mode: .wakeArmed), meeting: MeetingInfo(), flash: "", status: ""))
    XCTAssertTrue(CrewLayout.hasContent(crew: [], voice: VoiceInfo(mode: .dictating), meeting: MeetingInfo(), flash: "", status: ""))
  }

  func testEars() {
    XCTAssertEqual(EarLayout.leftWidth([]), 0)
    XCTAssertEqual(EarLayout.leftWidth(crew([.running])), EarLayout.mateSize)
    XCTAssertGreaterThan(EarLayout.leftWidth(crew([.running, .running, .running, .running])), EarLayout.leftWidth(crew([.running, .running, .running])))
    XCTAssertEqual(EarLayout.shown(crew([.running, .running, .running, .running, .running])).more, 2)
  }

  func testWords() {
    let now = Date(timeIntervalSince1970: 1_700_000_134)
    XCTAssertEqual(Words.clock(startedAtMs: 1_700_000_000_000, now: now), "2:14")
    XCTAssertEqual(Words.clock(startedAtMs: nil, now: now), "0:00")
    XCTAssertEqual(Words.ago(endedAtMs: 1_700_000_014_000, now: now), "2m ago")
    XCTAssertEqual(Words.ago(endedAtMs: 1_700_000_100_000, now: now), "just now")
    XCTAssertEqual(Words.since(endedAtMs: 1_700_000_014_000, now: now), "2m")
    XCTAssertEqual(Words.since(endedAtMs: 1_700_000_120_000, now: now), "now")
    XCTAssertEqual(Words.since(endedAtMs: 1_699_990_000_000, now: now), "2h")
  }

  func testPillRectIsOnlyThePill() {
    let frame = CGRect(x: 0, y: 0, width: 1512, height: 982)
    let notch = NotchGeometry.notchRect(frame: frame, auxLeftWidth: 656, auxRightWidth: 656, safeTop: 37, menubar: 37)
    XCTAssertEqual(notch.width, 200)
    let p = NotchGeometry.pillRect(notch: notch, left: 50, right: 40)
    XCTAssertEqual(p.width, 200 + 58 + 48 + 12)
    XCTAssertEqual(p.maxY, frame.maxY)
    XCTAssertLessThan(p.width, 340) // not a wide strip of the menu bar
  }

  func testCallFieldsDecodeAndMapToMoods() {
    let call = "{\"mode\":\"speaking\",\"phase\":\"speaking\",\"name\":\"Drip\",\"shape\":\"drop\",\"color\":\"#FF8A6B\",\"caption\":\"Dana at 2:00.\",\"startedAt\":1700000000000,\"level\":0.5}"
    guard case .state(let s)? = Wire.decode(state(voice: call)) else { return XCTFail("did not decode") }
    XCTAssertTrue(s.voice.showsMate)
    XCTAssertEqual(CallLook.mood(s.voice), .happy)
    XCTAssertEqual(CallLook.line(s.voice), "Dana at 2:00.")
    XCTAssertEqual(EarLayout.leftWidth([], voice: s.voice), EarLayout.callSize)
    var v = s.voice
    v.phase = .thinking; XCTAssertEqual(CallLook.mood(v), .thinking)
    v.muted = true; XCTAssertEqual(CallLook.mood(v), .sleepy); XCTAssertEqual(CallLook.status(v), "Muted")
    v.phase = .ended; XCTAssertEqual(CallLook.mood(v), .done)
    // an old sender (no call fields) stays the plain voice block
    guard case .state(let o)? = Wire.decode(state(voice: "{\"mode\":\"call\",\"level\":0.2}")) else { return XCTFail("did not decode") }
    XCTAssertFalse(o.voice.showsMate)
    XCTAssertEqual(CallLook.mood(o.voice), .thinking)
    // unknown phase and shape fall back; a bad color or an over-long caption drops the state
    guard case .state(let u)? = Wire.decode(state(voice: "{\"mode\":\"call\",\"phase\":\"warp\",\"shape\":\"cube\"}")) else { return XCTFail("did not decode") }
    XCTAssertNil(u.voice.phase); XCTAssertNil(u.voice.shape)
    XCTAssertNil(Wire.decode(state(voice: "{\"mode\":\"call\",\"color\":\"red\"}")))
    XCTAssertNil(Wire.decode(state(voice: "{\"mode\":\"call\",\"caption\":\"\(String(repeating: "x", count: 81))\"}")))
  }
}
