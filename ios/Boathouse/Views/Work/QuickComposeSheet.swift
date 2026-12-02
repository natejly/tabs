import BoathouseKit
import PhotosUI
import SwiftUI

/// Pick a Bot, type a task, send (photos optional). Opens that Bot's chat. A new Bot comes from the menu.
struct QuickComposeSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    @State private var botId = ""
    @State private var text = ""
    @State private var images: [ImageInput] = []
    @State private var picks: [PhotosPickerItem] = []
    @State private var busy = false
    @State private var newBot = false

    private var bots: [Agent] { state.agents.filter { $0.kind == "bot" && $0.archived != true } }

    var body: some View {
        NavigationStack {
            Form {
                Section("Bot") {
                    Picker("Send to", selection: $botId) { ForEach(bots) { Text($0.name).tag($0.id) } }
                    Button { newBot = true } label: { Label("New Bot…", systemImage: "person.crop.circle.badge.plus") }
                }
                Section("Task") {
                    TextEditor(text: $text).frame(minHeight: 120)
                    PhotosPicker(selection: $picks, maxSelectionCount: max(1, ImageProcessing.maxImages - images.count), matching: .images) {
                        Label(images.isEmpty ? "Add photos" : "\(images.count) photo\(images.count == 1 ? "" : "s") attached", systemImage: "photo")
                    }
                }
            }
            .scrollContentBackground(.hidden).background(Theme.bg)
            .navigationTitle("Send a task").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Send") { send() }.disabled(busy || botId.isEmpty || (text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && images.isEmpty)) }
            }
            .sheet(isPresented: $newBot) { NewBotSheet() }
            .onAppear { if botId.isEmpty { botId = (state.agents.first { $0.isMain == true } ?? bots.first)?.id ?? "" } }
            .onChange(of: picks) { _, items in
                Task {
                    for i in items {
                        guard images.count < ImageProcessing.maxImages, let d = try? await i.loadTransferable(type: Data.self), let ui = UIImage(data: d), let inp = ImageProcessing.imageInput(from: ui) else { continue }
                        images.append(inp)
                    }
                    picks = []
                }
            }
        }
    }

    private func send() {
        busy = true
        let id = botId, t = text.trimmingCharacters(in: .whitespacesAndNewlines), imgs = images
        Task {
            await state.send(agentId: id, text: t, images: imgs, files: [], mode: .send)
            busy = false
            dismiss()
            state.open(agentId: id)
        }
    }
}

/// "N need you" on every screen: opens the whole pending-approval queue. Approve and Not now work without opening each chat.
struct PendingQueueSheet: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    @State private var answered: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 10) {
                    if let answered { Text(answered).font(.footnote).foregroundStyle(Theme.text2).frame(maxWidth: .infinity, alignment: .leading) }
                    if state.pendingList.isEmpty { Text("Nothing is waiting for you.").foregroundStyle(Theme.text3).padding(.top, 40) }
                    ForEach(state.pendingList) { p in NeedsYouCard(pending: p) { answered = $0 } }
                }.padding(16)
            }
            .background(Theme.page)
            .navigationTitle("Needs you").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .task { await state.refreshApprovals() }
        }
    }
}
