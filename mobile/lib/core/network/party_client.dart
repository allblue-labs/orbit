/// Cliente HTTP do Party — separado do cliente profissional.
///
/// Dio próprio, sem o `AuthInterceptor` da equipe e sem o do portal: um token
/// do Party nunca vai para uma rota profissional, e um token profissional
/// nunca vai para cá. O refresh opaco fica no armazenamento seguro, numa chave
/// própria por ambiente; o access token, só em memória.
///
/// A sessão de visitante é **preguiçosa**: navegar no mapa não cria nada. Ela
/// nasce quando o app precisa guardar uma escolha ou abrir uma conta.
library;

import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../config/environment.dart';
import '../contracts/party_contracts.dart';
import '../errors/orbit_exception.dart';
import '../errors/orbit_public_copy.dart';
import '../security/app_attestation.dart';
import 'orbit_interceptors.dart';

abstract interface class PartyCredentialStore {
  Future<String?> readRefresh();
  Future<void> writeRefresh(String value);
  Future<void> clear();
}

class SecurePartyCredentialStore implements PartyCredentialStore {
  SecurePartyCredentialStore(
    OrbitFlavor flavor, {
    FlutterSecureStorage? storage,
  }) : _key = 'orbit.party.refresh.${flavor.name}',
       _storage =
           storage ??
           const FlutterSecureStorage(
             aOptions: AndroidOptions(encryptedSharedPreferences: true),
             iOptions: IOSOptions(
               accessibility: KeychainAccessibility.first_unlock_this_device,
             ),
           );

  final String _key;
  final FlutterSecureStorage _storage;

  @override
  Future<String?> readRefresh() => _storage.read(key: _key);

  @override
  Future<void> writeRefresh(String value) =>
      _storage.write(key: _key, value: value);

  @override
  Future<void> clear() => _storage.delete(key: _key);
}

class PartyClient {
  PartyClient({
    required Dio dio,
    required PartyCredentialStore store,
    required String platform,
    AppAttestation attestation = const PlatformAppAttestation(),
  }) : _dio = dio,
       _store = store,
       _platform = platform,
       _attestation = attestation;

  factory PartyClient.create(OrbitEnvironment environment) {
    final dio = Dio(
      BaseOptions(
        baseUrl: environment.apiBaseUrl,
        connectTimeout: environment.connectTimeout,
        receiveTimeout: environment.receiveTimeout,
        contentType: Headers.jsonContentType,
        validateStatus: (status) => status != null && status < 400,
      ),
    );
    dio.interceptors.addAll([
      RequestContextInterceptor(locale: 'pt-BR', timezone: 'America/Recife'),
      ErrorMappingInterceptor(destination: environment.diagnosticHost),
    ]);
    return PartyClient(
      dio: dio,
      store: SecurePartyCredentialStore(environment.flavor),
      platform: defaultTargetPlatform == TargetPlatform.iOS ? 'IOS' : 'ANDROID',
    );
  }

  final Dio _dio;
  final PartyCredentialStore _store;
  final String _platform;
  final AppAttestation _attestation;
  String? _accessToken;
  Future<bool>? _refreshing;

  /// Existe sessão guardada neste aparelho?
  Future<bool> hasSession() async => (await _store.readRefresh()) != null;

  /// Garante uma sessão (cria a de visitante só se não houver nenhuma).
  Future<void> ensureSession() async {
    if (_accessToken != null) return;
    if (await _refresh()) return;
    final tokens = PartySessionTokens.fromJson(
      await _post('/party/sessions/guest', await _guestRequest()),
    );
    await _adopt(tokens);
  }

  /// Desafio de uso único + prova da plataforma, quando o servidor tem
  /// verificador para ela. Sem prova, o pedido vai sem atestação e o servidor
  /// decide (garantia baixa no modo observe; recusa no modo enforce).
  Future<Map<String, dynamic>> _guestRequest() async {
    final challenge = await _post('/party/attestation/challenges', {
      'platform': _platform,
    });
    final challengeId = challenge['challengeId'];
    final nonce = challenge['nonce'];
    if (challenge['attestationAvailable'] != true ||
        challengeId is! String ||
        nonce is! String) {
      return {'platform': _platform};
    }
    final evidence = await _attestation.attest(nonce);
    if (evidence == null) return {'platform': _platform};
    return {
      'platform': _platform,
      'challengeId': challengeId,
      'nonce': nonce,
      'attestation': evidence.toJson(),
    };
  }

  Future<PartyMe?> meIfAny() async {
    if (!await hasSession() && _accessToken == null) return null;
    try {
      return PartyMe.fromJson(
        await _authorized((o) => _dio.get('/party/me', options: o)),
      );
    } on OrbitException catch (error) {
      if (error.isUnauthorized) {
        await forget();
        return null;
      }
      rethrow;
    }
  }

  Future<PartyMe> savePreferences({
    required MapThemePreference mapTheme,
    String? homeAreaCode,
  }) async {
    await ensureSession();
    return PartyMe.fromJson(
      await _authorized(
        (o) => _dio.put(
          '/party/me/preferences',
          data: {
            'mapTheme': mapThemeToWire(mapTheme),
            'homeAreaCode': homeAreaCode,
          },
          options: o,
        ),
      ),
    );
  }

  Future<PartyAccountChallenge> requestAccountCode(String email) async {
    await ensureSession();
    return PartyAccountChallenge.fromJson(
      await _authorized(
        (o) => _dio.post(
          '/party/accounts/challenges',
          data: {'email': email},
          options: o,
        ),
      ),
    );
  }

  /// Idempotente no servidor: repetir com o mesmo desafio e código devolve o
  /// mesmo resultado, então uma resposta perdida se resolve repetindo.
  Future<PartyAccountCompletion> completeAccount({
    required String challengeId,
    required String code,
    required ConnectConfig config,
  }) async {
    final result = PartyAccountCompletion.fromJson(
      await _authorized(
        (o) => _dio.post(
          '/party/accounts/complete',
          data: {
            'challengeId': challengeId,
            'code': code,
            'termsVersion': config.termsVersion,
            'privacyVersion': config.privacyVersion,
          },
          options: o,
        ),
      ),
    );
    _accessToken = result.accessToken;
    return result;
  }

  /// Chamada autenticada genérica do consumidor (solicitações do CN-03).
  ///
  /// [ensure] cria a sessão de visitante quando não há nenhuma — só para
  /// quem vai gravar algo (criar uma solicitação). Leituras sem sessão
  /// respondem 401 e a tela mostra o estado vazio.
  Future<Map<String, dynamic>> send(
    String method,
    String path, {
    Object? data,
    Map<String, Object?>? query,
    String? idempotencyKey,
    bool ensure = false,
  }) async {
    if (ensure) await ensureSession();
    return _authorized(
      (o) => _dio.request<dynamic>(
        path,
        data: data,
        queryParameters: query,
        options: o.copyWith(
          method: method,
          headers: {
            ...?o.headers,
            if (idempotencyKey != null) 'Idempotency-Key': idempotencyKey,
          },
        ),
      ),
    );
  }

  /// Leitura pública (sem sessão), como os formulários de solicitação.
  Future<Map<String, dynamic>> fetchPublic(String path) async {
    try {
      return _unwrap(await _dio.get<dynamic>(path));
    } on DioException catch (error) {
      throw _mapped(error);
    }
  }

  /// Binário privado (foto da própria solicitação), sem cache.
  Future<Uint8List> bytes(String path) async {
    final response = await _authorizedRaw(
      (o) => _dio.get<List<int>>(
        path,
        options: o.copyWith(responseType: ResponseType.bytes),
      ),
    );
    final data = response.data;
    return data is List<int> ? Uint8List.fromList(data) : Uint8List(0);
  }

  Future<Response<T>> _authorizedRaw<T>(
    Future<Response<T>> Function(Options options) request,
  ) async {
    if (_accessToken == null && !await _refresh()) {
      throw const OrbitException(
        kind: OrbitErrorKind.unauthorized,
        publicMessage: 'Sua sessão expirou. Continue explorando normalmente.',
        status: 401,
        code: 'PARTY_SESSION_INVALID',
      );
    }
    try {
      return await request(_bearer());
    } on DioException catch (error) {
      final mapped = error.error;
      if (mapped is OrbitException &&
          mapped.isUnauthorized &&
          await _refresh()) {
        try {
          return await request(_bearer());
        } on DioException catch (retry) {
          throw _mapped(retry);
        }
      }
      throw _mapped(error);
    }
  }

  /// Eliminação dos dados pessoais deste Party no servidor e no aparelho.
  Future<void> erase() async {
    await _authorized((o) => _dio.delete('/party/me', options: o));
    await forget();
  }

  Future<void> signOut() async {
    try {
      await _authorized((o) => _dio.post('/party/sessions/logout', options: o));
    } on OrbitException {
      // Sair localmente vale mesmo sem rede.
    }
    await forget();
  }

  Future<void> forget() async {
    _accessToken = null;
    await _store.clear();
  }

  Future<Map<String, dynamic>> _authorized(
    Future<Response<dynamic>> Function(Options options) request,
  ) async {
    if (_accessToken == null && !await _refresh()) {
      throw const OrbitException(
        kind: OrbitErrorKind.unauthorized,
        publicMessage: 'Sua sessão expirou. Continue explorando normalmente.',
        status: 401,
        code: 'PARTY_SESSION_INVALID',
      );
    }
    try {
      return _unwrap(await request(_bearer()));
    } on DioException catch (error) {
      final mapped = error.error;
      if (mapped is OrbitException &&
          mapped.isUnauthorized &&
          await _refresh()) {
        try {
          return _unwrap(await request(_bearer()));
        } on DioException catch (retry) {
          throw _mapped(retry);
        }
      }
      throw _mapped(error);
    }
  }

  Options _bearer() =>
      Options(headers: {'Authorization': 'Bearer $_accessToken'});

  /// Uma renovação por vez: chamadas concorrentes esperam a mesma.
  Future<bool> _refresh() {
    return _refreshing ??= () async {
      try {
        final refresh = await _store.readRefresh();
        if (refresh == null) return false;
        try {
          final tokens = PartySessionTokens.fromJson(
            await _post('/party/sessions/refresh', {'refreshToken': refresh}),
          );
          await _adopt(tokens);
          return true;
        } on OrbitException catch (error) {
          if (error.isUnauthorized) await forget();
          return false;
        }
      } finally {
        _refreshing = null;
      }
    }();
  }

  Future<void> _adopt(PartySessionTokens tokens) async {
    _accessToken = tokens.accessToken;
    await _store.writeRefresh(tokens.refreshToken);
  }

  Future<Map<String, dynamic>> _post(String path, Object body) async {
    try {
      return _unwrap(await _dio.post(path, data: body));
    } on DioException catch (error) {
      throw _mapped(error);
    }
  }

  Map<String, dynamic> _unwrap(Response<dynamic> response) {
    if (response.statusCode == 204) return const {};
    final body = response.data;
    if (body is Map && body['data'] is Map) {
      return (body['data'] as Map).cast<String, dynamic>();
    }
    return const {};
  }

  OrbitException _mapped(DioException error) {
    final mapped = error.error;
    if (mapped is OrbitException) return mapped;
    return const OrbitException(
      kind: OrbitErrorKind.network,
      publicMessage: OrbitPublicCopy.offline,
      code: 'NETWORK',
    );
  }
}
