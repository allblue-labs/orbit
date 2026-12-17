/// Leitura de `GET /connect/config` — transporte do shell público (CN-01).
library;

import 'package:dio/dio.dart';

import '../contracts/party_contracts.dart';

/// Lê `/connect/config`. Separado para os testes trocarem a fonte.
abstract interface class ConnectConfigSource {
  /// `null` quando o servidor diz que o Connect está desligado (404).
  Future<ConnectConfig?> fetch();
}

class HttpConnectConfigSource implements ConnectConfigSource {
  HttpConnectConfigSource(this._dio);

  /// Cliente próprio, sem credencial alguma: a configuração é pública.
  factory HttpConnectConfigSource.create(String apiBaseUrl) =>
      HttpConnectConfigSource(
        Dio(
          BaseOptions(
            baseUrl: apiBaseUrl,
            connectTimeout: const Duration(seconds: 4),
            receiveTimeout: const Duration(seconds: 4),
          ),
        ),
      );

  final Dio _dio;

  @override
  Future<ConnectConfig?> fetch() async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/connect/config',
      options: Options(
        validateStatus: (status) => status == 200 || status == 404,
      ),
    );
    if (response.statusCode == 404) return null;
    final data = (response.data?['data'] as Map?)?.cast<String, dynamic>();
    if (data == null) throw const FormatException('connect config');
    return ConnectConfig.fromJson(data);
  }
}
