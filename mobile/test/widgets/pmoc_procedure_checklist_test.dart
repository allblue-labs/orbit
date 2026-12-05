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

  testWidgets('um toque na atividade pendente marca realizada', (
    tester,
  ) async {
    final recebidos = await montar(tester);
    await tester.tap(find.text('Limpar filtros de ar'));
    expect(recebidos.single?.status, PmocProcedureStatus.performed);
    expect(find.byType(TextFormField), findsNothing);
  });

  testWidgets('tocar de novo na realizada volta para pendente', (
    tester,
  ) async {
    final recebidos = await montar(
      tester,
      result: const PmocProcedureResult(PmocProcedureStatus.performed),
    );
    await tester.tap(find.text('Limpar filtros de ar'));
    expect(recebidos, [null]);
  });

  testWidgets('exceção pede justificativa ali mesmo', (tester) async {
    final recebidos = await montar(tester);
    await tester.tap(find.text('Não realizado'));
    expect(recebidos.single?.status, PmocProcedureStatus.notPerformed);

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
    await tester.tap(find.text('Limpar filtros de ar'));
    await tester.tap(find.text('Não aplicável'));
    expect(recebidos, isEmpty);
  });

  testWidgets('progresso conta e oferece marcar as pendentes', (tester) async {
    var marcou = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: PmocChecklistProgress(
            done: 2,
            total: 5,
            onMarkAll: () => marcou = true,
          ),
        ),
      ),
    );
    expect(find.text('2 de 5 concluídas'), findsOneWidget);
    await tester.tap(find.text('Marcar pendentes como realizadas'));
    expect(marcou, isTrue);
  });
}
