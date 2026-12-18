import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';
import 'package:orbit_operator/core/location/signature_evidence.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/customer_portal/application/portal_session.dart';
import 'package:orbit_operator/features/customer_portal/data/portal_contracts.dart';
import 'package:orbit_operator/features/customer_portal/data/portal_repository.dart';
import 'package:orbit_operator/features/customer_portal/presentation/portal_contracts_page.dart';

import '../../support/fakes.dart';

class _Repo extends Mock implements PortalRepository {}

class _Location implements SignatureLocationProbe {
  final reading = Completer<SignatureLocationReading>();

  @override
  Future<SignatureLocationReading> read() => reading.future;

  @override
  Future<String?> place(double latitude, double longitude) async => null;
}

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

  Future<void> montar(
    WidgetTester tester,
    Widget tela, {
    SignatureLocationProbe? location,
  }) async {
    tester.view.physicalSize = const Size(390, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          portalTokenStorageProvider.overrideWithValue(InMemoryTokenStorage()),
          portalRepositoryProvider.overrideWithValue(repo),
          if (location != null)
            signatureEvidenceCollectorProvider.overrideWithValue(
              SignatureEvidenceCollector(
                probe: location,
                deviceId: () async => null,
                platform: 'android',
                appVersion: () async => null,
              ),
            ),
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

  testWidgets('o contrato aguarda a localização e envia uma única assinatura', (
    tester,
  ) async {
    final location = _Location();
    final png = Uint8List.fromList([1, 2, 3]);
    when(() => repo.profile()).thenAnswer(
      (_) async => const PortalProfile(
        avatar: PortalMedia.none,
        signature: PortalMedia(available: true),
      ),
    );
    when(() => repo.storedSignature()).thenAnswer((_) async => png);
    Future<PortalContractSignResult> sign() => repo.signContract(
      '1',
      signerName: 'Fulano de Tal',
      signerDocument: '',
      signaturePng: png,
      evidence: any(named: 'evidence'),
    );
    when(sign).thenAnswer(
      (_) async =>
          const PortalContractSignResult(state: 'SIGNED', reason: null),
    );
    await montar(
      tester,
      PortalContractSignScreen(
        contract: PortalContract.fromJson(
          _contrato(id: '1', status: 'PENDING'),
        ),
      ),
      location: location,
    );
    await tester.enterText(
      find.byKey(const Key('portal.contract.name')),
      'Fulano de Tal',
    );
    await tester.tap(find.byKey(const Key('portal.contract.accept')));
    await tester.tap(find.byKey(const Key('portal.contract.submit')));
    await tester.pump();
    verifyNever(() => repo.storedSignature());
    verifyNever(sign);

    location.reading.complete(const SignatureLocationDenied());
    await tester.pumpAndSettle();
    verify(() => repo.storedSignature()).called(1);
    verify(sign).called(1);
  });
}
