/// Atestação do aplicativo para a sessão de visitante do Connect.
///
/// Android usa Play Integrity; iOS usa App Attest. O app só **coleta** a
/// prova ligada ao desafio do servidor; quem verifica e decide é o backend.
/// Qualquer falha (simulador, aparelho sem suporte, serviço fora do ar,
/// configuração ausente) devolve `null` e a sessão segue com garantia baixa —
/// nunca uma prova inventada.
library;

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

class AttestationEvidence {
  const AttestationEvidence.playIntegrity(this.token)
    : provider = 'PLAY_INTEGRITY',
      keyId = null;
  const AttestationEvidence.appAttest({
    required this.token,
    required String this.keyId,
  }) : provider = 'APP_ATTEST';

  final String provider;
  final String token;
  final String? keyId;

  Map<String, dynamic> toJson() => {
    'provider': provider,
    'token': token,
    if (keyId != null) 'keyId': keyId,
  };
}

abstract interface class AppAttestation {
  Future<AttestationEvidence?> attest(String nonce);
}

class PlatformAppAttestation implements AppAttestation {
  const PlatformAppAttestation({
    MethodChannel channel = const MethodChannel('orbit/app_attestation'),
    TargetPlatform? platform,
  }) : _channel = channel,
       _platform = platform;

  /// Número do projeto Google Cloud ligado ao Play Integrity (não é segredo).
  static const cloudProjectNumber = String.fromEnvironment(
    'PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER',
  );

  final MethodChannel _channel;
  final TargetPlatform? _platform;

  @override
  Future<AttestationEvidence?> attest(String nonce) async {
    try {
      switch (_platform ?? defaultTargetPlatform) {
        case TargetPlatform.android:
          final token = await _channel.invokeMethod<String>('playIntegrity', {
            'nonce': nonce,
            if (cloudProjectNumber.isNotEmpty)
              'cloudProjectNumber': cloudProjectNumber,
          });
          return token == null || token.isEmpty
              ? null
              : AttestationEvidence.playIntegrity(token);
        case TargetPlatform.iOS:
          final result = await _channel.invokeMapMethod<String, String>(
            'appAttest',
            {'nonce': nonce},
          );
          final keyId = result?['keyId'];
          final attestation = result?['attestation'];
          return keyId == null || attestation == null
              ? null
              : AttestationEvidence.appAttest(token: attestation, keyId: keyId);
        default:
          return null;
      }
    } on PlatformException {
      return null;
    } on MissingPluginException {
      return null;
    }
  }
}
