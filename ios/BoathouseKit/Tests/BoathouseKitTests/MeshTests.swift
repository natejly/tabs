import XCTest
@testable import BoathouseKit

final class MeshTests: XCTestCase {
    private func server(_ addrs: [(String, String)]) -> MeshServer {
        MeshServer(id: "s1", name: "sliger", addresses: addrs.map { MeshAddress(kind: $0.0, url: $0.1) })
    }

    func testAddressesInTryOrderFilteredAndDeduped() {
        let s = server([("serve", "https://sliger.tail1.ts.net"), ("tailnet", "http://100.99.2.50:4000"), ("magicdns", "http://sliger.tail1.ts.net:4000"),
                        ("tailnet", "http://100.99.2.50:4000"), ("relay", "https://relay.example.com"), ("tailnet", "http://192.168.1.5:4000"), ("magicdns", "ftp://x.ts.net")])
        XCTAssertEqual(MeshPlan.addresses(for: s).map(\.absoluteString), ["http://sliger.tail1.ts.net:4000", "http://100.99.2.50:4000", "https://sliger.tail1.ts.net"])
        XCTAssertEqual(MeshPlan.addresses(for: server([])), [])
    }

    func testFallbackOrderDropsCurrentKeepsOrder() {
        let a = URL(string: "http://a.ts.net:4000")!, b = URL(string: "http://100.99.2.50:4000")!, c = URL(string: "https://c.ts.net")!
        XCTAssertEqual(MeshPlan.fallbackOrder(current: b, alternates: [a, b, c]), [a, c])
        XCTAssertEqual(MeshPlan.fallbackOrder(current: a, alternates: [a]), [])
    }

    func testDecodesJoinResponseLeniently() throws {
        let json = #"""
        {"serverId":"A","servers":[
          {"id":"A","kind":"server","name":"mac","main":true,"self":true,"online":true,"addresses":[{"kind":"relay","url":"https://r"}],"computers":[{"id":"c","kind":"computer","name":"Mac","online":true,"home":true}]},
          {"id":"B","kind":"server","name":"sliger","main":false,"self":false,"online":true,"port":4000,"addresses":[{"kind":"tailnet","url":"http://100.99.2.50:4000"}],"computers":[],"deviceId":"d1","deviceToken":"tok","expiresAt":1.7e12},
          {"id":"C","name":"gone","error":"unreachable"}]}
        """#
        let r = try JSONDecoder().decode(MeshJoinResponse.self, from: Data(json.utf8))
        XCTAssertEqual(r.serverId, "A")
        XCTAssertTrue(r.servers[0].server.isSelf); XCTAssertTrue(r.servers[0].server.main); XCTAssertNil(r.servers[0].deviceToken)
        XCTAssertEqual(r.servers[0].server.addresses.first?.kind, "relay")
        XCTAssertEqual(r.servers[1].deviceToken, "tok"); XCTAssertEqual(r.servers[1].server.port, 4000)
        XCTAssertEqual(r.servers[2].error, "unreachable"); XCTAssertNil(r.servers[2].deviceToken)
    }

    func testDecodesMeshView() throws {
        let json = #"{"serverId":"A","servers":[{"id":"A","kind":"server","name":"mac","main":true,"self":true,"online":true,"addresses":[],"computers":[]}]}"#
        let v = try JSONDecoder().decode(MeshView.self, from: Data(json.utf8))
        XCTAssertEqual(v.servers.first?.name, "mac")
    }
}
