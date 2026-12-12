/// A captura que estava aberta quando o sistema encerrou o aplicativo.
///
/// No Android, a câmera e a galeria são outro aplicativo. Se o sistema
/// encerra o Orbit enquanto a pessoa fotografa, o resultado não volta pela
/// chamada que o pediu — essa chamada morreu com o processo. O `image_picker`
/// guarda o arquivo e o entrega depois, por `retrieveLostData`; mas ele não
/// sabe **para onde** a foto ia. Este registro sabe: o alvo, o serviço e
/// quantas ainda cabiam.
///
/// Gravado imediatamente antes de abrir a câmera ou a galeria, apagado assim
/// que elas respondem. Se continuar aqui na abertura seguinte, a resposta se
/// perdeu no caminho.
library;

import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../app/providers.dart' show sharedPreferencesProvider;
import '../../../core/contracts/mobile_evidence_contracts.dart';
import '../data/media_capture.dart';

/// Quem volta da câmera volta em minutos; um registro de ontem é lixo.
const pendingCaptureWindow = Duration(hours: 2);

final class PendingCapture {
  const PendingCapture({
    required this.target,
    required this.limit,
    required this.origin,
    required this.savedAt,
    this.serviceSlot,
  });

  final FieldEvidenceTargetRef target;
  final String? serviceSlot;
  final int limit;
  final CaptureOrigin origin;
  final DateTime savedAt;

  bool isFor(FieldEvidenceTargetRef target, String? serviceSlot) =>
      this.target == target && this.serviceSlot == serviceSlot;

  Map<String, Object?> toJson() => {
    'target': target.toJson(),
    if (serviceSlot != null) 'serviceSlot': serviceSlot,
    'limit': limit,
    'origin': origin.name,
    'savedAt': savedAt.toUtc().toIso8601String(),
  };

  static PendingCapture? tryParse(String? raw) {
    if (raw == null) return null;
    try {
      final json = jsonDecode(raw) as Map<String, Object?>;
      return PendingCapture(
        target: FieldEvidenceTargetRef.fromJson(
          (json['target']! as Map).cast<String, Object?>(),
        ),
        serviceSlot: json['serviceSlot'] as String?,
        limit: (json['limit']! as num).toInt(),
        origin: CaptureOrigin.values.byName(json['origin']! as String),
        savedAt: DateTime.parse(json['savedAt']! as String),
      );
    } on Object {
      return null;
    }
  }
}

abstract interface class PendingCaptureStore {
  /// O registro ainda válido, ou `null`.
  PendingCapture? read({DateTime? now});
  Future<void> save(PendingCapture capture);
  Future<void> clear();
}

class PreferencesPendingCaptureStore implements PendingCaptureStore {
  PreferencesPendingCaptureStore(this._preferences);

  static const key = 'orbit.evidence.pendingCapture.v1';
  final SharedPreferences _preferences;

  @override
  PendingCapture? read({DateTime? now}) {
    final capture = PendingCapture.tryParse(_preferences.getString(key));
    if (capture == null) return null;
    final age = (now ?? DateTime.now()).difference(capture.savedAt);
    if (age.isNegative || age > pendingCaptureWindow) return null;
    return capture;
  }

  @override
  Future<void> save(PendingCapture capture) =>
      _preferences.setString(key, jsonEncode(capture.toJson()));

  @override
  Future<void> clear() => _preferences.remove(key);
}

class _ForgetfulPendingCaptureStore implements PendingCaptureStore {
  const _ForgetfulPendingCaptureStore();

  @override
  PendingCapture? read({DateTime? now}) => null;

  @override
  Future<void> save(PendingCapture capture) async {}

  @override
  Future<void> clear() async {}
}

/// Sem preferências (testes de widget que não as montam), nada é lembrado e a
/// captura funciona como antes.
final pendingCaptureStoreProvider = Provider<PendingCaptureStore>((ref) {
  try {
    return PreferencesPendingCaptureStore(ref.watch(sharedPreferencesProvider));
  } on UnimplementedError {
    return const _ForgetfulPendingCaptureStore();
  }
});

/// Busca o que a câmera ou a galeria entregaram a um processo que já morreu.
/// Injetável: o teste não tem o plugin.
final lostCaptureRecoveryProvider =
    Provider<Future<CapturedSelection> Function(CaptureOrigin origin)>(
      (ref) => recoverLostImages,
    );
