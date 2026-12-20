import BoathouseKit
import UIKit
import UniformTypeIdentifiers

/// Share sheet entry: text or a link shared to Boathouse is left in the App Group inbox; the app sends it to the main Bot next time it opens.
/// Unverified: needs the App Group capability (paid team).
final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        let providers = (extensionContext?.inputItems as? [NSExtensionItem])?.flatMap { $0.attachments ?? [] } ?? []
        Task {
            var parts: [String] = []
            for p in providers {
                if p.hasItemConformingToTypeIdentifier(UTType.url.identifier), let u = try? await p.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL { parts.append(u.absoluteString) }
                else if p.hasItemConformingToTypeIdentifier(UTType.plainText.identifier), let t = try? await p.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String { parts.append(t) }
            }
            SharedStore.appGroup().appendShare(parts.joined(separator: "\n"))
            extensionContext?.completeRequest(returningItems: nil)
        }
    }
}
