/// Tela de autenticação.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/core/network/orbit_interceptors.dart';

import '../security/public_error_guard.dart';
import 'package:mocktail/mocktail.dart';
import 'package:orbit_operator/app/providers.dart';
import 'package:orbit_operator/core/contracts/session_contracts.dart';
import 'package:orbit_operator/core/errors/orbit_exception.dart';
import 'package:orbit_operator/core/storage/token_storage.dart';
import 'package:orbit_operator/core/theme/orbit_theme.dart';
import 'package:orbit_operator/features/authentication/application/biometric_login.dart';
import 'package:orbit_operator/features/authentication/data/auth_repository.dart';
import 'package:orbit_operator/features/authentication/presentation/login_screen.dart';
import 'package:orbit_operator/features/customer_portal/application/portal_session.dart';
import 'package:orbit_operator/features/customer_portal/data/portal_contracts.dart';
import 'package:orbit_operator/features/customer_portal/data/portal_repository.dart';

import '../support/fakes.dart';

class _MockAuthRepository extends Mock implements AuthRepository {}

class _MockPortalRepository extends Mock implements PortalRepository {}

Widget wrap(Widget child, {required AuthRepository repository}) {
  return ProviderScope(
    overrides: [authRepositoryProvider.overrideWithValue(repository)],
    child: MaterialApp(theme: OrbitTheme.light(), home: child),
  );
}

void main() {
  late _MockAuthRepository repository;

  setUp(() {
    repository = _MockAuthRepository();
    when(() => repository.loadProfile()).thenAnswer(
      (_) async => const OrbitUser(
        id: 'user-1',
        email: 'tecnico@acme.com',
        displayName: 'Marina Duarte',
      ),
    );
    when(() => repository.loadOrganization()).thenAnswer((_) async => null);
    when(() => repository.loadEntitlements()).thenAnswer((_) async => null);
    when(() => repository.loadProductAccess()).thenAnswer((_) async => null);
    when(
      () => repository.loadAccess(),
    ).thenAnswer((_) async => const SessionAccess());
  });

  testWidgets('exibe a marca e os campos de acesso', (tester) async {
    await tester.pumpWidget(wrap(const LoginScreen(), repository: repository));

    expect(find.text('Entrar'), findsWidgets);
    expect(find.byKey(const Key('login.email')), findsOneWidget);
    expect(find.byKey(const Key('login.password')), findsOneWidget);
    // O símbolo da marca aparece na autenticação.
    expect(find.byType(Image), findsOneWidget);
  });

  for (final (width, scale) in [(390.0, 1.0), (320.0, 1.6)]) {
    testWidgets(
      'alinha os links de acesso em ${width.toInt()} px com escala $scale',
      (tester) async {
        await tester.binding.setSurfaceSize(Size(width, 720));
        addTearDown(() => tester.binding.setSurfaceSize(null));
        await tester.pumpWidget(
          ProviderScope(
            overrides: [authRepositoryProvider.overrideWithValue(repository)],
            child: MaterialApp(
              theme: OrbitTheme.light(),
              builder: (context, child) => MediaQuery(
                data: MediaQuery.of(
                  context,
                ).copyWith(textScaler: TextScaler.linear(scale)),
                child: child!,
              ),
              home: const LoginScreen(),
            ),
          ),
        );
        final password = find.text('Esqueci minha senha');
        final website = find.text('Conheça o Orbit');
        await tester.ensureVisible(password);
        await tester.pumpAndSettle();

        final passwordBounds = tester.getRect(password);
        final websiteBounds = tester.getRect(website);
        expect(passwordBounds.right, lessThan(websiteBounds.left));
        expect(passwordBounds.center.dy, closeTo(websiteBounds.center.dy, 1));
        expect(password.hitTestable(), findsOneWidget);
        expect(website.hitTestable(), findsOneWidget);
        expect(tester.takeException(), isNull);
      },
    );
  }

  testWidgets('Conheça o Orbit abre o endereço oficial no navegador', (
    tester,
  ) async {
    const channel = MethodChannel('plugins.flutter.io/url_launcher');
    final calls = <MethodCall>[];
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return true;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));

    await tester.pumpWidget(wrap(const LoginScreen(), repository: repository));
    final link = find.text('Conheça o Orbit');
    await tester.ensureVisible(link);
    await tester.tap(link);
    await tester.pumpAndSettle();

    final launch = calls.single;
    expect(launch.method, 'launch');
    expect(
      launch.arguments,
      containsPair('url', 'https://portal-orbit.com.br'),
    );
    expect(launch.arguments, containsPair('useWebView', false));
    expect(launch.arguments, containsPair('useSafariVC', false));
  });

  testWidgets(
    'mantém a biometria à vista sem cadastro e orienta sobre a ativação',
    (tester) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authRepositoryProvider.overrideWithValue(repository),
            biometricEnabledProvider(
              BiometricAudience.team,
            ).overrideWith((ref) async => false),
            biometricAvailableProvider.overrideWith((ref) async => true),
          ],
          child: MaterialApp(
            theme: OrbitTheme.light(),
            home: const LoginScreen(),
          ),
        ),
      );
      final biometric = find.byKey(const Key('login.biometric'));
      await tester.ensureVisible(biometric);
      await tester.tap(biometric);
      await tester.pumpAndSettle();
      expect(
        find.text(
          'Entre com sua senha para ativar a biometria neste aparelho.',
        ),
        findsOneWidget,
      );
      expect(find.text('Conheça o Orbit'), findsOneWidget);
      verifyNever(() => repository.loadProfile());
    },
  );

  testWidgets('valida e-mail e senha antes de chamar o backend', (
    tester,
  ) async {
    await tester.pumpWidget(wrap(const LoginScreen(), repository: repository));

    await tester.tap(find.byKey(const Key('login.submit')));
    await tester.pump();

    expect(find.text('Informe um e-mail válido'), findsOneWidget);
    expect(find.text('A senha tem no mínimo 8 caracteres'), findsOneWidget);
    verifyNever(
      () => repository.login(
        email: any(named: 'email'),
        password: any(named: 'password'),
        mfaCode: any(named: 'mfaCode'),
      ),
    );
  });

  testWidgets('o servidor fora do ar não vira endereço na tela', (
    tester,
  ) async {
    /// O cenário do incidente, no caminho que o técnico percorre: abre o
    /// aplicativo, digita e toca em Entrar com o backend inalcançável.
    ///
    /// A falha vem do mapeamento real de transporte — não de uma mensagem
    /// escrita à mão no teste —, então é a mesma que o aparelho produziria.
    final falha = ErrorMappingInterceptor(destination: '10.0.2.2:6001').map(
      DioException(
        requestOptions: RequestOptions(
          path: '/identity/login',
          baseUrl: 'http://10.0.2.2:6001/api/v1',
        ),
        type: DioExceptionType.connectionTimeout,
        message:
            'The request connectionTimeout was exceeded, '
            'uri: http://10.0.2.2:6001/api/v1/identity/login',
      ),
    );

    when(
      () => repository.login(
        email: any(named: 'email'),
        password: any(named: 'password'),
        mfaCode: any(named: 'mfaCode'),
      ),
    ).thenThrow(falha);

    await tester.pumpWidget(wrap(const LoginScreen(), repository: repository));
    await tester.enterText(
      find.byKey(const Key('login.email')),
      'tecnico@acme.com',
    );
    await tester.enterText(
      find.byKey(const Key('login.password')),
      'senha-longa',
    );
    await tester.tap(find.byKey(const Key('login.submit')));
    await tester.pumpAndSettle();

    /// Nada do que a biblioteca disse chega à tela.
    final textos = tester
        .widgetList<Text>(find.byType(Text))
        .map((widget) => widget.data ?? '')
        .where((texto) => texto.isNotEmpty);
    expectSafePublicErrorAll(textos, onde: 'login com servidor fora do ar');

    /// E a pessoa recebe uma frase que diz o que aconteceu.
    expect(
      find.textContaining('demorando mais que o esperado'),
      findsOneWidget,
    );
  });

  testWidgets('mostra a mensagem pública devolvida pelo backend', (
    tester,
  ) async {
    when(
      () => repository.login(
        email: any(named: 'email'),
        password: any(named: 'password'),
        mfaCode: any(named: 'mfaCode'),
      ),
    ).thenThrow(
      const OrbitException(
        kind: OrbitErrorKind.http,
        status: 401,
        publicMessage: 'Sua sessão não é válida ou expirou.',
        code: 'UNAUTHORIZED',
      ),
    );

    await tester.pumpWidget(wrap(const LoginScreen(), repository: repository));
    await tester.enterText(
      find.byKey(const Key('login.email')),
      'tecnico@acme.com',
    );
    await tester.enterText(
      find.byKey(const Key('login.password')),
      'senha-longa',
    );
    await tester.tap(find.byKey(const Key('login.submit')));
    await tester.pumpAndSettle();

    expect(find.text('Sua sessão não é válida ou expirou.'), findsOneWidget);
  });

  testWidgets('revela o campo de MFA quando o backend exige', (tester) async {
    when(
      () => repository.login(
        email: any(named: 'email'),
        password: any(named: 'password'),
        mfaCode: any(named: 'mfaCode'),
      ),
    ).thenThrow(
      const OrbitException(
        kind: OrbitErrorKind.http,
        status: 401,
        publicMessage: 'Informe o código do seu autenticador.',
        code: 'MFA_REQUIRED',
      ),
    );

    await tester.pumpWidget(wrap(const LoginScreen(), repository: repository));
    await tester.enterText(
      find.byKey(const Key('login.email')),
      'tecnico@acme.com',
    );
    await tester.enterText(
      find.byKey(const Key('login.password')),
      'senha-longa',
    );
    await tester.tap(find.byKey(const Key('login.submit')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('login.mfa')), findsOneWidget);
    final factor = tester.widget<TextField>(
      find.descendant(
        of: find.byKey(const Key('login.mfa')),
        matching: find.byType(TextField),
      ),
    );
    expect(factor.maxLength, 16);
    expect(factor.keyboardType, TextInputType.visiblePassword);
    await tester.enterText(
      find.byKey(const Key('login.mfa')),
      'a1b2c3d4e5f60789',
    );
    await tester.ensureVisible(find.byKey(const Key('login.submit')));
    await tester.tap(find.byKey(const Key('login.submit')));
    await tester.pumpAndSettle();
    verify(
      () => repository.login(
        email: 'tecnico@acme.com',
        password: 'senha-longa',
        mfaCode: 'a1b2c3d4e5f60789',
      ),
    ).called(1);
  });

  testWidgets('autentica com credenciais válidas', (tester) async {
    when(
      () => repository.login(
        email: any(named: 'email'),
        password: any(named: 'password'),
        mfaCode: any(named: 'mfaCode'),
      ),
    ).thenAnswer(
      (_) async => TokenPair(
        accessToken: fakeAccessToken(),
        refreshToken: 'refresh-1',
        expiresIn: 900,
      ),
    );

    await tester.pumpWidget(wrap(const LoginScreen(), repository: repository));
    await tester.enterText(
      find.byKey(const Key('login.email')),
      'tecnico@acme.com',
    );
    await tester.enterText(
      find.byKey(const Key('login.password')),
      'senha-longa',
    );
    await tester.tap(find.byKey(const Key('login.submit')));
    await tester.pumpAndSettle();

    verify(
      () => repository.login(
        email: 'tecnico@acme.com',
        password: 'senha-longa',
        mfaCode: null,
      ),
    ).called(1);
  });

  testWidgets(
    '"Sou cliente" entra pelo login do cliente, nunca pelo da equipe',
    (tester) async {
      final portal = _MockPortalRepository();
      when(
        () => portal.authenticator,
      ).thenReturn(InMemorySessionAuthenticator.create());
      when(
        () => portal.login(
          email: any(named: 'email'),
          password: any(named: 'password'),
        ),
      ).thenAnswer(
        (_) async => PortalSession(
          tokens: const TokenPair(
            accessToken: 'a',
            refreshToken: 'r',
            expiresIn: 900,
          ),
          me: PortalMe.fromJson(const {
            'identity': {'id': 'i-1', 'displayName': 'Clínica Sol'},
            'organization': {'displayName': 'Clima Norte'},
            'customer': {'id': 'c-1', 'displayName': 'Clínica Sol'},
          }),
        ),
      );
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            authRepositoryProvider.overrideWithValue(repository),
            portalRepositoryProvider.overrideWithValue(portal),
          ],
          child: MaterialApp(
            theme: OrbitTheme.light(),
            home: const LoginScreen(),
          ),
        ),
      );

      await tester.tap(find.text('Sou cliente'));
      await tester.pump();
      await tester.enterText(
        find.byKey(const Key('login.email')),
        'clinica.sol@clima-norte.com',
      );
      await tester.enterText(
        find.byKey(const Key('login.password')),
        'ABCD-EFGH-JKLM',
      );
      await tester.tap(find.byKey(const Key('login.submit')));
      await tester.pump();

      verify(
        () => portal.login(
          email: 'clinica.sol@clima-norte.com',
          password: 'ABCD-EFGH-JKLM',
        ),
      ).called(1);
      verifyNever(
        () => repository.login(
          email: any(named: 'email'),
          password: any(named: 'password'),
          mfaCode: any(named: 'mfaCode'),
        ),
      );
    },
  );
}
