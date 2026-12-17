import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/core/design/orbit_primitives.dart';
import 'package:orbit_operator/core/presentation/orbit_format.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/customers/application/customer_write_providers.dart';
import 'package:orbit_operator/features/customers/data/customer_write_repository.dart';
import 'package:orbit_operator/features/customers/presentation/quote_items_sheet.dart';

void main() {
  testWidgets(
    'seleciona vários itens e soma um serviço avulso no mesmo painel',
    (tester) async {
      tester.view.physicalSize = const Size(360, 840);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);

      final catalog = [
        {
          'id': 'service',
          'name': 'Higienização',
          'unit': 'UN',
          'salePrice': '120',
        },
        {'id': 'material', 'name': 'Filtro', 'unit': 'UN', 'salePrice': '35'},
      ];
      List<QuoteLine>? added;
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            mobileQuoteCatalogProvider.overrideWith(
              (_, search) async => catalog
                  .where(
                    (item) => item['name']!.toLowerCase().contains(
                      search.toLowerCase(),
                    ),
                  )
                  .toList(),
            ),
          ],
          child: MaterialApp(
            theme: OrbitTheme.light(),
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(
                context,
              ).copyWith(textScaler: const TextScaler.linear(1.2)),
              child: child!,
            ),
            home: Scaffold(
              body: Builder(
                builder: (context) => TextButton(
                  onPressed: () async {
                    added = await showQuoteItemsSheet(context, remaining: 10);
                  },
                  child: const Text('Abrir seleção'),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Abrir seleção'));
      await tester.pumpAndSettle();

      Future<void> reveal(Finder finder) async {
        await tester.scrollUntilVisible(
          finder,
          100,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.ensureVisible(finder);
        await tester.pumpAndSettle();
      }

      await tester.tap(find.text('Higienização'));
      await tester.pumpAndSettle();
      final quantity = find.widgetWithText(TextFormField, 'Quantidade');
      await reveal(quantity);
      await tester.enterText(quantity, '2');
      await tester.pumpAndSettle();
      expect(find.text(OrbitFormat.currency(240)), findsOneWidget);

      final search = find.widgetWithText(TextField, 'Buscar por nome ou SKU');
      await tester.ensureVisible(search);
      await tester.enterText(search, 'Filtro');
      await tester.pumpAndSettle();
      final filter = find.widgetWithText(CheckboxListTile, 'Filtro');
      await reveal(filter);
      await tester.tap(filter);
      await tester.pumpAndSettle();
      expect(find.text(OrbitFormat.currency(275)), findsOneWidget);

      final manual = find.text('Adicionar serviço avulso');
      await tester.ensureVisible(manual);
      await tester.tap(manual);
      await tester.pumpAndSettle();
      final confirm = find.widgetWithText(
        FilledButton,
        'Adicionar 3 itens ao orçamento',
      );
      expect(tester.widget<FilledButton>(confirm).onPressed, isNull);

      final manualCard = find.ancestor(
        of: find.text('Serviço avulso'),
        matching: find.byType(OrbitCard),
      );
      Finder manualField(String label) => find.descendant(
        of: manualCard,
        matching: find.widgetWithText(TextFormField, label),
      );
      await reveal(manualField('Descrição'));
      await tester.enterText(manualField('Descrição'), 'Visita adicional');
      await tester.enterText(manualField('Quantidade'), '1,5');
      await reveal(manualField('Preço unitário'));
      await tester.enterText(manualField('Preço unitário'), '50,00');
      await tester.pumpAndSettle();
      expect(find.text(OrbitFormat.currency(350)), findsOneWidget);
      expect(tester.takeException(), isNull);

      await tester.tap(confirm);
      await tester.pumpAndSettle();
      expect(added, hasLength(3));
      expect(added!.map((line) => line.catalogItemId), [
        'service',
        'material',
        null,
      ]);
      expect(added!.map((line) => line.total), [240, 35, 75]);
      expect(added!.last.description, 'Visita adicional');
    },
  );
}
