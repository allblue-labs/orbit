/// Navegação.
///
/// Um `GoRouter` que observa a sessão: enquanto ela é restaurada mostra a
/// splash, sem sessão manda para o login, e com sessão monta o shell do perfil.
///
/// **Guards são de navegação, não de autorização.** A interface esconde o que
/// o usuário não pode fazer; quem recusa de verdade é o backend.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/providers.dart';
import '../../features/authentication/domain/session.dart';
import '../../features/authentication/presentation/change_password_screen.dart';
import '../../features/authentication/presentation/login_screen.dart';
import '../../features/authentication/presentation/splash_screen.dart';
import '../../features/customer_portal/application/portal_session.dart';
import '../../features/customer_portal/presentation/portal_profile.dart';
import '../../features/customer_portal/presentation/portal_shell_screen.dart';
import '../../features/field/presentation/field_dashboard_screen.dart';
import '../../features/field/presentation/operation_execution_screen.dart';
import '../../features/field/presentation/work_item_detail_screen.dart';
import '../../features/field/presentation/work_queue_screen.dart';
import '../../features/walk_in/presentation/walk_in_screen.dart';
import '../../features/signature/presentation/customer_acknowledgement_screen.dart';
import '../../features/signature/presentation/my_signature_screen.dart';
import '../../features/sync/presentation/sync_center_screen.dart';
import '../../features/sync/presentation/sync_triggers.dart';
import '../../features/onboarding/presentation/first_steps_gate.dart';
import '../../features/pmoc/presentation/pmoc_attendance_screen.dart';
import '../../features/pmoc/presentation/pmoc_plan_screen.dart';
import '../../features/pmoc/presentation/pmoc_plans_screen.dart';
import '../../features/owner/presentation/owner_screen.dart';
import '../../features/owner/presentation/owner_notification_record_screen.dart';
import '../../features/profile/presentation/profile_screen.dart';
import '../../features/profile/presentation/settings_screen.dart';
import '../../features/scheduling/presentation/agenda_screen.dart';
import '../../features/documents/presentation/documents_screen.dart';
import '../../features/documents/presentation/notified_document_screen.dart';
import '../../features/equipment/presentation/equipment_scanner_screen.dart';
import '../../features/customers/presentation/customers_screen.dart';
import '../../features/legal/data/legal_repository.dart';
import '../../features/legal/presentation/legal_document_screen.dart';
import '../../features/notifications/presentation/notifications_screen.dart';
import '../../features/connect/application/connect_availability.dart';
import '../../features/connect/presentation/company/connect_company_opportunities.dart';
import '../../features/connect/presentation/connect_shell.dart';
import '../../features/connect/presentation/connect_tabs.dart';
import '../../features/connect/presentation/conversation/party_conversations.dart';
import '../../features/connect/presentation/explore_screen.dart';
import 'app_shell.dart';
import 'orbit_page_route.dart';

abstract final class OrbitRoutes {
  static const splash = '/';
  static const login = '/login';
  static const privacy = '/legal/privacidade';
  static const terms = '/legal/termos';

  /// Troca obrigatória de senha — irmã do login, fora do shell.
  static const changePassword = '/definir-senha';

  /// A área do cliente. Tudo dela vive sob este prefixo, e só ela.
  static const customerArea = '/cliente';
  static const customerChangePassword = '/cliente/definir-senha';
  static const home = '/inicio';

  /// A fila de campo — o item de trabalho canônico, não a lista
  /// administrativa de atendimentos.
  static const workQueue = '/trabalho';
  static const operations = '/operacoes';
  static const agenda = '/agenda';

  /// O que já foi emitido. Era alcançável só por dentro de um atendimento;
  /// agora é destino próprio, porque "cadê a OS de ontem?" é pergunta de todo
  /// dia e não tinha resposta a menos de quatro toques.
  static const documents = '/documentos';
  static String document(String artifactId) =>
      '$documents/${Uri.encodeComponent(artifactId)}';
  static const customers = '/clientes';

  /// Os PMOCs configurados.
  ///
  /// Destino próprio porque a fila de trabalho responde outra pergunta: ela é
  /// filtrada por atribuição, e o dono precisa ver os contratos para atender o
  /// que o técnico escalado não atendeu.
  static const pmoc = '/pmoc';

  /// A leitura de etiqueta. Fora do shell: a câmera ocupa a tela inteira.
  static const scanner = '/etiqueta';
  static String equipmentFromQr(String token) =>
      '$home/equipamento/${Uri.encodeComponent(token)}';
  static const notifications = '/avisos';

  /// Perfil, sincronização e assinatura. É o "mais" do aplicativo, com o nome
  /// do que ele de fato contém.
  static const profile = '/perfil';
  static const ownerArea = '$home/area-proprietario';
  static String ownerPmocContract(String planId) =>
      '$ownerArea/planos-pmoc/${Uri.encodeComponent(planId)}/contrato';
  static String ownerQuoteResponse(String quoteId) =>
      '$ownerArea/orcamentos/${Uri.encodeComponent(quoteId)}/resposta';
  static String ownerConnectOpportunity(String opportunityId) =>
      '$ownerArea/connect/oportunidades/${Uri.encodeComponent(opportunityId)}';

  static String operationDetail(String id) => '$operations/$id';

  static String pmocPlan(String planId) =>
      '$pmoc/${Uri.encodeComponent(planId)}';

  /// O atendimento de **um equipamento** num ciclo.
  ///
  /// Os três identificadores vão no caminho porque é assim que o domínio
  /// endereça a execução: o plano diz o contrato, o ciclo diz o período, e o
  /// equipamento diz de qual aparelho é a manutenção — e a contagem que o
  /// relatório imprime é a dele.
  static String pmocAttendance({
    required String planId,
    required String cycleId,
    required String assetId,
  }) =>
      '${pmocPlan(planId)}/ciclos/${Uri.encodeComponent(cycleId)}'
      '/equipamentos/${Uri.encodeComponent(assetId)}/atendimento';

  /// O ID do item é **opaco** e vai codificado: o backend o compõe com `:`
  /// (`PMOC:<ciclo>:<equipamento>`), que é separador de caminho na URL.
  static String workItemDetail(String id) =>
      '$workQueue/${Uri.encodeComponent(id)}';

  /// Execução de um atendimento. A rota usa o **id da Operation**, que é o
  /// que os comandos do MB-02 endereçam — não o id composto do item.
  static String operationExecution(
    String operationId, {
    String? rvtExecutionId,
  }) => Uri(
    path: '$workQueue/execucao/$operationId',
    queryParameters: rvtExecutionId == null ? null : {'rvt': rvtExecutionId},
  ).toString();

  /// Abrir um atendimento estando no local.
  ///
  /// `customerId` opcional: vindo da folha do cliente, o roteiro já começa com
  /// ele escolhido e não oferece o caminho de cadastrar outro. O nome viaja
  /// junto para a etapa poder dizer de quem é o atendimento sem esperar uma
  /// consulta.
  static String walkIn({String? customerId, String? customerName}) {
    final query = <String, String>{
      if (customerId != null) 'cliente': customerId,
      if (customerName != null) 'nome': customerName,
    };
    final base = '$workQueue/avulso';
    if (query.isEmpty) return base;
    return Uri(path: base, queryParameters: query).toString();
  }

  /// A fila local: o que ainda não chegou ao servidor.
  static const syncCenter = '/perfil/sincronizacao';

  /// Configurações do aplicativo — avisos e o que é deste aparelho.
  static const settings = '/perfil/configuracoes';

  /// A assinatura profissional pertence ao usuário: mora sob o perfil.
  static const mySignature = '/perfil/assinatura';

  /// Aceite do cliente — a única tela feita para outra pessoa ler.
  static String customerAcknowledgement(String operationId) =>
      '$workQueue/execucao/$operationId/aceite';
}

/// A rota é da área do cliente?
///
/// Compara o **segmento**, não o prefixo: `/clientes` (a lista de clientes da
/// equipe) começa com `/cliente` e não é da área do cliente.
bool isCustomerAreaPath(String location) =>
    location == OrbitRoutes.customerArea ||
    location.startsWith('${OrbitRoutes.customerArea}/');

/// O que a sessão do cliente decide sobre uma rota.
///
/// `target` nulo: fica onde está.
class RouteDecision {
  const RouteDecision(this.target);
  final String? target;
}

/// A área do cliente, separada da equipe nas duas direções.
///
/// Cliente logado: só `/cliente`, e a troca da senha temporária antes de
/// qualquer coisa — nenhuma rota da equipe é alcançável, nem digitando o
/// caminho. Sem cliente logado, `/cliente` não abre para ninguém.
///
/// `null`: não é com a sessão do cliente; vale a regra da equipe.
RouteDecision? customerRouteDecision({
  required PortalAuthState portal,
  required bool teamSignedIn,
  required String location,
}) {
  if (portal is PortalSignedIn) {
    final destino = portal.me.mustChangePassword
        ? OrbitRoutes.customerChangePassword
        : OrbitRoutes.customerArea;
    return RouteDecision(location == destino ? null : destino);
  }
  if (isCustomerAreaPath(location)) {
    return RouteDecision(teamSignedIn ? OrbitRoutes.home : OrbitRoutes.login);
  }
  return null;
}

/// O shell público do Orbit Connect (CN-01).
///
/// Desligado (padrão de build e de servidor), as rotas públicas não abrem para
/// ninguém e o app se comporta exatamente como antes: sem sessão, login.
/// Ligado, quem abre o app sem sessão profissional cai no mapa, e o acesso
/// profissional continua a um toque. Quem já tem sessão da equipe segue
/// direto para o workspace, como sempre.
///
/// `null`: o Connect não tem opinião; valem as regras da equipe.
RouteDecision? connectRouteDecision({
  required ConnectAvailability connect,
  required bool teamSignedIn,
  required String location,
}) {
  final public = isConnectPublicPath(location);
  if (connect is ConnectEnabled) {
    if (public) return const RouteDecision(null);
    if (!teamSignedIn && location == OrbitRoutes.splash) {
      return const RouteDecision(ConnectRoutes.explore);
    }
    return null;
  }
  // A configuração ainda não chegou (no máximo alguns segundos): quem não
  // tem sessão espera na splash em vez de piscar o login e trocar de tela.
  if (connect is ConnectPending && !teamSignedIn) {
    return RouteDecision(
      location == OrbitRoutes.splash ? null : OrbitRoutes.splash,
    );
  }
  if (public) {
    return RouteDecision(teamSignedIn ? OrbitRoutes.home : OrbitRoutes.login);
  }
  return null;
}

final routerProvider = Provider<GoRouter>((ref) {
  final rootNavigatorKey = GlobalKey<NavigatorState>();
  final notifier = _AuthRefreshNotifier(ref);
  ref.onDispose(notifier.dispose);

  final router = GoRouter(
    initialLocation: OrbitRoutes.splash,
    overridePlatformDefaultLocation: true,
    refreshListenable: notifier,
    redirect: (context, state) {
      final auth = ref.read(authControllerProvider);
      final portal = ref.read(portalSessionProvider);
      final location = state.matchedLocation;
      // Somente estes documentos públicos passam sem autenticação, inclusive
      // durante a restauração e a troca obrigatória de senha.
      if (location == OrbitRoutes.privacy || location == OrbitRoutes.terms) {
        return null;
      }

      if (auth is AuthRestoring || portal is PortalRestoring) {
        return location == OrbitRoutes.splash ? null : OrbitRoutes.splash;
      }

      final cliente = customerRouteDecision(
        portal: portal,
        teamSignedIn: auth is AuthAuthenticated,
        location: location,
      );
      if (cliente != null) return cliente.target;
      final connect = connectRouteDecision(
        connect: ref.read(connectAvailabilityProvider),
        teamSignedIn: auth is AuthAuthenticated,
        location: location,
      );
      if (connect != null) return connect.target;
      if (auth is AuthUnauthenticated) {
        return location == OrbitRoutes.login ? null : OrbitRoutes.login;
      }

      /// Senha temporária prende o aplicativo na troca.
      ///
      /// Antes de qualquer outra decisão de rota: quem entrou com a senha que o
      /// dono da organização escolheu não deve abrir atendimento nem assinar
      /// nada enquanto essa senha valer — o dono ainda a conhece.
      if (auth is AuthAuthenticated && auth.session.user.mustChangePassword) {
        return location == OrbitRoutes.changePassword
            ? null
            : OrbitRoutes.changePassword;
      }

      // Autenticado: sai da splash, do login e da troca já cumprida.
      if (location == OrbitRoutes.splash ||
          location == OrbitRoutes.login ||
          location == OrbitRoutes.changePassword) {
        return OrbitRoutes.home;
      }
      return null;
    },
    routes: [
      OrbitPageRoute(
        path: OrbitRoutes.privacy,
        builder: (_, _) =>
            const LegalDocumentScreen(kind: LegalDocumentKind.privacy),
      ),
      OrbitPageRoute(
        path: OrbitRoutes.terms,
        builder: (_, _) =>
            const LegalDocumentScreen(kind: LegalDocumentKind.terms),
      ),
      OrbitPageRoute(
        path: OrbitRoutes.splash,
        builder: (context, state) => const SplashScreen(),
      ),
      OrbitPageRoute(
        path: OrbitRoutes.login,
        builder: (context, state) => const LoginScreen(),
      ),
      OrbitPageRoute(
        path: OrbitRoutes.changePassword,
        builder: (context, state) => const ChangePasswordScreen(),
      ),
      OrbitPageRoute(
        path: OrbitRoutes.customerArea,
        builder: (context, state) => const PortalShellScreen(),
      ),

      /// O shell público do Connect. Sempre declarado — a árvore de rotas não
      /// muda com a flag —, mas inalcançável com o Connect desligado
      /// (`connectRouteDecision`). O mapa só é montado dentro de Explorar.
      StatefulShellRoute.indexedStack(
        builder: (context, state, navigationShell) =>
            ConnectShell(navigationShell: navigationShell),
        branches: [
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: ConnectRoutes.explore,
                pageBuilder: (context, state) =>
                    const NoTransitionPage(child: ExploreScreen()),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: ConnectRoutes.requests,
                pageBuilder: (context, state) =>
                    const NoTransitionPage(child: RequestsScreen()),
                routes: [
                  // Destino do aviso de resposta (CN-04). O id só escolhe o
                  // que pedir à API, que recusa outro Party.
                  GoRoute(
                    path: 'conversas/:conversationId',
                    parentNavigatorKey: rootNavigatorKey,
                    builder: (context, state) => ConnectThemeScope(
                      child: PartyConversationScreen(
                        id: state.pathParameters['conversationId']!,
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: ConnectRoutes.toolkit,
                pageBuilder: (context, state) =>
                    const NoTransitionPage(child: ToolkitScreen()),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: ConnectRoutes.account,
                pageBuilder: (context, state) =>
                    const NoTransitionPage(child: AccountScreen()),
              ),
            ],
          ),
        ],
      ),
      OrbitPageRoute(
        path: OrbitRoutes.customerChangePassword,
        builder: (context, state) => const PortalChangePasswordScreen(),
      ),

      /// A leitura de etiqueta fica **fora** do shell, e por isso é declarada
      /// aqui — irmã da splash e do login, não filha do `ShellRoute`.
      ///
      /// A tentativa anterior era declará-la dentro do shell com
      /// `parentNavigatorKey: rootNavigatorKey`. O `go_router` recusa: uma
      /// sub-rota direta de um `ShellRoute` só aceita a chave do próprio shell
      /// ou nenhuma. A recusa é um `assert`, então o aplicativo **não abria** —
      /// e nenhum teste de widget percebeu, porque todos montam telas
      /// diretamente e nunca constroem o roteador.
      OrbitPageRoute(
        path: OrbitRoutes.scanner,
        builder: (context, state) => EquipmentScannerScreen(
          returnsToken: EquipmentScannerRequest.fromExtra(
            state.extra,
          ).returnsToken,
        ),
      ),

      /// A caixa de avisos é um destino, não uma aba: abre por cima do shell
      /// e volta para onde estava. Por isso é **irmã** dele, e não filha —
      /// uma sub-rota direta de `ShellRoute` não pode carregar a chave do
      /// navegador raiz, e o `go_router` recusa a árvore inteira se carregar.
      OrbitPageRoute(
        path: OrbitRoutes.notifications,
        parentNavigatorKey: rootNavigatorKey,
        builder: (context, state) => const NotificationsScreen(),
      ),

      // Atalhos de notificações abrem o relatório sobre a tela atual.
      OrbitPageRoute(
        path: '${OrbitRoutes.documents}/:artifactId',
        parentNavigatorKey: rootNavigatorKey,
        builder: (context, state) => NotifiedDocumentScreen(
          artifactId: state.pathParameters['artifactId']!,
        ),
      ),

      /// O PMOC abre **por cima** do shell, como a caixa de avisos.
      ///
      /// Não é aba: as cinco estão ocupadas, e nenhuma delas vale trocar por
      /// esta. Como filha do shell, `/pmoc` deixaria a barra inferior sem aba
      /// correspondente — e o realce cairia em "Início", dizendo à pessoa que
      /// ela está onde não está. Por isso é **irmã** dele, com o navegador raiz:
      /// tela inteira, com voltar, e o trabalho do atendimento sem uma barra de
      /// abas convidando a sair no meio.
      OrbitPageRoute(
        path: OrbitRoutes.pmoc,
        parentNavigatorKey: rootNavigatorKey,
        builder: (context, state) => const PmocPlansScreen(),
        routes: [
          OrbitPageRoute(
            path: ':planId',
            builder: (context, state) =>
                PmocPlanScreen(planId: state.pathParameters['planId'] ?? ''),
            routes: [
              OrbitPageRoute(
                path: 'ciclos/:cycleId/equipamentos/:assetId/atendimento',
                builder: (context, state) => PmocAttendanceScreen(
                  planId: state.pathParameters['planId'] ?? '',
                  cycleId: state.pathParameters['cycleId'] ?? '',
                  assetId: state.pathParameters['assetId'] ?? '',
                ),
              ),
            ],
          ),
        ],
      ),
      ShellRoute(
        /// Os gatilhos vivem no shell: existem enquanto houver sessão, e não
        /// por tela.
        builder: (context, state, child) => SyncTriggers(
          child: FirstStepsGate(
            child: AppShell(location: state.matchedLocation, child: child),
          ),
        ),
        routes: [
          OrbitPageRoute(
            path: OrbitRoutes.home,

            /// One operational mobile product. Permissions change data and
            /// actions; they never select a parallel visual application.
            builder: (context, state) => const FieldDashboardScreen(),
            routes: [
              OrbitPageRoute(
                path: 'equipamento/:token',
                parentNavigatorKey: rootNavigatorKey,
                builder: (context, state) => EquipmentDetailsScreen(
                  token: state.pathParameters['token']!,
                  onScanAnother: () => context.replace(OrbitRoutes.scanner),
                ),
              ),
              OrbitPageRoute(
                path: 'area-proprietario',
                parentNavigatorKey: rootNavigatorKey,
                builder: (context, state) => const OwnerScreen(),
                routes: [
                  OrbitPageRoute(
                    path: 'planos-pmoc/:planId/contrato',
                    /* Na pilha de cima, com a Área do proprietário: sem a
                       chave, a tela abria no navegador do shell, por baixo
                       da área, e parecia voltar para ela. */
                    parentNavigatorKey: rootNavigatorKey,
                    builder: (context, state) => OwnerNotificationRecordScreen(
                      recordId: state.pathParameters['planId']!,
                      kind: OwnerNotificationRecordKind.pmocContract,
                    ),
                  ),
                  OrbitPageRoute(
                    path: 'orcamentos/:quoteId/resposta',
                    /* Na pilha de cima, com a Área do proprietário: sem a
                       chave, a tela abria no navegador do shell, por baixo
                       da área, e parecia voltar para ela. */
                    parentNavigatorKey: rootNavigatorKey,
                    builder: (context, state) => OwnerNotificationRecordScreen(
                      recordId: state.pathParameters['quoteId']!,
                      kind: OwnerNotificationRecordKind.quoteResponse,
                    ),
                  ),
                  OrbitPageRoute(
                    path: 'connect/oportunidades/:opportunityId',
                    parentNavigatorKey: rootNavigatorKey,
                    builder: (context, state) => ConnectOpportunityScreen(
                      id: state.pathParameters['opportunityId']!,
                    ),
                  ),
                ],
              ),
            ],
          ),
          OrbitPageRoute(
            path: OrbitRoutes.workQueue,
            builder: (context, state) => const WorkQueueScreen(),
            routes: [
              /// Antes de `:id`, senão o caminho seria lido como um id de
              /// item — e `avulso` viraria um item inexistente.
              OrbitPageRoute(
                path: 'avulso',
                parentNavigatorKey: rootNavigatorKey,
                builder: (context, state) => WalkInScreen(
                  customerId: state.uri.queryParameters['cliente'],
                  customerName: state.uri.queryParameters['nome'],
                ),
              ),
              OrbitPageRoute(
                path: 'execucao/:operationId',
                parentNavigatorKey: rootNavigatorKey,
                builder: (context, state) => OperationExecutionScreen(
                  operationId: state.pathParameters['operationId'] ?? '',
                  rvtExecutionId: state.uri.queryParameters['rvt'],
                ),
                routes: [
                  OrbitPageRoute(
                    path: 'aceite',
                    parentNavigatorKey: rootNavigatorKey,
                    builder: (context, state) => CustomerAcknowledgementScreen(
                      operationId: state.pathParameters['operationId'] ?? '',
                    ),
                  ),
                ],
              ),
              OrbitPageRoute(
                path: ':id',

                /// Fora do shell: o contexto do item ocupa a tela inteira.
                parentNavigatorKey: rootNavigatorKey,
                builder: (context, state) => WorkItemDetailScreen(
                  workItemId: Uri.decodeComponent(
                    state.pathParameters['id'] ?? '',
                  ),
                ),
              ),
            ],
          ),
          OrbitPageRoute(
            path: OrbitRoutes.operations,
            builder: (context, state) => const WorkQueueScreen(),
            redirect: (context, state) =>
                state.uri.path == OrbitRoutes.operations
                ? OrbitRoutes.workQueue
                : null,
            routes: [
              OrbitPageRoute(
                path: ':id',
                // Fora do shell: o detalhe ocupa a tela inteira.
                parentNavigatorKey: rootNavigatorKey,
                builder: (context, state) => OperationExecutionScreen(
                  operationId: state.pathParameters['id']!,
                  startOnOpen: false,
                ),
              ),
            ],
          ),
          OrbitPageRoute(
            path: OrbitRoutes.agenda,
            builder: (context, state) => const AgendaScreen(),
          ),
          OrbitPageRoute(
            path: OrbitRoutes.documents,
            builder: (context, state) => const DocumentsScreen(),
          ),
          OrbitPageRoute(
            path: OrbitRoutes.customers,
            builder: (context, state) => const CustomersScreen(),
          ),
          OrbitPageRoute(
            path: OrbitRoutes.profile,
            builder: (context, state) => const ProfileScreen(),
            routes: [
              OrbitPageRoute(
                path: 'assinatura',
                parentNavigatorKey: rootNavigatorKey,
                builder: (context, state) => const MySignatureScreen(),
              ),
              OrbitPageRoute(
                path: 'sincronizacao',
                parentNavigatorKey: rootNavigatorKey,
                builder: (context, state) => const SyncCenterScreen(),
              ),

              /// Neta da `ShellRoute`, e não filha — por isso pode carregar
              /// a chave do navegador raiz. Numa filha direta do shell essa
              /// mesma chave derruba o aplicativo na abertura.
              OrbitPageRoute(
                path: 'configuracoes',
                parentNavigatorKey: rootNavigatorKey,
                builder: (context, state) => const SettingsScreen(),
              ),
            ],
          ),
        ],
      ),
    ],
    navigatorKey: rootNavigatorKey,
    errorBuilder: (context, state) => Scaffold(
      body: Center(child: Text('Rota não encontrada: ${state.uri}')),
    ),
  );
  ref.onDispose(router.dispose);
  return router;
});

/// Faz o GoRouter reavaliar o `redirect` quando a sessão muda.
class _AuthRefreshNotifier extends ChangeNotifier {
  _AuthRefreshNotifier(Ref ref) {
    _subscription = ref.listen<AuthState>(
      authControllerProvider,
      (_, __) => notifyListeners(),
    );
    _portal = ref.listen<PortalAuthState>(
      portalSessionProvider,
      (_, __) => notifyListeners(),
    );
    _connect = ref.listen<ConnectAvailability>(
      connectAvailabilityProvider,
      (_, __) => notifyListeners(),
    );
  }

  late final ProviderSubscription<AuthState> _subscription;
  late final ProviderSubscription<PortalAuthState> _portal;
  late final ProviderSubscription<ConnectAvailability> _connect;

  @override
  void dispose() {
    _subscription.close();
    _portal.close();
    _connect.close();
    super.dispose();
  }
}
