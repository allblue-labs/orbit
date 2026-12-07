/// O atendimento de PMOC no celular, contra um backend scriptado.
///
/// ## O que este teste protege
///
/// Duas coisas que quebram calado. A primeira é **qual porta** o aplicativo bate:
/// as rotas sem `mine` exigem `pmoc.manage`, que o papel de campo não tem — se um
/// caminho voltar para elas, o técnico recebe 403 e nada nos testes de widget
/// percebe. A segunda é **de onde vem o passo**: `allowedActions` é do servidor, e
/// no dia em que a tela começar a deduzir do `status` a máquina de estados passa a
/// existir em dois lugares.
///
/// A releitura depois de cada comando faz parte do contrato: é ela que traz a
/// ação seguinte. Um comando que não relê deixa a tela afirmando um estado que só
/// a resposta pode confirmar.
library;

import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/core/config/environment.dart';
import 'package:orbit_operator/core/contracts/pmoc_contracts.dart';
import 'package:orbit_operator/core/network/orbit_api_client.dart';
import 'package:orbit_operator/core/observability/orbit_logger.dart';
import 'package:orbit_operator/features/pmoc/application/pmoc_attendance_controller.dart';
import 'package:orbit_operator/features/pmoc/data/pmoc_repository.dart';
import 'package:orbit_operator/features/pmoc/presentation/pmoc_report_returns.dart';

import '../support/fakes.dart';
import '../support/scripted_adapter.dart';

const plano = 'plan-1';
const ciclo = 'cycle-1';
const equipamento = 'asset-1';
const execucaoId = 'exec-1';
final performedAt = DateTime.utc(2026, 9, 29, 11, 30);

Map<String, Object?> execucaoJson({
  String status = 'IN_PROGRESS',
  int sequenceNumber = 3,
  Map<String, Object?>? artifactExecution,
  String? notes,
}) => {
  'id': execucaoId,
  'version': '2026-09-29T12:00:00.000Z',
  'status': status,
  'sequenceNumber': sequenceNumber,
  'startedAt': '2026-09-29T12:00:00.000Z',
  'completedAt': status == 'COMPLETED' ? '2026-09-29T13:00:00.000Z' : null,
  'performedAt': status == 'COMPLETED' ? '2026-09-29T13:00:00.000Z' : null,
  'notes': notes,
  'asset': {'id': equipamento, 'name': 'Split 12.000'},
  'responsibleFieldTechnician': {'id': 'user-1', 'displayName': 'Ana'},
  'auxiliaryTechnicians': <Map<String, Object?>>[],
  'evidence': <Map<String, Object?>>[],
  'operation': null,
  'artifactExecution': artifactExecution,
};

Map<String, Object?> preparacaoJson({
  List<String> actions = const ['START'],
  bool ready = true,
  List<String> blocked = const [],
  Map<String, Object?>? existing,
}) => {
  'plan': {'id': plano, 'code': 'PMOC-CLIENTE-01', 'name': 'PMOC Matriz'},
  'cycle': {'id': ciclo, 'sequenceNumber': 7, 'status': 'PENDING', 'dueOn': '2026-10-31'},
  'customer': {'id': 'cust-1', 'name': 'Clínica São José'},
  'equipment': {'id': equipamento, 'name': 'Split 12.000'},
  'serviceLocation': 'Casa de máquinas',
  'technicalResponsible': {'id': 'rt-1', 'displayName': 'Marcos'},
  'procedure': {'Evaporadora': ['Limpar filtros de ar']},
  'procedureGroups': [
    {'group': 'Evaporadora', 'items': ['Limpar filtros de ar']},
  ],
  'eligibility': {'ready': ready, 'blockedReasons': blocked},
  'existingExecution': existing,
  'allowedActions': actions,
};

/// Um backend controlado pelo teste, que registra os caminhos que recebeu.
class Backend {
  Backend({Map<String, Object?>? preparation})
    : preparation = preparation ?? preparacaoJson();

  Map<String, Object?> preparation;

  final approvalBodies = <Object?>[];
  final reportBodies = <String, Object?>{};
  final preparations = <String>[];
  final starts = <String>[];
  final workBodies = <Map<String, dynamic>>[];
  final completes = <String>[];
  final completeBodies = <Map<String, dynamic>>[];
  final generates = <String>[];
  final manifestLists = <String>[];
  final manifestDownloads = <String>[];

  /// `true` quando o próximo comando deve falhar — a recusa de atribuição do
  /// servidor, que é como o técnico sem escala descobre a regra.
  int refuseStatus = 0;

  Future<ResponseBody> call(RequestOptions options) async {
    final path = options.uri.path;

    if (path.endsWith('/technical-reviews/mine')) {
      return jsonResponse({
        'success': true,
        'data': [
          {'executionId': execucaoId, 'title': 'PMOC teste'},
        ],
      });
    }
    if (path.endsWith('/artifact/review')) {
      expect(path, endsWith('/pmoc/equipment-executions/$execucaoId/artifact/review'));
      return ResponseBody.fromBytes(
        [37, 80, 68, 70], 200,
        headers: {'content-type': ['application/pdf']},
      );
    }
    if (path.endsWith('/report-returns/mine')) {
      return jsonResponse({
        'success': true,
        'data': [
          {
            'executionId': execucaoId,
            'planId': plano,
            'cycleId': ciclo,
            'planCode': 'PMOC-CLIENTE-01',
            'planName': 'PMOC Matriz',
            'asset': {'id': equipamento, 'name': 'Split 12.000'},
            'revision': 1,
            'reason': 'Dreno marcado como realizado sem foto',
            'returnedAt': '2026-12-01T13:00:00.000Z',
            'returnedBy': {'id': 'rt-1', 'displayName': 'Marcos'},
          },
        ],
      });
    }
    for (final suffix in ['/artifact/return', '/correction', '/artifact/resubmit']) {
      if (path.endsWith('/pmoc/equipment-executions/$execucaoId$suffix')) {
        final body = options.data;
        reportBodies[suffix] = body is String ? jsonDecode(body) : body;
        return jsonResponse({'success': true, 'data': <String, Object?>{}});
      }
    }
    if (path.endsWith('/artifact/approve')) {
      final body = options.data;
      approvalBodies.add(body is String ? jsonDecode(body) : body);
      return jsonResponse({'success': true, 'data': {'status': 'APPROVED'}});
    }

    if (path.endsWith('/execution-preparation')) {
      preparations.add(path);
      return jsonResponse({'success': true, 'data': preparation});
    }

    if (refuseStatus != 0) {
      final status = refuseStatus;
      refuseStatus = 0;
      return jsonResponse({
        'success': false,
        'message': 'Este PMOC não está atribuído a você.',
      }, status: status);
    }

    if (path.endsWith('/executions/mine')) {
      starts.add(path);
      final execucao = execucaoJson();
      preparation = preparacaoJson(
        actions: const ['COMPLETE', 'ADD_EVIDENCE'],
        existing: execucao,
      );
      return jsonResponse({'success': true, 'data': {'execution': execucao}});
    }

    if (path.endsWith('/work/mine') && options.method == 'PATCH') {
      final body = options.data;
      workBodies.add(
        body is String ? jsonDecode(body) as Map<String, dynamic> : body as Map<String, dynamic>,
      );
      return jsonResponse({'success': true, 'data': {'saved': true}});
    }

    if (path.endsWith('/complete/mine')) {
      completes.add(path);
      completeBodies.add(
        options.data is String
            ? jsonDecode(options.data as String) as Map<String, dynamic>
            : (options.data as Map<String, dynamic>?) ?? const {},
      );
      final execucao = execucaoJson(status: 'COMPLETED', notes: 'Filtros lavados');
      preparation = preparacaoJson(
        actions: const ['VIEW'],
        existing: execucao,
      );
      return jsonResponse({
        'success': true,
        'data': {'execution': execucao, 'cycleCompleted': true},
      });
    }

    if (path.endsWith('/artifact/generate/mine')) {
      generates.add(path);
      final execucao = execucaoJson(
        status: 'COMPLETED',
        artifactExecution: {'id': 'art-1', 'code': 'PMOC-1', 'status': 'COMPLETED'},
      );
      preparation = preparacaoJson(actions: const ['VIEW'], existing: execucao);
      return jsonResponse({
        'success': true,
        'data': {
          'artifactExecutionId': 'art-1',
          'created': true,
          'sourceType': 'PMOC_EQUIPMENT_EXECUTION',
          'sourceEntityId': execucaoId,
        },
      });
    }

    if (path.endsWith('/manifests')) {
      manifestLists.add(path);
      return jsonResponse({
        'success': true,
        'data': {
          'data': [
            {
              'id': 'manifest-1',
              'revision': 1,
              'status': 'ISSUED',
              'format': 'PDF',
              'isActive': true,
              'issuedAt': '2026-09-29T13:10:00.000Z',
            },
          ],
          'meta': {'total': 1, 'activeRevision': 1},
        },
      });
    }

    if (path.endsWith('/download')) {
      manifestDownloads.add(options.uri.toString());
      return jsonResponse({
        'success': true,
        'data': {
          'url': 'https://storage.example/pmoc.pdf?sig=abc',
          'method': 'GET',
          'expiresAt': '2099-01-01T00:00:00.000Z',
          'requiredHeaders': const <String, Object?>{},
        },
      });
    }

    return ResponseBody.fromString('{}', 404);
  }
}

PmocAttendanceController build(Backend backend) {
  final dio = Dio()..httpClientAdapter = ScriptedAdapter(backend.call);
  final plain = Dio()..httpClientAdapter = ScriptedAdapter(backend.call);
  final client = OrbitApiClient.create(
    environment: OrbitEnvironment.fromDefines(),
    storage: InMemoryTokenStorage(),
    logger: const OrbitLogger(isProduction: true),
    dio: dio,
    retryDio: plain,
  );
  return PmocAttendanceController(
    repository: PmocRepository(client: client),
    target: const PmocAttendanceTarget(
      planId: plano,
      cycleId: ciclo,
      assetId: equipamento,
    ),
  );
}

Future<void> settle(PmocAttendanceController controller) async {
  for (var i = 0; i < 40 && controller.state.phase != PmocAttendancePhase.ready; i += 1) {
    await Future<void>.delayed(Duration.zero);
  }
}

PmocRepository buildRepository(Backend backend) {
  final dio = Dio()..httpClientAdapter = ScriptedAdapter(backend.call);
  final plain = Dio()..httpClientAdapter = ScriptedAdapter(backend.call);
  return PmocRepository(
    client: OrbitApiClient.create(
      environment: OrbitEnvironment.fromDefines(),
      storage: InMemoryTokenStorage(),
      logger: const OrbitLogger(isProduction: true),
      dio: dio,
      retryDio: plain,
    ),
  );
}

void main() {
  test('carrega as revisões próprias e confirma o aceite técnico pelo app', () async {
    final backend = Backend();
    final repository = buildRepository(backend);
    final reviews = await repository.pendingTechnicalReviews();

    expect(reviews.single['executionId'], execucaoId);
    expect(await repository.technicalReviewDraft(execucaoId), [37, 80, 68, 70]);
    await repository.approveTechnicalReview(execucaoId);
    expect(backend.approvalBodies, [{'confirmed': true}]);
  });

  test('o RT devolve; o técnico lista, corrige e reenvia pelo app', () async {
    final backend = Backend();
    final repository = buildRepository(backend);

    await repository.returnTechnicalReview(execucaoId, ' Falta a foto do dreno ');
    expect(backend.reportBodies['/artifact/return'], {
      'reason': 'Falta a foto do dreno',
    });

    final abertas = await repository.openReportReturns();
    expect(abertas.single.executionId, execucaoId);
    expect(abertas.single.assetId, equipamento);
    expect(abertas.single.returnedByName, 'Marcos');

    await repository.correctReturnedReport(
      execucaoId,
      results: {
        '0:0': const PmocProcedureResult(
          PmocProcedureStatus.notPerformed,
          reason: 'Peça em falta',
        ),
      },
      clearNotes: true,
    );
    expect(backend.reportBodies['/correction'], {
      'procedureResults': {
        '0:0': {'status': 'NOT_PERFORMED', 'reason': 'Peça em falta'},
      },
      'notes': null,
    });

    await repository.resubmitReport(execucaoId, 'Corrigido o dreno');
    expect(backend.reportBodies['/artifact/resubmit'], {
      'response': 'Corrigido o dreno',
    });
  });

  test('a execução traz a devolução aberta pelo RT', () {
    final execucao = PmocEquipmentExecutionContract.fromJson({
      ...execucaoJson(status: 'COMPLETED'),
      'reportReturn': {
        'revision': 2,
        'reason': 'Observação incompleta',
        'returnedAt': '2026-12-01T13:00:00.000Z',
        'returnedBy': {'id': 'rt-1', 'displayName': 'Marcos'},
      },
    });
    expect(execucao.reportReturn?.revision, 2);
    expect(execucao.reportReturn?.reason, 'Observação incompleta');
    expect(execucao.reportReturn?.returnedByName, 'Marcos');
    expect(
      PmocEquipmentExecutionContract.fromJson(execucaoJson()).reportReturn,
      isNull,
    );
  });

  group('correção do relatório devolvido', () {
    const realizado = PmocProcedureResult(PmocProcedureStatus.performed);
    final original = {'0:0': realizado, '0:1': realizado};

    test('não manda o que não mudou', () {
      final plano = pmocCorrectionPlan(
        keys: const ['0:0', '0:1'],
        original: original,
        results: original,
        originalNotes: 'ok',
        notes: ' ok ',
      );
      expect(plano.problem, contains('Nada mudou'));
    });

    test('exige justificativa e manda o roteiro inteiro quando muda', () {
      final semMotivo = pmocCorrectionPlan(
        keys: const ['0:0', '0:1'],
        original: original,
        results: {
          ...original,
          '0:1': const PmocProcedureResult(PmocProcedureStatus.notApplicable),
        },
        originalNotes: '',
        notes: '',
      );
      expect(semMotivo.problem, contains('Justifique'));

      final certo = pmocCorrectionPlan(
        keys: const ['0:0', '0:1'],
        original: original,
        results: {
          ...original,
          '0:1': const PmocProcedureResult(
            PmocProcedureStatus.notApplicable,
            reason: 'Sem dreno',
          ),
        },
        originalNotes: 'ok',
        notes: '',
      );
      expect(certo.problem, isNull);
      expect(certo.results?.keys, ['0:0', '0:1']);
      expect(certo.clearNotes, isTrue);
    });

    test('medição e opção pedem valor; a medição opcional pode ficar em branco', () {
      final campos = {
        '0:0': PmocProcedureField.check,
        '0:1': const PmocProcedureField(PmocProcedureFieldType.number),
        '0:2': const PmocProcedureField(
          PmocProcedureFieldType.number,
          required: false,
        ),
        '0:3': const PmocProcedureField(
          PmocProcedureFieldType.select,
          options: ['Nenhum', 'Suspeita'],
        ),
      };
      final semValor = pmocCorrectionPlan(
        keys: campos.keys.toList(),
        fields: campos,
        original: const {},
        results: {
          '0:0': realizado,
          '0:1': realizado,
          '0:3': const PmocProcedureResult(
            PmocProcedureStatus.performed,
            value: 'Nenhum',
          ),
        },
        originalNotes: '',
        notes: '',
      );
      expect(semValor.problem, contains('medições'));

      final certo = pmocCorrectionPlan(
        keys: campos.keys.toList(),
        fields: campos,
        original: const {},
        results: {
          '0:0': realizado,
          '0:1': const PmocProcedureResult(
            PmocProcedureStatus.performed,
            value: '12,5',
          ),
          '0:3': const PmocProcedureResult(
            PmocProcedureStatus.performed,
            value: 'Nenhum',
          ),
        },
        originalNotes: '',
        notes: '',
      );
      expect(certo.problem, isNull);
      expect(certo.results?.keys, ['0:0', '0:1', '0:3']);
      expect(certo.results?['0:1']?.toJson(), {
        'status': 'PERFORMED',
        'value': '12,5',
      });
    });

    test('"12,5" digitado é a mesma medição que o servidor devolveu', () {
      expect(
        PmocProcedureResult.same(
          const PmocProcedureResult(
            PmocProcedureStatus.performed,
            value: '12,5',
          ),
          PmocProcedureResult.fromJson({'status': 'PERFORMED', 'value': 12.5}),
        ),
        isTrue,
      );
      expect(pmocParseMeasurement('1.234,5'), 1234.5);
      expect(pmocParseMeasurement('abc'), isNull);
      expect(pmocFormatMeasurement(12.5), '12,5');
      expect(pmocFormatMeasurement(220), '220');
    });

    test('lê o tipo de cada item; servidor antigo é tudo de marcar', () {
      final grupo = PmocProcedureGroupContract.fromJson({
        'group': 'Split',
        'items': ['Filtro', 'Tensão (V)', 'Vazamento', 'Seleção vazia'],
        'fields': [
          {'type': 'CHECK', 'required': true},
          {'type': 'NUMBER', 'required': false},
          {
            'type': 'SELECT',
            'options': ['Nenhum', 'Suspeita'],
            'required': true,
          },
          {'type': 'SELECT', 'options': <String>[]},
        ],
      });
      expect(grupo.fieldAt(0).isCheck, isTrue);
      expect(grupo.fieldAt(1).type, PmocProcedureFieldType.number);
      expect(grupo.fieldAt(1).mayBeBlank, isTrue);
      expect(grupo.fieldAt(2).options, ['Nenhum', 'Suspeita']);
      expect(grupo.fieldAt(3).isCheck, isTrue);
      final antigo = PmocProcedureGroupContract.fromJson({
        'group': 'Split',
        'items': ['Filtro'],
      });
      expect(antigo.fieldAt(0).isCheck, isTrue);
    });

    test('legado: "sim" vira Realizado e "não" fica em branco', () {
      final inicio = pmocCorrectionStart(
        PmocEquipmentExecutionContract.fromJson({
          ...execucaoJson(status: 'COMPLETED'),
          'procedureAnswers': {'0:0': true, '0:1': false},
        }),
      );
      expect(inicio.keys, ['0:0']);
      expect(inicio['0:0']?.status, PmocProcedureStatus.performed);
    });
  });

  test('lê o local do atendimento informado no plano de PMOC', () {
    final web = PmocExecutionPreparationContract.fromJson({
      'serviceLocation': {'address': 'Unidade Norte, sala 12'},
    });
    final mobile = PmocExecutionPreparationContract.fromJson({
      'serviceLocation': {'street': 'Rua das Acácias', 'number': '150'},
    });
    expect(web.serviceLocation, 'Unidade Norte, sala 12');
    expect(mobile.serviceLocation, 'Rua das Acácias, 150');
  });
  test('lê as atividades que a periodicidade deixou fora do ciclo', () {
    final sem = PmocExecutionPreparationContract.fromJson(preparacaoJson());
    expect(sem.deferredActivities, isEmpty);

    final com = PmocExecutionPreparationContract.fromJson({
      ...preparacaoJson(),
      'procedureGroups': <Object?>[],
      'deferredActivities': [
        {
          'group': 'Evaporadora',
          'label': 'Limpar filtros de ar',
          'everyCycles': 3,
          'lastPerformedCycle': 6,
          'technicalBasis': 'Manual do fabricante',
          'dueAtCycle': 9,
        },
      ],
    });
    expect(com.procedureGroups, isEmpty);
    final adiada = com.deferredActivities.single;
    expect(adiada.label, 'Limpar filtros de ar');
    expect(adiada.everyCycles, 3);
    expect(adiada.lastPerformedCycle, 6);
    expect(adiada.dueAtCycle, 9);
    expect(adiada.technicalBasis, 'Manual do fabricante');
  });

  group('abrir a tela', () {
    test('lê a preparação e não abre nada', () async {
      final backend = Backend();
      final controller = build(backend);
      await settle(controller);

      expect(backend.preparations, hasLength(1));

      /// Abrir a tela é leitura. Iniciar a execução é ato do técnico, e reserva a
      /// contagem daquele equipamento — não pode acontecer por navegação.
      expect(backend.starts, isEmpty);
      expect(controller.state.execution, isNull);
      expect(controller.state.allows('START'), isTrue);
      controller.dispose();
    });

    test('sem ação publicada, nada é permitido', () async {
      final backend = Backend(
        preparation: preparacaoJson(
          actions: const [],
          ready: false,
          blocked: const ['TECHNICAL_RESPONSIBLE_MISSING'],
        ),
      );
      final controller = build(backend);
      await settle(controller);

      expect(controller.state.allows('START'), isFalse);
      expect(controller.state.preparation?.eligibility.blockedReasons, [
        'TECHNICAL_RESPONSIBLE_MISSING',
      ]);
      controller.dispose();
    });
  });

  group('abrir o atendimento', () {
    test('bate na porta de quem executa, não na de quem gerencia', () async {
      final backend = Backend();
      final controller = build(backend);
      await settle(controller);

      await controller.start();

      /// `executions/mine` exige `pmoc.execute`; `executions` exige
      /// `pmoc.manage`, que o papel de campo não tem. Trocar uma pela outra dá
      /// 403 para todo técnico.
      expect(backend.starts.single, endsWith('/executions/mine'));
      controller.dispose();
    });

    test('o passo seguinte vem da releitura, não do toque', () async {
      final backend = Backend();
      final controller = build(backend);
      await settle(controller);

      await controller.start();

      /// Duas preparações: a da abertura da tela e a de depois do comando. É a
      /// segunda que traz `COMPLETE` — avançar localmente afirmaria um estado que
      /// só a resposta confirma.
      expect(backend.preparations, hasLength(2));
      expect(controller.state.allows('COMPLETE'), isTrue);
      expect(controller.state.execution?.sequenceNumber, 3);
      controller.dispose();
    });

    test('a recusa do servidor fica na tela e o estado não avança', () async {
      final backend = Backend()..refuseStatus = 403;
      final controller = build(backend);
      await settle(controller);

      await controller.start();

      expect(controller.state.error, isNotNull);

      /// Continua oferecendo abrir: a recusa foi de autoridade, não de estado — e
      /// esconder o botão faria parecer que o atendimento começou.
      expect(controller.state.allows('START'), isTrue);
      expect(controller.state.execution, isNull);
      controller.dispose();
    });
  });

  test('salva o resultado e a justificativa que serão apresentados no aceite', () async {
    final backend = Backend();
    final controller = build(backend);
    await settle(controller);
    await controller.start();

    final saved = await controller.saveWork(
      results: const {
        '0:0': PmocProcedureResult(
          PmocProcedureStatus.notApplicable,
          reason: '  Equipamento sem dreno. ',
        ),
      },
    );

    expect(saved, isTrue);
    expect(backend.workBodies.single, {
      'expectedVersion': '2026-09-29T12:00:00.000Z',
      'procedureResults': {
        '0:0': {'status': 'NOT_APPLICABLE', 'reason': 'Equipamento sem dreno.'},
      },
    });
    controller.dispose();
  });

  group('concluir', () {
    test('usa a porta de execução e manda só o que foi preenchido', () async {
      final backend = Backend();
      final controller = build(backend);
      await settle(controller);
      await controller.start();

      await controller.complete(
        performedAt: performedAt,
        notes: '  Filtros lavados  ',
      );

      expect(backend.completes.single, endsWith('/complete/mine'));

      expect(
        backend.completeBodies.single['performedAt'],
        performedAt.toIso8601String(),
      );
      expect(
        backend.completeBodies.single['expectedVersion'],
        '2026-09-29T12:00:00.000Z',
      );
      expect(backend.completeBodies.single['notes'], 'Filtros lavados');
      controller.dispose();
    });

    test('o fechamento do ciclo é o que o servidor disse', () async {
      final backend = Backend();
      final controller = build(backend);
      await settle(controller);
      await controller.start();

      await controller.complete(performedAt: performedAt);

      /// Contar equipamentos resolvidos no aparelho daria a resposta errada assim
      /// que outra pessoa atendesse um do mesmo ciclo em paralelo.
      expect(controller.state.cycleCompleted, isTrue);
      controller.dispose();
    });

    test('sem execução aberta não envia nada', () async {
      final backend = Backend();
      final controller = build(backend);
      await settle(controller);

      await controller.complete(
        performedAt: performedAt,
        notes: 'seria um registro sem dono',
      );

      expect(backend.completes, isEmpty);
      controller.dispose();
    });
  });

  group('emitir o relatório', () {
    test('é decisão separada de concluir', () async {
      final backend = Backend();
      final controller = build(backend);
      await settle(controller);
      await controller.start();
      await controller.complete(performedAt: performedAt);

      /// Concluir não emitiu: a manutenção aconteceu e o documento é outro ato.
      expect(backend.generates, isEmpty);
      expect(controller.state.isFinished, isFalse);

      await controller.issueReport();

      expect(backend.generates.single, endsWith('/artifact/generate/mine'));

      /// Terminado é concluído **com** documento: sem ele o trabalho existe e a
      /// prova de conformidade não.
      expect(controller.state.isFinished, isTrue);
      controller.dispose();
    });
  });

  group('um comando por vez', () {
    test('o segundo toque não vira um segundo pedido', () async {
      final backend = Backend();
      final controller = build(backend);
      await settle(controller);

      /// Sem esperar o primeiro: é o toque duplo de quem está de luva.
      await Future.wait([controller.start(), controller.start()]);

      expect(backend.starts, hasLength(1));
      controller.dispose();
    });
  });

  /// O arquivo do relatório não vem do fluxo documental de campo.
  ///
  /// Aquele congela um artefato próprio, e recusa PMOC de propósito — o snapshot
  /// premium é do módulo de PMOC. O PDF mora na **revisão** da execução de
  /// artefato, e é de lá que o celular o busca; apontar para a rota errada faria a
  /// tela dizer "sendo gerado" para sempre.
  group('o arquivo do relatório', () {
    test('sai das revisões da execução de artefato', () async {
      final backend = Backend();
      final repository = buildRepository(backend);

      final revisoes = await repository.documentRevisions('art-1');

      expect(
        backend.manifestLists.single,
        endsWith('/pmoc/report-documents/art-1/manifests'),
      );
      expect(revisoes.single.isDownloadable, isTrue);
    });

    test('a URL é assinada por revisão, e pedida para baixar', () async {
      final backend = Backend();
      final repository = buildRepository(backend);

      final acesso = await repository.documentAccess('manifest-1');

      expect(
        backend.manifestDownloads.single,
        contains('/pmoc/report-documents/manifests/manifest-1/download'),
      );

      /// `download`, não `preview`: o servidor distingue os dois na assinatura, e
      /// em campo o arquivo vai para a folha do sistema — é para entregar.
      expect(backend.manifestDownloads.single, contains('operation=download'));
      expect(acesso.url.host, 'storage.example');
    });
  });
}
