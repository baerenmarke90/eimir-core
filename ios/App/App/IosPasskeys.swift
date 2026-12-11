import AuthenticationServices
import Capacitor
import Foundation

/// Bridge from the Web layer to the system passkey sheet (#77).
///
/// It follows the contract of the Android bridge (`PasskeysPlugin.java`): the server's WebAuthn
/// options arrive as JSON, the platform's answer goes back as JSON, and this class reads no
/// credential material. iOS runs a ceremony only for a relying party the app is associated
/// with (`webcredentials:` in `App.entitlements` and the served `apple-app-site-association`).
/// It signs the relying party's HTTPS origin, so the server needs no app-specific origin.
///
/// Two outcomes differ from Android because the platform does not report them:
/// - A device without a passkey for the service gets the system sheet that offers a passkey
///   from a nearby device; closing it is a cancellation.
/// - An app that is not associated with the relying party fails like any refused ceremony.
@objc(PasskeysPlugin)
final class IosPasskeysPlugin: CAPPlugin, CAPBridgedPlugin,
    ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    let identifier = "Passkeys"
    let jsName = "Passkeys"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isAvailable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "create", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
    ]
    /// `ASAuthorizationError.Code.matchedExcludedCredential`, which iOS 18 named. Compared by
    /// value so the file builds against every SDK that can build the app.
    private static let matchedExcludedCredential = 1006
    private var pending: CAPPluginCall?
    private var controller: ASAuthorizationController?

    @objc func isAvailable(_ call: CAPPluginCall) {
        // Every iOS version the app supports has platform passkeys.
        call.resolve(["available": true])
    }

    @objc func create(_ call: CAPPluginCall) {
        guard let json = call.getString("requestJson"),
              let options = PasskeyCodec.registrationOptions(json: json)
        else {
            call.reject("Passkey request is missing", "FAILED")
            return
        }
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(
            relyingPartyIdentifier: options.relyingParty)
        let request = provider.createCredentialRegistrationRequest(
            challenge: options.challenge, name: options.userName, userID: options.userId)
        request.displayName = options.displayName
        request.userVerificationPreference = Self.preference(options.userVerification)
        if #available(iOS 17.4, *) {
            // Older versions cannot exclude; there a second passkey for the same Account
            // replaces the first one on the device.
            request.excludedCredentials = options.excludedCredentials.map {
                ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0)
            }
        }
        perform(request, for: call)
    }

    @objc func get(_ call: CAPPluginCall) {
        guard let json = call.getString("requestJson"),
              let options = PasskeyCodec.assertionOptions(json: json)
        else {
            call.reject("Passkey request is missing", "FAILED")
            return
        }
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(
            relyingPartyIdentifier: options.relyingParty)
        let request = provider.createCredentialAssertionRequest(challenge: options.challenge)
        request.allowedCredentials = options.allowedCredentials.map {
            ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0)
        }
        request.userVerificationPreference = Self.preference(options.userVerification)
        perform(request, for: call)
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        bridge?.webView?.window ?? ASPresentationAnchor()
    }

    func authorizationController(
        controller: ASAuthorizationController,
        didCompleteWithAuthorization authorization: ASAuthorization
    ) {
        guard let call = finish() else { return }
        guard let responseJson = Self.responseJson(for: authorization.credential) else {
            call.reject("Unexpected credential response", "FAILED")
            return
        }
        call.resolve(["responseJson": responseJson])
    }

    func authorizationController(
        controller: ASAuthorizationController,
        didCompleteWithError error: Error
    ) {
        guard let call = finish() else { return }
        call.reject("Passkey ceremony did not complete", Self.failureCode(for: error))
    }

    private func perform(_ request: ASAuthorizationRequest, for call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.pending == nil else {
                call.reject("A passkey sheet is already open", "FAILED")
                return
            }
            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = self
            controller.presentationContextProvider = self
            self.pending = call
            self.controller = controller
            controller.performRequests()
        }
    }

    private func finish() -> CAPPluginCall? {
        let call = pending
        pending = nil
        controller = nil
        return call
    }

    private static func responseJson(for credential: ASAuthorizationCredential) -> String? {
        if let created = credential as? ASAuthorizationPlatformPublicKeyCredentialRegistration {
            guard let attestation = created.rawAttestationObject else { return nil }
            return PasskeyCodec.registrationResponse(
                credentialId: created.credentialID,
                clientData: created.rawClientDataJSON,
                attestation: attestation)
        }
        if let used = credential as? ASAuthorizationPlatformPublicKeyCredentialAssertion {
            let authenticatorData: Data? = used.rawAuthenticatorData
            let signature: Data? = used.signature
            let userHandle: Data? = used.userID
            guard let authenticatorData = authenticatorData, let signature = signature else {
                return nil
            }
            return PasskeyCodec.assertionResponse(
                credentialId: used.credentialID,
                clientData: used.rawClientDataJSON,
                authenticatorData: authenticatorData,
                signature: signature,
                userHandle: userHandle)
        }
        return nil
    }

    private static func failureCode(for error: Error) -> String {
        guard let failure = error as? ASAuthorizationError else { return "FAILED" }
        if failure.code == .canceled { return "CANCELLED" }
        if failure.code.rawValue == matchedExcludedCredential { return "ALREADY_REGISTERED" }
        return "FAILED"
    }

    private static func preference(
        _ value: String
    ) -> ASAuthorizationPublicKeyCredentialUserVerificationPreference {
        switch value {
        case "required": return .required
        case "discouraged": return .discouraged
        default: return .preferred
        }
    }
}
