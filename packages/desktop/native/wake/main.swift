// boathouse-wake: local "Hey Tabby" spotter. Audio never leaves this process.
// On-device SFSpeechRecognizer, started only while the mic level is up, so idle is an audio tap.
// stderr: ARMED, WAKE, NEED_MIC, NEED_SPEECH, NEED_ONDEVICE, STATS cpu=<pct> rss=<bytes>, ERR <sentence>.
// Swap the keyword: train an openWakeWord ONNX model (https://github.com/dscripka/openWakeWord) or a Porcupine .ppn
// and replace the heard() check below. A custom Hey Tabby ONNX file is not bundled; this recognizer is the local stand-in.
import Foundation
import Speech
import AVFoundation
import Darwin

func say(_ s: String) { FileHandle.standardError.write((s + "\n").data(using: .utf8)!) }

func heard(_ text: String) -> Bool {
  let folded = text.lowercased()
  let allowed = CharacterSet.lowercaseLetters.union(.whitespaces)
  let n = String(folded.unicodeScalars.map { allowed.contains($0) ? Character($0) : " " })
    .split(separator: " ").joined(separator: " ")
  return n.contains("hey tabby") || n.contains("hey boathouse") || n.contains("hey boat house") // legacy Boathouse alias; mirrors src/main/wake.ts
}

// die-with-parent:begin
// The app holds our stdin open; EOF means it is gone (quit, crash or SIGKILL), so exit instead of orphaning to PID 1 with the mic open.
Thread.detachNewThread {
  while true {
    var b = [UInt8](repeating: 0, count: 64)
    if read(0, &b, 64) <= 0 { exit(0) }
  }
}
// die-with-parent:end

let mic = DispatchSemaphore(value: 0)
var micOK = false
AVCaptureDevice.requestAccess(for: .audio) { ok in micOK = ok; mic.signal() }
mic.wait()
if !micOK { say("NEED_MIC"); exit(0) }

let speech = DispatchSemaphore(value: 0)
var speechOK = false
SFSpeechRecognizer.requestAuthorization { status in speechOK = status == .authorized; speech.signal() }
speech.wait()
if !speechOK { say("NEED_SPEECH"); exit(0) }

guard let rec = SFSpeechRecognizer(locale: Locale(identifier: "en-US")), rec.supportsOnDeviceRecognition else {
  say("NEED_ONDEVICE"); exit(0)
}

final class Spot: NSObject, SFSpeechRecognitionTaskDelegate {
  let engine = AVAudioEngine()
  let rec: SFSpeechRecognizer
  var request: SFSpeechAudioBufferRecognitionRequest?
  var task: SFSpeechRecognitionTask?
  var hot = false
  var quiet = 0
  var lastCPU = ProcessInfo.processInfo.systemUptime
  var lastUser: Double = 0
  var lastSys: Double = 0
  var fired = false

  init(_ rec: SFSpeechRecognizer) { self.rec = rec }

  func start() throws {
    let input = engine.inputNode
    let fmt = input.outputFormat(forBus: 0)
    input.installTap(onBus: 0, bufferSize: 1024, format: fmt) { [weak self] buf, _ in self?.onBuf(buf) }
    engine.prepare()
    try engine.start()
    say("ARMED")
    sample(reset: true)
  }

  func onBuf(_ buf: AVAudioPCMBuffer) {
    guard let ch = buf.floatChannelData?[0] else { return }
    let n = Int(buf.frameLength)
    if n == 0 { return }
    var sum: Float = 0
    for i in 0..<n { let s = ch[i]; sum += s * s }
    let rms = sqrt(sum / Float(n))
    if rms > 0.02 {
      quiet = 0
      if !hot { begin(buf) }
      request?.append(buf)
    } else if hot {
      quiet += 1
      request?.append(buf)
      if quiet > 12 { end() } // ~0.8 s of quiet at 1024 frames
    }
  }

  func begin(_ buf: AVAudioPCMBuffer) {
    hot = true
    let r = SFSpeechAudioBufferRecognitionRequest()
    r.requiresOnDeviceRecognition = true
    r.shouldReportPartialResults = true
    request = r
    task = rec.recognitionTask(with: r, delegate: self)
  }

  func end() {
    hot = false
    quiet = 0
    request?.endAudio()
    request = nil
    task?.cancel()
    task = nil
  }

  func speechRecognitionTask(_ task: SFSpeechRecognitionTask, didHypothesizeTranscription t: SFTranscription) { check(t.formattedString) }
  func speechRecognitionTask(_ task: SFSpeechRecognitionTask, didFinishRecognition r: SFSpeechRecognitionResult) { check(r.bestTranscription.formattedString); end() }

  func check(_ text: String) {
    if fired || !heard(text) { return }
    fired = true
    say("WAKE")
    end()
    DispatchQueue.global().asyncAfter(deadline: .now() + 2) { [weak self] in self?.fired = false }
  }

  func sample(reset: Bool) {
    var usage = rusage()
    getrusage(RUSAGE_SELF, &usage)
    let user = Double(usage.ru_utime.tv_sec) + Double(usage.ru_utime.tv_usec) / 1e6
    let sys = Double(usage.ru_stime.tv_sec) + Double(usage.ru_stime.tv_usec) / 1e6
    let now = ProcessInfo.processInfo.systemUptime
    if !reset {
      let dt = max(0.001, now - lastCPU)
      let cpu = (user - lastUser + sys - lastSys) / dt * 100
      var info = mach_task_basic_info()
      var count = mach_msg_type_number_t(MemoryLayout<mach_task_basic_info_data_t>.size / 4)
      let kr = withUnsafeMutablePointer(to: &info) {
        $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
          task_info(mach_task_self_, task_flavor_t(MACH_TASK_BASIC_INFO), $0, &count)
        }
      }
      let rss = kr == KERN_SUCCESS ? info.resident_size : 0
      say(String(format: "STATS cpu=%.2f rss=%llu", cpu, rss))
    }
    lastCPU = now
    lastUser = user
    lastSys = sys
  }
}

let spot = Spot(rec)
do { try spot.start() } catch { say("ERR \(error.localizedDescription)"); exit(1) }
Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in spot.sample(reset: false) }
dispatchMain()
