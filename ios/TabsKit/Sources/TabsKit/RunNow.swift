import Foundation

/// What a "Run now" tap came to, with the run it is about: once the row shows a newer run, these words would sit under a result they do not explain.
public struct RunNote: Equatable, Sendable {
    public var text: String
    /// The run it is about, or the newest one known at the tap when it is about none. Server times (epoch milliseconds), 0 = never ran.
    /// nil = it asked for a run it cannot see: only a result is news, since that run moves the row's last run at once.
    public var startedAt: Double?
    public var endedAt: Double?

    /// `row` is the routine as it was at the tap: what to go by when the log has no run to name, or could not be read.
    public init(_ text: String, about run: RoutineRun?, on row: Routine) {
        self.text = text
        startedAt = run?.startedAt ?? row.lastRunAt ?? 0
        endedAt = run == nil ? row.lastResult?.at : run?.endedAt
    }

    /// True once `r` has a run or a result newer than the one this is about.
    public func isOld(for r: Routine) -> Bool {
        if let startedAt, let last = r.lastRunAt, last > startedAt { return true }
        guard let result = r.lastResult else { return false }
        guard let endedAt else { return result.at > startedAt ?? 0 }
        return result.at > endedAt + 1000 // the server writes a run's result and its log line a moment apart
    }
}

/// "Run now", like desktop `runNow.ts`: starts a routine and watches its run log, because the server answers before it knows whether the run may start.
public enum RunNow {
    /// Seconds between looks at the log.
    static let poll: TimeInterval = 1.5
    /// Looks without a new run before saying it did not start: about 10 s.
    static let startLooks = 7
    /// About 10 minutes, counted in looks and in time: one request can take 30 s to give up.
    static let maxLooks = 400
    static let maxSeconds: TimeInterval = 600
    /// The most one look counts for: a request's 30 s and the wait before it. The rest of a longer gap was the app asleep in the background.
    static let longestLook: TimeInterval = 35

    /// `row` is the routine as the tapped row showed it. `runs` and `start` throw `CancellationError` once the app is on another server; every other error is the request's own.
    /// `started` runs when the server took the tap, `say` shows a line while this watches. Returns the last word, nil for none.
    @MainActor
    public static func follow(
        _ row: Routine,
        runs: () async throws -> [RoutineRun],
        start: () async throws -> Void,
        started: () async -> Void,
        say: (RunNote) -> Void,
        now: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime },
        sleep: (TimeInterval) async -> Void = { seconds in try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000)) }
    ) async -> RunNote? {
        let logBefore = try? await runs()
        let going = logBefore?.first(where: { $0.status == "running" })
        if going != nil {
            say(RunNote("Already running.", about: going, on: row)) // another tap would only queue a second run
        } else {
            do { try await start() }
            catch is CancellationError { return nil }
            catch { return RunNote(OwnerOnly.text(error), about: logBefore?.first, on: row) }
            await started()
        }
        guard let before = logBefore else {
            var asked = RunNote("Asked to run.", about: nil, on: row)
            asked.startedAt = nil
            return asked
        }

        let known = Set(before.map { $0.id })
        var seen: RoutineRun? = going
        var missed = 0
        var awake: TimeInterval = 0
        var last = now()
        for _ in 0..<maxLooks {
            let t = now()
            awake += min(t - last, longestLook)
            last = t
            if awake >= maxSeconds { break }
            await sleep(poll)

            let log: [RoutineRun]
            do { log = try await runs() }
            catch is CancellationError { return nil }
            catch APIError.unauthorized { return RunNote(OwnerOnly.text(APIError.unauthorized), about: seen ?? before.first, on: row) }
            catch APIError.notFound { return RunNote("This routine was deleted.", about: seen ?? before.first, on: row) }
            catch { continue } // out of reach says nothing about the run

            if let going {
                // Not ours: the row's own last-run line says how it went.
                guard let run = log.first(where: { $0.id == going.id }), run.status == "running" else { return nil }
                continue
            }
            guard let run = RoutineText.started(log, known: known) else {
                missed += 1
                if missed >= startLooks { return RunNote("Did not start. Check that the Bot is not paused.", about: before.first, on: row) }
                continue
            }
            seen = run
            if run.status != "running" { return RunNote(RoutineText.finished(run), about: run, on: row) }
        }
        guard let unfinished = seen else { return RunNote("Could not check how it went.", about: before.first, on: row) }
        return RunNote("Still running.", about: unfinished, on: row)
    }
}
