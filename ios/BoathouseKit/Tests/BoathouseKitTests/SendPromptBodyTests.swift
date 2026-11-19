import XCTest
@testable import BoathouseKit

final class SendPromptBodyTests: XCTestCase {
    private func json(_ r: SendPromptRequest) throws -> [String: Any] {
        let e = JSONEncoder(); e.outputFormatting = [.sortedKeys]
        return try JSONSerialization.jsonObject(with: e.encode(r)) as! [String: Any]
    }

    func testPlainSendOmitsQueueAndEmptyLists() throws {
        let j = try json(SendPromptRequest(agentId: "a", messageId: "m", text: "hi"))
        XCTAssertEqual(j as NSDictionary, ["agentId": "a", "messageId": "m", "text": "hi"] as NSDictionary)
    }
    func testSteerSendsQueueFalse() throws {
        let j = try json(SendPromptRequest(agentId: "a", messageId: "m", text: "hi", mode: .steer))
        XCTAssertEqual(j["queue"] as? Bool, false)
    }
    func testQueueSendsQueueTrueWithImagesAndAttachments() throws {
        let j = try json(SendPromptRequest(agentId: "a", messageId: "m", text: "", images: [ImageInput(mediaType: "image/jpeg", dataBase64: "AA==")], attachments: ["x1"], mode: .queue))
        XCTAssertEqual(j["queue"] as? Bool, true)
        XCTAssertEqual((j["images"] as? [[String: String]])?.first, ["mediaType": "image/jpeg", "dataBase64": "AA=="])
        XCTAssertEqual(j["attachments"] as? [String], ["x1"])
    }
    func testResolveBody() throws {
        let d = try JSONEncoder().encode(ResolveApprovalRequest(resolution: .allowOnce, actionHash: "ab"))
        let j = try JSONSerialization.jsonObject(with: d) as! [String: String]
        XCTAssertEqual(j, ["resolution": "allow-once", "actionHash": "ab"])
        let r = try JSONEncoder().encode(MakeRuleRequest(actionHash: "ab"))
        XCTAssertEqual(String(data: r, encoding: .utf8), #"{"actionHash":"ab"}"#)
    }
    func testAgentPatchOmitsUnsetAndEncodesNullHours() throws {
        let p = AgentPatch(proactivity: Proactivity(heartbeat: .init(enabled: true, everyMinutes: 60), activeHours: nil, digestTime: nil))
        let j = try JSONSerialization.jsonObject(with: JSONEncoder().encode(p)) as! [String: Any]
        XCTAssertEqual(Set(j.keys), ["proactivity"])
        XCTAssertTrue((j["proactivity"] as! [String: Any])["activeHours"] is NSNull)
    }
    func testCreateBotAndCrewBodies() throws {
        let b = AgentPatch(name: "Mail", color: "#2BB3A3", instructions: "Triage", blade: "stripes")
        let j = try JSONSerialization.jsonObject(with: JSONEncoder().encode(b)) as! [String: Any]
        XCTAssertEqual(Set(j.keys), ["name", "instructions", "color", "blade"])
        let c = try JSONEncoder().encode(CrewCreate(name: "Ops", memberIds: ["a", "b"]))
        XCTAssertEqual(try JSONSerialization.jsonObject(with: c) as? NSDictionary, ["name": "Ops", "memberIds": ["a", "b"]])
    }
    func testRequestHeadersAndNoTokenInURL() throws {
        let api = BoathouseAPI(baseURL: URL(string: "https://mac.ts.net/")!, token: "secret")
        let r = try api.request("GET", "/events", query: ["since": "5", "activity": "1", "x": nil])
        XCTAssertEqual(r.value(forHTTPHeaderField: "Authorization"), "Bearer secret")
        XCTAssertEqual(r.value(forHTTPHeaderField: "X-Boathouse-Client"), "ios")
        XCTAssertEqual(r.url?.absoluteString, "https://mac.ts.net/events?activity=1&since=5")
        XCTAssertFalse(r.url!.absoluteString.contains("secret"))
    }
}
