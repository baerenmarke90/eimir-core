import AuthenticationServices
import Capacitor
import Foundation
import UIKit

/// Google sign-in outside the app's WKWebView (ASWebAuthenticationSession).
///
/// Google refuses OAuth inside embedded web views (`disallowed_useragent`). The
/// system authentication session shows the provider in Safari and ends when the
/// provider sends the browser to the app's registered HTTPS return
/// (`https://app.eimir.de/auth/oidc/google`), which the
/// `webcredentials:app.eimir.de` associated domain lets this app claim. That
/// needs iOS 17.4; earlier versions answer `UNAVAILABLE` and the Web layer opens
/// the system browser instead, returning through the Universal Link.
///
/// The return is handed to Capacitor exactly as iOS hands over a Universal
/// Link, so the Web layer's existing `appUrlOpen` entry handling (state check,
/// code exchange) applies unchanged and nothing is parsed here.
@objc(WebAuthSessionPlugin)
final class IosWebAuthSessionPlugin: CAPPlugin, CAPBridgedPlugin,
    ASWebAuthenticationPresentationContextProviding {
    let identifier = "WebAuthSession"
    let jsName = "WebAuthSession"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "authenticate", returnType: CAPPluginReturnPromise)
    ]
    private var session: ASWebAuthenticationSession?

    @objc func authenticate(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), raw.count <= 8192,
              let url = URL(string: raw), url.scheme == "https",
              let host = call.getString("callbackHost"), !host.isEmpty,
              let path = call.getString("callbackPath"), path.hasPrefix("/")
        else {
            call.reject("The sign-in address is invalid", "INVALID_REQUEST")
            return
        }
        guard #available(iOS 17.4, *) else {
            call.reject("HTTPS callbacks need iOS 17.4", "UNAVAILABLE")
            return
        }
        DispatchQueue.main.async {
            guard self.session == nil else {
                call.reject("A sign-in is already open", "BUSY")
                return
            }
            let session = ASWebAuthenticationSession(
                url: url,
                callback: .https(host: host, path: path)
            ) { [weak self] callbackURL, error in
                DispatchQueue.main.async {
                    self?.session = nil
                    if let callbackURL {
                        Self.deliver(callbackURL)
                        call.resolve()
                        return
                    }
                    if let failure = error as? ASWebAuthenticationSessionError,
                       failure.code == .canceledLogin {
                        call.reject("The sign-in was cancelled", "CANCELLED")
                        return
                    }
                    call.reject("The sign-in session failed", "FAILED")
                }
            }
            session.presentationContextProvider = self
            // Share Safari's cookies, so a person already signed in to Google
            // only confirms the account.
            session.prefersEphemeralWebBrowserSession = false
            self.session = session
            if !session.start() {
                self.session = nil
                call.reject("The sign-in session could not start", "FAILED")
            }
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        bridge?.webView?.window ?? ASPresentationAnchor()
    }

    /// Hand the return to Capacitor's App plugin as a Universal Link (`appUrlOpen`).
    private static func deliver(_ url: URL) {
        let activity = NSUserActivity(activityType: NSUserActivityTypeBrowsingWeb)
        activity.webpageURL = url
        _ = ApplicationDelegateProxy.shared.application(
            UIApplication.shared,
            continue: activity,
            restorationHandler: { _ in }
        )
    }
}
