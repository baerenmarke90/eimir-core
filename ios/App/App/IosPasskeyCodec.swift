import Foundation

/// WebAuthn JSON for the passkey bridge (#77).
///
/// The server's options arrive as the JSON the WebAuthn specification defines, and the
/// platform's result goes back in the same form, as the Android bridge delivers it. This type
/// only translates between that JSON and the values AuthenticationServices takes and returns;
/// it verifies nothing. It uses Foundation alone, so `ios/scripts/passkey-codec-check.swift`
/// checks it without a device.
enum PasskeyCodec {
    struct RegistrationOptions: Equatable {
        let relyingParty: String
        let challenge: Data
        let userId: Data
        let userName: String
        let displayName: String
        let excludedCredentials: [Data]
        let userVerification: String
    }

    struct AssertionOptions: Equatable {
        let relyingParty: String
        let challenge: Data
        let allowedCredentials: [Data]
        let userVerification: String
    }

    private static let defaultUserVerification = "preferred"

    /// Reads `PublicKeyCredentialCreationOptionsJSON`; nil when a required member is missing.
    static func registrationOptions(json: String) -> RegistrationOptions? {
        guard let options = object(json),
              let relyingParty = (options["rp"] as? [String: Any])?["id"] as? String,
              !relyingParty.isEmpty,
              let user = options["user"] as? [String: Any],
              let userId = data(user["id"]),
              let userName = user["name"] as? String,
              let challenge = data(options["challenge"])
        else { return nil }
        let selection = options["authenticatorSelection"] as? [String: Any]
        return RegistrationOptions(
            relyingParty: relyingParty,
            challenge: challenge,
            userId: userId,
            userName: userName,
            displayName: user["displayName"] as? String ?? userName,
            excludedCredentials: credentialIds(options["excludeCredentials"]),
            userVerification: selection?["userVerification"] as? String ?? defaultUserVerification
        )
    }

    /// Reads `PublicKeyCredentialRequestOptionsJSON`; nil when a required member is missing.
    static func assertionOptions(json: String) -> AssertionOptions? {
        guard let options = object(json),
              let relyingParty = options["rpId"] as? String,
              !relyingParty.isEmpty,
              let challenge = data(options["challenge"])
        else { return nil }
        return AssertionOptions(
            relyingParty: relyingParty,
            challenge: challenge,
            allowedCredentials: credentialIds(options["allowCredentials"]),
            userVerification: options["userVerification"] as? String ?? defaultUserVerification
        )
    }

    /// Writes `RegistrationResponseJSON` for a passkey the platform created.
    static func registrationResponse(
        credentialId: Data, clientData: Data, attestation: Data
    ) -> String? {
        let response: [String: Any] = [
            "clientDataJSON": encode(clientData),
            "attestationObject": encode(attestation),
            // What a platform passkey offers: this device, or another one nearby.
            "transports": ["internal", "hybrid"],
        ]
        return credentialJson(credentialId: credentialId, response: response)
    }

    /// Writes `AuthenticationResponseJSON` for a passkey the platform used.
    static func assertionResponse(
        credentialId: Data, clientData: Data, authenticatorData: Data, signature: Data,
        userHandle: Data?
    ) -> String? {
        var response: [String: Any] = [
            "clientDataJSON": encode(clientData),
            "authenticatorData": encode(authenticatorData),
            "signature": encode(signature),
        ]
        if let userHandle = userHandle, !userHandle.isEmpty {
            response["userHandle"] = encode(userHandle)
        }
        return credentialJson(credentialId: credentialId, response: response)
    }

    static func encode(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    /// Decodes unpadded base64url; nil for anything else, including an empty value.
    static func decode(_ text: String) -> Data? {
        guard !text.isEmpty, text.count % 4 != 1,
              !text.contains("+"), !text.contains("/"), !text.contains("=")
        else { return nil }
        let padding = String(repeating: "=", count: (4 - text.count % 4) % 4)
        let standard = text
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        return Data(base64Encoded: standard + padding)
    }

    private static func credentialJson(credentialId: Data, response: [String: Any]) -> String? {
        let id = encode(credentialId)
        let credential: [String: Any] = [
            "id": id,
            "rawId": id,
            "type": "public-key",
            "authenticatorAttachment": "platform",
            "response": response,
            "clientExtensionResults": [String: Any](),
        ]
        guard let encoded = try? JSONSerialization.data(
            withJSONObject: credential, options: [.sortedKeys])
        else { return nil }
        return String(data: encoded, encoding: .utf8)
    }

    private static func object(_ json: String) -> [String: Any]? {
        guard let bytes = json.data(using: .utf8),
              let parsed = try? JSONSerialization.jsonObject(with: bytes)
        else { return nil }
        return parsed as? [String: Any]
    }

    private static func data(_ value: Any?) -> Data? {
        guard let text = value as? String else { return nil }
        return decode(text)
    }

    /// The readable credential IDs of a descriptor list; an unreadable entry is left out.
    private static func credentialIds(_ value: Any?) -> [Data] {
        guard let descriptors = value as? [[String: Any]] else { return [] }
        return descriptors.compactMap { data($0["id"]) }
    }
}
