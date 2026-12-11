import Foundation

// Checks the passkey JSON translation of the iOS bridge (#77) without a device or a simulator:
//
//   swiftc ios/App/App/IosPasskeyCodec.swift ios/scripts/passkey-codec-check.swift -o check
//   ./check
//
// The app target has no unit-test bundle; this file is compiled together with the codec and
// exits with a failure when a case does not hold.

private var failures = 0

private func check(_ holds: Bool, _ name: String) {
    if holds {
        print("ok    \(name)")
    } else {
        failures += 1
        print("FAIL  \(name)")
    }
}

private func parsed(_ json: String?) -> [String: Any] {
    guard let json = json, let bytes = json.data(using: .utf8),
          let object = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any]
    else { return [:] }
    return object
}

private let registrationJson = """
{
  "rp": {"name": "eimir.", "id": "app.eimir.de"},
  "user": {"id": "AQIDBA", "name": "person@example.invalid", "displayName": "Example Person"},
  "challenge": "-_-_AAEC",
  "pubKeyCredParams": [{"type": "public-key", "alg": -7}],
  "timeout": 300000,
  "excludeCredentials": [
    {"id": "CgsM", "type": "public-key"},
    {"id": "not base64url!", "type": "public-key"},
    {"type": "public-key"}
  ],
  "authenticatorSelection": {"residentKey": "required", "userVerification": "required"},
  "attestation": "none"
}
"""

private let assertionJson = """
{
  "challenge": "AAEC",
  "timeout": 300000,
  "rpId": "app.eimir.de",
  "allowCredentials": [{"id": "CgsM", "type": "public-key", "transports": ["internal"]}],
  "userVerification": "preferred"
}
"""

@main
enum PasskeyCodecCheck {
    static func main() {
        base64url()
        registrationOptions()
        assertionOptions()
        registrationResponse()
        assertionResponse()
        if failures > 0 {
            print("\(failures) passkey codec case(s) failed")
            exit(1)
        }
        print("The passkey codec translates the WebAuthn JSON as expected.")
    }

    private static func base64url() {
        let bytes = Data([0xfb, 0xff, 0xbf, 0x00, 0x01])
        check(PasskeyCodec.encode(bytes) == "-_-_AAE", "encodes without padding, with - and _")
        check(PasskeyCodec.decode("-_-_AAE") == bytes, "decodes what it encoded")
        check(PasskeyCodec.decode("AQIDBA") == Data([1, 2, 3, 4]), "decodes a value that needs padding")
        check(PasskeyCodec.decode("") == nil, "rejects an empty value")
        check(PasskeyCodec.decode("A") == nil, "rejects an impossible length")
        check(PasskeyCodec.decode("AQID+A") == nil, "rejects the standard alphabet")
        check(PasskeyCodec.decode("AQIDBA==") == nil, "rejects padding")
        check(PasskeyCodec.decode("not base64url!") == nil, "rejects other characters")
    }

    private static func registrationOptions() {
        let options = PasskeyCodec.registrationOptions(json: registrationJson)
        check(options?.relyingParty == "app.eimir.de", "registration: relying party")
        check(options?.challenge == Data([0xfb, 0xff, 0xbf, 0x00, 0x01, 0x02]), "registration: challenge")
        check(options?.userId == Data([1, 2, 3, 4]), "registration: user handle")
        check(options?.userName == "person@example.invalid", "registration: user name")
        check(options?.displayName == "Example Person", "registration: display name")
        check(
            options?.excludedCredentials == [Data([0x0a, 0x0b, 0x0c])],
            "registration: only readable excluded credentials")
        check(options?.userVerification == "required", "registration: user verification")

        let minimal = PasskeyCodec.registrationOptions(
            json: #"{"rp":{"id":"app.eimir.de"},"user":{"id":"AQIDBA","name":"n"},"challenge":"AAEC"}"#)
        check(minimal?.displayName == "n", "registration: display name falls back to the name")
        check(minimal?.excludedCredentials == [], "registration: no excluded credentials")
        check(minimal?.userVerification == "preferred", "registration: default user verification")

        check(
            PasskeyCodec.registrationOptions(
                json: #"{"rp":{},"user":{"id":"AQIDBA","name":"n"},"challenge":"AAEC"}"#) == nil,
            "registration: no relying party is no request")
        check(
            PasskeyCodec.registrationOptions(
                json: #"{"rp":{"id":"app.eimir.de"},"user":{"id":"AQIDBA","name":"n"}}"#) == nil,
            "registration: no challenge is no request")
        check(PasskeyCodec.registrationOptions(json: "[]") == nil, "registration: a list is no request")
        check(PasskeyCodec.registrationOptions(json: "{") == nil, "registration: broken JSON is no request")
    }

    private static func assertionOptions() {
        let options = PasskeyCodec.assertionOptions(json: assertionJson)
        check(options?.relyingParty == "app.eimir.de", "assertion: relying party")
        check(options?.challenge == Data([0, 1, 2]), "assertion: challenge")
        check(options?.allowedCredentials == [Data([0x0a, 0x0b, 0x0c])], "assertion: allowed credentials")
        check(options?.userVerification == "preferred", "assertion: user verification")

        let discoverable = PasskeyCodec.assertionOptions(
            json: #"{"challenge":"AAEC","rpId":"app.eimir.de"}"#)
        check(discoverable?.allowedCredentials == [], "assertion: a discoverable request allows any passkey")
        check(
            PasskeyCodec.assertionOptions(json: #"{"challenge":"AAEC"}"#) == nil,
            "assertion: no relying party is no request")
        check(
            PasskeyCodec.assertionOptions(json: #"{"challenge":"","rpId":"app.eimir.de"}"#) == nil,
            "assertion: an empty challenge is no request")
    }

    private static func registrationResponse() {
        let credential = parsed(
            PasskeyCodec.registrationResponse(
                credentialId: Data([0x0a, 0x0b, 0x0c]),
                clientData: Data("{}".utf8),
                attestation: Data([0xa0])))
        let response = credential["response"] as? [String: Any] ?? [:]
        check(credential["id"] as? String == "CgsM", "created: id")
        check(credential["rawId"] as? String == "CgsM", "created: rawId")
        check(credential["type"] as? String == "public-key", "created: type")
        check(credential["authenticatorAttachment"] as? String == "platform", "created: attachment")
        check(
            (credential["clientExtensionResults"] as? [String: Any])?.isEmpty == true,
            "created: empty extension results")
        check(response["clientDataJSON"] as? String == "e30", "created: client data")
        check(response["attestationObject"] as? String == "oA", "created: attestation object")
        check(response["transports"] as? [String] == ["internal", "hybrid"], "created: transports")
    }

    private static func assertionResponse() {
        let credential = parsed(
            PasskeyCodec.assertionResponse(
                credentialId: Data([0x0a, 0x0b, 0x0c]),
                clientData: Data("{}".utf8),
                authenticatorData: Data([1, 2, 3]),
                signature: Data([0xff]),
                userHandle: Data([1, 2, 3, 4])))
        let response = credential["response"] as? [String: Any] ?? [:]
        check(credential["id"] as? String == "CgsM", "used: id")
        check(credential["type"] as? String == "public-key", "used: type")
        check(response["clientDataJSON"] as? String == "e30", "used: client data")
        check(response["authenticatorData"] as? String == "AQID", "used: authenticator data")
        check(response["signature"] as? String == "_w", "used: signature")
        check(response["userHandle"] as? String == "AQIDBA", "used: user handle")

        let withoutHandle = parsed(
            PasskeyCodec.assertionResponse(
                credentialId: Data([0x0a]),
                clientData: Data("{}".utf8),
                authenticatorData: Data([1]),
                signature: Data([2]),
                userHandle: nil))
        let bare = withoutHandle["response"] as? [String: Any] ?? ["userHandle": "present"]
        check(bare["userHandle"] == nil, "used: no user handle when the platform gives none")
    }
}
