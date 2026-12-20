import Foundation
import MetricKit

/// Startup crash and hang reports, kept on the phone for Settings > Diagnostics (T3 shows them there too). MetricKit hands the previous
/// launch's diagnostics to the app after a crash; each payload is stored as its own JSON file and never leaves the phone unless the owner shares it.
/// Unverified: MetricKit only delivers on a real device build.
final class CrashReports: NSObject, MXMetricManagerSubscriber {
    static let shared = CrashReports()
    static let keep = 20
    private static var dir: URL { URL.documentsDirectory.appending(path: "crash-reports", directoryHint: .isDirectory) }

    func start() { MXMetricManager.shared.add(self) }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        try? FileManager.default.createDirectory(at: Self.dir, withIntermediateDirectories: true)
        for p in payloads where (p.crashDiagnostics?.isEmpty == false) || (p.hangDiagnostics?.isEmpty == false) {
            let name = "\(Int(p.timeStampEnd.timeIntervalSince1970))-\(UUID().uuidString.prefix(6)).json"
            try? p.jsonRepresentation().write(to: Self.dir.appending(path: name), options: .atomic)
        }
        Self.prune()
    }

    /// Newest first.
    static func list() -> [URL] {
        ((try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []).sorted { $0.lastPathComponent > $1.lastPathComponent }
    }
    static func prune() { for u in list().dropFirst(keep) { try? FileManager.default.removeItem(at: u) } }
    static func clear() { for u in list() { try? FileManager.default.removeItem(at: u) } }
    /// "Crash" or "Hang" plus the date, from the file name and its contents.
    static func title(_ u: URL) -> String {
        let secs = Double(u.lastPathComponent.split(separator: "-").first ?? "") ?? 0
        let kind = ((try? String(contentsOf: u, encoding: .utf8)) ?? "").contains("crashDiagnostics") ? "Crash" : "Hang"
        return "\(kind) · \(Date(timeIntervalSince1970: secs).formatted(date: .abbreviated, time: .shortened))"
    }
}
