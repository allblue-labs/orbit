/// Checklist do atendimento: escolha vira opções, foto não é item de checklist,
/// e avançar com obrigatório em branco não envia nada — diz o que falta.
library;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/core/contracts/field_operation_contracts.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/field/presentation/widgets/execution_checklist.dart';

FieldOperationChecklistContract instalacao() =>
    FieldOperationChecklistContract.fromJson({
      'id': 'cl-split',
      'name': 'Instalação de ar-condicionado split',
      'status': 'IN_PROGRESS',
      'progress': 0,
      'version': 'v1',
      'items': [
        {
          'id': 'vacuo',
          'label': 'Vácuo realizado',
          'type': 'BOOLEAN',
          'required': true,
        },
        {
          'id': 'teste_estanqueidade',
          'label': 'Teste de estanqueidade',
          'type': 'SELECT',
          'required': true,
          'options': ['Aprovado', 'Reprovado'],
        },
        {
          'id': 'pressao',
          'label': 'Pressão de sucção (psi)',
          'type': 'NUMBER',
          'required': false,
        },
        {
          'id': 'foto_condensadora',
          'label': 'Foto da condensadora instalada',
          'type': 'PHOTO',
          'required': false,
        },
      ],
    });

Widget host(Widget child) => MaterialApp(
  theme: OrbitTheme.light(),
  home: Scaffold(body: SingleChildScrollView(child: child)),
);

void main() {
  test('regra de obrigatório espelha o servidor', () {
    final checklist = instalacao();
    expect(
      missingRequiredItems(checklist, {'vacuo': true}).map((item) => item.id),
      ['teste_estanqueidade'],
    );
    expect(
      missingRequiredItems(checklist, {
        'vacuo': false,
        'teste_estanqueidade': 'Aprovado',
      }),
      isEmpty,
    );
    expect(isBlankAnswer('   '), isTrue);
    expect(isBlankAnswer(false), isFalse);
    expect(isBlankAnswer(0), isFalse);
  });

  testWidgets(
    'escolha vira opções, foto não aparece, e obrigatório em branco segura o avanço',
    (tester) async {
      final key = GlobalKey<ExecutionChecklistState>();
      final enviados = <Map<String, dynamic>>[];
      await tester.pumpWidget(
        host(
          ExecutionChecklist(
            key: key,
            checklists: [instalacao()],
            enabled: true,
            onAnswer: (_, _, _) {},
            onSave: (_, answers) async {
              enviados.add(answers);
              return true;
            },
          ),
        ),
      );

      /* Escolha: as duas opções, nenhum campo de texto para ela. */
      expect(find.widgetWithText(ChoiceChip, 'Aprovado'), findsOneWidget);
      expect(find.widgetWithText(ChoiceChip, 'Reprovado'), findsOneWidget);
      expect(
        find.widgetWithText(TextFormField, 'Teste de estanqueidade *'),
        findsNothing,
      );
      /* Foto não é item de checklist: não aparece nem conta nos itens. */
      expect(find.textContaining('Foto da condensadora'), findsNothing);
      expect(find.text('1 de 3 itens'), findsOneWidget);
      expect(find.byType(TextFormField), findsOneWidget); // só a pressão

      /* Avançar sem responder: nada é enviado, e a tela diz o que falta. */
      expect(await key.currentState!.saveDraft(), isFalse);
      await tester.pump();
      expect(enviados, isEmpty);
      expect(
        find.textContaining('Teste de estanqueidade'),
        findsNWidgets(2), // o rótulo e a frase do aviso
      );
      expect(find.text('Escolha uma opção'), findsOneWidget);

      /* Respondendo, o destaque some e o avanço envia a escolha. */
      await tester.tap(find.widgetWithText(ChoiceChip, 'Aprovado'));
      await tester.pump();
      expect(find.text('Escolha uma opção'), findsNothing);
      expect(await key.currentState!.saveDraft(), isTrue);
      expect(enviados.single['teste_estanqueidade'], 'Aprovado');
      expect(enviados.single['vacuo'], isTrue);
    },
  );

  testWidgets('tocar de novo na opção escolhida limpa a resposta', (
    tester,
  ) async {
    final key = GlobalKey<ExecutionChecklistState>();
    final enviados = <Map<String, dynamic>>[];
    await tester.pumpWidget(
      host(
        ExecutionChecklist(
          key: key,
          checklists: [instalacao()],
          enabled: true,
          onAnswer: (_, _, _) {},
          onSave: (_, answers) async {
            enviados.add(answers);
            return true;
          },
        ),
      ),
    );
    await tester.tap(find.widgetWithText(ChoiceChip, 'Reprovado'));
    await tester.pump();
    await tester.tap(find.widgetWithText(ChoiceChip, 'Reprovado'));
    await tester.pump();
    expect(await key.currentState!.saveDraft(), isFalse);
    expect(enviados, isEmpty);
  });
}
