import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:orbit_operator/app/providers.dart';
import 'package:orbit_operator/core/config/environment.dart';
import 'package:orbit_operator/core/errors/orbit_exception.dart';
import 'package:orbit_operator/core/network/orbit_api_client.dart';
import 'package:orbit_operator/core/observability/orbit_logger.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/owner/data/owner_repository.dart';
import 'package:orbit_operator/features/owner/presentation/owner_controls.dart';
import 'package:orbit_operator/features/owner/presentation/owner_login.dart';
import 'package:orbit_operator/features/owner/presentation/owner_notification_record_screen.dart';
import 'package:orbit_operator/features/owner/presentation/owner_screen.dart';

import '../support/fakes.dart';
import '../support/scripted_adapter.dart';

void main() {
  test('o repositório dura até o fim do escopo da sessão', () async {
    final adapter = ScriptedAdapter(
      (_) async => jsonResponse({
        'success': true,
        'data': {'id': 'pmoc-1'},
      }),
    );
    final sessionClient = OrbitApiClient.create(
      environment: OrbitEnvironment.fromDefines(),
      storage: InMemoryTokenStorage(),
      logger: const OrbitLogger(isProduction: true),
      dio: Dio()..httpClientAdapter = adapter,
      retryDio: Dio()..httpClientAdapter = adapter,
    ).scoped();
    final container = ProviderContainer(
      overrides: [
        apiClientProvider.overrideWithValue(sessionClient),
        sessionProvider.overrideWithValue(
          sessionFrom(isOrganizationOwner: true),
        ),
      ],
    );
    addTearDown(container.dispose);
    final repository = container.read(ownerRepositoryProvider);
    await container.pump();

    expect(await repository.read('/pmoc/plans/pmoc-1'), {'id': 'pmoc-1'});

    sessionClient.closeScope();
    await expectLater(
      repository.read('/pmoc/plans/pmoc-1'),
      throwsA(
        isA<OrbitException>().having(
          (error) => error.code,
          'code',
          'SESSION_CHANGED',
        ),
      ),
    );
  });

  test('formata domínio canônico e sugere o login dos técnicos', () {
    expect(ownerOrganizationDomain('  Clímã -- Nórte  '), 'clima-norte.com');
    expect(ownerSuggestedLogin('João', 'da Silva'), 'joao.silva');
    expect(ownerLoginLocalPart(' Maria Souza@externo.com '), 'maria.souza');
  });

  testWidgets('cadastro técnico envia login sugerido, papel e unidade', (
    tester,
  ) async {
    final requests = <OwnerRow>[];
    final adapter = ScriptedAdapter((request) async {
      final path = request.uri.path;
      final Object payload;
      if (path.endsWith('/team/members') && request.method == 'POST') {
        requests.add(Map<String, dynamic>.from(request.data as Map));
        payload = {'temporaryPassword': 'senha-temporaria'};
      } else if (path.endsWith('/current/roles')) {
        payload = [
          {'id': 'field-role', 'key': 'FIELD_TECHNICIAN'},
        ];
      } else if (path.endsWith('/organizations/current')) {
        payload = {
          'slug': 'clima-norte',
          'businessUnits': [
            {'id': 'bu1', 'status': 'ACTIVE', 'legalName': 'Matriz'},
          ],
        };
      } else {
        payload = {'data': []};
      }
      return jsonResponse({'success': true, 'data': payload});
    });
    final client = OrbitApiClient.create(
      environment: OrbitEnvironment.fromDefines(),
      storage: InMemoryTokenStorage(),
      logger: const OrbitLogger(isProduction: true),
      dio: Dio()..httpClientAdapter = adapter,
      retryDio: Dio()..httpClientAdapter = adapter,
    );
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          apiClientProvider.overrideWithValue(client),
          sessionProvider.overrideWithValue(
            sessionFrom(isOrganizationOwner: true),
          ),
          ownerRepositoryProvider.overrideWithValue(
            OwnerRepository(client, 'bu1'),
          ),
          ownerAccessProvider.overrideWith(
            (_) async => const OwnerAccess({'team'}, false),
          ),
        ],
        child: MaterialApp(
          theme: OrbitTheme.light(),
          home: const OwnerScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    for (final label in ['Equipe de campo', 'Novo técnico operacional']) {
      await tester.tap(find.text(label).first);
      await tester.pumpAndSettle();
    }
    await tester.enterText(find.byType(TextFormField).at(0), 'João');
    await tester.enterText(find.byType(TextFormField).at(1), 'da Silva');
    await tester.pumpAndSettle();
    expect(find.text('joao.silva'), findsOneWidget);
    expect(find.text('@clima-norte.com'), findsOneWidget);
    await tester.tap(find.text('Avançar · Unidades de acesso'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cadastrar técnico'));
    await tester.pumpAndSettle();
    expect(requests, [
      {
        'firstName': 'João',
        'lastName': 'da Silva',
        'email': 'joao.silva@clima-norte.com',
        'businessUnitIds': ['bu1'],
        'roleId': 'field-role',
      },
    ]);
    expect(find.text('joao.silva@clima-norte.com'), findsOneWidget);
  });

  testWidgets(
    'o proprietário ativa o acesso de um cliente pelo portal existente',
    (tester) async {
      final requests = <OwnerRow>[];
      final adapter = ScriptedAdapter((request) async {
        final path = request.uri.path;
        const customer = {
          'id': 'cliente-1',
          'legalName': 'Clínica das Acácias',
        };
        final Object payload;
        if (path.endsWith('/portal/access') && request.method == 'POST') {
          requests.add(Map<String, dynamic>.from(request.data as Map));
          payload = {
            'identity': {'email': 'clinica.acacias@clima-norte.com'},
            'temporaryPassword': 'senha-temporaria',
          };
        } else if (path.endsWith('/portal/access')) {
          payload = {
            'domain': 'clima-norte.com',
            'suggestedLocalPart': 'clinica.acacias',
          };
        } else if (path.endsWith('/customers/cliente-1')) {
          payload = customer;
        } else {
          payload = {
            'data': [customer],
          };
        }
        return jsonResponse({'success': true, 'data': payload});
      });
      final client = OrbitApiClient.create(
        environment: OrbitEnvironment.fromDefines(),
        storage: InMemoryTokenStorage(),
        logger: const OrbitLogger(isProduction: true),
        dio: Dio()..httpClientAdapter = adapter,
        retryDio: Dio()..httpClientAdapter = adapter,
      );
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            apiClientProvider.overrideWithValue(client),
            sessionProvider.overrideWithValue(
              sessionFrom(isOrganizationOwner: true),
            ),
            ownerAccessProvider.overrideWith(
              (_) async => const OwnerAccess({'customers'}, false),
            ),
          ],
          child: MaterialApp(
            theme: OrbitTheme.light(),
            home: const OwnerScreen(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      for (final label in [
        'Clientes',
        'Clínica das Acácias',
        'Acesso do cliente',
      ]) {
        await tester.tap(find.text(label).first);
        await tester.pumpAndSettle();
      }
      expect(find.text('clinica.acacias'), findsOneWidget);
      expect(find.text('@clima-norte.com'), findsOneWidget);
      await tester.tap(find.text('Criar acesso'));
      await tester.pumpAndSettle();

      expect(requests, [
        {'localPart': 'clinica.acacias'},
      ]);
      expect(find.text('clinica.acacias@clima-norte.com'), findsOneWidget);
      expect(find.text('A senha aparece uma única vez.'), findsOneWidget);
    },
  );

  testWidgets('exibe somente as funções delegadas pelo servidor', (
    tester,
  ) async {
    final container = ProviderContainer(
      overrides: [
        sessionProvider.overrideWithValue(
          sessionFrom(
            roles: const ['FIELD_TECHNICIAN'],
            permissions: const ['operations.read'],
          ),
        ),
        ownerAccessProvider.overrideWith(
          (_) async => const OwnerAccess({'customers'}, false),
        ),
      ],
    );
    addTearDown(container.dispose);

    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp(
          theme: OrbitTheme.light(),
          home: const OwnerScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Clientes'), findsOneWidget);
    expect(find.text('Equipe de campo'), findsNothing);
    expect(find.text('Operações e OS'), findsNothing);
    expect(find.text('Entradas e saídas'), findsNothing);
  });

  testWidgets('pede o histórico semanal do cliente e explica período vazio', (
    tester,
  ) async {
    await initializeDateFormatting('pt_BR');
    const customer = {'id': 'cliente-1', 'legalName': 'Clínica das Acácias'};
    final requests = <OwnerRow>[];
    final adapter = ScriptedAdapter((request) async {
      final path = request.uri.path;
      if (path.endsWith('/cliente-1/operation-period/exports')) {
        expect(request.method, 'POST');
        requests.add(Map<String, dynamic>.from(request.data as Map));
        return jsonResponse({
          'success': false,
          'error': {
            'code': 'OPERATION_PERIOD_EMPTY',
            'message': 'Nenhuma ordem de serviço concluída neste período.',
          },
        }, status: 400);
      }
      final payload = path.endsWith('/customers/cliente-1')
          ? customer
          : {
              'data': [customer],
            };
      return jsonResponse({'success': true, 'data': payload});
    });
    final client = OrbitApiClient.create(
      environment: OrbitEnvironment.fromDefines(),
      storage: InMemoryTokenStorage(),
      logger: const OrbitLogger(isProduction: true),
      dio: Dio()..httpClientAdapter = adapter,
      retryDio: Dio()..httpClientAdapter = adapter,
    );
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          apiClientProvider.overrideWithValue(client),
          sessionProvider.overrideWithValue(
            sessionFrom(isOrganizationOwner: true),
          ),
          ownerAccessProvider.overrideWith(
            (_) async => const OwnerAccess({'customers', 'operations'}, false),
          ),
        ],
        child: MaterialApp(
          theme: OrbitTheme.light(),
          home: const OwnerScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    for (final label in [
      'Clientes',
      'Clínica das Acácias',
      'Relatório de atendimentos',
      'Últimos 7 dias',
      'Gerar e salvar PDF',
    ]) {
      await tester.tap(find.text(label).last);
      await tester.pumpAndSettle();
    }

    final period = requests.single;
    final from = DateTime.parse('${period['from']}T00:00:00Z');
    final to = DateTime.parse('${period['to']}T00:00:00Z');
    expect(to.difference(from).inDays, 6);
    expect(
      find.text('Nenhuma ordem de serviço concluída neste período.'),
      findsOneWidget,
    );
    expect(find.text('Gerar e salvar PDF'), findsOneWidget);
  });

  testWidgets('valida cada etapa e conserva os dados ao voltar', (
    tester,
  ) async {
    OwnerRow? saved;
    await tester.pumpWidget(
      MaterialApp(
        theme: OrbitTheme.light(),
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => ownerForm(
                context,
                title: 'Novo atendimento',
                sections: const {'title': 'Serviço', 'notes': 'Observações'},
                fields: const [
                  OwnerFormField('title', 'Título', required: true),
                  OwnerFormField('notes', 'Observação'),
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

    final advance = find.widgetWithText(FilledButton, 'Avançar · Observações');
    await tester.tap(advance);
    await tester.pumpAndSettle();
    expect(find.text('Preencha título.'), findsOneWidget);

    await tester.enterText(find.byType(TextFormField), 'Manutenção');
    await tester.tap(advance);
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField), 'Acesso pela recepção');
    await tester.tap(find.widgetWithText(OutlinedButton, 'Voltar'));
    await tester.pumpAndSettle();

    expect(find.text('Manutenção'), findsOneWidget);
    await tester.tap(advance);
    await tester.pumpAndSettle();
    expect(find.text('Acesso pela recepção'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Salvar'));
    await tester.pumpAndSettle();
    expect(saved, {'title': 'Manutenção', 'notes': 'Acesso pela recepção'});
  });

  testWidgets('lista os orçamentos do cliente e solicita assinatura no app', (
    tester,
  ) async {
    final requests = <String>[];
    const customer = {'id': 'cliente-1', 'legalName': 'Clínica das Acácias'};
    const quote = {
      'id': 'quote-1',
      'title': 'Substituição de ventilador',
      'code': 'ORC-000001',
      'status': 'SENT',
      'transitions': {'canApprove': true},
    };
    final adapter = ScriptedAdapter((request) async {
      final path = request.uri.path;
      final Object payload;
      if (path.endsWith('/customers/cliente-1')) {
        payload = customer;
      } else if (path.endsWith('/quotes')) {
        requests.add(
          request.uri.queryParameters['customerId'] ?? 'sem cliente',
        );
        payload = {
          'data': [quote],
        };
      } else if (path.endsWith('/quotes/quote-1')) {
        payload = quote;
      } else if (path.endsWith('/quotes/quote-1/signature-request')) {
        requests.add(request.method);
        payload = {'customerAppAccess': true};
      } else {
        payload = {
          'data': [customer],
        };
      }
      return jsonResponse({'success': true, 'data': payload});
    });
    final client = OrbitApiClient.create(
      environment: OrbitEnvironment.fromDefines(),
      storage: InMemoryTokenStorage(),
      logger: const OrbitLogger(isProduction: true),
      dio: Dio()..httpClientAdapter = adapter,
      retryDio: Dio()..httpClientAdapter = adapter,
    );
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          apiClientProvider.overrideWithValue(client),
          sessionProvider.overrideWithValue(
            sessionFrom(isOrganizationOwner: true),
          ),
          ownerAccessProvider.overrideWith(
            (_) async => const OwnerAccess({'customers', 'quotes'}, false),
          ),
        ],
        child: MaterialApp(
          theme: OrbitTheme.light(),
          home: const OwnerScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    for (final text in [
      'Clientes',
      'Clínica das Acácias',
      'Orçamentos',
      'Substituição de ventilador',
    ]) {
      await tester.tap(find.text(text).last);
      await tester.pumpAndSettle();
    }
    expect(find.text('Conferir PDF'), findsOneWidget);
    expect(find.text('Baixar PDF'), findsOneWidget);
    await tester.tap(find.text('Solicitar assinatura no app'));
    await tester.pumpAndSettle();
    expect(requests, containsAllInOrder(['cliente-1', 'POST']));
    expect(requests, isNot(contains('sem cliente')));
    expect(
      find.text('O orçamento está em Documentos no app do cliente.'),
      findsOneWidget,
    );
  });

  testWidgets('emite recibo com cliente selecionado ou pagador novo', (
    tester,
  ) async {
    final receipts = <OwnerRow>[];
    final adapter = ScriptedAdapter((request) async {
      final Object payload;
      if (request.uri.path.endsWith('/mobile/owner/customers')) {
        final secondPage = request.uri.queryParameters['page'] == '2';
        payload = {
          'data': [
            if (secondPage)
              {
                'id': 'cliente-2',
                'legalName': 'Oficina dos Ipês',
                'documentNumber': '12345678000195',
              }
            else
              {'id': 'cliente-1', 'legalName': 'Clínica das Acácias'},
          ],
          'hasNextPage': !secondPage,
        };
      } else if (request.method == 'POST') {
        receipts.add(Map<String, dynamic>.from(request.data as Map));
        payload = {};
      } else {
        payload = {'data': []};
      }
      return jsonResponse({'success': true, 'data': payload});
    });
    final client = OrbitApiClient.create(
      environment: OrbitEnvironment.fromDefines(),
      storage: InMemoryTokenStorage(),
      logger: const OrbitLogger(isProduction: true),
      dio: Dio()..httpClientAdapter = adapter,
      retryDio: Dio()..httpClientAdapter = adapter,
    );
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          apiClientProvider.overrideWithValue(client),
          sessionProvider.overrideWithValue(
            sessionFrom(isOrganizationOwner: true),
          ),
          ownerAccessProvider.overrideWith(
            (_) async => const OwnerAccess({'receipts'}, false),
          ),
        ],
        child: MaterialApp(
          theme: OrbitTheme.light(),
          home: const OwnerScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Recibos'));
    await tester.pumpAndSettle();

    Future<void> tap(String label) async {
      final target = find.text(label);
      await tester.ensureVisible(target);
      await tester.pumpAndSettle();
      await tester.tap(target);
      await tester.pumpAndSettle();
    }

    Finder field(String label) => find.byWidgetPredicate(
      (widget) => widget is TextField && widget.decoration?.labelText == label,
    );

    Future<void> issueReceipt() async {
      final amount = field(r'Valor (R$) *');
      final reference = field('Referente a *');
      await tester.ensureVisible(amount);
      await tester.enterText(amount, '100,50');
      await tester.ensureVisible(reference);
      await tester.enterText(reference, 'Manutenção');
      FocusManager.instance.primaryFocus?.unfocus();
      await tester.pumpAndSettle();
      await tap('Criar recibo');
    }

    await tap('Novo recibo');
    expect(find.text('Clínica das Acácias'), findsOneWidget);
    await tap('Carregar mais');
    await tap('Oficina dos Ipês');
    expect(find.text('Oficina dos Ipês'), findsOneWidget);
    expect(find.text('12345678000195'), findsOneWidget);
    await issueReceipt();
    expect(receipts.single, containsPair('customerId', 'cliente-2'));
    expect(receipts.single, containsPair('payer', 'Oficina dos Ipês'));
    expect(receipts.single, containsPair('payerDocument', '12345678000195'));

    await tap('Novo recibo');
    await tap('Preencher dados de novo cliente');
    await tester.enterText(field('Nome de quem pagou *'), 'Cliente avulso');
    await issueReceipt();
    expect(receipts, hasLength(2));
    expect(receipts.last, containsPair('payer', 'Cliente avulso'));
    expect(receipts.last, isNot(contains('customerId')));
    expect(receipts.last, isNot(contains('payerDocument')));
  });

  testWidgets('operações numa tela só, com filtros de período e status', (
    tester,
  ) async {
    final queries = <Map<String, dynamic>>[];
    final adapter = ScriptedAdapter((request) async {
      if (request.uri.path.endsWith('/operations')) {
        queries.add(Map.of(request.uri.queryParameters));
        return jsonResponse({
          'success': true,
          'data': {
            'data': [
              {
                'id': 'op1',
                'code': 'OS-001',
                'status': 'IN_PROGRESS',
                'title': 'Limpeza do split',
                'customer': {'id': 'c1', 'name': 'Clínica Sol'},
              },
            ],
          },
        });
      }
      return jsonResponse({
        'success': true,
        'data': {'data': []},
      });
    });
    final client = OrbitApiClient.create(
      environment: OrbitEnvironment.fromDefines(),
      storage: InMemoryTokenStorage(),
      logger: const OrbitLogger(isProduction: true),
      dio: Dio()..httpClientAdapter = adapter,
      retryDio: Dio()..httpClientAdapter = adapter,
    );
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          apiClientProvider.overrideWithValue(client),
          sessionProvider.overrideWithValue(
            sessionFrom(isOrganizationOwner: true),
          ),
          ownerRepositoryProvider.overrideWithValue(
            OwnerRepository(client, 'bu1'),
          ),
          ownerAccessProvider.overrideWith(
            (_) async => const OwnerAccess({'operations'}, false),
          ),
        ],
        child: MaterialApp(
          theme: OrbitTheme.light(),
          home: const OwnerScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Operações de hoje'), findsNothing);
    await tester.tap(find.text('Operações e OS'));
    await tester.pumpAndSettle();

    expect(queries.last.containsKey('scheduledFrom'), isFalse);
    expect(find.textContaining('Clínica Sol'), findsWidgets);

    await tester.tap(find.byKey(const Key('owner-operations-period-today')));
    await tester.pumpAndSettle();
    expect(queries.last['scheduledFrom'], isNotNull);
    expect(queries.last['scheduledTo'], isNotNull);
    expect(
      DateTime.parse(
        queries.last['scheduledTo'] as String,
      ).isAfter(DateTime.parse(queries.last['scheduledFrom'] as String)),
      isTrue,
    );

    await tester.ensureVisible(
      find.byKey(const Key('owner-operations-status-IN_PROGRESS')),
    );
    await tester.tap(
      find.byKey(const Key('owner-operations-status-IN_PROGRESS')),
    );
    await tester.pumpAndSettle();
    expect(queries.last['status'], 'IN_PROGRESS');
    expect(queries.last['scheduledFrom'], isNotNull);

    await tester.ensureVisible(find.text('Limpar'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Limpar'));
    await tester.pumpAndSettle();
    expect(queries.last.containsKey('status'), isFalse);
    expect(queries.last.containsKey('scheduledFrom'), isFalse);
  });

  testWidgets(
    'OS concluída oferece o documento; contrato tem ver, baixar e compartilhar',
    (tester) async {
      final adapter = ScriptedAdapter((request) async {
        final path = request.uri.path;
        if (path.endsWith('/operations')) {
          return jsonResponse({
            'success': true,
            'data': {
              'data': [
                {
                  'id': 'op1',
                  'code': 'OS-001',
                  'status': 'COMPLETED',
                  'title': 'Limpeza do split',
                  'customer': {'id': 'c1', 'name': 'Clínica Sol'},
                },
              ],
            },
          });
        }
        if (path.endsWith('/operations/op1')) {
          return jsonResponse({
            'success': true,
            'data': {
              'id': 'op1',
              'code': 'OS-001',
              'status': 'COMPLETED',
              'title': 'Limpeza do split',
              'customer': {'id': 'c1', 'name': 'Clínica Sol'},
            },
          });
        }
        if (path.endsWith('/pmoc/plans/p1')) {
          return jsonResponse({
            'success': true,
            'data': {
              'id': 'p1',
              'code': 'PMOC-001',
              'name': 'Plano Clínica',
              'status': 'ACTIVE',
              'customer': {'id': 'c1', 'name': 'Clínica Sol'},
              'coveredEquipment': 2,
              'contractSignature': {'status': 'PENDING'},
            },
          });
        }
        return jsonResponse({
          'success': true,
          'data': {'data': []},
        });
      });
      final client = OrbitApiClient.create(
        environment: OrbitEnvironment.fromDefines(),
        storage: InMemoryTokenStorage(),
        logger: const OrbitLogger(isProduction: true),
        dio: Dio()..httpClientAdapter = adapter,
        retryDio: Dio()..httpClientAdapter = adapter,
      );
      final overrides = [
        apiClientProvider.overrideWithValue(client),
        sessionProvider.overrideWithValue(
          sessionFrom(isOrganizationOwner: true),
        ),
        ownerRepositoryProvider.overrideWithValue(
          OwnerRepository(client, 'bu1'),
        ),
        ownerAccessProvider.overrideWith(
          (_) async => const OwnerAccess({'operations', 'pmoc'}, false),
        ),
      ];
      await tester.pumpWidget(
        ProviderScope(
          overrides: overrides,
          child: MaterialApp(
            theme: OrbitTheme.light(),
            home: const OwnerScreen(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Operações e OS'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Limpeza do split'));
      await tester.pumpAndSettle();
      expect(find.text('Documento da OS'), findsOneWidget);

      // Troca a árvore inteira: sem isso o Navigator antigo continua com
      // a folha de ações aberta.
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(
        ProviderScope(
          overrides: overrides,
          child: MaterialApp(
            theme: OrbitTheme.light(),
            home: const OwnerNotificationRecordScreen(
              recordId: 'p1',
              kind: OwnerNotificationRecordKind.pmocContract,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Aguardando assinatura do cliente'), findsOneWidget);
      for (final label in ['Visualizar', 'Baixar', 'Compartilhar']) {
        expect(find.text(label), findsOneWidget);
      }
      expect(find.text('Pedir assinatura do cliente'), findsOneWidget);
    },
  );
}
