// boathouse-stt: on-device Apple speech recognition for voice calls. Audio never leaves this process.
// The app's renderer owns the mic (with echo cancellation) and streams 16-bit mono PCM here; this process never opens the mic.
// stdin frames: 1 byte kind + 4 byte little-endian length + payload.
//   'S' start an utterance (payload: sample rate as UTF-8), 'A' PCM16LE audio, 'C' commit (end of turn), 'D' discard.
// stdout, one JSON object per line: {"t":"ready"} {"t":"partial","text":…} {"t":"final","text":…} {"t":"error","message":…}
import Foundation
import Speech
import AVFoundation

let out = FileHandle.standardOutput
func emit(_ o: [String: String]) {
  guard let d = try? JSONSerialization.data(withJSONObject: o) else { return }
  out.write(d); out.write("\n".data(using: .utf8)!)
}

let auth = DispatchSemaphore(value: 0)
var authorized = false
SFSpeechRecognizer.requestAuthorization { s in authorized = s == .authorized; auth.signal() }
auth.wait()
guard authorized else { emit(["t": "error", "message": "speech recognition not allowed"]); exit(0) }
let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "en-US"))
guard let rec0 = recognizer, rec0.isAvailable else {
  emit(["t": "error", "message": "speech recognition unavailable"]); exit(0)
}

final class Turn {
  var request = SFSpeechAudioBufferRecognitionRequest()
  var task: SFSpeechRecognitionTask?
  let format: AVAudioFormat
  let rec: SFSpeechRecognizer
  var committed = false
  var done = false
  init(rate: Double, rec: SFSpeechRecognizer) {
    format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 1, interleaved: false)!
    self.rec = rec
    begin()
  }
  // Start a (fresh) recognition request/task; a mid-turn final restarts here so later speech keeps flowing.
  func begin() {
    let req = SFSpeechAudioBufferRecognitionRequest()
    req.shouldReportPartialResults = true
    if rec.supportsOnDeviceRecognition { req.requiresOnDeviceRecognition = true }
    request = req
    task = rec.recognitionTask(with: req) { [weak self] result, error in
      guard let self, !self.done, self.request === req else { return }
      if let result {
        let text = result.bestTranscription.formattedString
        if !result.isFinal { emit(["t": "partial", "text": text]); return }
        emit(["t": "final", "text": text])
        if self.committed { self.done = true } else { self.begin() }
      } else if error != nil, self.committed {
        self.done = true; emit(["t": "final", "text": ""])
      }
    }
  }
  func audio(_ d: Data) {
    let n = d.count / 2
    guard n > 0, let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(n)), let dst = buf.floatChannelData?[0] else { return }
    buf.frameLength = AVAudioFrameCount(n)
    d.withUnsafeBytes { raw in
      let s = raw.bindMemory(to: Int16.self)
      for i in 0..<n { dst[i] = Float(Int16(littleEndian: s[i])) / 32768 }
    }
    request.append(buf)
  }
  func commit() { committed = true; request.endAudio() }
  func discard() { done = true; task?.cancel() }
}

var turn: Turn?
emit(["t": "ready"])
let input = FileHandle.standardInput
var pending = Data()
func readExactly(_ n: Int) -> Data? {
  while pending.count < n {
    let chunk = input.availableData
    if chunk.isEmpty { return nil }
    pending.append(chunk)
  }
  let d = pending.prefix(n); pending.removeFirst(n); return Data(d)
}
DispatchQueue.global().async {
  while let head = readExactly(5) {
    let kind = head[head.startIndex]
    let len = head.dropFirst().withUnsafeBytes { Int(UInt32(littleEndian: $0.loadUnaligned(as: UInt32.self))) }
    guard let body = readExactly(len) else { break }
    DispatchQueue.main.async {
      switch kind {
      case UInt8(ascii: "S"): turn?.discard(); turn = Turn(rate: Double(String(decoding: body, as: UTF8.self)) ?? 16000, rec: rec0)
      case UInt8(ascii: "A"): turn?.audio(body)
      case UInt8(ascii: "C"): turn?.commit()
      case UInt8(ascii: "D"): turn?.discard(); turn = nil
      default: break
      }
    }
  }
  exit(0)
}
dispatchMain()
