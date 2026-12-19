/// CN-03 — solicitações de serviço no app público do Connect.
///
/// Cobre o que o consumidor faz sem conta: o assistente do perfil até o
/// protocolo (com retomada idempotente depois de cair a rede), os estados
/// reais da aba Pedidos e a ação do perfil. A API é falsa aqui; o contrato
/// real é coberto pelo e2e do backend.
library;

import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:orbit_operator/app/providers.dart';
import 'package:orbit_operator/core/contracts/connect_directory_contracts.dart';
import 'package:orbit_operator/core/contracts/connect_request_contracts.dart';
import 'package:orbit_operator/core/contracts/party_contracts.dart';
import 'package:orbit_operator/core/errors/orbit_exception.dart';
import 'package:orbit_operator/core/location/location_service.dart';
import 'package:orbit_operator/core/network/party_client.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/connect/application/connect_availability.dart';
import 'package:orbit_operator/features/connect/application/connect_directory.dart';
import 'package:orbit_operator/features/connect/application/party_controller.dart';
import 'package:orbit_operator/features/connect/data/connect_request_repository.dart';
import 'package:orbit_operator/features/connect/presentation/connect_map.dart';
import 'package:orbit_operator/features/connect/presentation/connect_profile_view.dart';
import 'package:orbit_operator/features/connect/presentation/requests/connect_request_wizard.dart';
import 'package:orbit_operator/features/connect/presentation/requests/connect_requests_screen.dart';

ConnectConfig _config({bool requests = true}) => ConnectConfig(
  lightStyle: 'mapbox://styles/mapbox/light-v11',
  darkStyle: 'mapbox://styles/mapbox/dark-v11',
  identity: true,
  discovery: true,
  requests: requests,
  termsVersion: '2026-11-28.1',
  privacyVersion: '2026-11-28.1',
);

final _profile = ConnectPublicProfile.fromJson({
  'slug': 'clima-recife',
  'displayName': 'Clima Recife',
  'serviceMode': 'ON_SITE',
  'acceptingRequests': true,
  'services': [
    {
      'serviceCode': 'AC_CLEANING',
      'label': 'Higienização de ar-condicionado',
      'category': {'code': 'CLEANING', 'label': 'Higienização'},
      'equipmentTypes': [
        {'code': 'SPLIT_HI_WALL', 'label': 'Split hi-wall'},
      ],
      'commercialMode': {'code': 'ON_QUOTE', 'label': 'Sob orçamento'},
    },
  ],
  'hours': {'weekly': <Object>[], 'emergency24h': false},
});

final _forms = ConnectRequestForms.fromJson({
  'version': 1,
  'privacyNotice': 'Não inclua nome, telefone, endereço ou documentos.',
  'maxAttachments': 4,
  'byCategory': {
    'CLEANING': [
      {
        'key': 'propertyType',
        'label': 'Tipo de imóvel',
        'kind': 'SINGLE',
        'required': true,
        'options': [
          {'code': 'RESIDENTIAL', 'label': 'Residência'},
          {'code': 'COMMERCIAL', 'label': 'Comércio ou escritório'},
        ],
      },
      {
        'key': 'urgency',
        'label': 'Quando precisa',
        'kind': 'SINGLE',
        'required': true,
        'options': [
          {'code': 'FLEXIBLE', 'label': 'Sem pressa'},
        ],
      },
    ],
  },
});

Map<String, Object?> _requestJson({
  String status = 'SUBMITTED',
  String delivery = 'DELIVERED',
  int version = 2,
  List<String> actions = const ['CANCEL'],
  List<Map<String, Object?>> recipients = const [
    {
      'status': 'DELIVERED',
      'statusLabel': 'Entregue à empresa',
      'company': {'slug': 'clima-recife', 'name': 'Clima Recife'},
      'respondBy': '2026-12-21T12:00:00.000Z',
    },
  ],
}) => {
  'id': '01a288fc-8a2d-7d32-989a-c2b206ef049b',
  'code': 'CN-2026-000001',
  'mode': 'DIRECT',
  'status': status,
  'statusLabel': status == 'DRAFT' ? 'Rascunho' : 'Enviada',
  'delivery': delivery,
  'version': version,
  'target': {'slug': 'clima-recife', 'name': 'Clima Recife'},
  'service': {
    'code': 'AC_CLEANING',
    'label': 'Higienização de ar-condicionado',
  },
  'description': 'Split da sala parou de gelar e faz barulho.',
  'details': <String, Object?>{},
  'detailLines': [
    {'key': 'propertyType', 'label': 'Tipo de imóvel', 'value': 'Residência'},
  ],
  'localityLabel': 'Boa Viagem, Recife',
  'attachments': <Object>[],
  'recipients': recipients,
  'history': [
    {
      'action': 'CREATED',
      'label': 'Solicitação criada',
      'at': '2026-12-18T12:00:00.000Z',
    },
  ],
  'allowedActions': actions,
  'createdAt': '2026-12-18T12:00:00.000Z',
};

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

/// Repositório falso: grava o que o app pediu e pode falhar uma vez.
class _Repo extends ConnectRequestRepository {
  _Repo() : super(_client());

  final createKeys = <String>[];
  final submitKeys = <String>[];
  ConnectRequestDraft? lastDraft;
  bool failNextSubmitOffline = false;

  @override
  Future<ConnectServiceRequest> create(
    ConnectRequestDraft draft,
    String idempotencyKey,
  ) async {
    createKeys.add(idempotencyKey);
    lastDraft = draft;
    return ConnectServiceRequest.fromJson(
      _requestJson(
        status: 'DRAFT',
        delivery: 'NOT_SENT',
        version: 1,
        actions: const ['EDIT', 'SUBMIT', 'CANCEL'],
        recipients: const [],
      ),
    );
  }

  @override
  Future<ConnectServiceRequest> submit(
    ConnectServiceRequest request,
    String idempotencyKey,
  ) async {
    submitKeys.add(idempotencyKey);
    if (failNextSubmitOffline) {
      failNextSubmitOffline = false;
      throw const OrbitException(
        kind: OrbitErrorKind.network,
        publicMessage: 'offline',
      );
    }
    return ConnectServiceRequest.fromJson(_requestJson());
  }
}

class _Gps implements LocationService {
  @override
  Future<LocationResult> currentPosition() async => const LocationAvailable(
    GeoPoint(latitude: -8.0475, longitude: -34.877, accuracy: 18),
  );
}

List<Override> _overrides({
  bool requests = true,
  ConnectRequestRepository? repo,
  Future<ConnectRequestPage> Function()? page,
}) => [
  connectAvailabilityProvider.overrideWith(
    (_) => ConnectAvailabilityController.fixed(
      ConnectEnabled(_config(requests: requests)),
    ),
  ),
  partyControllerProvider.overrideWith((_) => PartyController(_client())),
  connectRequestFormsProvider.overrideWith((_) async => _forms),
  connectMapConfiguredProvider.overrideWithValue(false),
  locationServiceProvider.overrideWithValue(_Gps()),
  if (repo != null) connectRequestRepositoryProvider.overrideWithValue(repo),
  if (page != null) connectRequestsProvider.overrideWith((_) => page()),
];

Future<void> _pump(
  WidgetTester tester,
  Widget home,
  List<Override> overrides,
) async {
  tester.view.physicalSize = const Size(1170, 2532);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    ProviderScope(
      // Chave nova a cada pump: um segundo cenário no mesmo teste não
      // reaproveita o container (e os estados) do anterior.
      key: UniqueKey(),
      overrides: overrides,
      child: MaterialApp(theme: OrbitTheme.light(), home: home),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  group('contratos e fotos', () {
    test('lê a solicitação sem inventar entrega', () {
      final regional = ConnectServiceRequest.fromJson(
        _requestJson(delivery: 'AWAITING_DISTRIBUTION', recipients: const []),
      );
      expect(regional.delivery, RequestDelivery.awaitingDistribution);
      expect(regional.recipients, isEmpty);
      final draft = ConnectServiceRequest.fromJson(
        _requestJson(
          status: 'DRAFT',
          delivery: 'NOT_SENT',
          actions: const ['EDIT', 'SUBMIT', 'CANCEL'],
        ),
      );
      expect(draft.status, RequestStatus.draft);
      expect(draft.canSubmit && draft.canCancel, isTrue);
    });

    test('rascunho: precisão só para GPS, sem bairro vazio', () {
      final draft =
          ConnectRequestDraft(
              targetSlug: 'clima-recife',
              serviceCode: 'AC_CLEANING',
            )
            ..site = const RequestSite(
              latitude: -8.04,
              longitude: -34.87,
              source: 'MAP_PIN',
              accuracyM: 30,
            );
      final json = draft.toCreateJson();
      expect(json['mode'], 'DIRECT');
      expect((json['site']! as Map).containsKey('accuracyM'), isFalse);
      expect(json.containsKey('localityLabel'), isFalse);
      expect(json.containsKey('equipmentType'), isFalse);
    });

    test('foto: tipo pelos bytes e redução para caber no limite', () {
      final small = Uint8List.fromList(
        img.encodePng(img.Image(width: 8, height: 8)),
      );
      expect(sniffImageMime(small), 'image/png');
      expect(prepareRequestPhoto(small).mimeType, 'image/png');
      // Ruído pseudoaleatório: PNG não comprime, a foto fica "pesada".
      final noise = img.Image(width: 2400, height: 1800);
      var seed = 42;
      int next() => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16;
      for (final pixel in noise) {
        pixel
          ..r = next() % 256
          ..g = next() % 256
          ..b = next() % 256;
      }
      final big = Uint8List.fromList(img.encodePng(noise));
      expect(big.length, greaterThan(700 * 1024));
      final prepared = prepareRequestPhoto(big);
      expect(prepared.mimeType, 'image/jpeg');
      expect(prepared.bytes.length, lessThanOrEqualTo(700 * 1024));
      expect(sniffImageMime(Uint8List.fromList(List.filled(16, 0))), isNull);
    });
  });

  testWidgets(
    'assistente: do serviço ao protocolo, retomando sem duplicar após cair a rede',
    (tester) async {
      final repo = _Repo()..failNextSubmitOffline = true;
      await _pump(
        tester,
        Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: FilledButton(
                onPressed: () => openConnectRequestWizard(context, _profile),
                child: const Text('abrir'),
              ),
            ),
          ),
        ),
        _overrides(repo: repo),
      );
      await tester.tap(find.text('abrir'));
      await tester.pumpAndSettle();

      expect(find.text('Qual serviço?'), findsOneWidget);
      await tester.tap(find.text('Split hi-wall'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Continuar'));
      await tester.pumpAndSettle();

      // Formulário da categoria: obrigatórios travam o avanço.
      expect(find.text('Sobre o serviço'), findsOneWidget);
      final next = find.widgetWithText(FilledButton, 'Continuar');
      expect(tester.widget<FilledButton>(next).onPressed, isNull);
      await tester.tap(find.text('Residência'));
      await tester.tap(find.text('Sem pressa'));
      await tester.pumpAndSettle();
      await tester.tap(next);
      await tester.pumpAndSettle();

      expect(find.textContaining('Não inclua nome'), findsOneWidget);
      await tester.enterText(
        find.byType(TextField),
        'Split da sala parou de gelar e faz barulho ao ligar.',
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Continuar'));
      await tester.pumpAndSettle();

      expect(find.text('Fotos (opcional)'), findsOneWidget);
      await tester.tap(find.text('Continuar'));
      await tester.pumpAndSettle();

      expect(find.text('Onde será o atendimento'), findsOneWidget);
      expect(find.textContaining('Mapa indisponível'), findsOneWidget);
      await tester.tap(find.text('Usar minha localização'));
      await tester.pumpAndSettle();
      expect(find.text('Local pelo GPS (±18 m).'), findsOneWidget);
      await tester.enterText(find.byType(TextField), 'Boa Viagem, Recife');
      await tester.pumpAndSettle();
      await tester.tap(find.text('Continuar'));
      await tester.pumpAndSettle();

      expect(find.text('Revise antes de enviar'), findsOneWidget);
      expect(find.text('Residência'), findsOneWidget);
      await tester.tap(find.text('Enviar solicitação'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Sem conexão'), findsOneWidget);

      // Nova tentativa: não cria de novo; envia com a MESMA chave.
      await tester.tap(find.text('Enviar solicitação'));
      await tester.pumpAndSettle();
      expect(find.text('Entregue a Clima Recife'), findsOneWidget);
      expect(find.text('Protocolo CN-2026-000001'), findsOneWidget);
      expect(repo.createKeys, hasLength(1));
      expect(repo.submitKeys, hasLength(2));
      expect(repo.submitKeys.toSet(), hasLength(1));
      expect(repo.lastDraft!.site!.source, 'DEVICE_GPS');
      expect(repo.lastDraft!.details, {
        'propertyType': 'RESIDENTIAL',
        'urgency': 'FLEXIBLE',
      });
    },
  );

  group('aba Pedidos', () {
    testWidgets(
      'flag do servidor desligada: diz que ainda não está disponível',
      (tester) async {
        await _pump(
          tester,
          const RequestsScreen(),
          _overrides(requests: false),
        );
        expect(
          find.text('Pedidos ainda não estão disponíveis'),
          findsOneWidget,
        );
      },
    );

    testWidgets('lista real e vazio com caminho para o mapa', (tester) async {
      await _pump(
        tester,
        const RequestsScreen(),
        _overrides(
          page: () async => ConnectRequestPage(
            items: [ConnectServiceRequest.fromJson(_requestJson())],
            nextCursor: null,
          ),
        ),
      );
      expect(find.text('Higienização de ar-condicionado'), findsOneWidget);
      expect(find.text('Clima Recife · CN-2026-000001'), findsOneWidget);
      expect(find.text('Entregue à empresa'), findsOneWidget);

      await _pump(
        tester,
        const RequestsScreen(),
        _overrides(
          page: () async =>
              const ConnectRequestPage(items: [], nextCursor: null),
        ),
      );
      expect(find.text('Nenhum pedido ainda'), findsOneWidget);
    });

    testWidgets('sem conexão: estado próprio com nova tentativa', (
      tester,
    ) async {
      await _pump(
        tester,
        const RequestsScreen(),
        _overrides(
          page: () async => throw const OrbitException(
            kind: OrbitErrorKind.network,
            publicMessage: 'offline',
          ),
        ),
      );
      expect(find.text('Sem conexão'), findsOneWidget);
      expect(find.text('Tentar novamente'), findsOneWidget);
    });
  });

  group('perfil público', () {
    Future<void> pumpProfile(
      WidgetTester tester, {
      required bool accepting,
      bool requests = true,
    }) async {
      final profile = ConnectPublicProfile.fromJson({
        'slug': 'clima-recife',
        'displayName': 'Clima Recife',
        'serviceMode': 'ON_SITE',
        'acceptingRequests': accepting,
        'services': [
          {
            'serviceCode': 'AC_CLEANING',
            'label': 'Higienização',
            'commercialMode': {'code': 'ON_QUOTE', 'label': 'Sob orçamento'},
          },
        ],
        'hours': {'weekly': <Object>[], 'emergency24h': false},
      });
      await _pump(tester, const ConnectProfileScreen(slug: 'clima-recife'), [
        ..._overrides(requests: requests),
        connectPublicProfileProvider.overrideWith((ref, slug) async => profile),
      ]);
    }

    testWidgets('mostra "Solicitar serviço" só com flag e aceite', (
      tester,
    ) async {
      await pumpProfile(tester, accepting: true);
      expect(find.text('Solicitar serviço'), findsOneWidget);
      await pumpProfile(tester, accepting: false);
      expect(find.text('Solicitar serviço'), findsNothing);
      expect(
        find.textContaining('não está recebendo novas solicitações'),
        findsOneWidget,
      );
      await pumpProfile(tester, accepting: true, requests: false);
      expect(find.text('Solicitar serviço'), findsNothing);
      // Sem ações simuladas de conversa ou orçamento.
      expect(find.textContaining('Conversar'), findsNothing);
      expect(find.textContaining('Pedir orçamento'), findsNothing);
    });
  });
}
