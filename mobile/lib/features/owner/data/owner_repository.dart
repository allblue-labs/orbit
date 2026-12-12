import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers.dart';
import '../../../core/network/orbit_api_client.dart';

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

  Future<void> remove(String path) async {
    await _client.delete<Object?>(path);
  }
}
