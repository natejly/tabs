import Foundation
import LocalAuthentication

/// Face ID or passcode on app open. Falls through (unlocked) when the device has no passcode set at all.
enum Lock {
    static func authenticate(reason: String = "Unlock Boathouse") async -> Bool {
        let ctx = LAContext()
        var err: NSError?
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &err) else { return true }
        return (try? await ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)) ?? false
    }
}
