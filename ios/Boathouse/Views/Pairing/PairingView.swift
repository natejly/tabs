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
    @State private var joining = false
    @State private var outcomes: [AppState.JoinOutcome]?
    @State private var manual = false

    var body: some View {
        NavigationStack { content }
    }

    private var content: some View {
        ScrollView {
            VStack(spacing: Metrics.gutter) {
                mates.padding(.top, Metrics.gutter)
                Text("Tabs").font(.largeTitle.bold()).foregroundStyle(Theme.text)
                Text("Pair this phone with the computer that runs the server. Both need Tailscale running.")
                    .foregroundStyle(Theme.text3).multilineTextAlignment(.center)
                if let outcomes { results(outcomes) }

                Button { scanning = true } label: { Label("Scan the QR code", systemImage: "qrcode.viewfinder").frame(maxWidth: .infinity) }
                    .buttonStyle(AccentButtonStyle())
                Button { pastePairingLink() } label: { Label("Paste pairing link", systemImage: "doc.on.clipboard").frame(maxWidth: .infinity) }
                    .buttonStyle(AccentButtonStyle(tone: Theme.text, filled: false)).disabled(busy)
                if busy { ProgressView() }
                if let error { Text(error).font(.footnote).foregroundStyle(Theme.bad).multilineTextAlignment(.center) }

                DisclosureGroup("Enter a code instead", isExpanded: $manual) { fields.padding(.top, Metrics.inner) }
                    .tint(Theme.text2)
            }
            .padding(Metrics.gutter)
            .frame(maxWidth: 480)
            .frame(maxWidth: .infinity)
        }
        .background(Theme.bg)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        .onChange(of: url) { _, v in if !v.isEmpty { manual = true } }
        .onAppear { if url.isEmpty { url = state.creds?.url.absoluteString ?? "" }; takePending() }
        // A link opened while this sheet is up (first run): the alert on RootView sits under the sheet, so ask here.
        .alert("Pair this phone?", isPresented: Binding(get: { state.pendingLink != nil && !state.locked }, set: { if !$0 { state.cancelPendingLink() } })) {
            Button("Pair") { state.confirmPendingLink() }
            Button("Cancel", role: .cancel) { state.cancelPendingLink() }
        } message: { Text(RootView.pairMessage(state.pendingLink)) }
        .onChange(of: state.pendingPair?.1) { _, _ in takePending() }
        .onChange(of: state.pendingJoin?.first?.code) { _, _ in takePending() }
        .fullScreenCover(isPresented: $scanning) {
            QRScannerView { text in
                if let nodes = PairingInput.joinLink(in: text) { join(nodes); return true }
                guard let l = PairingInput.link(in: text) else { return false }
                fill(l.url, l.code)
                return true
            }
        }
    }

    /// Our own Crewmates, still: decoration only.
    private var mates: some View {
        HStack(spacing: Metrics.gutter) {
            mate(.circle, 1)
            mate(.squircle, 0)
            mate(.drop, 2)
        }
        .accessibilityHidden(true)
    }

    private func mate(_ shape: MateShape, _ i: Int) -> some View {
        CrewmateView(shape: shape, color: Mate.colors[i].hex, mood: .idle, size: 56, seed: i + 1, animate: false, nudge: false, solid: true)
    }

    private var fields: some View {
        VStack(alignment: .leading, spacing: Metrics.inner) {
            VStack(alignment: .leading, spacing: Metrics.gap) {
                Text("Server address").font(.footnote).foregroundStyle(Theme.text3)
                TextField("http://100.x.y.z:4000 or https://name.ts.net", text: $url)
                    .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                    .onChange(of: url) { _, v in if let l = PairingInput.link(in: v) { url = l.url.absoluteString; code = l.code } }
                    .padding(Metrics.inner).card()
                if let note = PairingInput.warning(url) { Text(note).font(.footnote).foregroundStyle(Theme.warn) }
            }
            VStack(alignment: .leading, spacing: Metrics.gap) {
                Text("Pairing code").font(.footnote).foregroundStyle(Theme.text3)
                TextField("Code", text: $code)
                    .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.numberPad).textContentType(.oneTimeCode)
                    .onChange(of: code) { _, v in if PairingInput.digits(v) != v { code = PairingInput.digits(v) } }
                    .padding(Metrics.inner).card()
            }
            Button { Task { await pair() } } label: { Text("Pair").frame(maxWidth: .infinity) }
                .buttonStyle(AccentButtonStyle())
                .disabled(busy || joining || url.isEmpty || code.count < 6)
        }
    }

    private func fill(_ u: URL, _ c: String) { url = u.absoluteString; code = c; Task { await pair() } }

    private func pastePairingLink() {
        let clip = UIPasteboard.general.string ?? ""
        if let nodes = PairingInput.joinLink(in: clip) { join(nodes) }
        else if let l = PairingInput.link(in: clip) { fill(l.url, l.code) }
        else { error = "The clipboard has no Boathouse pairing link. Copy it from the computer that runs the server first." }
    }

    private func join(_ nodes: [JoinNode]) {
        error = nil; joining = true; busy = true
        Task {
            outcomes = await state.join(nodes)
            busy = false; joining = false
            if outcomes?.allSatisfy({ $0.error == nil }) == true { try? await Task.sleep(nanoseconds: 1_200_000_000); dismiss() }
        }
    }

    /// One row per node of a join link: paired, or why not.
    private func results(_ rows: [AppState.JoinOutcome]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(rows) { r in
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: r.error == nil ? "checkmark.circle.fill" : "xmark.circle.fill").foregroundStyle(r.error == nil ? Theme.ok : Theme.bad)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(r.name).font(.subheadline.weight(.medium))
                        Text(r.error ?? "Paired").font(.footnote).foregroundStyle(r.error == nil ? Theme.text3 : Theme.bad)
                    }
                }
            }
            if rows.contains(where: { $0.error != nil }) { Button("Done") { dismiss() }.buttonStyle(AccentButtonStyle(filled: false)) }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading).card()
    }

    private func takePending() {
        if let nodes = state.pendingJoin { state.pendingJoin = nil; join(nodes); return }
        if let (u, c) = state.pendingPair { url = u.absoluteString; code = c; state.pendingPair = nil; Task { await pair() } }
    }

    private func pair() async {
        error = nil
        guard let u = PairingInput.normalizeURL(url) else { error = PairingInput.problem(url) ?? "That address does not look right."; return }
        busy = true; defer { busy = false }
        do { try await state.pair(url: u, code: code); dismiss() } catch {
            // The system refuses plain http to a raw tailnet IP before the server is reached: say why, not "something went wrong".
            let ats = error.localizedDescription.contains("App Transport Security") || (error as? URLError)?.code.rawValue == -1022
            self.error = (ats ? PairingInput.warning(url) : nil) ?? Visibility.errorText(error.localizedDescription)
        }
    }
}
