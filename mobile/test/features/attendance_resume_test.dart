/// Retomar o atendimento depois de o sistema encerrar o app.
///
/// ## O que estes testes protegem
///
/// No Android, abrir a câmera pode fazer o sistema encerrar o Orbit. O ponto
/// de retomada e o registro da captura aberta são o que leva o técnico de
/// volta à etapa de fotos, com a foto recuperada. Um ponto de outro usuário,
/// velho demais ou de outro atendimento não pode ser obedecido.
library;

import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/core/contracts/mobile_evidence_contracts.dart';
import 'package:orbit_operator/features/evidence/application/pending_capture.dart';
import 'package:orbit_operator/features/evidence/data/media_capture.dart';
import 'package:orbit_operator/features/field/application/attendance_resume.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  final now = DateTime.utc(2026, 12, 10, 14);

  group('ponto de retomada do atendimento', () {
    late PreferencesAttendanceResumeStore store;

    setUp(() async {
      SharedPreferences.setMockInitialValues({});
      store = PreferencesAttendanceResumeStore(
        await SharedPreferences.getInstance(),
      );
    });

    AttendanceResumePoint point({
      String operationId = 'op-1',
      int step = 1,
      DateTime? savedAt,
      Map<String, Object?>? draft,
    }) => AttendanceResumePoint(
      scopeKey: attendanceScopeKey(
        userId: 'u1',
        organizationId: 'org1',
        businessUnitId: 'bu1',
      ),
      attendanceKey: operationAttendanceKey(operationId),
      route: '/fila/execucao/$operationId',
      step: step,
      savedAt: savedAt ?? now,
      draft: draft,
    );

    test('guarda e devolve a etapa do mesmo atendimento', () async {
      await store.save(point(step: 2));

      final lido = store.read(now: now.add(const Duration(minutes: 3)));
      expect(lido, isNotNull);
      expect(lido!.step, 2);
      expect(lido.isFor(operationAttendanceKey('op-1')), isTrue);
      expect(
        lido.isFor(operationAttendanceKey('op-1', rvtExecutionId: 'rvt-1')),
        isFalse,
      );
      expect(lido.route, '/fila/execucao/op-1');
      expect(lido.scopeKey, 'u1.org1.bu1');
    });

    // O PMOC guarda as respostas do roteiro, que só vão ao servidor ao
    // avançar: elas precisam sobreviver ao app encerrado pela câmera.
    test('guarda o rascunho da etapa', () async {
      await store.save(
        point(
          draft: {
            'executionId': 'exec-1',
            'answers': {
              '0:0': {'status': 'PERFORMED'},
            },
          },
        ),
      );

      final draft = store.read(now: now)!.draft!;
      expect(draft['executionId'], 'exec-1');
      expect((draft['answers']! as Map)['0:0'], {'status': 'PERFORMED'});
    });

    test('chaves de PMOC distinguem plano, ciclo e equipamento', () {
      expect(
        pmocAttendanceKey(planId: 'p', cycleId: 'c', assetId: 'a1'),
        isNot(pmocAttendanceKey(planId: 'p', cycleId: 'c', assetId: 'a2')),
      );
    });

    test('vencido não é obedecido', () async {
      await store.save(point());

      expect(
        store.read(
          now: now.add(attendanceResumeWindow + const Duration(minutes: 1)),
        ),
        isNull,
      );
    });

    test('sair de outro atendimento não apaga o ponto deste', () async {
      await store.save(point(operationId: 'op-2'));

      await store.clear(attendanceKey: operationAttendanceKey('op-1'));
      expect(
        store.read(now: now)?.isFor(operationAttendanceKey('op-2')),
        isTrue,
      );

      await store.clear(attendanceKey: operationAttendanceKey('op-2'));
      expect(store.read(now: now), isNull);
    });

    test('conteúdo ilegível é descartado', () async {
      SharedPreferences.setMockInitialValues({
        PreferencesAttendanceResumeStore.key: '{não é json',
      });
      final corrompido = PreferencesAttendanceResumeStore(
        await SharedPreferences.getInstance(),
      );

      expect(corrompido.read(now: now), isNull);
    });
  });

  group('captura aberta', () {
    late PreferencesPendingCaptureStore store;
    const alvo = FieldEvidenceTargetRef(
      type: FieldEvidenceTarget.operation,
      id: 'op-1',
    );

    setUp(() async {
      SharedPreferences.setMockInitialValues({});
      store = PreferencesPendingCaptureStore(
        await SharedPreferences.getInstance(),
      );
    });

    test('lembra alvo, serviço, limite e origem', () async {
      await store.save(
        PendingCapture(
          target: alvo,
          serviceSlot: 'SECONDARY',
          limit: 4,
          origin: CaptureOrigin.camera,
          savedAt: now,
        ),
      );

      final lida = store.read(now: now.add(const Duration(minutes: 2)));
      expect(lida, isNotNull);
      expect(lida!.isFor(alvo, 'SECONDARY'), isTrue);
      expect(lida.isFor(alvo, 'PRIMARY'), isFalse);
      expect(lida.limit, 4);
      expect(lida.origin, CaptureOrigin.camera);
    });

    test('vencida não reabre a captura', () async {
      await store.save(
        PendingCapture(
          target: alvo,
          limit: 1,
          origin: CaptureOrigin.gallery,
          savedAt: now,
        ),
      );

      expect(
        store.read(
          now: now.add(pendingCaptureWindow + const Duration(minutes: 1)),
        ),
        isNull,
      );
    });

    test('apagada depois que a câmera responde', () async {
      await store.save(
        PendingCapture(
          target: alvo,
          limit: 1,
          origin: CaptureOrigin.camera,
          savedAt: now,
        ),
      );
      await store.clear();

      expect(store.read(now: now), isNull);
    });
  });
}
