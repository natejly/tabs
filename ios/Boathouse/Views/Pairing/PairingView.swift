import BoathouseKit
import SwiftUI
import VisionKit

struct PairingView: View {
    @Environment(AppState.self) private var state
    @State private var url = ""
    @State private var code = ""
    @State private var busy = false
    @State private var error: String?
    @State private var scanning = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text("Boathouse").font(.largeTitle.weight(.bold)).padding(.top, 40)
                Text("Pair this phone with Boathouse on your Mac. Both need Tailscale running.").foregroundStyle(Theme.text2)

                if DataScannerViewController.isSupported && DataScannerViewController.isAvailable {
                    Button { scanning = true } label: { Label("Scan the QR code", systemImage: "qrcode.viewfinder").frame(maxWidth: .infinity) }
                        .buttonStyle(AccentButtonStyle())
                }

                VStack(alignment: .leading, spacing: 6) {
                    Text("Server address").font(.footnote).foregroundStyle(Theme.text3)
                    TextField("https://your-mac.your-tailnet.ts.net", text: $url)
                        .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                        .padding(12).card()
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text("Pairing code").font(.footnote).foregroundStyle(Theme.text3)
                    TextField("6 digits", text: $code)
                        .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.asciiCapable)
                        .padding(12).card()
                }
                if let error { Text(error).font(.footnote).foregroundStyle(Theme.bad) }
                Button { Task { await pair() } } label: {
                    HStack { if busy { ProgressView() }; Text("Pair").frame(maxWidth: .infinity) }
                }
                .buttonStyle(AccentButtonStyle())
                .disabled(busy || url.isEmpty || code.isEmpty)
            }
            .padding(20)
        }
        .onAppear(perform: takePending)
        .onChange(of: state.pendingPair?.1) { _, _ in takePending() }
        .sheet(isPresented: $scanning) {
            QRScanner { text in
                scanning = false
                if let u = URL(string: text), case .pair(let pu, let c)? = DeepLink.parse(u) { url = pu.absoluteString; code = c; Task { await pair() } }
                else { error = "That QR code is not a Boathouse pairing code." }
            }
            .ignoresSafeArea()
        }
    }

    private func takePending() {
        if let (u, c) = state.pendingPair { url = u.absoluteString; code = c; state.pendingPair = nil; Task { await pair() } }
    }

    private func pair() async {
        error = nil
        var raw = url.trimmingCharacters(in: .whitespacesAndNewlines)
        if !raw.contains("://") { raw = "https://" + raw }
        guard let u = URL(string: raw), u.scheme == "https" || u.scheme == "http", u.host != nil else { error = "That address does not look right."; return }
        busy = true; defer { busy = false }
        do { try await state.pair(url: u, code: code) } catch { self.error = error.localizedDescription }
    }
}

/// Minimal QR scanner (VisionKit). Only offered where DataScannerViewController is available.
struct QRScanner: UIViewControllerRepresentable {
    var onCode: (String) -> Void

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let vc = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], qualityLevel: .balanced, isHighlightingEnabled: true)
        vc.delegate = context.coordinator
        try? vc.startScanning()
        return vc
    }
    func updateUIViewController(_ vc: DataScannerViewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(onCode: onCode) }

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let onCode: (String) -> Void
        private var done = false
        init(onCode: @escaping (String) -> Void) { self.onCode = onCode }
        func dataScanner(_ s: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
            guard !done else { return }
            for case .barcode(let b) in items { if let t = b.payloadStringValue { done = true; onCode(t); return } }
        }
    }
}
