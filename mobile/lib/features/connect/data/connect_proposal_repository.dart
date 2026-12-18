/// Propostas e contratação do Orbit Connect (CN-05), dos dois lados.
///
/// Consumidor: cliente do Party (visitante consulta e negocia; contratar
/// exige conta). Empresa: gestão móvel do proprietário, com as permissões
/// `connect.proposal.manage` e `connect.contract.convert`. Toda regra
/// (estado, validade, versão vigente, elegibilidade) é do servidor.
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/contracts/connect_proposal_contracts.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/network/party_client.dart';
import '../../owner/data/owner_repository.dart';
import '../application/party_controller.dart';

/// Rede mínima de cada lado; testes trocam por um falso.
abstract interface class ProposalTransport {
  Future<Map<String, dynamic>> get(String path, [Map<String, Object?>? query]);
  Future<Map<String, dynamic>> send(
    String method,
    String path, {
    Map<String, Object?> body,
    String? idempotencyKey,
  });
}

class PartyProposalTransport implements ProposalTransport {
  const PartyProposalTransport(this._client);
  final PartyClient _client;

  @override
  Future<Map<String, dynamic>> get(
    String path, [
    Map<String, Object?>? query,
  ]) => _client.send('GET', path, query: query);

  @override
  Future<Map<String, dynamic>> send(
    String method,
    String path, {
    Map<String, Object?> body = const {},
    String? idempotencyKey,
  }) => _client.send(method, path, data: body, idempotencyKey: idempotencyKey);
}

class CompanyProposalTransport implements ProposalTransport {
  const CompanyProposalTransport(this._owner);
  final OwnerRepository _owner;

  @override
  Future<Map<String, dynamic>> get(String path, [Map<String, Object?>? query]) {
    final entries = [
      for (final entry in (query ?? const {}).entries)
        if (entry.value != null)
          '${entry.key}=${Uri.encodeQueryComponent('${entry.value}')}',
    ];
    return _owner.read(entries.isEmpty ? path : '$path?${entries.join('&')}');
  }

  @override
  Future<Map<String, dynamic>> send(
    String method,
    String path, {
    Map<String, Object?> body = const {},
    String? idempotencyKey,
  }) async {
    if (method == 'DELETE') {
      await _owner.remove(path);
      return const {};
    }
    return _owner.write(
      method,
      path,
      input: body,
      headers: idempotencyKey == null
          ? null
          : {'Idempotency-Key': idempotencyKey},
    );
  }
}

List<Map<String, dynamic>> _items(Map<String, dynamic> json) => [
  for (final entry in (json['items'] as List?) ?? const [])
    (entry as Map).cast<String, dynamic>(),
];

class ConnectProposalRepository {
  const ConnectProposalRepository(this.transport);
  final ProposalTransport transport;

  /* ---------------------------- Consumidor ---------------------------- */

  Future<List<ConnectProposal>> partyList({String? requestId}) async => [
    for (final item in _items(
      await transport.get('/connect/proposals', {'requestId': ?requestId}),
    ))
      ConnectProposal.fromJson(item),
  ];

  /// Abrir marca como visualizada.
  Future<ConnectProposal> partyDetail(String id) async =>
      ConnectProposal.fromJson(await transport.get('/connect/proposals/$id'));

  Future<ConnectProposal> decline(
    String id, {
    required String reason,
    String? note,
  }) async => ConnectProposal.fromJson(
    await transport.send(
      'POST',
      '/connect/proposals/$id/decline',
      body: {
        'reason': reason,
        if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
      },
    ),
  );

  /// Pedido de ajuste: vira mensagem da conversa, ligada à versão.
  Future<ConnectProposal> requestAdjustment(
    String id, {
    required String body,
    required String idempotencyKey,
  }) async => ConnectProposal.fromJson(
    await transport.send(
      'POST',
      '/connect/proposals/$id/adjustments',
      body: {'body': body.trim()},
      idempotencyKey: idempotencyKey,
    ),
  );

  /// Aceite: a chave vem de quem chama e é reutilizada na nova tentativa.
  Future<({ConnectContract contract, bool replayed})> accept(
    String id, {
    required String contentHash,
    required ContractContactInput contact,
    required String idempotencyKey,
  }) async {
    final response = await transport.send(
      'POST',
      '/connect/proposals/$id/accept',
      body: {
        'contentHash': contentHash,
        'confirmed': true,
        'shareContact': true,
        ...contact.toJson(),
      },
      idempotencyKey: idempotencyKey,
    );
    return (
      contract: ConnectContract.fromJson(
        (response['contract'] as Map).cast<String, dynamic>(),
      ),
      replayed: response['replayed'] == true,
    );
  }

  Future<List<ConnectContract>> partyContracts({String? requestId}) async => [
    for (final item in _items(
      await transport.get('/connect/contracts', {'requestId': ?requestId}),
    ))
      ConnectContract.fromJson(item),
  ];

  /* ------------------------------ Empresa ----------------------------- */

  Future<List<ConnectProposal>> companyList(String opportunityId) async => [
    for (final item in _items(
      await transport.get(
        '/connect/company/opportunities/$opportunityId/proposals',
      ),
    ))
      ConnectProposal.fromJson(item),
  ];

  Future<ConnectProposal> createDraft(
    String opportunityId, {
    bool fromLatest = false,
  }) async => ConnectProposal.fromJson(
    await transport.send(
      'POST',
      '/connect/company/opportunities/$opportunityId/proposals',
      body: {'fromLatest': fromLatest},
    ),
  );

  Future<ConnectProposal> updateDraft(
    String id, {
    required int expectedRowVersion,
    required Map<String, Object?> content,
  }) async => ConnectProposal.fromJson(
    await transport.send(
      'PATCH',
      '/connect/company/proposals/$id',
      body: {'expectedRowVersion': expectedRowVersion, 'content': content},
    ),
  );

  Future<void> deleteDraft(String id) =>
      transport.send('DELETE', '/connect/company/proposals/$id');

  Future<ProposalPreview> preview(Map<String, Object?> content) async =>
      ProposalPreview.fromJson(
        await transport.send(
          'POST',
          '/connect/company/proposals/preview',
          body: content,
        ),
      );

  Future<ConnectProposal> sendProposal(String id) async =>
      ConnectProposal.fromJson(
        await transport.send('POST', '/connect/company/proposals/$id/send'),
      );

  Future<ConnectProposal> withdraw(String id, {String? reason}) async =>
      ConnectProposal.fromJson(
        await transport.send(
          'POST',
          '/connect/company/proposals/$id/withdraw',
          body: {
            if (reason != null && reason.trim().isNotEmpty) 'reason': reason,
          },
        ),
      );

  Future<List<ConnectContract>> companyContracts(String opportunityId) async =>
      [
        for (final item in _items(
          await transport.get('/connect/company/contracts', {
            'opportunityId': opportunityId,
          }),
        ))
          ConnectContract.fromJson(item),
      ];

  Future<ConnectContract> stage(
    String id, {
    required String action,
    DateTime? scheduledFor,
  }) async => ConnectContract.fromJson(
    await transport.send(
      'POST',
      '/connect/company/contracts/$id/stage',
      body: {
        'action': action,
        if (scheduledFor != null)
          'scheduledFor': scheduledFor.toUtc().toIso8601String(),
      },
    ),
  );

  Future<ConnectContract> convert(
    String id, {
    required bool createOperation,
  }) async => ConnectContract.fromJson(
    await transport.send(
      'POST',
      '/connect/company/contracts/$id/erp-conversion',
      body: {'createOperation': createOperation},
    ),
  );
}

final partyProposalRepositoryProvider = Provider<ConnectProposalRepository>(
  (ref) => ConnectProposalRepository(
    PartyProposalTransport(ref.watch(partyClientProvider)),
  ),
);

final companyProposalRepositoryProvider = Provider<ConnectProposalRepository>(
  (ref) => ConnectProposalRepository(
    CompanyProposalTransport(ref.watch(ownerRepositoryProvider)),
  ),
);

/// Propostas recebidas (de uma solicitação ou todas). Sem sessão: nenhuma.
final partyProposalsProvider = FutureProvider.autoDispose
    .family<List<ConnectProposal>, String?>((ref, requestId) async {
      ref.watch(partyControllerProvider);
      if (!await ref.watch(partyClientProvider).hasSession()) return const [];
      try {
        return await ref
            .watch(partyProposalRepositoryProvider)
            .partyList(requestId: requestId);
      } on OrbitException catch (error) {
        // Etapa desligada (404) ou sessão expirada: nada a mostrar.
        if (error.isUnauthorized || error.isNotFound) return const [];
        rethrow;
      }
    });

final partyContractsProvider = FutureProvider.autoDispose
    .family<List<ConnectContract>, String?>((ref, requestId) async {
      ref.watch(partyControllerProvider);
      if (!await ref.watch(partyClientProvider).hasSession()) return const [];
      try {
        return await ref
            .watch(partyProposalRepositoryProvider)
            .partyContracts(requestId: requestId);
      } on OrbitException catch (error) {
        if (error.isUnauthorized || error.isNotFound) return const [];
        rethrow;
      }
    });

final companyProposalsProvider = FutureProvider.autoDispose
    .family<List<ConnectProposal>, String>(
      (ref, opportunityId) => ref
          .watch(companyProposalRepositoryProvider)
          .companyList(opportunityId),
    );

final companyContractsProvider = FutureProvider.autoDispose
    .family<List<ConnectContract>, String>(
      (ref, opportunityId) => ref
          .watch(companyProposalRepositoryProvider)
          .companyContracts(opportunityId),
    );
