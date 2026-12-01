import SwiftUI
import UIKit

/// The camera. The presenter closes it through `onDone` (it owns the `isPresented` flag): an `@Environment(\.dismiss)` copied into
/// the coordinator is read outside a view update and may not reach the sheet, which left the camera open after a shot.
struct CameraPicker: UIViewControllerRepresentable {
    var onImage: (UIImage) -> Void
    var onDone: () -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let p = UIImagePickerController()
        p.sourceType = .camera
        p.delegate = context.coordinator
        return p
    }
    func updateUIViewController(_ vc: UIImagePickerController, context: Context) { context.coordinator.parent = self }
    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        var parent: CameraPicker
        init(_ p: CameraPicker) { parent = p }
        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let i = (info[.editedImage] ?? info[.originalImage]) as? UIImage { parent.onImage(i) }
            parent.onDone()
        }
        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { parent.onDone() }
    }
}
