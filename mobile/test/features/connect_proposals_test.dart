/// CN-05 — propostas e contratação do Connect no app.
///
/// A API é falsa aqui; estado, totais, validade, concorrência e isolamento
/// são provados no e2e do backend. Cobre o que é do app: leitura do
/// contrato (dinheiro como texto), chamadas certas com chave estável,
/// visitante levado à conta só na contratação, confirmação explícita,
/// recusa, composição com pré-visualização do servidor e temas.
library;

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:orbit_operator/core/contracts/connect_proposal_contracts.dart';
import 'package:orbit_operator/core/contracts/connect_request_contracts.dart';
import 'package:orbit_operator/core/contracts/party_contracts.dart';
import 'package:orbit_operator/core/errors/orbit_exception.dart';
import 'package:orbit_operator/core/network/party_client.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/connect/application/connect_availability.dart';
import 'package:orbit_operator/features/connect/application/party_controller.dart';
import 'package:orbit_operator/features/connect/data/connect_proposal_repository.dart';
import 'package:orbit_operator/features/connect/presentation/company/connect_company_proposals.dart';
import 'package:orbit_operator/features/connect/presentation/proposals/party_proposals.dart';

const _proposalId = '019a0000-0000-7000-8000-0000000000p2';

Map<String, Object?> _proposal({
  String id = _proposalId,
  String status = 'VIEWED',
  int version = 2,
  bool current = true,
  bool acceptable = true,
}) => {
  'id': id,
  'contractVersion': 1,
  'opportunityId': '019a0000-0000-7000-8000-0000000000o1',
  'requestId': '019a0000-0000-7000-8000-0000000000q1',
  'requestCode': 'CN-2026-000042',
  'companyLabel': 'Clima Recife',
  'version': version,
  'kind': 'SERVICE_QUOTE',
  'status': status,
  'statusLabel': status == 'DRAFT' ? 'Rascunho' : 'Visualizada',
  'current': current,
  'acceptable': acceptable,
  'title': 'Higienização de 2 splits',
  'summary': 'Limpeza completa com bactericida.',
  'totals': {
    'subtotal': '360.00',
    'feesTotal': '30.00',
    'discount': '40.00',
    'total': '350.00',
  },
  'discountReason': 'Cliente novo',
  'items': [
    {
      'position': 1,
      'kind': 'SERVICE',
      'description': 'Higienização split 12k',
      'unit': 'UN',
      'quantity': '2.000',
      'unitPrice': '180.00',
      'discount': '0.00',
      'total': '360.00',
    },
    {
      'position': 2,
      'kind': 'FEE',
      'description': 'Deslocamento',
      'unit': 'UN',
      'quantity': '1.000',
      'unitPrice': '30.00',
      'discount': '0.00',
      'total': '30.00',
    },
  ],
  'paymentTerms': '50% na chegada, 50% ao concluir',
  'paymentMethods': ['PIX', 'CREDIT_CARD'],
  'maxInstallments': 2,
  'validUntil': '2026-12-25T21:00:00.000Z',
  'warrantyDays': 90,
  'materialsIncluded': true,
  'contentHash': 'hash-v2',
  'sentAt': '2026-12-18T12:00:00.000Z',
  'rowVersion': 3,
  'events': [
    {
      'action': 'SENT',
      'label': 'Proposta enviada',
      'createdAt': '2026-12-18T12:00:00.000Z',
    },
  ],
};

Map<String, Object?> _contract() => {
  'id': '019a0000-0000-7000-8000-0000000000k1',
  'opportunityId': '019a0000-0000-7000-8000-0000000000o1',
  'requestId': '019a0000-0000-7000-8000-0000000000q1',
  'proposalId': _proposalId,
  'requestCode': 'CN-2026-000042',
  'proposalTitle': 'Higienização de 2 splits',
  'proposalVersion': 2,
  'companyLabel': 'Clima Recife',
  'status': 'ACTIVE',
  'stage': 'CONTRACTED',
  'stageLabel': 'Contratado',
  'total': '350.00',
  'acceptedAt': '2026-12-18T13:00:00.000Z',
  'contact': {
    'fullName': 'Ana Souza',
    'phone': '81999990000',
    'email': 'ana@example.test',
    'address': {
      'street': 'Rua da Aurora',
      'number': '100',
      'district': 'Boa Vista',
      'city': 'Recife',
      'state': 'PE',
      'postalCode': '50050-000',
    },
    'redacted': false,
  },
  'events': [
    {
      'action': 'ACCEPTED',
      'label': 'Proposta aceita',
      'createdAt': '2026-12-18T13:00:00.000Z',
    },
  ],
  'erp': null,
};

/// Servidor falso: registra chamadas e chaves; pode falhar uma vez.
class FakeTransport implements ProposalTransport {
  final calls = <String>[];
  final bodies = <Map<String, Object?>>[];
  final keys = <String?>[];
  OrbitException? failNext;

  @override
  Future<Map<String, dynamic>> get(
    String path, [
    Map<String, Object?>? query,
  ]) async {
    calls.add('GET $path');
    if (path.endsWith('/proposals') || path.endsWith('/contracts')) {
      return {
        'items': path.endsWith('/contracts') ? <Object>[] : [_proposal()],
      };
    }
    return _proposal();
  }

  @override
  Future<Map<String, dynamic>> send(
    String method,
    String path, {
    Map<String, Object?> body = const {},
    String? idempotencyKey,
  }) async {
    calls.add('$method $path');
    bodies.add(body);
    keys.add(idempotencyKey);
    final failure = failNext;
    if (failure != null) {
      failNext = null;
      throw failure;
    }
    if (path.endsWith('/accept')) {
      return {'contract': _contract(), 'replayed': false};
    }
    if (path.endsWith('/preview')) {
      final price = ((body['items'] as List).first as Map)['unitPrice'];
      return {
        'valid': true,
        'sendable': price != '',
        'issues': <Object>[],
        'totals': {
          'subtotal': '$price',
          'feesTotal': '0.00',
          'discount': '0.00',
          'total': '$price',
        },
      };
    }
    if (path.endsWith('/decline')) {
      return _proposal(status: 'DECLINED', acceptable: false);
    }
    return _proposal(status: method == 'PATCH' ? 'DRAFT' : 'SENT');
  }
}

class _MemoryStore implements PartyCredentialStore {
  @override
  Future<void> clear() async {}
  @override
  Future<String?> readRefresh() async => null;
  @override
  Future<void> writeRefresh(String value) async {}
}

PartyClient _client() =>
    PartyClient(dio: Dio(), store: _MemoryStore(), platform: 'IOS');

/// Sessão fixa do consumidor (visitante ou conta), sem rede.
class _Party extends PartyController {
  _Party(PartyState initial) : super(_client()) {
    state = initial;
  }

  @override
  Future<void> restore() async {}
}

PartyState _as(PartyKind kind) => PartyActive(
  PartyMe(
    id: '019a0000-0000-7000-8000-0000000000a1',
    kind: kind,
    email: kind == PartyKind.account ? 'ana@example.test' : null,
    assurance: PartyAssurance.low,
    mapTheme: MapThemePreference.system,
    homeAreaCode: null,
  ),
);

const _config = ConnectConfig(
  lightStyle: 'mapbox://styles/mapbox/light-v11',
  darkStyle: 'mapbox://styles/mapbox/dark-v11',
  identity: true,
  discovery: true,
  requests: true,
  conversations: true,
  proposals: true,
  termsVersion: '2026-11-28.1',
  privacyVersion: '2026-11-28.1',
);

List<Override> _overrides(FakeTransport transport, PartyKind kind) => [
  connectAvailabilityProvider.overrideWith(
    (_) => ConnectAvailabilityController.fixed(const ConnectEnabled(_config)),
  ),
  partyControllerProvider.overrideWith((_) => _Party(_as(kind))),
  partyProposalRepositoryProvider.overrideWithValue(
    ConnectProposalRepository(transport),
  ),
  companyProposalRepositoryProvider.overrideWithValue(
    ConnectProposalRepository(transport),
  ),
  partyProposalsProvider.overrideWith(
    (ref, requestId) async => [
      ConnectProposal.fromJson(_proposal()),
      ConnectProposal.fromJson(
        _proposal(
          id: '019a0000-0000-7000-8000-0000000000p1',
          version: 1,
          status: 'SUPERSEDED',
          current: false,
          acceptable: false,
        ),
      ),
    ],
  ),
  partyContractsProvider.overrideWith((ref, requestId) async => const []),
];

Future<void> _pump(
  WidgetTester tester,
  Widget home,
  List<Override> overrides, {
  Brightness brightness = Brightness.light,
}) async {
  tester.view.physicalSize = const Size(1170, 2532);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    ProviderScope(
      key: UniqueKey(),
      overrides: overrides,
      child: MaterialApp(
        theme: brightness == Brightness.dark
            ? OrbitTheme.connectDark()
            : OrbitTheme.light(),
        home: home,
      ),
    ),
  );
  await tester.pumpAndSettle();
}

/// Lista preguiçosa: rola até o item existir na árvore.
Future<void> _reveal(WidgetTester tester, Finder finder) => tester
    .scrollUntilVisible(finder, 200, scrollable: find.byType(Scrollable).first);

void main() {
  setUpAll(() => initializeDateFormatting('pt_BR'));

  group('contrato', () {
    test('dinheiro chega e sai como texto, formatado em BRL', () {
      expect(formatBrl('1234.5'), 'R\$ 1.234,50');
      expect(formatBrl('0.00'), 'R\$ 0,00');
      expect(formatBrl('-10.00'), '-R\$ 10,00');
      expect(formatBrl('1000000.99'), 'R\$ 1.000.000,99');
      expect(formatQuantity('2.000'), '2');
      expect(formatQuantity('1.500'), '1,5');
    });

    test('lê a proposta com totais, itens, eventos e estado', () {
      final proposal = ConnectProposal.fromJson(_proposal());
      expect(proposal.status, ProposalStatus.viewed);
      expect(proposal.totals.total, '350.00');
      expect(proposal.items.map((i) => i.kind), ['SERVICE', 'FEE']);
      expect(proposal.live, isTrue);
      expect(proposal.kindLabel, 'Orçamento de serviço');
      expect(proposal.events.single.label, 'Proposta enviada');
      expect(
        ConnectProposal.fromJson(
          _proposal(status: 'WITHDRAWN', acceptable: false),
        ).live,
        isFalse,
      );
      expect(proposalStatusFromWire('EXPIRED'), ProposalStatus.expired);
    });

    test('solicitação contratada chega marcada (estado segue enviado)', () {
      final request = ConnectServiceRequest.fromJson({
        'id': '019a0000-0000-7000-8000-0000000000q1',
        'code': 'CN-2026-000042',
        'status': 'SUBMITTED',
        'statusLabel': 'Contratada',
        'contracted': true,
        'service': {'code': 'AC_CLEANING', 'label': 'Higienização'},
      });
      expect(request.contracted, isTrue);
      expect(request.status, RequestStatus.submitted);
      expect(
        ConnectServiceRequest.fromJson({
          'id': 'x',
          'status': 'SUBMITTED',
          'service': {'code': 'AC_CLEANING', 'label': 'Higienização'},
        }).contracted,
        isFalse,
      );
    });

    test('contratação mostra o contato só quando liberado', () {
      final contract = ConnectContract.fromJson(_contract());
      expect(contract.active, isTrue);
      expect(contract.converted, isFalse);
      expect(contract.contact!.addressLine, contains('Rua da Aurora, 100'));
    });
  });

  group('repositório', () {
    test('aceite envia hash, confirmação, consentimento e chave', () async {
      final transport = FakeTransport();
      final result = await ConnectProposalRepository(transport).accept(
        _proposalId,
        contentHash: 'hash-v2',
        idempotencyKey: 'key-1',
        contact: const ContractContactInput(
          fullName: 'Ana Souza',
          phone: '81999990000',
          street: 'Rua da Aurora',
          number: '100',
          district: 'Boa Vista',
          city: 'Recife',
          state: 'pe',
          postalCode: '50050000',
        ),
      );
      expect(
        transport.calls.single,
        'POST /connect/proposals/$_proposalId/accept',
      );
      expect(transport.keys.single, 'key-1');
      final body = transport.bodies.single;
      expect(body['contentHash'], 'hash-v2');
      expect(body['confirmed'], isTrue);
      expect(body['shareContact'], isTrue);
      expect((body['address']! as Map)['street'], 'Rua da Aurora');
      expect(result.contract.total, '350.00');
    });

    test('pedido de ajuste passa pela conversa com chave própria', () async {
      final transport = FakeTransport();
      await ConnectProposalRepository(transport).requestAdjustment(
        _proposalId,
        body: 'Dá para incluir o terceiro split?',
        idempotencyKey: 'adj-1',
      );
      expect(
        transport.calls.single,
        'POST /connect/proposals/$_proposalId/adjustments',
      );
      expect(transport.keys.single, 'adj-1');
    });
  });

  group('app público', () {
    for (final brightness in Brightness.values) {
      testWidgets('detalhe comercial com versões (${brightness.name})', (
        tester,
      ) async {
        final transport = FakeTransport();
        await _pump(
          tester,
          const PartyProposalScreen(id: _proposalId),
          _overrides(transport, PartyKind.guest),
          brightness: brightness,
        );
        expect(find.text('Higienização de 2 splits'), findsOneWidget);
        expect(find.byKey(const Key('proposal-total')), findsOneWidget);
        expect(find.text('R\$ 350,00'), findsWidgets);
        expect(find.text('Higienização split 12k'), findsOneWidget);
        await _reveal(tester, find.byKey(const Key('proposal-version-1')));
        expect(find.byKey(const Key('proposal-version-1')), findsOneWidget);
        expect(find.byKey(const Key('proposal-accept')), findsOneWidget);
        expect(transport.calls, ['GET /connect/proposals/$_proposalId']);
        expect(tester.takeException(), isNull);
      });
    }

    testWidgets('visitante só vê o convite à conta ao contratar', (
      tester,
    ) async {
      await _pump(
        tester,
        ProposalAcceptScreen(proposal: ConnectProposal.fromJson(_proposal())),
        _overrides(FakeTransport(), PartyKind.guest),
      );
      expect(find.byKey(const Key('accept-account')), findsOneWidget);
      expect(find.byKey(const Key('accept-submit')), findsNothing);
      expect(find.byKey(const Key('accept-name')), findsNothing);
    });

    testWidgets(
      'conta confirma explicitamente e reusa a chave na retentativa',
      (tester) async {
        final transport = FakeTransport()
          ..failNext = const OrbitException(
            kind: OrbitErrorKind.network,
            publicMessage: 'Sem conexão.',
          );
        await _pump(
          tester,
          ProposalAcceptScreen(proposal: ConnectProposal.fromJson(_proposal())),
          _overrides(transport, PartyKind.account),
        );
        for (final (key, value) in const [
          ('accept-name', 'Ana Souza'),
          ('accept-phone', '81999990000'),
          ('accept-street', 'Rua da Aurora'),
          ('accept-number', '100'),
          ('accept-district', 'Boa Vista'),
          ('accept-city', 'Recife'),
          ('accept-state', 'PE'),
          ('accept-postal', '50050-000'),
        ]) {
          await tester.enterText(find.byKey(Key(key)), value);
        }
        final submit = find.byKey(const Key('accept-submit'));
        await _reveal(tester, submit);
        expect(tester.widget<FilledButton>(submit).onPressed, isNull);
        await tester.tap(find.byKey(const Key('accept-confirm')));
        await tester.tap(find.byKey(const Key('accept-share')));
        await tester.pump();
        expect(tester.widget<FilledButton>(submit).onPressed, isNotNull);

        await tester.tap(submit);
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('accept-error')), findsOneWidget);

        await tester.tap(submit);
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('contract-confirmed')), findsOneWidget);
        expect(transport.keys, hasLength(2));
        expect(transport.keys.first, transport.keys.last);
        expect(transport.bodies.last['fullName'], 'Ana Souza');
      },
    );

    testWidgets('recusa com motivo', (tester) async {
      final transport = FakeTransport();
      await _pump(
        tester,
        const PartyProposalScreen(id: _proposalId),
        _overrides(transport, PartyKind.guest),
      );
      await tester.tap(find.byKey(const Key('proposal-decline')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('decline-TIMING')));
      await tester.pump();
      await tester.tap(find.byKey(const Key('sheet-submit')));
      await tester.pumpAndSettle();
      expect(
        transport.calls,
        contains('POST /connect/proposals/$_proposalId/decline'),
      );
      expect(transport.bodies.single['reason'], 'TIMING');
    });
  });

  group('área profissional', () {
    testWidgets('composição usa a pré-visualização do servidor e envia', (
      tester,
    ) async {
      final transport = FakeTransport();
      final draft = ConnectProposal.fromJson({
        ..._proposal(status: 'DRAFT', acceptable: false),
        'items': <Object>[],
        'totals': {
          'subtotal': '0.00',
          'feesTotal': '0.00',
          'discount': '0.00',
          'total': '0.00',
        },
      });
      await _pump(
        tester,
        CompanyProposalComposerScreen(proposal: draft),
        _overrides(transport, PartyKind.guest),
      );
      await tester.enterText(
        find.byKey(const Key('composer-item-0-description')),
        'Higienização split 12k',
      );
      await tester.enterText(
        find.byKey(const Key('composer-item-0-price')),
        '180.00',
      );
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pumpAndSettle();
      await _reveal(tester, find.byKey(const Key('composer-total')));
      expect(
        tester.widget<Text>(find.byKey(const Key('composer-total'))).data,
        'R\$ 180,00',
      );
      final send = find.byKey(const Key('composer-send'));
      await _reveal(tester, send);
      await tester.tap(send);
      await tester.pumpAndSettle();
      expect(transport.calls.where((c) => !c.endsWith('/preview')), [
        'PATCH /connect/company/proposals/$_proposalId',
        'POST /connect/company/proposals/$_proposalId/send',
      ]);
      final saved =
          transport.bodies[transport.calls.indexOf(
            'PATCH /connect/company/proposals/$_proposalId',
          )];
      expect(saved['expectedRowVersion'], 3);
      expect(
        ((saved['content']! as Map)['items'] as List).single,
        containsPair('unitPrice', '180.00'),
      );
    });
  });
}
