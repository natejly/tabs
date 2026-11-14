import XCTest
@testable import BoathouseKit

final class ProtocolFixtureTests: XCTestCase {
    static var fixtures: URL {
        // .../ios/BoathouseKit/Tests/BoathouseKitTests/<this file> -> repo root is four levels up
        var u = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { u.deleteLastPathComponent() }
        return u.appendingPathComponent("packages/protocol/fixtures")
    }

    func testEveryFixtureDecodesAndNoEntryIsUnknown() throws {
        let dir = Self.fixtures
        guard FileManager.default.fileExists(atPath: dir.path) else { throw XCTSkip("no fixtures at \(dir.path) yet") }
        let files = (FileManager.default.enumerator(at: dir, includingPropertiesForKeys: nil)?.allObjects as? [URL] ?? []).filter { $0.pathExtension == "json" }
        XCTAssertFalse(files.isEmpty)
        var entries = 0
        for f in files {
            let data = try Data(contentsOf: f)
            let name = f.lastPathComponent.lowercased()
            if f.path.contains("/entries/") {
                let list: [Entry] = try (try? JSONDecoder().decode([Entry].self, from: data)) ?? [JSONDecoder().decode(Entry.self, from: data)]
                for e in list {
                    entries += 1
                    if case .unknown(let k) = e.body { XCTFail("\(f.lastPathComponent) decoded to .unknown(\(k))") }
                }
            } else if name.hasPrefix("agent") {
                let list: [Agent] = try (try? JSONDecoder().decode([Agent].self, from: data)) ?? [JSONDecoder().decode(Agent.self, from: data)]
                XCTAssertFalse(list.isEmpty)
            }
        }
        XCTAssertGreaterThan(entries, 0)
    }

    func testWidgetCardDecodes() throws {
        let json = #"{"kind":"widget","type":"x.y","fallback":"f","card":{"title":"T"}}"#
        guard case .widget(let w) = try JSONDecoder().decode(EntryBody.self, from: Data(json.utf8)) else { return XCTFail("not a widget") }
        XCTAssertNotNil(w.card)
        XCTAssertEqual(WidgetCardModel(card: w.card)?.title, "T")
    }

    // Hand-written samples in the TS shapes, so decoding is covered even without the generated fixtures.
    func testInlineSamplesDecode() throws {
        let samples: [(String, String)] = [
            ("user_message", #"{"kind":"user_message","text":"hi","initiator":"user","steering":true,"attachments":[{"id":"a","name":"x.pdf","kind":"pdf","size":3}]}"#),
            ("assistant_text", #"{"kind":"assistant_text","text":"yo","streaming":false,"proactive":{"source":"routine","why":"daily"}}"#),
            ("thinking", #"{"kind":"thinking","summary":"hmm","streaming":false}"#),
            ("tool_call", #"{"kind":"tool_call","toolUseId":"t","name":"host_shell","input":{"command":"ls"},"status":"done","startedAt":1}"#),
            ("approval", #"{"kind":"approval","approvalId":"p","toolUseId":"t","surface":"host_shell","title":"Run","summary":"ls","detail":"ls","status":"pending","expiresAt":1.5e12,"unattended":true,"actionHash":"abc","rule":"r"}"#),
            ("routine_event", #"{"kind":"routine_event","routineId":"r","name":"n","event":"fired"}"#),
            ("routine_report", #"{"kind":"routine_report","routineId":"r","name":"n","text":"done"}"#),
            ("task_event", #"{"kind":"task_event","taskId":"t","taskKind":"shell","title":"x","event":"started"}"#),
            ("document", #"{"kind":"document","documentId":"d","title":"T"}"#),
            ("artifact", #"{"kind":"artifact","type":"canvas","id":"c","title":"T","version":2}"#),
            ("outbox", #"{"kind":"outbox","id":"o","pluginId":"google","summary":"s","dueAt":1,"status":"held","from":{"email":"a@b.c","color":"blue"}}"#),
            ("widget", #"{"kind":"widget","pluginId":"p","type":"core.confirm","data":{"a":[1,2]},"fallback":"f","state":"active"}"#),
            ("widget", #"{"kind":"widget","pluginId":"google","type":"google.email","data":{},"fallback":"f","card":{"title":"T","lines":["l"],"rows":[],"actions":[]}}"#),
            ("error", #"{"kind":"error","message":"boom"}"#),
            ("notice", #"{"kind":"notice","text":"n"}"#),
            ("event_line", #"{"kind":"event_line","text":"New routine “Morning digest”","open":{"kind":"routine","id":"r"}}"#),
            ("digest", #"{"kind":"digest","items":[{"entryId":"e","source":"s","why":"w","preview":"p"}]}"#),
            ("plan", #"{"kind":"plan","todos":[{"content":"c","status":"pending"}]}"#),
            ("crew_event", #"{"kind":"crew_event","type":"handoff","botId":"b","text":"check the flights"}"#),
            ("suggestion", #"{"kind":"suggestion","suggestionId":"s","suggestionKind":"skill","payload":{"kind":"skill","name":"n"},"title":"t","reason":"r","status":"open"}"#),
        ]
        for (kind, body) in samples {
            let json = #"{"seq":1,"updatedSeq":1,"entryId":"e","agentId":"a","sessionId":"s","body":\#(body),"createdAt":1}"#
            let e = try JSONDecoder().decode(Entry.self, from: Data(json.utf8))
            XCTAssertEqual(e.body.kind, kind)
            if case .unknown = e.body { XCTFail("\(kind) fell back to unknown") }
            // round trip through the cache encoding
            let again = try JSONDecoder().decode(Entry.self, from: JSONEncoder().encode(e))
            XCTAssertEqual(again, e, kind)
        }
    }

    func testUnknownKindNeverThrows() throws {
        let json = #"{"seq":1,"entryId":"e","agentId":"a","body":{"kind":"hologram","x":1},"createdAt":1}"#
        let e = try JSONDecoder().decode(Entry.self, from: Data(json.utf8))
        XCTAssertEqual(e.body, .unknown(kind: "hologram"))
        XCTAssertEqual(e.updatedSeq, 1)
        let list = try JSONDecoder().decode(TranscriptResponse.self, from: Data(#"{"entries":[\#(json)]}"#.utf8))
        XCTAssertEqual(list.entries.count, 1)
    }

    func testMalformedKnownKindFallsBackToUnknown() throws {
        let json = #"{"seq":1,"entryId":"e","agentId":"a","body":{"kind":"approval"},"createdAt":1}"#
        XCTAssertEqual(try JSONDecoder().decode(Entry.self, from: Data(json.utf8)).body, .unknown(kind: "approval"))
    }

    func testAgentAndCrewsDecode() throws {
        let a = try JSONDecoder().decode(Agent.self, from: Data(#"{"id":"x","name":"Mail","status":"waiting","kind":"bot","isMain":false,"futureField":1}"#.utf8))
        XCTAssertEqual(a.status.call, "Needs you")
        let s = try JSONDecoder().decode(CrewsState.self, from: Data(#"{"crews":[{"id":"c","name":"C","memberIds":["x"]}],"layout":{"order":["c"],"pins":[],"members":{"c":["x"]}}}"#.utf8))
        XCTAssertEqual(s.layout.members["c"], ["x"])
    }

    func testUpsertKeepsNewestAndOrdersBySeq() {
        func e(_ seq: Int, _ upd: Int, _ id: String, _ t: String) -> Entry { Entry(seq: seq, updatedSeq: upd, entryId: id, agentId: "a", body: .notice(NoticeBody(text: t))) }
        let out = upsertEntries([e(1, 1, "a", "old"), e(2, 2, "b", "b")], [e(1, 3, "a", "new"), e(0, 0, "z", "z")])
        XCTAssertEqual(out.map(\.entryId), ["z", "a", "b"])
        XCTAssertEqual(out[1].body, .notice(NoticeBody(text: "new")))
    }
}
