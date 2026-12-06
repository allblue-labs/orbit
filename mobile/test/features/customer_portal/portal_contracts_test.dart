import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/customer_portal/application/portal_session.dart';
import 'package:orbit_operator/features/customer_portal/data/portal_contracts.dart';
import 'package:orbit_operator/features/customer_portal/data/portal_repository.dart';
import 'package:orbit_operator/features/customer_portal/presentation/portal_contracts_page.dart';

import '../../support/fakes.dart';

class _Repo extends Mock implements PortalRepository {}

Map<String, dynamic> _contrato({
  required String id,
  required String status,
  bool superseded = false,
}) => {
  'id': id,
  'status': status,
  'superseded': superseded,
  'plan': {
    'id': 'plan-$id',
    'code': 'PMOC-0$id',
    'name': 'Plano $id',
    'startsOn': '2026-01-01',
    'endsOn': null,
    'frequency': 'Mensal',
    'coveredEquipment': 3,
    'technicalResponsible': 'Eng. Ana',
  },
  'emitterName': 'Clima Bom',
  'sentAt': '2026-12-01T10:00:00.000Z',
  'expiresAt': '2026-12-31T10:00:00.000Z',
  'signedAt': status == 'SIGNED' ? '2026-12-02T10:00:00.000Z' : null,
  'signerName': status == 'SIGNED' ? 'Cliente' : null,
};

void main() {
  setUpAll(() => registerFallbackValue(Uint8List(0)));

  late _Repo repo;
  setUp(() {
    repo = _Repo();
    when(
      () => repo.authenticator,
    ).thenReturn(InMemorySessionAuthenticator.create());
    when(() => repo.profile()).thenAnswer((_) async => PortalProfile.empty);
  });

  Future<void> montar(WidgetTester tester, Widget tela) async {
    tester.view.physicalSize = const Size(390, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          portalTokenStorageProvider.overrideWithValue(InMemoryTokenStorage()),
          portalRepositoryProvider.overrideWithValue(repo),
        ],
        child: MaterialApp(
          theme: OrbitTheme.light(),
          home: Scaffold(body: tela),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  test('lê os dois grupos e a marca de versão anterior', () {
    final dados = PortalContracts.fromJson({
      'pending': [_contrato(id: '1', status: 'PENDING')],
      'signed': [_contrato(id: '2', status: 'SIGNED', superseded: true)],
    });
    expect(dados.pending.single.isPending, isTrue);
    expect(dados.pending.single.coveredEquipment, 3);
    expect(dados.signed.single.superseded, isTrue);
    expect(dados.signed.single.signerName, 'Cliente');
  });

  testWidgets('mostra o que aguarda assinatura e o que já foi assinado', (
    tester,
  ) async {
    when(() => repo.contracts()).thenAnswer(
      (_) async => PortalContracts.fromJson({
        'pending': [_contrato(id: '1', status: 'PENDING')],
        'signed': [_contrato(id: '2', status: 'SIGNED')],
      }),
    );
    await montar(tester, const PortalContractsPage());

    expect(find.text('Aguardando sua assinatura'), findsOneWidget);
    expect(find.text('Plano 1'), findsOneWidget);
    expect(find.text('Assinar'), findsOneWidget);
    expect(find.text('Ler contrato'), findsOneWidget);
    expect(find.text('Contratos assinados'), findsOneWidget);
    expect(find.text('Plano 2'), findsOneWidget);
    expect(find.text('Baixar contrato assinado'), findsOneWidget);
  });

  testWidgets('sem contratos, as duas listas explicam o que vai aparecer', (
    tester,
  ) async {
    when(
      () => repo.contracts(),
    ).thenAnswer((_) async => const PortalContracts(pending: [], signed: []));
    await montar(tester, const PortalContractsPage());

    expect(find.textContaining('Nenhum contrato aguardando'), findsOneWidget);
    expect(find.textContaining('prontos para baixar'), findsOneWidget);
  });

  testWidgets('não assina sem o aceite marcado', (tester) async {
    final contrato = PortalContract.fromJson(
      _contrato(id: '1', status: 'PENDING'),
    );
    await montar(tester, PortalContractSignScreen(contract: contrato));

    await tester.enterText(
      find.byKey(const Key('portal.contract.name')),
      'Fulano de Tal',
    );
    await tester.tap(find.byKey(const Key('portal.contract.submit')));
    await tester.pumpAndSettle();

    expect(find.textContaining('Marque que leu o contrato'), findsOneWidget);
    verifyNever(
      () => repo.signContract(
        any(),
        signerName: any(named: 'signerName'),
        signerDocument: any(named: 'signerDocument'),
        signaturePng: any(named: 'signaturePng'),
      ),
    );
  });
}
