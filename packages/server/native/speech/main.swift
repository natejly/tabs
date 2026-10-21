// boathouse-speech: on-device transcription via SpeechAnalyzer (macOS 26). Usage: boathouse-speech <audio-file> [bcp47-locale]
// stdout: one JSON line, {"text":"..."} or {"error":"<sentence>"} (exit 1).
import Foundation
import Speech
import AVFoundation

func emit(_ o: [String: String], _ code: Int32 = 0) -> Never {
  print(String(data: try! JSONSerialization.data(withJSONObject: o), encoding: .utf8)!)
  exit(code)
}

let args = CommandLine.arguments
if args.count < 2 { emit(["error": "No audio file was given."], 1) }
let locale = Locale(identifier: args.count > 2 ? args[2] : "en_US")

guard let file = try? AVAudioFile(forReading: URL(fileURLWithPath: args[1])) else { emit(["error": "Could not read that audio file."], 1) }
guard SpeechTranscriber.isAvailable else { emit(["error": "Speech recognition is not available on this Mac."], 1) }
let t = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [])
do {
  if let req = try await AssetInventory.assetInstallationRequest(supporting: [t]) { try await req.downloadAndInstall() }
} catch { emit(["error": "Speech recognition for \(locale.identifier) is not available on this Mac."], 1) }
do {
  let analyzer = SpeechAnalyzer(modules: [t])
  let collector = Task { () -> String in
    var out = ""
    for try await r in t.results where r.isFinal { out += String(r.text.characters) }
    return out
  }
  if let last = try await analyzer.analyzeSequence(from: file) { try await analyzer.finalizeAndFinish(through: last) } else { await analyzer.cancelAndFinishNow() }
  emit(["text": try await collector.value.trimmingCharacters(in: .whitespacesAndNewlines)])
} catch { emit(["error": "Speech recognition failed on that audio."], 1) }
