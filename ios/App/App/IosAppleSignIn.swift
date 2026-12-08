import AuthenticationServices
import Capacitor
import Foundation

/// Sign in with Apple through the system sheet (ASAuthorizationController).
///
/// The server starts the flow and hands the app its nonce; the sheet returns an
/// authorization code for the app's bundle ID, which the server exchanges and
/// verifies itself. The identity token is not passed on: the server reads it
/// from Apple's token response. Apple reports the name only on the first
/// authorization, so it is returned when present.
@objc(AppleSignInPlugin)
final class IosAppleSignInPlugin: CAPPlugin, CAPBridgedPlugin,
    ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    let identifier = "AppleSignIn"
    let jsName = "AppleSignIn"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "authorize", returnType: CAPPluginReturnPromise)
    ]
    private var pending: CAPPluginCall?
    private var controller: ASAuthorizationController?

    @objc func authorize(_ call: CAPPluginCall) {
        guard let nonce = call.getString("nonce"), !nonce.isEmpty, nonce.count <= 512 else {
            call.reject("Sign in with Apple needs a nonce", "INVALID_REQUEST")
            return
        }
        let requestProfile = call.getBool("requestProfile") ?? true
        DispatchQueue.main.async {
            guard self.pending == nil else {
                call.reject("Sign in with Apple is already open", "BUSY")
                return
            }
            let request = ASAuthorizationAppleIDProvider().createRequest()
            request.requestedScopes = requestProfile ? [.fullName, .email] : []
            request.nonce = nonce
            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = self
            controller.presentationContextProvider = self
            self.pending = call
            self.controller = controller
            controller.performRequests()
        }
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        bridge?.webView?.window ?? ASPresentationAnchor()
    }

    func authorizationController(
        controller: ASAuthorizationController,
        didCompleteWithAuthorization authorization: ASAuthorization
    ) {
        guard let call = finish() else { return }
        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let codeData = credential.authorizationCode,
              let code = String(data: codeData, encoding: .utf8), !code.isEmpty
        else {
            call.reject("Sign in with Apple returned no authorization code", "FAILED")
            return
        }
        var result: [String: Any] = ["code": code]
        if let name = credential.fullName {
            let formatted = PersonNameComponentsFormatter().string(from: name)
            if !formatted.isEmpty { result["displayName"] = formatted }
        }
        call.resolve(result)
    }

    func authorizationController(
        controller: ASAuthorizationController,
        didCompleteWithError error: Error
    ) {
        guard let call = finish() else { return }
        if let failure = error as? ASAuthorizationError, failure.code == .canceled {
            call.reject("Sign in with Apple was cancelled", "CANCELLED")
            return
        }
        call.reject("Sign in with Apple failed", "FAILED")
    }

    private func finish() -> CAPPluginCall? {
        let call = pending
        pending = nil
        controller = nil
        return call
    }
}
