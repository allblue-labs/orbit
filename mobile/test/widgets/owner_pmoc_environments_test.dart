import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/owner/data/owner_repository.dart';
import 'package:orbit_operator/features/owner/presentation/owner_pmoc_environments.dart';

void main() {
  testWidgets('confirma um ambiente com ocupação zero e medida decimal', (
    tester,
  ) async {
    OwnerRow? selected;
    await tester.pumpWidget(
      MaterialApp(
        theme: OrbitTheme.light(),
        home: Scaffold(
          body: Builder(
            builder: (context) {
              return FilledButton(
                onPressed: () async {
                  final result = await ownerPmocEnvironments(
                    context,
                    pmocEnvironmentSelection([]),
                  );
                  selected = result?.value;
                },
                child: const Text('Selecionar ambientes'),
              );
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('Selecionar ambientes'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Adicionar ambiente'));
    await tester.pumpAndSettle();

    Finder field(String label) => find.widgetWithText(TextFormField, label);
    Future<void> fill(String label, String value) async {
      final input = field(label);
      await tester.ensureVisible(input);
      await tester.enterText(input, value);
    }

    await fill('Nome do ambiente *', 'Laboratório Norte');
    final uso = find.text('Não informado');
    await tester.ensureVisible(uso);
    await tester.tap(uso);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Sala de reunião').last);
    await tester.pumpAndSettle();
    await fill('Pessoas que trabalham ali', '0');
    await fill('Área', '32,5');
    final save = find.widgetWithText(FilledButton, 'Salvar');
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(find.text('Laboratório Norte'), findsOneWidget);

    await tester.tap(find.widgetWithText(FilledButton, 'Aplicar'));
    await tester.pumpAndSettle();
    expect(selected?['items'], [
      {
        'name': 'Laboratório Norte',
        'activity': 'Sala de reunião',
        'fixedOccupants': 0,
        'areaM2': 32.5,
      },
    ]);
  });

  testWidgets('editar um ambiente mantém o id dele', (tester) async {
    OwnerRow? selected;
    await tester.pumpWidget(
      MaterialApp(
        theme: OrbitTheme.light(),
        home: Scaffold(
          body: Builder(
            builder: (context) {
              return FilledButton(
                onPressed: () async {
                  final result = await ownerPmocEnvironments(
                    context,
                    pmocEnvironmentSelection([
                      {'id': 'amb-1', 'name': 'Recepção'},
                    ]),
                  );
                  selected = result?.value;
                },
                child: const Text('Selecionar ambientes'),
              );
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('Selecionar ambientes'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Recepção'));
    await tester.pumpAndSettle();
    final nome = find.widgetWithText(TextFormField, 'Nome do ambiente *');
    await tester.enterText(nome, 'Recepção principal');
    final save = find.widgetWithText(FilledButton, 'Salvar');
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Aplicar'));
    await tester.pumpAndSettle();

    expect(selected?['items'], [
      {'id': 'amb-1', 'name': 'Recepção principal'},
    ]);
  });
}
