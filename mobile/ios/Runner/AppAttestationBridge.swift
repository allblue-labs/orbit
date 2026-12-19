import CryptoKit
import DeviceCheck
import Flutter

/// App Attest para a sessão de visitante do Connect.
///
/// Gera uma chave no Secure Enclave e pede à Apple a atestação ligada ao
/// desafio do servidor (`clientDataHash` = SHA-256 do nonce). Nada é avaliado
/// aqui: só o backend verifica a cadeia até a raiz da Apple e decide. Em
/// simulador ou aparelho sem suporte, devolve erro e a sessão segue sem
/// atestação — nunca uma prova inventada.
final class AppAttestationBridge {
  private static let noncePattern = #"^[A-Za-z0-9_-]{43}$"#

  static func register(with registrar: FlutterPluginRegistrar) {
    FlutterMethodChannel(name: "orbit/app_attestation", binaryMessenger: registrar.messenger())
      .setMethodCallHandler { call, result in
        guard call.method == "appAttest" else {
          result(FlutterMethodNotImplemented)
          return
        }
        guard let arguments = call.arguments as? [String: String],
              let nonce = arguments["nonce"],
              nonce.range(of: noncePattern, options: .regularExpression) != nil else {
          result(FlutterError(code: "INVALID", message: nil, details: nil))
          return
        }
        attest(nonce: nonce, result: result)
      }
  }

  private static func attest(nonce: String, result: @escaping FlutterResult) {
    let service = DCAppAttestService.shared
    guard service.isSupported else {
      result(FlutterError(code: "UNSUPPORTED", message: nil, details: nil))
      return
    }
    let fail = { DispatchQueue.main.async { result(FlutterError(code: "UNAVAILABLE", message: nil, details: nil)) } }
    service.generateKey { keyId, error in
      guard let keyId, error == nil else { return fail() }
      let clientDataHash = Data(SHA256.hash(data: Data(nonce.utf8)))
      service.attestKey(keyId, clientDataHash: clientDataHash) { attestation, error in
        guard let attestation, error == nil else { return fail() }
        DispatchQueue.main.async {
          result(["keyId": keyId, "attestation": attestation.base64EncodedString()])
        }
      }
    }
  }
}
