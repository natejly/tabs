import AVFoundation
import Foundation
import Speech

@available(macOS 26, *)
enum Engine {
  enum Failure: Error { case unavailable, unsupportedLocale, assets }

  static func guardAvailable() throws { if !SpeechTranscriber.isAvailable { throw Failure.unavailable } }

  static func locales() async throws -> [String] {
    try guardAvailable()
    return await SpeechTranscriber.supportedLocales.map { $0.identifier(.bcp47) }
  }

  // Final text only: no volatile partials, no time indexes, so a result is one clean sentence per finished segment.
  static func transcriber(_ locale: Locale) -> SpeechTranscriber {
    SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [])
  }

  static func prepare(_ identifier: String) async throws -> String {
    try guardAvailable()
    guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: identifier)) else { throw Failure.unsupportedLocale }
    let t = transcriber(locale)
    switch await AssetInventory.status(forModules: [t]) {
    case .installed: break
    case .supported, .downloading:
      if let req = try await AssetInventory.assetInstallationRequest(supporting: [t]) { try await req.downloadAndInstall() }
    case .unsupported: throw Failure.unsupportedLocale
    @unknown default: throw Failure.assets
    }
    return locale.identifier(.bcp47)
  }

  static func transcribe(_ identifier: String, file: URL) async throws -> String {
    try guardAvailable()
    guard file.isFileURL else { throw CocoaError(.fileReadUnsupportedScheme) }
    let audio = try AVAudioFile(forReading: file)
    let t = transcriber(Locale(identifier: identifier))
    let analyzer = SpeechAnalyzer(modules: [t])
    let collect = Task { () throws -> [String] in
      var out: [String] = []
      for try await r in t.results where r.isFinal {
        let s = String(r.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
        if !s.isEmpty { out.append(s) }
      }
      return out
    }
    do {
      if let last = try await analyzer.analyzeSequence(from: audio) { try await analyzer.finalizeAndFinish(through: last) }
      else { await analyzer.cancelAndFinishNow() }
      return try await collect.value.joined(separator: " ")
    } catch {
      collect.cancel()
      await analyzer.cancelAndFinishNow()
      _ = try? await collect.value
      throw error
    }
  }
}
