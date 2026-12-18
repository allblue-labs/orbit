import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:mocktail/mocktail.dart';
import 'package:orbit_operator/core/errors/orbit_exception.dart';
import 'package:orbit_operator/core/location/signature_evidence.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/customer_portal/application/portal_session.dart';
import 'package:orbit_operator/features/customer_portal/data/portal_contracts.dart';
import 'package:orbit_operator/features/customer_portal/data/portal_repository.dart';
import 'package:orbit_operator/features/customer_portal/presentation/portal_pages.dart';

import '../../support/fakes.dart';

class _Repository extends Mock implements PortalRepository {}

class _Location extends Fake implements SignatureLocationProbe {
  final reading = Completer<SignatureLocationReading>();

  @override
  Future<SignatureLocationReading> read() => reading.future;
}

PortalQuoteProposal _proposal({bool signed = false}) =>
    PortalQuoteProposal.fromJson({
      'id': 'proposal-1',
      'code': 'ORC-0042',
      'title': 'Manutenção preventiva no sistema de climatização',
      'emitterName': 'Equipe Clima Norte',
      'currency': 'BRL',
      'total': '1499.90',
      'expiresAt': '2099-12-31T10:00:00Z',
      'signedAt': signed ? '2026-12-16T10:00:00Z' : null,
      'signerName': signed ? 'Cliente Teste' : null,
    });

void main() {
  setUpAll(() async {
    await initializeDateFormatting('pt_BR');
    registerFallbackValue(<String, Object?>{});
  });

  testWidgets('mostra os estados em Documentos sem estourar a tela estreita', (
    tester,
  ) async {
    final repo = _Repository();
    var replaced = false;
    when(
      () => repo.authenticator,
    ).thenReturn(InMemorySessionAuthenticator.create());
    when(
      () => repo.documents(category: any(named: 'category'), limit: 50),
    ).thenAnswer(
      (_) async => const PortalPage<PortalDocument>(
        items: [],
        total: 0,
        hasNextPage: false,
      ),
    );
    when(() => repo.quoteProposals()).thenAnswer(
      (_) async => PortalQuoteProposals(
        pending: replaced ? [] : [_proposal()],
        signed: [],
      ),
    );
    when(() => repo.profile()).thenAnswer(
      (_) async => const PortalProfile(
        avatar: PortalMedia.none,
        signature: PortalMedia.none,
      ),
    );
    when(() => repo.quoteDocument('proposal-1')).thenAnswer((_) async {
      replaced = true;
      throw const OrbitException(
        kind: OrbitErrorKind.http,
        status: 409,
        code: 'QUOTE_PROPOSAL_UNAVAILABLE',
        publicMessage: 'Proposta substituída.',
      );
    });

    tester.view.physicalSize = const Size(340, 800);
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
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: const TextScaler.linear(1.2)),
            child: child!,
          ),
          home: const Scaffold(body: PortalDocumentsPage()),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('AGUARDANDO ASSINATURA'), findsOneWidget);
    expect(find.text('Revisar proposta'), findsOneWidget);
    expect(tester.takeException(), isNull);

    final receipts = find.widgetWithText(ChoiceChip, 'Recibos');
    await tester.ensureVisible(receipts);
    await tester.tap(receipts);
    await tester.pumpAndSettle();
    expect(find.text('Revisar proposta'), findsOneWidget);
    await tester.tap(find.widgetWithText(ChoiceChip, 'Orçamentos'));
    await tester.pumpAndSettle();
    expect(find.text('Revisar proposta'), findsOneWidget);
    expect(tester.takeException(), isNull);

    await tester.tap(find.text('Revisar proposta'));
    await tester.pumpAndSettle();
    for (final action in ['Pedir alterações', 'Recusar']) {
      final button = find.widgetWithText(TextButton, action);
      await tester.ensureVisible(button);
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsOneWidget);
      expect(
        find.text(
          action == 'Recusar' ? 'Motivo da recusa' : 'O que precisa mudar?',
        ),
        findsOneWidget,
      );
      await tester.tap(
        find.widgetWithText(
          FilledButton,
          action == 'Recusar' ? 'Confirmar recusa' : 'Enviar pedido',
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.text('Descreva o motivo (ao menos 5 caracteres).'),
        findsOneWidget,
      );
      await tester.tap(find.text('Voltar'));
      await tester.pumpAndSettle();
    }
    await tester.drag(find.byType(ListView), const Offset(0, 650));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Conferir PDF').hitTestable());
    await tester.pumpAndSettle();
    expect(find.text('Esta proposta não está mais pendente'), findsOneWidget);
    await tester.tap(find.text('Voltar a Documentos'));
    await tester.pumpAndSettle();
    expect(find.text('AGUARDANDO ASSINATURA'), findsNothing);
  });

  testWidgets(
    'exige consentimento e conclui a assinatura mesmo sem localização',
    (tester) async {
      final repo = _Repository();
      final location = _Location();
      final png = Uint8List.fromList([1, 2, 3]);
      var approved = false;
      when(
        () => repo.authenticator,
      ).thenReturn(InMemorySessionAuthenticator.create());
      when(
        () => repo.documents(category: any(named: 'category'), limit: 50),
      ).thenAnswer(
        (_) async => PortalPage<PortalDocument>(
          items: [
            PortalDocument.fromJson({
              'id': 'original-unsigned',
              'code': 'ORC-0042',
              'category': 'quote',
              'title': 'PDF sem assinatura',
              'fileName': 'original.pdf',
            }),
          ],
          total: 1,
          hasNextPage: false,
        ),
      );
      when(() => repo.quoteProposals()).thenAnswer(
        (_) async => PortalQuoteProposals(
          pending: approved ? [] : [_proposal()],
          signed: approved ? [_proposal(signed: true)] : [],
        ),
      );
      when(() => repo.profile()).thenAnswer(
        (_) async => const PortalProfile(
          avatar: PortalMedia.none,
          signature: PortalMedia(available: true),
        ),
      );
      when(() => repo.storedSignature()).thenAnswer((_) async => png);
      Future<void> approve() => repo.approveQuote(
        'proposal-1',
        signerName: 'Cliente Teste',
        signerDocument: '',
        signaturePng: png,
        evidence: any(named: 'evidence'),
      );
      when(approve).thenAnswer((_) async {
        approved = true;
      });

      tester.view.physicalSize = const Size(390, 1000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            portalTokenStorageProvider.overrideWithValue(
              InMemoryTokenStorage(),
            ),
            portalRepositoryProvider.overrideWithValue(repo),
            signatureEvidenceCollectorProvider.overrideWithValue(
              SignatureEvidenceCollector(
                probe: location,
                deviceId: () async => 'portal-test-device',
                platform: 'android',
                appVersion: () async => '1.0.2',
              ),
            ),
          ],
          child: MaterialApp(
            theme: OrbitTheme.light(),
            home: const Scaffold(body: PortalDocumentsPage()),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Revisar proposta'));
      await tester.pumpAndSettle();
      expect(find.text('Conferir PDF'), findsOneWidget);
      final submit = find.widgetWithText(FilledButton, 'Assinar e aprovar');
      final name = find.byType(TextFormField).first;
      await tester.enterText(name, 'Cliente Teste');
      await tester.ensureVisible(find.text('Usar assinatura salva'));
      await tester.tap(find.text('Usar assinatura salva'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(submit);
      expect(tester.widget<FilledButton>(submit).onPressed, isNull);
      verifyNever(approve);

      await tester.tap(find.byType(CheckboxListTile));
      await tester.pumpAndSettle();
      await tester.tap(submit);
      await tester.pump();
      expect(find.text('Registrando assinatura…'), findsOneWidget);
      verifyNever(approve);
      location.reading.complete(const SignatureLocationDenied());
      await tester.pumpAndSettle();
      verify(
        () => repo.approveQuote(
          'proposal-1',
          signerName: 'Cliente Teste',
          signerDocument: '',
          signaturePng: png,
          evidence: {
            'device': {
              'id': 'portal-test-device',
              'platform': 'android',
              'appVersion': '1.0.2',
            },
            'location': {'status': 'DENIED'},
          },
        ),
      ).called(1);
      expect(find.text('AGUARDANDO APROVAÇÃO'), findsNothing);
      expect(find.text('DOCUMENTOS EMITIDOS'), findsOneWidget);
      expect(find.text('AGUARDANDO ASSINATURA'), findsNothing);
      expect(find.text('PDF sem assinatura'), findsNothing);
      expect(find.text('Abrir PDF assinado'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );
}
