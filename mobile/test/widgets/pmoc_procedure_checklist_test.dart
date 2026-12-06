import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/core/contracts/pmoc_contracts.dart';
import 'package:orbit_operator/features/pmoc/presentation/pmoc_procedure_checklist.dart';

void main() {
  Future<List<PmocProcedureResult?>> montar(
    WidgetTester tester, {
    PmocProcedureResult? result,
    bool enabled = true,
  }) async {
    final recebidos = <PmocProcedureResult?>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: PmocProcedureChecklistItem(
            label: 'Limpar filtros de ar',
            result: result,
            onChange: enabled ? recebidos.add : null,
          ),
        ),
      ),
    );
    return recebidos;
  }

  testWidgets('as três respostas ficam à vista, sem justificativa', (
    tester,
  ) async {
    final recebidos = await montar(tester);
    expect(find.text('Realizado'), findsOneWidget);
    expect(find.text('Não realizado'), findsOneWidget);
    expect(find.text('N/A'), findsOneWidget);
    expect(find.byType(TextFormField), findsNothing);

    await tester.tap(find.text('Realizado'));
    expect(recebidos.single?.status, PmocProcedureStatus.performed);
  });

  testWidgets('tocar de novo na resposta escolhida volta para pendente', (
    tester,
  ) async {
    final recebidos = await montar(
      tester,
      result: const PmocProcedureResult(PmocProcedureStatus.performed),
    );
    await tester.tap(find.text('Realizado'));
    expect(recebidos, [null]);
  });

  testWidgets('exceção pede justificativa ali mesmo', (tester) async {
    final recebidos = await montar(tester);
    await tester.tap(find.text('N/A'));
    expect(recebidos.single?.status, PmocProcedureStatus.notApplicable);

    final comExcecao = await montar(
      tester,
      result: const PmocProcedureResult(PmocProcedureStatus.notPerformed),
    );
    expect(find.text('Por que não foi realizada?'), findsOneWidget);
    await tester.enterText(find.byType(TextFormField), 'Peça em falta');
    expect(comExcecao.last?.reason, 'Peça em falta');
    expect(comExcecao.last?.isComplete, isTrue);
  });

  testWidgets('sem permissão de editar, nada muda', (tester) async {
    final recebidos = await montar(tester, enabled: false);
    await tester.tap(find.text('Realizado'), warnIfMissed: false);
    await tester.tap(find.text('N/A'), warnIfMissed: false);
    expect(recebidos, isEmpty);
  });

  testWidgets('cabe numa tela estreita de celular', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await montar(tester);
    expect(tester.takeException(), isNull);
  });
}
