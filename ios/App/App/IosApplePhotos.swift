import Capacitor
import Foundation
import PhotosUI
import UniformTypeIdentifiers

/// Apple Fotos (#56): Apple's own photo picker, including iCloud photos.
///
/// `PHPickerViewController` runs out of process, so the app needs no photo
/// library permission and sees only what the person picks. Each pick is copied
/// as its original file (HEIC or JPEG, full size) into the app's caches and
/// handed to the Web layer as a local URL; the upload path then applies the
/// same checks as a file chosen on the device. Free, no account, no settings.
@objc(ApplePhotosPlugin)
final class IosApplePhotosPlugin: CAPPlugin, CAPBridgedPlugin, PHPickerViewControllerDelegate {
    let identifier = "ApplePhotos"
    let jsName = "ApplePhotos"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pick", returnType: CAPPluginReturnPromise)
    ]
    private var pending: CAPPluginCall?

    @objc func pick(_ call: CAPPluginCall) {
        let limit = min(max(call.getInt("limit") ?? 1, 1), 50)
        DispatchQueue.main.async {
            guard self.pending == nil, let presenter = self.bridge?.viewController else {
                call.reject("The photo picker is already open", "BUSY")
                return
            }
            var configuration = PHPickerConfiguration()
            configuration.filter = .images
            configuration.selectionLimit = limit
            // Keep HEIC originals; never let the picker transcode to JPEG.
            configuration.preferredAssetRepresentationMode = .current
            configuration.selection = .ordered
            let picker = PHPickerViewController(configuration: configuration)
            picker.delegate = self
            self.pending = call
            presenter.present(picker, animated: true)
        }
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let call = pending else { return }
        pending = nil
        if results.isEmpty {
            call.resolve(["files": []])
            return
        }
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("apple-photos", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let group = DispatchGroup()
        var files = [[String: Any]?](repeating: nil, count: results.count)
        let lock = NSLock()
        for (index, result) in results.enumerated() {
            let provider = result.itemProvider
            guard let type = provider.registeredTypeIdentifiers
                .compactMap(UTType.init)
                .first(where: { $0.conforms(to: .image) })
            else { continue }
            group.enter()
            provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                defer { group.leave() }
                guard let url else { return }
                let suffix = type.preferredFilenameExtension ?? url.pathExtension
                let target = folder.appendingPathComponent("\(UUID().uuidString).\(suffix)")
                do {
                    // The provider deletes its file after this block returns.
                    try FileManager.default.copyItem(at: url, to: target)
                } catch {
                    return
                }
                let name = provider.suggestedName.map { "\($0).\(suffix)" } ?? target.lastPathComponent
                let entry: [String: Any] = [
                    "path": target.absoluteString,
                    "name": name,
                    "mimeType": type.preferredMIMEType ?? "image/jpeg",
                ]
                lock.lock()
                files[index] = entry
                lock.unlock()
            }
        }
        group.notify(queue: .main) { [weak self] in
            let picked = files.compactMap { $0 }.map { entry -> [String: Any] in
                var copy = entry
                if let path = entry["path"] as? String, let url = URL(string: path),
                   let web = self?.bridge?.portablePath(fromLocalURL: url) {
                    copy["webPath"] = web.absoluteString
                }
                return copy
            }
            call.resolve(["files": picked])
        }
    }
}
