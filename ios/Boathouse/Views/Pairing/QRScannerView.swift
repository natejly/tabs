import AVFoundation
import SwiftUI

/// Full-screen QR scanner. `onCode` returns true when the text was a valid pairing code; scanning goes on after an invalid one.
struct QRScannerView: View {
    var onCode: (String) -> Bool
    @Environment(\.dismiss) private var dismiss
    @State private var access = AVCaptureDevice.authorizationStatus(for: .video)
    @State private var invalid = false
    @State private var torch = false
    private let device = AVCaptureDevice.default(for: .video)

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if device == nil {
                message("camera.slash", "No camera available", "Close this and enter the address and code by hand.", settings: false)
            } else if access == .denied || access == .restricted {
                message("camera.fill", "Camera access is off", "Allow the camera in Settings, or close this and enter the address and code by hand.", settings: true)
            } else if access == .notDetermined {
                ProgressView().tint(.white)
            } else {
                CameraPreview(onText: handle).ignoresSafeArea()
                Overlay()
                VStack {
                    Spacer()
                    Text(invalid ? "That QR code is not a Boathouse pairing code." : "Point the camera at the QR code on the computer that runs the server.")
                        .font(.footnote.weight(.medium)).foregroundStyle(invalid ? Theme.bad : .white).multilineTextAlignment(.center)
                        .padding(.horizontal, 24).padding(.bottom, 60)
                }
            }
        }
        .overlay(alignment: .topTrailing) {
            HStack(spacing: 12) {
                if device?.hasTorch == true && access == .authorized {
                    Button { torch.toggle(); setTorch(torch) } label: { Image(systemName: torch ? "bolt.fill" : "bolt.slash.fill").padding(12).background(.black.opacity(0.5), in: Circle()) }
                        .accessibilityLabel("Torch")
                }
                Button { dismiss() } label: { Image(systemName: "xmark").padding(12).background(.black.opacity(0.5), in: Circle()) }
                    .accessibilityLabel("Close")
            }
            .foregroundStyle(.white).padding()
        }
        .task {
            if access == .notDetermined { _ = await AVCaptureDevice.requestAccess(for: .video); access = AVCaptureDevice.authorizationStatus(for: .video) }
        }
        .onDisappear { setTorch(false) }
    }

    private func handle(_ text: String) {
        if onCode(text) { UINotificationFeedbackGenerator().notificationOccurred(.success); dismiss() }
        else { invalid = true; UINotificationFeedbackGenerator().notificationOccurred(.error) }
    }

    private func setTorch(_ on: Bool) {
        guard let d = device, d.hasTorch, (try? d.lockForConfiguration()) != nil else { return }
        d.torchMode = on ? .on : .off
        d.unlockForConfiguration()
    }

    private func message(_ icon: String, _ title: String, _ detail: String, settings: Bool) -> some View {
        VStack(spacing: 12) {
            Image(systemName: icon).font(.largeTitle)
            Text(title).font(.headline)
            Text(detail).font(.footnote).multilineTextAlignment(.center).foregroundStyle(.white.opacity(0.7))
            if settings, let u = URL(string: UIApplication.openSettingsURLString) { Button("Open Settings") { UIApplication.shared.open(u) }.buttonStyle(AccentButtonStyle()) }
        }
        .foregroundStyle(.white).padding(32)
    }
}

/// Dimmed screen with a clear rounded square to aim at.
private struct Overlay: View {
    var body: some View {
        GeometryReader { g in
            let side = min(g.size.width, g.size.height) * 0.68
            let box = CGRect(x: (g.size.width - side) / 2, y: (g.size.height - side) / 2 - 30, width: side, height: side)
            Path { p in
                p.addRect(CGRect(origin: .zero, size: g.size))
                p.addRoundedRect(in: box, cornerSize: CGSize(width: 24, height: 24))
            }
            .fill(.black.opacity(0.55), style: FillStyle(eoFill: true))
            RoundedRectangle(cornerRadius: Theme.radiusLg).stroke(.white.opacity(0.9), lineWidth: 3).frame(width: side, height: side).position(x: box.midX, y: box.midY)
        }
        .allowsHitTesting(false).ignoresSafeArea()
    }
}

private struct CameraPreview: UIViewRepresentable {
    var onText: (String) -> Void

    func makeUIView(context: Context) -> PreviewView {
        let v = PreviewView()
        let session = context.coordinator.session
        v.preview.session = session
        v.preview.videoGravity = .resizeAspectFill
        let coord = context.coordinator
        coord.queue.async {
            guard let d = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: d), session.canAddInput(input) else { return }
            session.addInput(input)
            let out = AVCaptureMetadataOutput()
            guard session.canAddOutput(out) else { return }
            session.addOutput(out)
            out.setMetadataObjectsDelegate(coord, queue: .main)
            out.metadataObjectTypes = [.qr]
            session.startRunning()
        }
        return v
    }
    func updateUIView(_ v: PreviewView, context: Context) { context.coordinator.onText = onText }
    static func dismantleUIView(_ v: PreviewView, coordinator: Coordinator) { coordinator.queue.async { coordinator.session.stopRunning() } }
    func makeCoordinator() -> Coordinator { Coordinator(onText: onText) }

    final class Coordinator: NSObject, AVCaptureMetadataOutputObjectsDelegate {
        let session = AVCaptureSession()
        let queue = DispatchQueue(label: "boathouse.qr")
        var onText: (String) -> Void
        private var last: (String, Date)?
        init(onText: @escaping (String) -> Void) { self.onText = onText }
        func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
            guard let t = (objects.first as? AVMetadataMachineReadableCodeObject)?.stringValue else { return }
            if let (lt, at) = last, lt == t, Date().timeIntervalSince(at) < 2 { return } // the camera re-reads the same bad code every frame
            last = (t, Date())
            onText(t)
        }
    }
}

private final class PreviewView: UIView {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
    var preview: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
}
