/// Primeiros passos: o que falta configurar e se o assistente já apareceu.
///
/// O assistente abre sozinho **uma vez por pessoa neste aparelho**, logo
/// depois do primeiro acesso. Antes de abrir, confere no servidor o que já
/// existe — o dono costuma cadastrar assinatura e foto pelo painel web, e
/// perguntar de novo seria pedir o que ele já fez. A biometria é do aparelho,
/// então só ela é conferida localmente.
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../app/providers.dart';
import '../../authentication/application/biometric_login.dart';
import '../../profile/application/profile_providers.dart';
import '../../signature/application/signature_providers.dart';

/// As etapas, na ordem em que aparecem.
enum FirstStep { welcome, signature, photo, biometric, done }

/// O que já está configurado.
class FirstStepsStatus {
  const FirstStepsStatus({
    required this.hasSignature,
    required this.hasPhoto,
    required this.biometricAvailable,
    required this.biometricEnabled,
  });

  final bool hasSignature;
  final bool hasPhoto;

  /// O aparelho tem digital ou rosto cadastrado. Sem isso, a etapa não existe.
  final bool biometricAvailable;
  final bool biometricEnabled;

  bool isConfigured(FirstStep step) => switch (step) {
    FirstStep.signature => hasSignature,
    FirstStep.photo => hasPhoto,
    FirstStep.biometric => biometricEnabled,
    FirstStep.welcome || FirstStep.done => true,
  };
}

/// As etapas do assistente.
///
/// [onlyPending]: na abertura automática, o que já está configurado nem
/// aparece. Aberto pelo perfil, mostra tudo — quem chama quer rever ou trocar.
List<FirstStep> firstStepsFor(
  FirstStepsStatus status, {
  required bool onlyPending,
}) {
  bool inclui(FirstStep step) {
    if (step == FirstStep.biometric && !status.biometricAvailable) {
      return false;
    }
    return !onlyPending || !status.isConfigured(step);
  }

  return [
    FirstStep.welcome,
    for (final step in const [
      FirstStep.signature,
      FirstStep.photo,
      FirstStep.biometric,
    ])
      if (inclui(step)) step,
    FirstStep.done,
  ];
}

/// Lembra, por pessoa e por aparelho, que o assistente já abriu sozinho.
class FirstStepsStore {
  FirstStepsStore(this._prefs);

  final SharedPreferences _prefs;

  static String _key(String userId) => 'orbit.first_steps.shown.$userId';

  bool wasShown(String userId) {
    try {
      return _prefs.getBool(_key(userId)) ?? false;
    } on Object {
      /* Sem preferências legíveis, não insiste: o perfil abre o assistente. */
      return true;
    }
  }

  Future<void> markShown(String userId) async {
    try {
      await _prefs.setBool(_key(userId), true);
    } on Object {
      // No pior caso, aparece de novo no próximo acesso.
    }
  }
}

final firstStepsStoreProvider = Provider<FirstStepsStore>(
  (ref) => FirstStepsStore(ref.watch(sharedPreferencesProvider)),
);

/// Consulta o que já está configurado.
///
/// Assinatura e foto vêm do servidor e **propagam o erro**: sem saber o que o
/// dono já fez pelo painel, o assistente não abre sozinho — tenta no próximo
/// acesso. A biometria é só deste aparelho; falha ali conta como indisponível.
Future<FirstStepsStatus> loadFirstStepsStatus(Ref ref) async {
  final signature = ref.read(signatureRepositoryProvider).status();
  final avatar = ref.read(profileRepositoryProvider).avatar();
  final biometricAvailable = _orFalse(
    ref.read(deviceBiometricsProvider).isAvailable(),
  );
  final biometricEnabled = _orFalse(
    ref
        .read(biometricVaultProvider)
        .read(BiometricAudience.team)
        .then((stored) => stored != null),
  );
  return FirstStepsStatus(
    hasSignature: (await signature).signatureAvailable,
    hasPhoto: (await avatar).available,
    biometricAvailable: await biometricAvailable,
    biometricEnabled: await biometricEnabled,
  );
}

Future<bool> _orFalse(Future<bool> future) async {
  try {
    return await future;
  } on Object {
    return false;
  }
}

/// A consulta como provider. Não é `autoDispose` porque é lida uma vez, com
/// `read`, por quem abre o assistente — quem lê invalida antes, para nunca
/// decidir com um valor de outra sessão.
final firstStepsStatusProvider = FutureProvider<FirstStepsStatus>(
  loadFirstStepsStatus,
);

/// Lê o estado atual, sem cache.
Future<FirstStepsStatus> readFreshFirstStepsStatus(WidgetRef ref) {
  ref.invalidate(firstStepsStatusProvider);
  return ref.read(firstStepsStatusProvider.future);
}
