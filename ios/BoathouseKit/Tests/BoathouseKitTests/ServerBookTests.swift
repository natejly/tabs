import XCTest
@testable import BoathouseKit

final class ServerBookTests: XCTestCase {
    private let a = URL(string: "http://a.ts.net:4000")!, b = URL(string: "http://100.99.2.50:4000")!, c = URL(string: "https://c.ts.net")!

    func testRemoveTombstones() {
        let t = ServerBook.removing(BookEntry(url: a, serverId: "A"), addresses: [b], from: [])
        XCTAssertEqual(t.map(\.url), [a, b])
        XCTAssertTrue(ServerBook.isRemoved(serverId: "A", urls: [], in: t))
        XCTAssertTrue(ServerBook.isRemoved(serverId: nil, urls: [b], in: t))
        XCTAssertFalse(ServerBook.isRemoved(serverId: "B", urls: [c], in: t))
        XCTAssertEqual(ServerBook.removing(BookEntry(url: a, serverId: "A"), from: t).count, 1) // same server again: replaced, not stacked
    }

    func testMeshMergeSkipsTombstoned() {
        let t = [RemovedServer(serverId: "B", url: b)]
        XCTAssertTrue(ServerBook.isRemoved(serverId: "B", urls: [c], in: t))   // by id, new address
        XCTAssertTrue(ServerBook.isRemoved(serverId: nil, urls: [b, c], in: t)) // by url
        XCTAssertFalse(ServerBook.isRemoved(serverId: "Z", urls: [c], in: t))
    }

    func testRepairClearsTombstone() {
        let t = [RemovedServer(serverId: "B", url: b), RemovedServer(serverId: "B", url: c), RemovedServer(serverId: "A", url: a)]
        XCTAssertEqual(ServerBook.clearing(url: b, from: t).map(\.url), [c, a])
        XCTAssertEqual(ServerBook.clearing(url: b, serverId: "B", from: t).map(\.url), [a])
    }

    func testNextActiveOrderAndDefault() {
        XCTAssertEqual(ServerBook.nextCandidates(afterRemoving: b, in: [a, b, c]), [a, c])
        XCTAssertEqual(ServerBook.defaultAfterRemoving(a, current: b), b)
        XCTAssertNil(ServerBook.defaultAfterRemoving(b, current: b))
        XCTAssertNil(ServerBook.defaultAfterRemoving(b, current: nil))
    }

    func testLaunchURL() {
        XCTAssertEqual(ServerBook.launchURL(active: a, defaultURL: b, saved: [a, b]), b)
        XCTAssertEqual(ServerBook.launchURL(active: a, defaultURL: b, saved: [a]), a)
        XCTAssertEqual(ServerBook.launchURL(active: a, defaultURL: nil, saved: [a, b]), a)
    }

    func testRemovedServerDecodesWithoutId() throws {
        let r = try JSONDecoder().decode(RemovedServer.self, from: Data(#"{"url":"https://c.ts.net"}"#.utf8))
        XCTAssertNil(r.serverId)
    }
}
