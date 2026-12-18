import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/network/orbit_api_client.dart';
import '../../customers/data/mobile_quote_repository.dart';

typedef OwnerRow = Map<String, dynamic>;

final ownerRepositoryProvider = Provider<OwnerRepository>((ref) {
  // Dialogs can keep this repository after their caller stops listening.
  // The authenticated runtime, not the last listener, owns its lifetime.
  final scope = ref.watch(
    sessionProvider.select(
      (session) => (
        userId: session?.user.id,
        sessionId: session?.claims.sessionId,
        organizationId: session?.organizationId,
        businessUnitId: session?.businessUnitId,
      ),
    ),
  );
  final client = ref.watch(apiClientProvider).scoped(mobileManagement: true);
  ref.onDispose(client.closeScope);
  return OwnerRepository(client, scope.businessUnitId);
});

final ownerAccessProvider = FutureProvider.autoDispose<OwnerAccess>((
  ref,
) async {
  if (ref.watch(sessionProvider)?.organizationId == null) {
    return const OwnerAccess({}, false);
  }
  final repository = ref.watch(ownerRepositoryProvider);
  final payload = await repository.read('/mobile/owner/access');
  return OwnerAccess(
    ownerValues(payload['areas']).toSet(),
    payload['requiresAuthorization'] == true,
    technicalResponsiblePmoc: payload['technicalResponsiblePmoc'] == true,
  );
});

class OwnerAccess {
  const OwnerAccess(
    this.areas,
    this.requiresAuthorization, {
    this.technicalResponsiblePmoc = false,
  });

  final Set<String> areas;
  final bool requiresAuthorization;

  /// Responsável técnico sem Área do proprietário: o PMOC dele aparece em
  /// Atendimentos, e o servidor só devolve os planos em que ele é o RT.
  final bool technicalResponsiblePmoc;
}

OwnerRow ownerRow(Object? value) => value is OwnerRow ? value : {};
List<OwnerRow> ownerRows(Object? value) =>
    value is List ? value.whereType<OwnerRow>().toList() : [];
List<String> ownerValues(Object? value) =>
    value is List ? value.whereType<String>().toList() : [];

class OwnerPage {
  const OwnerPage(this.rows, {this.nextCursor, this.hasMore = false});

  final List<OwnerRow> rows;
  final String? nextCursor;
  final bool hasMore;
}

class OwnerRepository {
  const OwnerRepository(this._client, this.unitId);

  final OrbitApiClient _client;
  final String? unitId;

  Future<OwnerRow> read(String path) => _client.get<OwnerRow>(path);

  Future<OwnerRow?> readOptional(String path) => _client.get<OwnerRow?>(path);

  Future<({List<int> bytes, String? contentType, String? fileName})>
  pmocContractPdf(String planId) => _client.getBytes(
    url: Uri.parse(
      '/api/v1/pmoc/plans/${Uri.encodeComponent(planId)}/document',
    ),
    headers: const {'x-orbit-mobile-management': '1'},
    isPublic: false,
    maxBytes: 30 * 1024 * 1024,
  );

  Future<({List<int> bytes, String? contentType, String? fileName})> quotePdf(
    String quoteId,
  ) => _client.getBytes(
    url: Uri.parse('/api/v1/quotes/${Uri.encodeComponent(quoteId)}/document'),
    headers: const {'x-orbit-mobile-management': '1'},
    isPublic: false,
    maxBytes: 30 * 1024 * 1024,
  );

  /// Binário privado de gestão (ex.: foto de uma oportunidade do Connect).
  /// `apiPath` já vem da API com o prefixo `/api/v1`.
  Future<List<int>> managementBytes(String apiPath) async =>
      (await _client.getBytes(
        url: Uri.parse(apiPath),
        headers: const {'x-orbit-mobile-management': '1'},
        isPublic: false,
        maxBytes: 6 * 1024 * 1024,
      )).bytes;

  Future<OwnerPage> list(String path, {OwnerRow? query}) async {
    final response = await _client.get<Object?>(path, query: query);
    if (response is List) return OwnerPage(ownerRows(response));
    final payload = ownerRow(response);
    final meta = ownerRow(payload['meta'] ?? payload['pagination']);
    final rows = ownerRows(payload['data']);
    final cursor = payload['nextCursor'] as String?;
    return OwnerPage(
      rows,
      nextCursor: cursor,
      hasMore:
          payload['hasNextPage'] == true ||
          meta['hasNextPage'] == true ||
          (meta['page'] is num &&
              meta['totalPages'] is num &&
              (meta['page'] as num) < (meta['totalPages'] as num)),
    );
  }

  Future<List<OwnerRow>> options(String path, {OwnerRow? query}) async =>
      (await list(path, query: query)).rows;

  Future<OwnerRow> create(String path, OwnerRow input) =>
      _client.post<OwnerRow>(path, body: input);

  Future<({List<int> bytes, String fileName})> operationPeriodPdf(
    String customerId, {
    required String from,
    required String to,
  }) async {
    final accepted = await create(
      '/customers/${Uri.encodeComponent(customerId)}/operation-period/exports',
      {'from': from, 'to': to},
    );
    final exportId = Uri.encodeComponent(accepted['exportId'] as String);
    final elapsed = Stopwatch()..start();
    for (
      var attempt = 0;
      elapsed.elapsed < const Duration(minutes: 5);
      attempt++
    ) {
      await Future<void>.delayed(
        MobileQuoteRepository.exportPollDelay(attempt),
      );
      final status = await read('/document-exports/$exportId');
      final download = ownerRow(status['download']);
      if (status['status'] == 'COMPLETED' && download['url'] is String) {
        final file = await _client.getBytes(
          url: Uri.parse(download['url'] as String),
          isPublic: true,
          maxBytes: 50 * 1024 * 1024,
        );
        return (
          bytes: file.bytes,
          fileName: status['fileName'] as String? ?? 'historico-os.pdf',
        );
      }
      if (status['status'] == 'FAILED') {
        throw OrbitException(
          kind: OrbitErrorKind.http,
          publicMessage: switch (status['errorCode']) {
            'OPERATION_PERIOD_TOO_LARGE' =>
              'O relatório ficou grande demais para um único PDF. Escolha um período menor.',
            'OPERATION_PERIOD_EMPTY' =>
              'Nenhuma ordem de serviço concluída neste período.',
            _ => 'Não foi possível gerar o relatório. Tente novamente.',
          },
        );
      }
    }
    throw const OrbitException(
      kind: OrbitErrorKind.timeout,
      publicMessage:
          'O relatório está demorando mais que o normal. Tente novamente.',
    );
  }

  Future<List<OwnerRow>> commandList(String path, OwnerRow input) async =>
      ownerRows(await _client.post<Object?>(path, body: input));

  Future<void> post(String path, [OwnerRow input = const {}]) async {
    await _client.post<Object?>(path, body: input);
  }

  Future<void> update(String path, OwnerRow input) async {
    await _client.patch<Object?>(path, body: input);
  }

  Future<void> put(String path, OwnerRow input) async {
    await _client.put<Object?>(path, body: input);
  }

  /// Escrita que devolve o recurso atualizado (o Connect responde com o
  /// perfil inteiro). `headers` só para idempotência contratada.
  Future<OwnerRow> write(
    String method,
    String path, {
    OwnerRow input = const {},
    Map<String, String>? headers,
  }) async => ownerRow(switch (method) {
    'POST' => await _client.post<Object?>(path, body: input, headers: headers),
    'PUT' => await _client.put<Object?>(path, body: input),
    'PATCH' => await _client.patch<Object?>(path, body: input),
    'DELETE' => await _client.delete<Object?>(path, headers: headers),
    _ => throw ArgumentError.value(method, 'method'),
  });

  Future<void> remove(String path) async {
    await _client.delete<Object?>(path);
  }
}
