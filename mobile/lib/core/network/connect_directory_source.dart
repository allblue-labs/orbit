/// Leitura pública do diretório do Connect (CN-02): marcadores da área
/// visível e perfil publicado. Sem credencial alguma — visitante navega sem
/// cadastro, e nenhum token (da equipe ou do Party) vai para estas rotas.
library;

import 'package:dio/dio.dart';

import '../contracts/connect_directory_contracts.dart';

/// Separado para os testes trocarem a fonte.
abstract interface class ConnectDirectorySource {
  /// Perfis publicados e elegíveis na área `bbox` (`minLng,minLat,maxLng,maxLat`).
  Future<ConnectViewport> viewport(String bbox, {String? service});

  /// `null` quando o perfil não está visível (despublicado, pausado,
  /// inelegível ou inexistente: o servidor não distingue).
  Future<ConnectPublicProfile?> profile(String slug);
}

/// O servidor recusou a área (larga demais): o mapa pede para aproximar.
class ConnectViewportTooLarge implements Exception {
  const ConnectViewportTooLarge();
}

class HttpConnectDirectorySource implements ConnectDirectorySource {
  HttpConnectDirectorySource(this._dio);

  factory HttpConnectDirectorySource.create(String apiBaseUrl) =>
      HttpConnectDirectorySource(
        Dio(
          BaseOptions(
            baseUrl: apiBaseUrl,
            connectTimeout: const Duration(seconds: 6),
            receiveTimeout: const Duration(seconds: 8),
          ),
        ),
      );

  final Dio _dio;

  @override
  Future<ConnectViewport> viewport(String bbox, {String? service}) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/connect/discovery/viewport',
      queryParameters: {'bbox': bbox, 'service': ?service},
      options: Options(
        validateStatus: (status) => status == 200 || status == 400,
      ),
    );
    if (response.statusCode == 400) {
      final error = (response.data?['error'] as Map?)?['code'];
      if (error == 'CONNECT_VIEWPORT_TOO_LARGE') {
        throw const ConnectViewportTooLarge();
      }
      throw const FormatException('connect viewport');
    }
    return ConnectViewport.fromJson(response.data?['data']);
  }

  @override
  Future<ConnectPublicProfile?> profile(String slug) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/connect/profiles/${Uri.encodeComponent(slug)}',
      options: Options(
        validateStatus: (status) => status == 200 || status == 404,
      ),
    );
    if (response.statusCode == 404) return null;
    final data = response.data?['data'];
    if (data is! Map) throw const FormatException('connect profile');
    return ConnectPublicProfile.fromJson(data);
  }
}
