#if DEBUG
import BoathouseKit
import Foundation
import UIKit

/// `-uiPreviewFixtures`: sample bots, crews and messages so the home and chat screens render without pairing.
extension AppState {
    /// Home screenshot sample: a favourite (the main Bot and a pinned one), one Bot waiting on the owner, idle Bots, a crew section and Unassigned.
    func seedHomeSample() {
        seedFixtures()
        let now = Date().timeIntervalSince1970 * 1000
        let h = 3_600_000.0
        if let i = agents.firstIndex(where: { $0.id == "recruit" }) {
            agents[i].status = .waiting; agents[i].lastActiveAt = now - 0.1 * h
            pendingList = [try! JSONDecoder().decode(PendingApproval.self, from: Data(#"{"approvalId":"ap1","botId":"recruit","title":"Send the Brain Co prep pack to Cursor","summary":"","inline":false,"actionHash":"h"}"#.utf8))]
        }
        if let i = agents.firstIndex(where: { $0.id == "inbox" }) { agents[i].lastActiveAt = now - 26 * h }
        if let i = agents.firstIndex(where: { $0.id == "grok" }) { agents[i].lastActiveAt = now - 20 * 24 * h }
        crews.layout.pins = ["recruit", "inbox"]
        // A long chat whose pending approval card sits well above the newest message: opening the waiting row must land on the card.
        var long = Fixtures.history("recruit", 1...100, now: Date(), last: false)
        let card = try! JSONDecoder().decode(Entry.self, from: Data(#"{"seq":40,"entryId":"ap-card","agentId":"recruit","createdAt":\#(now),"body":{"kind":"approval","approvalId":"ap1","surface":"web","title":"Send the Brain Co prep pack to Cursor","summary":"Share 3 files","intent":"Sends the prep pack to Cursor.","status":"pending","actionHash":"h","expiresAt":\#(now + 43_200_000)}}"#.utf8))
        long.removeAll { $0.seq == 40 }; long.append(card); long.sort { $0.seq < $1.seq }
        entries["recruit"] = long
        let c = Credentials(url: URL(string: "http://100.99.2.50:4000")!, token: "x", alias: "sliger-ubuntu")
        creds = c; banner = .none
        UserDefaults.standard.set("Nate L", forKey: "owner-name")
    }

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
        func look(_ i: Int, _ g: String, _ h: String, _ e: String, _ a: String, _ c: String) { agents[i].avatar = AvatarSpec(glyph: g, hat: h, eyewear: e, accessory: a, accent: c) }
        look(1, "envelope", "cap", "round", "scarf", "blue"); look(2, "terminal", "headphones", "goggles", "none", "green"); look(3, "cursor", "beanie", "shades", "mug", "purple")
        look(4, "star", "crown", "monocle", "bowtie", "gold"); look(5, "calendar", "tophat", "square", "tie", "red")
        agents[3].markedUnread = true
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
            // Dev-only in the desktop chat: simple mode hides all five of these.
            entry(5, #"{"kind":"tool_call","toolUseId":"t1","name":"web_search","input":{"query":"The Pickwick check-in time"}}"#),
            entry(6, #"{"kind":"assistant_text","text":"On it."}"#),
            entry(7, #"{"kind":"thinking","summary":"Checking the placeholder"}"#),
            entry(8, #"{"kind":"widget","type":"canvas.preview","data":{},"fallback":"Canvas preview widget"}"#),
            entry(9, #"{"kind":"assistant_text","text":"","streaming":true}"#),
            entry(10, #"{"kind":"assistant_text","text":"Deleting the extra Gmail copies of your flights now."}"#),
        ]
        // Attachment previews: inline images, a PDF and image served by `-uiPreviewServer`, and plain file chips.
        let png = UIGraphicsImageRenderer(size: CGSize(width: 240, height: 160)).pngData { c in
            UIColor.systemTeal.setFill(); c.fill(CGRect(x: 0, y: 0, width: 240, height: 160))
            UIColor.systemOrange.setFill(); c.cgContext.fillEllipse(in: CGRect(x: 60, y: 30, width: 100, height: 100))
        }.base64EncodedString()
        entries["recruit"]! += [
            entry(11, #"{"kind":"user_message","initiator":"user","text":"Here is the trip pack","images":[{"mediaType":"image/png","dataBase64":"\#(png)"}],"attachments":[{"id":"att-pdf","name":"trip-itinerary.pdf","kind":"pdf","size":20480,"pages":3},{"id":"att-img","name":"boarding-pass.png","kind":"image","size":48211},{"id":"att-xlsx","name":"budget-2026-q4-final-reviewed-by-everyone.xlsx","kind":"xlsx","size":88123},{"id":"att-docx","name":"notes.docx","kind":"docx","size":1536000},{"id":"att-txt","name":"readme.txt","kind":"text"}]}"#),
        ]
        if Fixtures.longHistory {
            entries["recruit"] = Fixtures.history("recruit", 1...100, now: Date(), last: false)
            entries["c1"] = Fixtures.history("c1", 1...40, now: Date(), last: false)
        }
        if ProcessInfo.processInfo.arguments.contains("-uiPreviewTyping") {
            crewFloors["c1"] = decode(#"{"crewId":"c1","running":true,"thinking":["cc","cursor"]}"#)
        }
        if ProcessInfo.processInfo.arguments.contains("-uiPreviewAttachOnly") { entries["recruit"] = Array(entries["recruit"]!.suffix(1)) }
        if ProcessInfo.processInfo.arguments.contains("-uiPreviewApproval") {
            let sensitive = ProcessInfo.processInfo.arguments.contains("-uiPreviewApprovalSensitive")
            entries["recruit"]! += [entry(20, #"{"kind":"approval","approvalId":"ap1","surface":"\#(sensitive ? "host_write" : "web")","title":"Download 3 PDFs to your Mac?","summary":"Save files to Downloads","intent":"Saves to Downloads on your Mac. One of them needs your publisher login.","status":"pending","actionHash":"h1","expiresAt":\#(now + 43_200_000)}"#)]
        }
        if ProcessInfo.processInfo.arguments.contains("-uiPreviewBigCrew") { // a long crew: 9 members
            for (i, n) in ["Planner", "Researcher", "Writer"].enumerated() { agents.append(bot("big\(i)", n, ["#E58FB5", "#7FB685", "#F39A4B"][i], "solid", "Crew", ago: Double(i + 1) * h)) }
            let ids = ["cc", "cursor", "grok", "recruit", "inbox", "big0", "big1", "big2", "main"]
            crews = decode(#"{"crews":[{"id":"c1","name":"Launch crew with a long name","memberIds":\#(String(data: try! JSONEncoder().encode(ids), encoding: .utf8)!)}],"layout":{"order":["c1"],"pins":[]}}"#)
        }
        unreadAgents = ["cursor"]
        phase = .ready; locked = false
    }
}
#endif

#if DEBUG
/// `-uiPreviewLongHistory`: a long chat that loads like the real app, a cached page first, then a later network page
/// with images and long markdown, so opening a chat must still land on the newest message.
enum Fixtures {
    static var longHistory: Bool { ProcessInfo.processInfo.arguments.contains("-uiPreviewLongHistory") }
    static let lastText = "LATEST-MESSAGE-MARKER: this is the newest message."

    static func history(_ agentId: String, _ range: ClosedRange<Int>, now: Date, last: Bool) -> [Entry] {
        let png = UIGraphicsImageRenderer(size: CGSize(width: 600, height: 900)).pngData { c in
            UIColor.systemIndigo.setFill(); c.fill(CGRect(x: 0, y: 0, width: 600, height: 900))
        }.base64EncodedString()
        let md = String(repeating: "## Section\n\nA long paragraph of markdown that wraps across many lines on a phone screen, with **bold**, `code` and a list:\n\n- one\n- two\n- three\n\n", count: 3)
        func enc(_ s: String) -> String { String(data: try! JSONEncoder().encode(s), encoding: .utf8)! }
        let ms = now.timeIntervalSince1970 * 1000
        return range.map { i in
            let body: String
            if last && i == range.upperBound { body = #"{"kind":"assistant_text","text":\#(enc(lastText))}"# }
            else if i % 9 == 0 { body = #"{"kind":"user_message","initiator":"user","text":"photo \#(i)","images":[{"mediaType":"image/png","dataBase64":"\#(png)"}]}"# }
            else if i % 2 == 0 { body = #"{"kind":"user_message","initiator":"user","text":"question \#(i)"}"# }
            else { body = #"{"kind":"assistant_text","text":\#(enc("Reply \(i).\n\n" + md))}"# }
            let author = agentId == "c1" ? #","authorAgentId":"\#((i / 3) % 2 == 0 ? "cc" : "cursor")""# : ""
            let json = #"{"seq":\#(1000 + i),"entryId":"h\#(agentId)\#(i)","agentId":"\#(agentId)"\#(author),"createdAt":\#(ms - Double(200 - i) * 60_000),"body":\#(body)}"#
            return try! JSONDecoder().decode(Entry.self, from: Data(json.utf8))
        }
    }

    /// Reply 119 again, much longer: a row above the newest message that grows after the first layout.
    static func grown(_ id: String, now: Date) -> Entry? {
        guard longHistory, id == "recruit" || id == "c1" else { return nil }
        let text = String(repeating: "This reply grew after it first rendered, like an image or a long table finishing its layout. ", count: 30)
        let enc = String(data: try! JSONEncoder().encode(text), encoding: .utf8)!
        let author = id == "c1" ? #","authorAgentId":"cursor""# : ""
        let json = #"{"seq":1119,"updatedSeq":5000,"entryId":"h\#(id)119","agentId":"\#(id)"\#(author),"createdAt":\#(now.timeIntervalSince1970 * 1000),"body":{"kind":"assistant_text","text":\#(enc)}}"#
        return try? JSONDecoder().decode(Entry.self, from: Data(json.utf8))
    }

    /// The "network" page that arrives after the cache, for the long-history fixture.
    static func lateHistory(_ id: String, now: Date) -> [Entry]? {
        guard longHistory, id == "recruit" || id == "c1" else { return nil }
        return history(id, id == "recruit" ? 101...120 : 41...120, now: now, last: true)
    }
}
#endif
