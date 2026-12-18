/// CN-04 — conversas do Connect no app (consumidor e empresa).
///
/// A API é falsa aqui (o contrato real, o isolamento e o RLS estão no e2e do
/// backend). Cobre o que é do app: polling incremental com backoff,
/// retentativa com a mesma chave, leitura, estados de erro, link do push e
/// a tela nos temas claro e escuro.
library;

import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/core/contracts/connect_conversation_contracts.dart';
import 'package:orbit_operator/core/errors/orbit_exception.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/connect/application/conversation_controller.dart';
import 'package:orbit_operator/features/connect/application/party_push.dart';
import 'package:orbit_operator/features/connect/data/connect_conversation_repository.dart';
import 'package:orbit_operator/features/connect/presentation/conversation/connect_conversation_screen.dart';

const _conversationId = '019a0000-0000-7000-8000-0000000000c1';

Map<String, Object?> _conversation({
  String status = 'OPEN',
  int partyRead = 0,
  int companyRead = 0,
  int hidden = 0,
}) => {
  'id': _conversationId,
  'contractVersion': 1,
  'status': status,
  'statusReason': status == 'OPEN' ? null : 'RECIPIENT_DECLINED',
  'statusLabel': status == 'OPEN' ? 'Aberta' : 'Somente leitura',
  'canSend': status == 'OPEN',
  'recipientId': '019a0000-0000-7000-8000-0000000000r1',
  'request': {
    'id': '019a0000-0000-7000-8000-0000000000q1',
    'code': 'CN-2026-000042',
    'serviceCode': 'AC_CLEANING',
    'serviceLabel': 'Higienização de ar-condicionado',
    'status': 'SUBMITTED',
  },
  'counterpartLabel': 'Clima Recife',
  'companySlug': 'clima-recife',
  'lastSeq': 2,
  'unreadCount': 1,
  'partyLastReadSeq': partyRead,
  'companyLastReadSeq': companyRead,
  'hiddenMessageCount': hidden,
  'privacyNotice': 'Evite compartilhar endereço completo, telefone ou e-mail.',
  'limits': {'maxBodyLength': 2000, 'maxAttachmentBytes': 700000},
  'version': 1,
};

Map<String, Object?> _message(
  int seq, {
  bool mine = false,
  String? body,
  String? key,
  bool system = false,
}) => {
  'id': '019a0000-0000-7000-8000-${seq.toString().padLeft(12, '0')}',
  'contractVersion': 1,
  'seq': seq,
  'kind': system ? 'SYSTEM' : 'TEXT',
  'senderSide': system ? 'SYSTEM' : (mine ? 'PARTY' : 'COMPANY'),
  'mine': mine,
  'senderLabel': system ? 'Orbit Connect' : (mine ? 'Você' : 'Clima Recife'),
  'body': body,
  'systemCode': system ? 'CONVERSATION_STARTED' : null,
  'systemText': system ? 'Solicitação entregue.' : null,
  'redacted': false,
  'attachments': <Object>[],
  'clientKey': key,
  'createdAt': '2026-12-18T12:0$seq:00.000Z',
};

/// Servidor falso: guarda mensagens por seq e deduplica pela chave.
class FakeTransport implements ConversationTransport {
  FakeTransport({this.asCompany = false, this.status = 'OPEN'});

  @override
  final bool asCompany;
  String status;
  final List<Map<String, Object?>> stored = [
    _message(1, system: true),
    _message(2, body: 'Olá! Posso ir amanhã às 9h.'),
  ];
  final Map<String, int> keys = {};
  final List<String> calls = [];
  final List<Map<String, Object?>> queries = [];
  int readPointer = 0;
  int failNextGets = 0;
  int failNextPosts = 0;
  bool loseResponseAfterSaving = false;

  Map<String, Object?> _page(List<Map<String, Object?>> items) => {
    'items': items,
    'hasOlder': false,
    'latestSeq': stored.length,
    'conversation': _conversation(status: status, partyRead: readPointer),
    'pollAfterMs': status == 'OPEN' ? 5000 : 60000,
  };

  @override
  Future<Map<String, dynamic>> get(
    String path, [
    Map<String, Object?>? query,
  ]) async {
    calls.add('GET $path ${query ?? {}}');
    if (query != null) queries.add(query);
    if (failNextGets > 0) {
      failNextGets--;
      throw const OrbitException(
        kind: OrbitErrorKind.network,
        publicMessage: 'Sem conexão.',
      );
    }
    if (path.endsWith('/messages')) {
      final after = query?['after'] as int?;
      return _page([
        for (final m in stored)
          if (after == null || (m['seq']! as int) > after) m,
      ]);
    }
    return _conversation(status: status);
  }

  @override
  Future<Map<String, dynamic>> post(
    String path,
    Map<String, Object?> body, {
    String? idempotencyKey,
  }) async {
    calls.add('POST $path ${idempotencyKey ?? ''}');
    if (path.endsWith('/read')) {
      readPointer = body['seq']! as int;
      return _conversation(status: status, partyRead: readPointer);
    }
    if (failNextPosts > 0) {
      failNextPosts--;
      throw const OrbitException(
        kind: OrbitErrorKind.network,
        publicMessage: 'Sem conexão.',
      );
    }
    if (status != 'OPEN') {
      throw const OrbitException(
        kind: OrbitErrorKind.http,
        status: 409,
        code: 'CONNECT_CONVERSATION_READ_ONLY',
        publicMessage: 'Esta conversa está somente para leitura.',
      );
    }
    final existing = keys[idempotencyKey];
    if (existing != null) {
      return {
        'message': stored.firstWhere((m) => m['seq'] == existing),
        'replayed': true,
      };
    }
    final seq = stored.length + 1;
    final message = _message(
      seq,
      mine: true,
      body: body['body'] as String?,
      key: idempotencyKey,
    );
    stored.add(message);
    keys[idempotencyKey!] = seq;
    if (loseResponseAfterSaving) {
      loseResponseAfterSaving = false;
      throw const OrbitException(
        kind: OrbitErrorKind.network,
        publicMessage: 'Sem conexão.',
      );
    }
    return {'message': message, 'replayed': false};
  }

  @override
  Future<Uint8List> bytes(String path) async => Uint8List(0);
}

ConversationController _controller(FakeTransport transport) =>
    ConversationController(
      repository: ConnectConversationRepository(transport),
      initial: ConversationDetail.fromJson(_conversation()),
      maxBackoff: const Duration(seconds: 16),
    );

void main() {
  group('contratos', () {
    test('lê conversa, mensagens e limites do contrato v1', () {
      final page = MessagePage.fromJson({
        'items': [
          _message(1, system: true),
          _message(2, mine: true, body: 'Oi', key: 'k1'),
        ],
        'hasOlder': true,
        'latestSeq': 2,
        'conversation': _conversation(partyRead: 2, companyRead: 1),
        'pollAfterMs': 5000,
      });
      expect(page.items.first.isSystem, isTrue);
      expect(page.items.last.mine, isTrue);
      expect(page.items.last.clientKey, 'k1');
      expect(page.hasOlder, isTrue);
      expect(page.pollAfter, const Duration(seconds: 5));
      expect(page.conversation.status, ConversationStatus.open);
      expect(page.conversation.readByOther(asCompany: false), 1);
      expect(page.conversation.readByOther(asCompany: true), 2);
      expect(page.conversation.request.code, 'CN-2026-000042');
    });

    test('conversa encerrada não pede novas consultas', () {
      final page = MessagePage.fromJson({
        'items': <Object>[],
        'conversation': _conversation(status: 'CLOSED'),
        'pollAfterMs': 0,
      });
      expect(page.conversation.status, ConversationStatus.closed);
      expect(page.pollAfter, Duration.zero);
    });
  });

  group('controlador', () {
    testWidgets('polling incremental, backoff e reconexão', (tester) async {
      final transport = FakeTransport();
      final controller = _controller(transport)..start();
      await tester.pump();
      expect(controller.messages.map((m) => m.seq), [1, 2]);
      expect(transport.calls.first, contains('/messages'));
      expect(transport.calls.first, isNot(contains('after')));
      // Marcou como lido até a última mensagem.
      expect(transport.readPointer, 2);

      // Nova mensagem da empresa: a próxima consulta pede só o que falta.
      transport.stored.add(_message(3, body: 'Confirma o bairro?'));
      await tester.pump(const Duration(seconds: 5));
      expect(transport.calls.last, contains('read'));
      expect(transport.calls.where((c) => c.contains('after: 2')), isNotEmpty);
      expect(controller.messages.map((m) => m.seq), [1, 2, 3]);

      // Rede caiu: "reconectando", espera 4 s, depois 8 s; volta sozinho.
      transport.failNextGets = 2;
      await tester.pump(const Duration(seconds: 5));
      expect(controller.offline, isTrue);
      await tester.pump(const Duration(seconds: 4));
      expect(controller.offline, isTrue);
      await tester.pump(const Duration(seconds: 8));
      expect(controller.offline, isFalse);

      controller.dispose();
    });

    testWidgets('retentativa usa a mesma chave e não duplica', (tester) async {
      final transport = FakeTransport()..loseResponseAfterSaving = true;
      final controller = _controller(transport)..start();
      await tester.pump();

      await controller.send(body: 'Pode ser às 10h?');
      expect(controller.pending.single.state, PendingState.failed);
      final key = controller.pending.single.key;
      // O servidor já tinha gravado; a resposta é que se perdeu.
      expect(transport.stored.length, 3);

      await controller.retry(controller.pending.single);
      expect(controller.pending, isEmpty);
      expect(transport.stored.length, 3);
      expect(
        transport.calls.where((c) => c.startsWith('POST') && c.endsWith(key)),
        hasLength(2),
      );
      expect(controller.messages.last.body, 'Pode ser às 10h?');
      controller.dispose();
    });

    testWidgets('mensagens diferentes nunca compartilham chave', (
      tester,
    ) async {
      final transport = FakeTransport();
      final controller = _controller(transport)..start();
      await tester.pump();
      await controller.send(body: 'Primeira');
      await controller.send(body: 'Segunda');
      expect(transport.keys.length, 2);
      expect(transport.stored.length, 4);
      controller.dispose();
    });

    testWidgets('conversa somente leitura recusa envio com mensagem tipada', (
      tester,
    ) async {
      final transport = FakeTransport(status: 'READ_ONLY');
      final controller = _controller(transport)..start();
      await tester.pump();
      await controller.send(body: 'Ainda dá?');
      expect(controller.pending.single.state, PendingState.failed);
      expect(controller.pending.single.error, contains('somente para leitura'));
      expect(controller.detail.status, ConversationStatus.readOnly);
      controller.dispose();
    });

    test('limite de envio mostra a espera sugerida pelo servidor', () {
      const error = OrbitException(
        kind: OrbitErrorKind.http,
        status: 429,
        code: 'CONNECT_MESSAGE_RATE_LIMITED',
        publicMessage: 'Muitas mensagens em pouco tempo.',
        details: {'retryAfterSeconds': 600},
      );
      expect(conversationErrorText(error), contains('cerca de 10 min'));
    });

    test('lembrete de contato privado no texto', () {
      expect(contactHint.hasMatch('me liga 81 99999-1234'), isTrue);
      expect(contactHint.hasMatch('fulano@mail.com'), isTrue);
      expect(contactHint.hasMatch('Pode vir às 9h?'), isFalse);
    });
  });

  test('consultas nunca levam filtros vazios (a API recusa com 400)', () async {
    final transport = FakeTransport();
    final repository = ConnectConversationRepository(transport);
    await repository.list();
    await repository.list(requestId: 'req-1');
    await repository.messages(_conversationId);
    await repository.messages(_conversationId, after: 2);
    await repository.messages(_conversationId, before: 10);
    expect(transport.queries, hasLength(5));
    for (final query in transport.queries) {
      expect(query.values, isNot(contains(null)), reason: '$query');
    }
    expect(transport.queries[1]['requestId'], 'req-1');
    expect(transport.queries[3], containsPair('after', 2));
    expect(transport.queries[4], containsPair('before', 10));
  });

  group('aviso do consumidor (push)', () {
    String event(Map<String, Object?> data) => jsonEncode(data);

    test('abre só a conversa do próprio público', () {
      final tap = PartyPushTap.parse(
        event({
          'audience': 'CONNECT_PARTY',
          'recipientUserId': 'party-1',
          'deepLink': '/connect/conversations/$_conversationId',
        }),
      );
      expect(tap?.conversationId, _conversationId);
      expect(tap?.partyId, 'party-1');
      expect(
        connectConversationRoute(tap!.conversationId),
        '/pedidos/conversas/$_conversationId',
      );
    });

    test('recusa outros públicos e links forjados', () {
      expect(
        PartyPushTap.parse(
          event({
            'recipientUserId': 'user-1',
            'deepLink': '/connect/conversations/$_conversationId',
          }),
        ),
        isNull,
      );
      expect(
        PartyPushTap.parse(
          event({
            'audience': 'CONNECT_PARTY',
            'recipientUserId': 'party-1',
            'deepLink': '/connect/conversations/../../admin',
          }),
        ),
        isNull,
      );
      expect(PartyPushTap.parse('não é json'), isNull);
    });
  });

  group('tela', () {
    Future<FakeTransport> pumpScreen(
      WidgetTester tester, {
      String status = 'OPEN',
      bool canSend = true,
      bool asCompany = false,
      Brightness brightness = Brightness.light,
    }) async {
      final transport = FakeTransport(asCompany: asCompany, status: status);
      final repository = ConnectConversationRepository(transport);
      await tester.pumpWidget(
        ProviderScope(
          child: MaterialApp(
            theme: brightness == Brightness.dark
                ? OrbitTheme.connectDark()
                : OrbitTheme.light(),
            home: ConnectConversationScreen(
              repository: repository,
              canSend: canSend,
              load: () => repository.detail(_conversationId),
            ),
          ),
        ),
      );
      await tester.pump();
      await tester.pump();
      return transport;
    }

    testWidgets('mostra histórico, aviso de privacidade e envia', (
      tester,
    ) async {
      final transport = await pumpScreen(tester);
      expect(find.text('Clima Recife'), findsWidgets);
      expect(find.textContaining('Evite compartilhar'), findsOneWidget);
      expect(find.text('Olá! Posso ir amanhã às 9h.'), findsOneWidget);
      expect(find.textContaining('Solicitação entregue'), findsOneWidget);

      await tester.enterText(
        find.byKey(const Key('conversation-input')),
        'Pode sim, obrigado.',
      );
      await tester.pump();
      await tester.tap(find.byKey(const Key('conversation-send')));
      await tester.pump();
      await tester.pump();
      expect(find.text('Pode sim, obrigado.'), findsOneWidget);
      expect(transport.stored.length, 3);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('lembra de não compartilhar contato antes da hora', (
      tester,
    ) async {
      await pumpScreen(tester);
      await tester.enterText(
        find.byKey(const Key('conversation-input')),
        'meu número é 81 99999-1234',
      );
      await tester.pump();
      expect(find.textContaining('Parece um telefone'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('somente leitura: sem campo de envio, com o motivo', (
      tester,
    ) async {
      await pumpScreen(tester, status: 'READ_ONLY');
      expect(find.byKey(const Key('conversation-input')), findsNothing);
      expect(find.textContaining('somente leitura'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('empresa sem permissão de responder só lê', (tester) async {
      await pumpScreen(tester, canSend: false, asCompany: true);
      expect(find.byKey(const Key('conversation-input')), findsNothing);
      expect(find.textContaining('não responder'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('tema escuro renderiza sem erros', (tester) async {
      await pumpScreen(tester, brightness: Brightness.dark);
      expect(find.text('Olá! Posso ir amanhã às 9h.'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('falha ao abrir mostra erro e permite tentar de novo', (
      tester,
    ) async {
      var attempts = 0;
      final transport = FakeTransport();
      final repository = ConnectConversationRepository(transport);
      await tester.pumpWidget(
        ProviderScope(
          child: MaterialApp(
            theme: OrbitTheme.light(),
            home: ConnectConversationScreen(
              repository: repository,
              load: () async {
                attempts++;
                if (attempts == 1) {
                  throw const OrbitException(
                    kind: OrbitErrorKind.http,
                    status: 404,
                    code: 'CONNECT_CONVERSATION_NOT_FOUND',
                    publicMessage: 'Conversa não encontrada.',
                  );
                }
                return repository.detail(_conversationId);
              },
            ),
          ),
        ),
      );
      await tester.pump();
      expect(find.text('Conversa não encontrada.'), findsOneWidget);
      await tester.tap(find.text('Tentar novamente'));
      await tester.pump();
      await tester.pump();
      expect(find.text('Olá! Posso ir amanhã às 9h.'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });
  });
}
