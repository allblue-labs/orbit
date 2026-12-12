import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/owner/data/owner_repository.dart';
import 'package:orbit_operator/features/owner/presentation/owner_controls.dart';
import 'package:orbit_operator/features/owner/presentation/owner_recurring.dart';

OwnerRow rt(String id, String name, [String? type, String? number]) => {
  'id': id,
  'name': name,
  'professionalCredential': type == null
      ? null
      : {'type': type, 'registrationNumber': number},
};

void main() {
  test('o registro do RT sugere o documento de responsabilidade', () {
    expect(pmocSuggestedResponsibility(rt('1', 'Ana', 'CRT', ' 12345-PE ')), (
      type: 'TRT',
      number: '12345-PE',
    ));
    expect(pmocSuggestedResponsibility(rt('2', 'Bia', 'CFT', '998')), (
      type: 'TRT',
      number: '998',
    ));
    expect(pmocSuggestedResponsibility(rt('3', 'Caio', 'CREA', 'PE-1')), (
      type: 'ART',
      number: 'PE-1',
    ));
    expect(pmocSuggestedResponsibility(rt('4', 'Duda')), isNull);
    expect(pmocSuggestedResponsibility(rt('5', 'Eva', 'OTHER', 'X')), isNull);
    expect(pmocSuggestedResponsibility(null), isNull);
  });

  testWidgets('escolher o RT preenche o documento, e trocar refaz a sugestão', (
    tester,
  ) async {
    OwnerRow? saved;
    final candidatos = <OwnerRow>[
      rt('u1', 'Ana Técnica', 'CRT', '12345-PE'),
      rt('u2', 'Duda Sem Registro'),
    ];
    Map<String, Object?> sugerir(Object? picked) {
      final record = pmocSuggestedResponsibility(
        picked is OwnerRow ? picked : null,
      );
      return {
        'responsibilityType': record?.type ?? 'UNSPECIFIED',
        'responsibilityNumber': record?.number,
      };
    }

    await tester.pumpWidget(
      MaterialApp(
        theme: OrbitTheme.light(),
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => ownerForm(
                context,
                title: 'Novo PMOC',
                fields: [
                  OwnerFormField(
                    'responsible',
                    'Responsável técnico',
                    pick: (_) async => candidatos,
                    fills: sugerir,
                  ),
                  const OwnerFormField(
                    'responsibilityType',
                    'Documento de responsabilidade',
                    initial: 'UNSPECIFIED',
                    choices: {
                      'UNSPECIFIED': 'Não informado',
                      'ART': 'ART — engenheiro (CREA)',
                      'TRT': 'TRT — técnico (CRT/CFT)',
                    },
                  ),
                  const OwnerFormField(
                    'responsibilityNumber',
                    'Número da ART ou do TRT',
                    fillable: true,
                  ),
                ],
                save: (values, _) async => saved = values,
              ),
              child: const Text('Abrir formulário'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Abrir formulário'));
    await tester.pumpAndSettle();

    Future<void> escolher(String atual, String nome) async {
      await tester.tap(find.text(atual).first);
      await tester.pumpAndSettle();
      await tester.tap(find.text(nome).last);
      await tester.pumpAndSettle();
    }

    await escolher('Selecionar', 'Ana Técnica');
    expect(find.text('TRT — técnico (CRT/CFT)'), findsOneWidget);
    expect(find.text('12345-PE'), findsOneWidget);

    /* Sem registro: volta a «Não informado», e o campo segue opcional. */
    await escolher('Ana Técnica', 'Duda Sem Registro');
    expect(find.text('Não informado'), findsOneWidget);
    expect(find.text('12345-PE'), findsNothing);

    await escolher('Duda Sem Registro', 'Ana Técnica');
    await tester.tap(find.widgetWithText(FilledButton, 'Salvar'));
    await tester.pumpAndSettle();
    expect(saved?['responsibilityType'], 'TRT');
    expect(saved?['responsibilityNumber'], '12345-PE');
  });

  test('PMOC ativo sem contrato assinado aparece como pendente', () {
    OwnerRow plano(String status, String? assinatura) => {
      'status': status,
      if (assinatura != null) 'contractSignature': {'status': assinatura},
    };
    expect(pmocBadge(plano('ACTIVE', 'SIGNED'))?.label, 'Ativo');
    expect(pmocBadge(plano('ACTIVE', 'PENDING'))?.label, 'Pendente');
    expect(
      pmocSignatureNote(plano('ACTIVE', 'PENDING')),
      'Aguardando assinatura do cliente',
    );
    expect(
      pmocSignatureNote(plano('ACTIVE', 'NOT_SENT')),
      'Contrato ainda não enviado ao cliente',
    );
    /* Rascunho continua rascunho; servidor antigo, sem o campo, mostra o status. */
    expect(pmocBadge(plano('DRAFT', 'NOT_SENT'))?.label, 'Rascunho');
    expect(pmocBadge(plano('ACTIVE', null))?.label, 'Ativo');
  });
}
