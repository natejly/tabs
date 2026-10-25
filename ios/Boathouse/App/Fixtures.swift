#if DEBUG
import BoathouseKit
import Foundation

/// `-uiPreviewFixtures`: sample bots, crews and messages so the home and chat screens render without pairing.
extension AppState {
    func seedFixtures() {
        func decode<T: Decodable>(_ json: String) -> T { try! JSONDecoder().decode(T.self, from: Data(json.utf8)) }
        let now = Date().timeIntervalSince1970 * 1000
        func bot(_ id: String, _ name: String, _ color: String, _ blade: String, _ role: String, status: String = "idle", ago: Double, plugins: String = "[]", main: Bool = false) -> Agent {
            decode(#"{"id":"\#(id)","name":"\#(name)","color":"\#(color)","blade":"\#(blade)","role":"\#(role)","status":"\#(status)","kind":"bot","plugins":\#(plugins),"isMain":\#(main),"lastActiveAt":\#(now - ago)}"#)
        }
        let h = 3_600_000.0
        agents = [
            bot("main", "Boathouse", "#8b9cff", "solid", "Your main bot", ago: 0.2 * h, main: true),
            bot("inbox", "Inbox Keeper", "#2BB3A3", "solid", "Mail triage", ago: 26 * h, plugins: #"["google"]"#),
            bot("cc", "Claude Code", "#2BB3A3", "stripes", "Coding", status: "working", ago: 0.1 * h, plugins: #"["code"]"#),
            bot("cursor", "Cursor", "#9B8CF2", "checks", "Coding", ago: 0.4 * h, plugins: #"["code"]"#),
            bot("grok", "Boathouse", "#F2C14E", "hoops", "General", ago: 5 * h),
            bot("recruit", "Recruiting", "#5DA9E9", "chevron", "Calendar and mail", ago: 30 * h, plugins: #"["google"]"#),
        ]
        agents[3].markedUnread = true
        agents[2].homeCrewId = "c1"; agents[3].homeCrewId = "c1"
        crews = decode(#"{"crews":[{"id":"c1","name":"coding","memberIds":["cc","cursor"]}],"layout":{"order":["c1"],"pins":["inbox"],"members":{"c1":["cc","cursor"]}}}"#)
        previews = [
            "main": "Morning. Two things need you today.",
            "inbox": "Brain Co. is moving you to the final round",
            "cc": "The session is running. Turning on access to the repo",
            "cursor": "Boathouse is rebuilt and reopened as the new app",
            "grok": "Tuesday's Pickwick check-in could be tighter",
            "recruit": "I sent your Brain Co prep pack to Cursor",
        ]
        activity["cc"] = "Running tests"
        let md = "**Your calendar's updated.** I changed the old Hotel VIA placeholder to The Pickwick: check-in is Tue 6 PM ET and checkout is Wed 3 PM ET. Want me to delete the extra copies?"
        func entry(_ seq: Int, _ body: String) -> Entry {
            decode(#"{"seq":\#(seq),"entryId":"e\#(seq)","agentId":"recruit","createdAt":\#(now),"body":\#(body)}"#)
        }
        entries["recruit"] = [
            entry(1, #"{"kind":"user_message","initiator":"user","text":"update my cal please"}"#),
            entry(2, #"{"kind":"assistant_text","text":"I'm adding the Pickwick stay and your flights to your calendar and updating the old Hotel VIA placeholder."}"#),
            entry(3, "{\"kind\":\"assistant_text\",\"text\":\(String(data: try! JSONEncoder().encode(md), encoding: .utf8)!)}"),
            entry(4, #"{"kind":"user_message","initiator":"user","text":"yea","reactions":[{"emoji":"👍","by":"bot"}]}"#),
            // Tweaker-only in the desktop chat: simple mode hides all five of these.
            entry(5, #"{"kind":"tool_call","toolUseId":"t1","name":"web_search","input":{"query":"The Pickwick check-in time"}}"#),
            entry(6, #"{"kind":"assistant_text","text":"On it."}"#),
            entry(7, #"{"kind":"thinking","summary":"Checking the placeholder"}"#),
            entry(8, #"{"kind":"widget","type":"canvas.preview","data":{},"fallback":"Canvas preview widget"}"#),
            entry(9, #"{"kind":"assistant_text","text":"","streaming":true}"#),
            entry(10, #"{"kind":"assistant_text","text":"Deleting the extra Gmail copies of your flights now."}"#),
        ]
        unreadAgents = ["cursor"]
        phase = .ready; locked = false
    }
}
#endif
