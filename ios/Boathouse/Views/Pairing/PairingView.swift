import BoathouseKit
import SwiftUI

struct PairingView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    @State private var url = ""
    @State private var code = ""
    @State private var busy = false
    @State private var error: String?
    @State private var scanning = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text("Boathouse").font(.largeTitle.weight(.bold)).padding(.top, 40)
                Text("Pair this phone with Boathouse on the computer that runs the server. Both need Tailscale running.").foregroundStyle(Theme.text2)

                Button { scanning = true } label: { Label("Scan the QR code", systemImage: "qrcode.viewfinder").frame(maxWidth: .infinity) }
                    .buttonStyle(AccentButtonStyle())
                Button { pastePairingLink() } label: { Label("Paste pairing link", systemImage: "doc.on.clipboard").frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered).disabled(busy)

                VStack(alignment: .leading, spacing: 8) {
                    Text("Server address").font(.footnote).foregroundStyle(Theme.text3)
                    TextField("http://100.x.y.z:4000 or https://name.ts.net", text: $url)
                        .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                        .onChange(of: url) { _, v in if let l = PairingInput.link(in: v) { url = l.url.absoluteString; code = l.code } }
                        .padding(12).card()
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text("Pairing code").font(.footnote).foregroundStyle(Theme.text3)
                    TextField("Code", text: $code)
                        .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.numberPad).textContentType(.oneTimeCode)
                        .onChange(of: code) { _, v in if PairingInput.digits(v) != v { code = PairingInput.digits(v) } }
                        .padding(12).card()
                }
                if let error { Text(error).font(.footnote).foregroundStyle(Theme.bad) }
                Button { Task { await pair() } } label: {
                    HStack { if busy { ProgressView() }; Text("Pair").frame(maxWidth: .infinity) }
                }
                .buttonStyle(AccentButtonStyle())
                .disabled(busy || url.isEmpty || code.count < 6)
            }
            .padding(20)
        }
        .overlay(alignment: .topTrailing) {
            Button("Cancel") { dismiss() }.padding()
        }
        .onAppear { if url.isEmpty { url = state.creds?.url.absoluteString ?? "" }; takePending() }
        .onChange(of: state.pendingPair?.1) { _, _ in takePending() }
        .fullScreenCover(isPresented: $scanning) {
            QRScannerView { text in
                guard let l = PairingInput.link(in: text) else { return false }
                fill(l.url, l.code)
                return true
            }
        }
    }

    private func fill(_ u: URL, _ c: String) { url = u.absoluteString; code = c; Task { await pair() } }

    private func pastePairingLink() {
        if let l = PairingInput.link(in: UIPasteboard.general.string ?? "") { fill(l.url, l.code) }
        else { error = "The clipboard has no Boathouse pairing link. Copy it from the computer that runs the server first." }
    }

    private func takePending() {
        if let (u, c) = state.pendingPair { url = u.absoluteString; code = c; state.pendingPair = nil; Task { await pair() } }
    }

    private func pair() async {
        error = nil
        guard let u = PairingInput.normalizeURL(url) else { error = PairingInput.problem(url) ?? "That address does not look right."; return }
        busy = true; defer { busy = false }
        do { try await state.pair(url: u, code: code); dismiss() } catch { self.error = Visibility.errorText(error.localizedDescription) }
    }
}
