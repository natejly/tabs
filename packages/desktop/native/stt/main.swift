// boathouse-stt: on-device Apple speech recognition for voice calls, Dictate anywhere and instant voice commands. Audio never leaves this process.
// Calls: the app's renderer owns the mic (with echo cancellation) and streams 16-bit mono PCM here; the S path never opens the mic.
// Mic mode (Dictate anywhere, instant commands): the main process sends 'M' and this process opens the mic itself, on device only (no hosted fallback), until C or D.
// stdin frames: 1 byte kind + 4 byte little-endian length + payload.
//   'S' start an utterance (payload: sample rate as UTF-8), 'A' PCM16LE audio, 'C' commit (end of turn), 'D' discard,
//   'M' start a main-owned mic capture (empty payload).
// stdout, one JSON object per line: {"t":"ready"} {"t":"partial","text":…} {"t":"final","text":…} {"t":"error","message":…}
//   mic mode only: {"t":"listening"} once the mic is open, {"t":"done"} after the last final; errors: mic, ondevice, speech, limit.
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
  // Mic mode (dictation). `lock` guards `request` swaps against the audio thread's append.
  let mic: Bool
  let lock = NSLock()
  var engine: AVAudioEngine?
  var errs = 0
  init(rate: Double, rec: SFSpeechRecognizer, mic: Bool = false) {
    format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 1, interleaved: false)!
    self.rec = rec
    self.mic = mic
    begin()
  }
  // Start a (fresh) recognition request/task; a mid-turn final restarts here so later speech keeps flowing.
  func begin() {
    let req = SFSpeechAudioBufferRecognitionRequest()
    req.shouldReportPartialResults = true
    if mic || rec.supportsOnDeviceRecognition { req.requiresOnDeviceRecognition = true } // mic mode fails closed, never hosted
    lock.lock(); request = req; lock.unlock()
    task = rec.recognitionTask(with: req) { [weak self] result, error in
      guard let self, !self.done, self.request === req else { return }
      if let result {
        self.errs = 0
        let text = result.bestTranscription.formattedString
        if !result.isFinal { if !self.mic { emit(["t": "partial", "text": text]) }; return }
        emit(["t": "final", "text": text])
        if self.committed { self.done = true; if self.mic { emit(["t": "done"]) } } else { self.begin() }
      } else if error != nil, self.committed {
        self.done = true; emit(["t": "final", "text": ""]); if self.mic { emit(["t": "done"]) }
      } else if error != nil, self.mic {
        // "No speech" errors arrive during pauses: restart, but never in a tight loop.
        self.errs += 1
        if self.errs > 5 { self.fail("speech") } else { self.begin() }
      }
    }
  }
  func fail(_ why: String) { done = true; stopMic(); task?.cancel(); emit(["t": "error", "message": why]) }
  func startMic() -> Bool {
    let eng = AVAudioEngine()
    let fmt = eng.inputNode.outputFormat(forBus: 0)
    guard fmt.sampleRate > 0 else { return false }
    eng.inputNode.installTap(onBus: 0, bufferSize: 4096, format: fmt) { [weak self] buf, _ in
      guard let self else { return }
      self.lock.lock(); let r = self.request; self.lock.unlock()
      r.append(buf)
    }
    do { try eng.start() } catch { eng.inputNode.removeTap(onBus: 0); return false }
    engine = eng
    return true
  }
  func stopMic() {
    guard let eng = engine else { return }
    eng.inputNode.removeTap(onBus: 0); eng.stop(); engine = nil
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
  func commit() { committed = true; stopMic(); lock.lock(); let r = request; lock.unlock(); r.endAudio() }
  func discard() { done = true; stopMic(); task?.cancel() }
}

var turn: Turn?
var micPending = false // an M is waiting on the permission answer
var micGen = 0 // bumped by every M, C and D so a late permission answer cannot open a mic nobody wants
let MIC_LIMIT_S = 125.0 // backstop; main stops at 120 s
func startMicTurn() {
  micGen += 1
  let id = micGen
  micPending = true
  turn?.discard(); turn = nil
  AVCaptureDevice.requestAccess(for: .audio) { granted in
    DispatchQueue.main.async {
      guard id == micGen else { return }
      micPending = false
      guard granted else { emit(["t": "error", "message": "mic"]); return }
      guard rec0.supportsOnDeviceRecognition else { emit(["t": "error", "message": "ondevice"]); return }
      let t = Turn(rate: 16000, rec: rec0, mic: true)
      guard t.startMic() else { t.discard(); emit(["t": "error", "message": "mic"]); return }
      turn = t
      emit(["t": "listening"])
      DispatchQueue.main.asyncAfter(deadline: .now() + MIC_LIMIT_S) {
        if turn === t, !t.done { t.discard(); turn = nil; emit(["t": "error", "message": "limit"]) }
      }
    }
  }
}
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
      case UInt8(ascii: "M"): startMicTurn()
      case UInt8(ascii: "C"): if micPending { micGen += 1; micPending = false; emit(["t": "done"]) } else { turn?.commit() }
      case UInt8(ascii: "D"): micGen += 1; micPending = false; turn?.discard(); turn = nil
      default: break
      }
    }
  }
  exit(0)
}
dispatchMain()
