// boathouse-apple-speech: Apple's on-device recogniser (SpeechAnalyzer, macOS 26 and later) as three one-shot calls. Audio never leaves this Mac.
//   available                    -> {"value":"en-US,fr-FR,..."}   locales the recogniser supports
//   prepare <locale>             -> {"value":"en-US"}             resolved locale; the first use downloads the model
//   transcribe <locale> <wav>    -> {"value":"..."}               transcript of a 16 kHz mono WAV file
// Exit codes (read by main/appleSpeech.ts): 0 ok, 1 failed, 2 unsupported locale, 3 unavailable, 64 usage. A failure prints one line to stderr.
// Design follows T3 Code's Apple Speech helper (MIT, see THIRD_PARTY_NOTICES.md); the code is written for Tabs.
import Foundation

enum Exit: Int32 { case failure = 1, unsupportedLocale = 2, unavailable = 3, usage = 64 }

func finish(_ code: Exit, _ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(code.rawValue)
}

func print(value: String) {
  guard let d = try? JSONSerialization.data(withJSONObject: ["value": value]) else { finish(.failure, "encode") }
  FileHandle.standardOutput.write(d)
}

@main
struct AppleSpeech {
  static func main() async {
    let args = Array(CommandLine.arguments.dropFirst())
    do {
      switch (args.first, args.count) {
      case ("available", 1): print(value: try await Engine.locales().joined(separator: ","))
      case ("prepare", 2): print(value: try await Engine.prepare(args[1]))
      case ("transcribe", 3): print(value: try await Engine.transcribe(args[1], file: URL(fileURLWithPath: args[2])))
      default: finish(.usage, "Unknown command.")
      }
    } catch let e as Engine.Failure {
      switch e {
      case .unavailable: finish(.unavailable, "Speech transcription is not available.")
      case .unsupportedLocale: finish(.unsupportedLocale, "Locale not supported.")
      case .assets: finish(.failure, "The speech model could not be installed.")
      }
    } catch {
      finish(.failure, error.localizedDescription)
    }
  }
}
