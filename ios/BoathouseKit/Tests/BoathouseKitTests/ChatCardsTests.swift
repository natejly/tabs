import XCTest
@testable import BoathouseKit

final class ChatCardsTests: XCTestCase {
    private func entry(_ id: String, _ seq: Int, _ body: String) throws -> Entry {
        let json = #"{"seq":\#(seq),"entryId":"\#(id)","agentId":"a","body":\#(body),"createdAt":1}"#
        return try JSONDecoder().decode(Entry.self, from: Data(json.utf8))
    }

    func testCardAnswerIsHidden() throws {
        let answer = try entry("u", 1, #"{"kind":"user_message","text":"[Answered \"Which calendar should I use?\"] Personal (natejly@gmail.com)","initiator":"user"}"#)
        let hi = try entry("h", 2, #"{"kind":"user_message","text":"hello","initiator":"user"}"#)
        XCTAssertTrue(Visibility.isCardAnswer("[Answered \"Which calendar should I use?\"] Personal (natejly@gmail.com)"))
        XCTAssertFalse(Visibility.isShown(answer))
        XCTAssertEqual(Visibility.feed([answer, hi]).map(\.entryId), ["h"])
    }

    func testEventWhen() {
        let utc = TimeZone(secondsFromGMT: 0)!
        XCTAssertEqual(EventWhen.line(start: "2026-10-25", end: "2026-10-26", allDay: true, zone: utc), "Sun, Oct 25 · All day")
        XCTAssertEqual(EventWhen.line(start: "2026-10-25T18:00:00Z", end: "2026-10-25T19:30:00Z", allDay: false, zone: utc), "Sun, Oct 25 · 6:00 PM – 7:30 PM")
        XCTAssertEqual(EventWhen.line(start: "2026-10-25T18:00:00Z", end: "2026-10-26T01:00:00Z", allDay: false, zone: utc), "Sun, Oct 25, 6:00 PM – Mon, Oct 26, 1:00 AM")
    }

    func testFoldedApprovalAndTag() throws {
        let title = "Text coaches about missing practice for Brain Co."
        let approval = try entry("p", 1, #"{"kind":"approval","approvalId":"p","surface":"outbound","title":"Send","summary":"s","status":"approved","decidedBy":"user","presentation":{"title":"Create event?","items":[{"primary":"\#(title)","secondary":"Sun, Oct 25"}]}}"#)
        let auto = try entry("q", 2, #"{"kind":"approval","approvalId":"q","surface":"outbound","title":"Send","summary":"s","status":"auto_approved","presentation":{"title":"Create event?","items":[{"primary":"Roadrunner"}]}}"#)
        let pending = try entry("r", 3, #"{"kind":"approval","approvalId":"r","surface":"outbound","title":"Send","summary":"s","status":"pending","presentation":{"title":"Create event?","items":[{"primary":"Later"}]}}"#)
        let event = try entry("e", 4, #"{"kind":"widget","type":"google.event","data":{"title":"\#(title)","start":"2026-10-25","end":"2026-10-26","allDay":true},"fallback":"Event","state":"active"}"#)
        let autoEvent = try entry("f", 5, #"{"kind":"widget","type":"google.event","data":{"title":"Roadrunner","start":"2026-10-25","end":"2026-10-26","allDay":true},"fallback":"Event","state":"active"}"#)
        let rows = [approval, auto, pending, event, autoEvent]
        XCTAssertEqual(Visibility.feed(rows).map(\.entryId), ["r", "e", "f"])
        XCTAssertEqual(ChatCards.event(eventBody(event))?.when, "Sun, Oct 25 · All day")
        XCTAssertEqual(ChatCards.approvedTag(title: title, entries: rows), "Approved")
        XCTAssertNil(ChatCards.approvedTag(title: "Roadrunner", entries: rows))
        XCTAssertEqual(ChatCards.approvedTag(title: "Later", entries: rows), nil)
        let renamed = try entry("g", 6, #"{"kind":"approval","approvalId":"g","toolUseId":"tu","surface":"outbound","title":"Send","summary":"s","status":"approved","decidedBy":"user","presentation":{"title":"Update event?","items":[{"primary":"Old name"}]}}"#)
        let renamedEvent = try entry("h", 7, #"{"kind":"widget","type":"google.event","toolUseId":"tu","data":{"title":"New name","start":"2026-10-25","end":"2026-10-26","allDay":true},"fallback":"Event","state":"active"}"#)
        XCTAssertEqual(Visibility.feed([renamed, renamedEvent]).map(\.entryId), ["h"])
        XCTAssertEqual(ChatCards.approvedTag(toolUseId: "tu", title: "New name", entries: [renamed, renamedEvent]), "Approved")
    }

    func testActivityNullMeansIdle() throws {
        let frame = try JSONDecoder().decode(LiveSync.Activity.self, from: Data(#"{"agentId":"a","line":null}"#.utf8))
        XCTAssertEqual(frame.agentId, "a")
        XCTAssertNil(frame.line)
        XCTAssertEqual(LiveSync.activity(frame.line).idle, true)
        XCTAssertNil(LiveSync.activity(frame.line).text)
        XCTAssertEqual(LiveSync.activity("Adding the practice and case…").text, "Adding the practice and case…")
        XCTAssertFalse(LiveSync.activity("Adding the practice and case…").idle)
        XCTAssertTrue(LiveSync.activity("  ").idle)
    }

    private func eventBody(_ e: Entry) -> JSONValue? {
        if case .widget(let w) = e.body { return w.data }
        return nil
    }
}
