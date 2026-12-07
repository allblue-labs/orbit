import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/core/contracts/pmoc_contracts.dart';
import 'package:orbit_operator/features/pmoc/presentation/pmoc_procedure_checklist.dart';

void main() {
  Future<List<PmocProcedureResult?>> montar(
    WidgetTester tester, {
    PmocProcedureResult? result,
    bool enabled = true,
    PmocProcedureField field = PmocProcedureField.check,
    String label = 'Limpar filtros de ar',
  }) async {
    final recebidos = <PmocProcedureResult?>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: PmocProcedureChecklistItem(
            label: label,
            field: field,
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

  testWidgets('medição é campo de número; digitar já é Realizado', (
    tester,
  ) async {
    final recebidos = await montar(
      tester,
      label: 'Corrente (A)',
      field: const PmocProcedureField(PmocProcedureFieldType.number),
    );
    expect(find.text('Realizado'), findsNothing);
    expect(find.text('Não realizado'), findsOneWidget);
    expect(find.text('N/A'), findsOneWidget);

    await tester.enterText(find.byType(TextFormField), '12,5');
    expect(recebidos.last?.status, PmocProcedureStatus.performed);
    expect(recebidos.last?.value, '12,5');
    expect(
      recebidos.last?.isCompleteFor(
        const PmocProcedureField(PmocProcedureFieldType.number),
      ),
      isTrue,
    );
    await tester.enterText(find.byType(TextFormField), '');
    expect(recebidos.last, isNull);
  });

  testWidgets('medição opcional avisa que pode ficar em branco', (
    tester,
  ) async {
    await montar(
      tester,
      label: 'Tensão de alimentação (V)',
      field: const PmocProcedureField(
        PmocProcedureFieldType.number,
        required: false,
      ),
    );
    expect(find.textContaining('opcional'), findsOneWidget);
  });

  testWidgets('anotação é campo de texto', (tester) async {
    final recebidos = await montar(
      tester,
      label: 'Condição do gabinete',
      field: const PmocProcedureField(PmocProcedureFieldType.text),
    );
    await tester.enterText(find.byType(TextFormField), 'Sem corrosão');
    expect(recebidos.last?.value, 'Sem corrosão');
  });

  testWidgets('seleção mostra as opções do modelo', (tester) async {
    const campo = PmocProcedureField(
      PmocProcedureFieldType.select,
      options: ['Nenhum', 'Suspeita', 'Confirmado'],
    );
    final recebidos = await montar(
      tester,
      label: 'Sinais de vazamento',
      field: campo,
    );
    await tester.tap(find.text('Suspeita'));
    expect(recebidos.last?.value, 'Suspeita');
    expect(recebidos.last?.isCompleteFor(campo), isTrue);
  });

  testWidgets('medição não realizada troca o campo pela justificativa', (
    tester,
  ) async {
    final recebidos = await montar(
      tester,
      label: 'Corrente (A)',
      field: const PmocProcedureField(PmocProcedureFieldType.number),
    );
    await tester.tap(find.text('Não realizado'));
    expect(recebidos.last?.status, PmocProcedureStatus.notPerformed);

    await montar(
      tester,
      label: 'Corrente (A)',
      field: const PmocProcedureField(PmocProcedureFieldType.number),
      result: const PmocProcedureResult(PmocProcedureStatus.notPerformed),
    );
    expect(find.text('Por que não foi realizada?'), findsOneWidget);
    expect(find.text('Valor medido'), findsNothing);
  });

  testWidgets('cabe numa tela estreita de celular', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await montar(tester);
    expect(tester.takeException(), isNull);
  });
}
