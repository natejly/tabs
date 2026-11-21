// boathouse-sck: captures system audio via ScreenCaptureKit, writes [u32 LE length][s16le mono 48k PCM] frames to stdout.
// stderr: `READY` once capturing, `ERR <sentence>` on failure. Exits on SIGTERM/SIGINT/stdin EOF.
import Foundation
import ScreenCaptureKit
import CoreMedia

func say(_ s: String) { FileHandle.standardError.write((s + "\n").data(using: .utf8)!) }

let denied = "Screen Recording permission is needed for system audio. Allow it in System Settings > Privacy & Security > Screen & System Audio Recording, then try again."

final class Out: NSObject, SCStreamOutput, SCStreamDelegate {
  func stream(_ stream: SCStream, didOutputSampleBuffer sb: CMSampleBuffer, of type: SCStreamOutputType) {
    guard type == .audio, sb.isValid, CMSampleBufferGetNumSamples(sb) > 0,
          let fmt = CMSampleBufferGetFormatDescription(sb),
          let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(fmt)?.pointee else { return }
    var size = 0
    CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(sb, bufferListSizeNeededOut: &size, bufferListOut: nil, bufferListSize: 0, blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: 0, blockBufferOut: nil)
    let raw = UnsafeMutableRawPointer.allocate(byteCount: size, alignment: 16)
    defer { raw.deallocate() }
    let abl = raw.bindMemory(to: AudioBufferList.self, capacity: 1)
    var block: CMBlockBuffer?
    guard CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(sb, bufferListSizeNeededOut: nil, bufferListOut: abl, bufferListSize: size, blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment, blockBufferOut: &block) == noErr else { return }
    let first = UnsafeMutableAudioBufferListPointer(abl)[0]
    guard let data = first.mData else { return }
    let isFloat = asbd.mFormatFlags & kAudioFormatFlagIsFloat != 0
    // Interleaved multi-channel would need a downmix; we ask SCK for mono so channel 0 is the signal.
    let ch = (asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved != 0) ? 1 : Int(max(asbd.mChannelsPerFrame, 1))
    let frames = Int(first.mDataByteSize) / (isFloat ? 4 : 2) / ch
    var pcm = Data(count: frames * 2)
    pcm.withUnsafeMutableBytes { (o: UnsafeMutableRawBufferPointer) in
      let dst = o.bindMemory(to: Int16.self)
      if isFloat {
        let src = data.assumingMemoryBound(to: Float.self)
        for i in 0..<frames { dst[i] = Int16(littleEndian: Int16(max(-1, min(1, src[i * ch])) * 32767)) }
      } else {
        let src = data.assumingMemoryBound(to: Int16.self)
        for i in 0..<frames { dst[i] = src[i * ch] }
      }
    }
    var len = UInt32(pcm.count).littleEndian
    var frame = Data(bytes: &len, count: 4)
    frame.append(pcm)
    FileHandle.standardOutput.write(frame)
  }
  func stream(_ stream: SCStream, didStopWithError error: Error) {
    say("ERR The system audio capture stopped: \(error.localizedDescription)")
    exit(1)
  }
}

var signalSources: [DispatchSourceSignal] = []
let out = Out()
var stream: SCStream?

func shutdown() {
  guard let s = stream else { exit(0) }
  s.stopCapture { _ in exit(0) }
  DispatchQueue.global().asyncAfter(deadline: .now() + 1.5) { exit(0) }
}

Task {
  do {
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    guard let display = content.displays.first else { say("ERR No display found to capture audio from."); exit(1) }
    let cfg = SCStreamConfiguration()
    cfg.capturesAudio = true
    cfg.excludesCurrentProcessAudio = true
    cfg.sampleRate = 48000
    cfg.channelCount = 1
    cfg.width = 2
    cfg.height = 2
    cfg.minimumFrameInterval = CMTime(value: 1, timescale: 1)
    // Notch helper windows (sharingType none, plus these ids) stay out of the meeting recording.
    let exclude = Set(CommandLine.arguments.dropFirst().compactMap(UInt32.init))
    let skip = content.windows.filter { exclude.contains($0.windowID) }
    let s = SCStream(filter: SCContentFilter(display: display, excludingWindows: skip), configuration: cfg, delegate: out)
    try s.addStreamOutput(out, type: .audio, sampleHandlerQueue: DispatchQueue(label: "sck.audio"))
    try await s.startCapture()
    stream = s
    say("READY")
  } catch {
    let e = error as NSError
    // -3801: user declined TCC for screen capture.
    say("ERR " + (e.domain == SCStreamErrorDomain && e.code == -3801 ? denied : "System audio capture failed: \(e.localizedDescription)"))
    exit(1)
  }
}

for sig in [SIGTERM, SIGINT] {
  signal(sig, SIG_IGN)
  let src = DispatchSource.makeSignalSource(signal: sig, queue: .main)
  src.setEventHandler { shutdown() }
  src.resume()
  signalSources.append(src)
}
Thread.detachNewThread { _ = FileHandle.standardInput.readDataToEndOfFile(); DispatchQueue.main.async { shutdown() } }
dispatchMain()
