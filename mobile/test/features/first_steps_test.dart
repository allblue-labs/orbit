import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/features/onboarding/application/first_steps.dart';
import 'package:shared_preferences/shared_preferences.dart';

FirstStepsStatus _status({
  bool signature = false,
  bool photo = false,
  bool biometricAvailable = true,
  bool biometricEnabled = false,
}) => FirstStepsStatus(
  hasSignature: signature,
  hasPhoto: photo,
  biometricAvailable: biometricAvailable,
  biometricEnabled: biometricEnabled,
);

void main() {
  group('etapas', () {
    test('primeiro acesso sem nada configurado mostra todas', () {
      expect(firstStepsFor(_status(), onlyPending: true), [
        FirstStep.welcome,
        FirstStep.signature,
        FirstStep.photo,
        FirstStep.biometric,
        FirstStep.done,
      ]);
    });

    test(
      'dono que já cadastrou assinatura e foto pela web só vê o que falta',
      () {
        expect(
          firstStepsFor(
            _status(signature: true, photo: true),
            onlyPending: true,
          ),
          [FirstStep.welcome, FirstStep.biometric, FirstStep.done],
        );
      },
    );

    test('tudo configurado: só boas-vindas e conclusão', () {
      expect(
        firstStepsFor(
          _status(signature: true, photo: true, biometricEnabled: true),
          onlyPending: true,
        ),
        [FirstStep.welcome, FirstStep.done],
      );
    });

    test('aparelho sem biometria não oferece a etapa', () {
      expect(
        firstStepsFor(_status(biometricAvailable: false), onlyPending: false),
        isNot(contains(FirstStep.biometric)),
      );
    });

    test('aberto pelo perfil mostra tudo, mesmo o já configurado', () {
      expect(
        firstStepsFor(
          _status(signature: true, photo: true, biometricEnabled: true),
          onlyPending: false,
        ),
        [
          FirstStep.welcome,
          FirstStep.signature,
          FirstStep.photo,
          FirstStep.biometric,
          FirstStep.done,
        ],
      );
    });
  });

  group('aparece uma vez', () {
    test('por pessoa, neste aparelho', () async {
      SharedPreferences.setMockInitialValues({});
      final store = FirstStepsStore(await SharedPreferences.getInstance());

      expect(store.wasShown('ana'), isFalse);
      await store.markShown('ana');
      expect(store.wasShown('ana'), isTrue);
      expect(store.wasShown('bruno'), isFalse);
    });
  });
}
