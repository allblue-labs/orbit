/// Ponto de entrada do Orbit Operator.
library;

import 'features/customer_portal/application/portal_session.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'app/providers.dart';
import 'app/session_runtime.dart';
import 'core/storage/read_cache.dart';
import 'core/location/signature_evidence.dart';
import 'core/observability/orbit_error_reporting.dart';
import 'features/artifact/data/document_file.dart';
import 'core/routing/orbit_router.dart';
import 'core/theme/orbit_theme.dart';
import 'core/presentation/orbit_format.dart';
import 'features/authentication/domain/session.dart';
import 'features/equipment/application/equipment_qr_link.dart';
import 'features/field/application/attendance_resume.dart';
import 'features/notifications/application/push_providers.dart';
import 'features/connect/application/party_controller.dart';
import 'features/connect/application/party_push.dart';
import 'features/notifications/domain/deep_link.dart';
import 'features/notifications/presentation/foreground_notifications.dart';

Future<void> main() => withErrorReporting(_startOrbit);

Future<void> _startOrbit() async {
  WidgetsFlutterBinding.ensureInitialized();

  // O app de campo é usado na vertical, com o aparelho na mão.
  await SystemChrome.setPreferredOrientations([
    DeviceOrientation.portraitUp,
    DeviceOrientation.portraitDown,
  ]);

  // Sem isto, `DateFormat` em pt_BR lança ao formatar: os símbolos de idioma
  // são carregados sob demanda. É barato e acontece uma vez.
  await initializeDateFormatting('pt_BR');

  // A leitura das preferências é assíncrona; a árvore precisa dela pronta.
  final preferences = await SharedPreferences.getInstance();
  await PreferencesReadCache.purgeLegacy(preferences);
  await TemporaryDocumentFileStore().purge();

  runApp(
    ProviderScope(
      overrides: [sharedPreferencesProvider.overrideWithValue(preferences)],
      child: const OrbitOperatorApp(),
    ),
  );
}

class OrbitOperatorApp extends ConsumerStatefulWidget {
  const OrbitOperatorApp({super.key});

  @override
  ConsumerState<OrbitOperatorApp> createState() => _OrbitOperatorAppState();
}

typedef _EquipmentLinkScope = (String, String, String?, String?);

class _OrbitOperatorAppState extends ConsumerState<OrbitOperatorApp>
    with WidgetsBindingObserver {
  StreamSubscription<String>? _avisosTocados;
  SessionRuntime? _runtime;
  Object? _runtimeIdentity;
  bool _refreshingProfile = false;
  PushTap? _pendingPushTap;
  ({String token, _EquipmentLinkScope? scope})? _pendingEquipmentLink;

  /// A retomada do atendimento é decidida uma vez por processo, na primeira
  /// sessão autenticada — é a abertura que vem depois de o sistema encerrar o
  /// app.
  bool _attendanceResumeDecided = false;

  _EquipmentLinkScope _equipmentLinkScope(OrbitSession session) => (
    session.user.id,
    session.claims.sessionId,
    session.organizationId,
    session.businessUnitId,
  );

  @override
  Future<bool> didPushRouteInformation(RouteInformation information) async {
    final token = equipmentLinkToken(information.uri);
    if (token == null) return false;
    final auth = ref.read(authControllerProvider);
    setState(() {
      _pendingEquipmentLink = (
        token: token,
        scope: auth is AuthAuthenticated
            ? _equipmentLinkScope(auth.session)
            : null,
      );
    });
    return true;
  }

  void _openEquipmentAfterAuth(AuthState auth) {
    final pending = _pendingEquipmentLink;
    if (pending == null) return;
    if (auth is AuthUnauthenticated && pending.scope != null) {
      _pendingEquipmentLink = null;
    }
    if (auth is! AuthAuthenticated) return;

    final scope = _equipmentLinkScope(auth.session);
    if (pending.scope != null && pending.scope != scope) {
      _pendingEquipmentLink = null;
      return;
    }
    if (auth.session.user.mustChangePassword) {
      _pendingEquipmentLink = (token: pending.token, scope: scope);
      return;
    }

    _pendingEquipmentLink = null;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || _pendingEquipmentLink != null) return;
      final current = ref.read(authControllerProvider);
      if (current is! AuthAuthenticated ||
          current.session.user.mustChangePassword ||
          _equipmentLinkScope(current.session) != scope) {
        return;
      }
      final router = _runtime!.container.read(routerProvider);
      final destination = OrbitRoutes.equipmentFromQr(pending.token);
      if (router.routerDelegate.currentConfiguration.isNotEmpty &&
          router.state.uri.path == destination) {
        return;
      }
      unawaited(router.push<void>(destination));
    });
  }

  /// Volta ao atendimento que o sistema interrompeu.
  ///
  /// No Android, a câmera e a galeria são outro aplicativo; com pouca memória,
  /// o sistema encerra o Orbit enquanto a pessoa fotografa. Sem isto, ela
  /// voltava para o Início e tinha de reabrir o atendimento e refazer o
  /// caminho até as fotos — o "wizard reiniciou". O ponto de retomada diz
  /// qual atendimento e qual etapa; a tela de execução reabre nela, e a seção
  /// de evidências recupera a foto que estava sendo tirada.
  void _resumeAttendanceAfterRestart(AuthState auth) {
    if (_attendanceResumeDecided) return;
    if (auth is AuthUnauthenticated) {
      _attendanceResumeDecided = true;
      return;
    }
    if (auth is! AuthAuthenticated || auth.session.user.mustChangePassword) {
      return;
    }
    _attendanceResumeDecided = true;

    final store = ref.read(attendanceResumeStoreProvider);
    final point = store.read();
    if (point == null) return;
    final session = auth.session;
    final scopeKey = attendanceScopeKey(
      userId: session.user.id,
      organizationId: session.organizationId,
      businessUnitId: session.businessUnitId,
    );
    // Um aviso tocado ou uma etiqueta lida são pedidos explícitos desta
    // abertura: valem mais que a retomada.
    if (point.scopeKey != scopeKey ||
        _pendingPushTap != null ||
        _pendingEquipmentLink != null) {
      unawaited(store.clear());
      return;
    }

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final current = ref.read(authControllerProvider);
      if (current is! AuthAuthenticated ||
          current.session.user.id != session.user.id) {
        return;
      }
      // `go`, e não `push`: o atendimento é filho da fila (ou do plano de
      // PMOC), então a pilha é reconstruída e voltar leva para quem o abriu.
      _runtime?.container.read(routerProvider).go(point.route);
    });
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    // Android pode entregar o link de abertura na rota inicial. O roteador
    // vive por sessão, então a raiz lê esse valor uma única vez.
    final initialRoute = Uri.tryParse(
      WidgetsBinding.instance.platformDispatcher.defaultRouteName,
    );
    final token = initialRoute == null
        ? null
        : equipmentLinkToken(initialRoute);
    if (token != null) _pendingEquipmentLink = (token: token, scope: null);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      // Restaura a sessão guardada — a da equipe e a do cliente. Um aparelho
      // tem no máximo uma das duas; a outra responde "não há" na hora.
      ref.read(authControllerProvider.notifier).restore();
      ref.read(portalSessionProvider.notifier).restore();
    });

    /// Tocar num aviso abre o que ele é sobre.
    ///
    /// A escuta fica aqui, acima do roteador, porque o toque pode chegar com
    /// o aplicativo fechado: a tela de destino ainda não existe, e quem
    /// precisa estar de pé para receber o caminho é a raiz.
    _avisosTocados = ref
        .read(pushTokenSourceProvider)
        .onDeepLink
        .listen(_abrirAviso);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _avisosTocados?.cancel();
    _runtime?.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed &&
        !_refreshingProfile &&
        !ref.read(signatureLocationPromptProvider).isOpen &&
        ref.read(authControllerProvider) is AuthAuthenticated) {
      unawaited(_refreshProfile());
    }
  }

  Future<void> _refreshProfile() async {
    _refreshingProfile = true;
    final auth = ref.read(authControllerProvider.notifier);
    final logger = ref.read(loggerProvider);
    try {
      // Inclui preferências alteradas na web enquanto o app estava em segundo plano.
      await auth.refreshProfile();
    } on Object {
      logger.warning('Não foi possível atualizar as preferências da conta.');
    } finally {
      _refreshingProfile = false;
    }
  }

  void _abrirAviso(String event) {
    // Aviso do consumidor do Connect: outro público, outra sessão (Party).
    final party = PartyPushTap.parse(event);
    if (party != null) {
      unawaited(_abrirAvisoConnect(party));
      return;
    }
    final tap = PushTap.parse(event);
    if (tap == null) return;
    if (ref.read(authControllerProvider) is AuthRestoring) {
      _pendingPushTap = tap;
      return;
    }
    _navigatePush(tap);
  }

  /// Só navega se o aviso for do Party desta sessão; a conversa ainda
  /// confere tudo na API.
  Future<void> _abrirAvisoConnect(PartyPushTap tap) async {
    if (ref.read(partyControllerProvider) is PartyLoading) {
      await ref.read(partyControllerProvider.notifier).restore();
    }
    final party = ref.read(partyControllerProvider);
    if (party is! PartyActive || party.me.id != tap.partyId) return;
    _runtime?.container
        .read(routerProvider)
        .go(connectConversationRoute(tap.conversationId));
  }

  void _navigatePush(PushTap tap) {
    final auth = ref.read(authControllerProvider);
    if (auth is! AuthAuthenticated ||
        !tap.matches(
          userId: auth.session.user.id,
          tenantId: auth.session.organizationId,
        )) {
      return;
    }
    _runtime?.container
        .read(routerProvider)
        .go(routeForDeepLink(tap.deepLink) ?? OrbitRoutes.notifications);
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authControllerProvider);
    final portal = ref.watch(portalSessionProvider);
    final session = auth is AuthAuthenticated ? auth.session : null;
    final identity = (
      /* Entrar ou sair como cliente também recria o runtime: o cache de
         imagens e o roteador de quem saiu não sobrevivem a quem entra. */
      portal.runtimeType,
      portal is PortalSignedIn ? portal.me.identityId : null,
      auth.runtimeType,
      session?.user.id,
      session?.claims.sessionId,
      session?.organizationId,
      session?.businessUnitId,
      session == null
          ? null
          : ref.read(apiClientProvider).authenticator.generation,
    );
    if (_runtime == null || identity != _runtimeIdentity) {
      final previous = _runtime;
      previous?.retire();
      PaintingBinding.instance.imageCache.clear();
      PaintingBinding.instance.imageCache.clearLiveImages();
      _runtimeIdentity = identity;
      _runtime = SessionRuntime(
        root: ProviderScope.containerOf(context, listen: false),
        session: session,
      );
      if (session != null) {
        unawaited(_runtime!.container.read(pushRegistrarProvider).start());
      }
      WidgetsBinding.instance.addPostFrameCallback((_) => previous?.dispose());
    }
    if (auth is! AuthRestoring && _pendingPushTap != null) {
      final tap = _pendingPushTap!;
      _pendingPushTap = null;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _navigatePush(tap);
      });
    }

    _openEquipmentAfterAuth(auth);
    _resumeAttendanceAfterRestart(auth);

    return KeyedSubtree(
      key: ValueKey(identity),
      child: UncontrolledProviderScope(
        container: _runtime!.container,
        child: Consumer(
          builder: (context, scopedRef, _) => MaterialApp.router(
            title: 'Orbit',
            locale: const Locale('pt', 'BR'),
            supportedLocales: const [Locale('pt', 'BR')],
            localizationsDelegates: GlobalMaterialLocalizations.delegates,
            scaffoldMessengerKey: scopedRef.watch(
              notificationMessengerKeyProvider,
            ),
            builder: (context, child) => OrbitTimeScope(
              timezone: scopedRef.watch(userTimezoneProvider),
              child: ForegroundNotifications(
                child: child ?? const SizedBox.shrink(),
              ),
            ),
            debugShowCheckedModeBanner: false,
            theme: OrbitTheme.light(),

            /// Só o claro nesta rodada. A paleta é uma `ThemeExtension`: ligar o
            /// escuro no futuro é acrescentar uma segunda paleta aqui, sem tocar em
            /// tela nenhuma.
            themeMode: ThemeMode.light,
            routerConfig: scopedRef.watch(routerProvider),
          ),
        ),
      ),
    );
  }
}
