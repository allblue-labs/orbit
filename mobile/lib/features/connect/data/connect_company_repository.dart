/// A presença da empresa no Connect, vista da Área do proprietário (CN-02).
///
/// Usa o cliente de gestão móvel (`x-orbit-mobile-management`), o mesmo das
/// outras áreas do proprietário: o servidor confere papel, permissão,
/// capacidade do plano e unidade em cada chamada. Nada aqui decide
/// elegibilidade ou visibilidade — o app só mostra o que o servidor diz.
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/orbit_interceptors.dart';
import '../../owner/data/owner_repository.dart';

final connectCompanyRepositoryProvider = Provider<ConnectCompanyRepository>(
  (ref) => ConnectCompanyRepository(ref.watch(ownerRepositoryProvider)),
);

/// Elegibilidade e, se houver, o resumo do perfil da unidade ativa.
final connectCompanyEligibilityProvider = FutureProvider.autoDispose<OwnerRow>(
  (ref) => ref.watch(connectCompanyRepositoryProvider).eligibility(),
);

/// Taxonomia HVAC-R vigente (pública, mas lida pelo mesmo cliente).
final connectTaxonomyProvider = FutureProvider<ConnectTaxonomy>(
  (ref) async => ConnectTaxonomy(
    await ref.watch(connectCompanyRepositoryProvider).taxonomy(),
  ),
);

final connectRegionsProvider = FutureProvider.autoDispose<List<OwnerRow>>(
  (ref) => ref.watch(connectCompanyRepositoryProvider).regions(),
);

class ConnectCompanyRepository {
  const ConnectCompanyRepository(this._owner);
  final OwnerRepository _owner;

  static const _base = '/connect/company';

  Future<OwnerRow> eligibility() => _owner.read('$_base/eligibility');
  Future<OwnerRow> profile() => _owner.read('$_base/profile');
  Future<OwnerRow> taxonomy() => _owner.read('/connect/taxonomy');
  Future<List<OwnerRow>> regions() => _owner.options('$_base/regions');
  Future<OwnerRow> preview() => _owner.read('$_base/profile/preview');
  Future<List<OwnerRow>> history() => _owner.options('$_base/profile/history');

  /* CN-03 — oportunidades recebidas. */

  static const _inbox = '/connect/company/opportunities';

  /// Página da caixa (mais recentes primeiro), com filtro opcional.
  Future<({List<OwnerRow> items, String? nextCursor})> opportunities({
    String? status,
    String? cursor,
  }) async {
    final query = [
      if (status != null) 'status=$status',
      if (cursor != null) 'cursor=${Uri.encodeQueryComponent(cursor)}',
    ].join('&');
    final page = await _owner.read(query.isEmpty ? _inbox : '$_inbox?$query');
    return (
      items: ownerRows(page['items']),
      nextCursor: page['nextCursor'] as String?,
    );
  }

  /// Abre (registra a visualização) e traz histórico e fotos.
  Future<OwnerRow> opportunity(String id) => _owner.read('$_inbox/$id');

  Future<OwnerRow> acknowledge(String id, int version, String key) =>
      _owner.write(
        'POST',
        '$_inbox/$id/acknowledge',
        input: {'expectedVersion': version},
        headers: {'Idempotency-Key': key},
      );

  Future<OwnerRow> decline(
    String id,
    int version,
    String reason,
    String? note,
    String key,
  ) => _owner.write(
    'POST',
    '$_inbox/$id/decline',
    input: {
      'expectedVersion': version,
      'reason': reason,
      if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
    },
    headers: {'Idempotency-Key': key},
  );

  Future<List<int>> photo(String contentPath) =>
      _owner.managementBytes(contentPath);

  /// Adesão voluntária: cria o rascunho. Idempotente no servidor.
  Future<OwnerRow> join() => _owner.write('POST', '$_base/profile');

  Future<OwnerRow> update(int version, OwnerRow changes) => _owner.write(
    'PATCH',
    '$_base/profile',
    input: {...changes, 'expectedVersion': version},
  );

  Future<OwnerRow> setLogo(int version, String dataUri) => _owner.write(
    'PUT',
    '$_base/profile/logo',
    input: {'expectedVersion': version, 'dataUri': dataUri},
  );

  Future<OwnerRow> services(int version, List<OwnerRow> services) =>
      _owner.write(
        'PUT',
        '$_base/profile/services',
        input: {'expectedVersion': version, 'services': services},
      );

  Future<OwnerRow> certifications(int version, List<OwnerRow> items) =>
      _owner.write(
        'PUT',
        '$_base/profile/certifications',
        input: {'expectedVersion': version, 'certifications': items},
      );

  Future<OwnerRow> evidence(String certificationId, String dataUri) =>
      _owner.write(
        'PUT',
        '$_base/profile/certifications/$certificationId/evidence',
        input: {'dataUri': dataUri},
      );

  /// Pontos comerciais: loja (endereço público) ou base (nunca exposta).
  Future<OwnerRow> locations(int version, List<OwnerRow> locations) =>
      _owner.write(
        'PUT',
        '$_base/profile/locations',
        input: {'expectedVersion': version, 'locations': locations},
      );

  Future<OwnerRow> coverage(int version, List<OwnerRow> areas) => _owner.write(
    'PUT',
    '$_base/profile/coverage',
    input: {'expectedVersion': version, 'areas': areas},
  );

  /// `publish`, `pause`, `resume` ou `unpublish`. A chave de idempotência é
  /// gerada por toque: repetir a mesma requisição não duplica a transição.
  Future<OwnerRow> transition(
    String action,
    int version, {
    String? idempotencyKey,
  }) => _owner.write(
    'POST',
    '$_base/profile/$action',
    input: {'expectedVersion': version},
    headers: {
      'Idempotency-Key':
          idempotencyKey ?? RequestContextInterceptor.newRequestId(),
    },
  );
}

/// Leitura tipada da taxonomia — só o que as telas usam.
class ConnectTaxonomy {
  ConnectTaxonomy(this.raw);
  final OwnerRow raw;

  List<({String code, String label})> axis(String key) => [
    for (final item in ownerRows(raw[key]))
      if (item['deprecated'] != true)
        (
          code: item['code'] as String? ?? '',
          label: item['label'] as String? ?? '',
        ),
  ];

  List<({String code, String label})> get specialties => axis('specialties');
  List<({String code, String label})> get segments => axis('segments');
  List<({String code, String label})> get commercialModes =>
      axis('commercialModes');
  List<({String code, String label})> get certificationKinds =>
      axis('certificationKinds');
  List<({String code, String label})> get equipmentTypes =>
      axis('equipmentTypes');
  List<String> get brandColors => ownerValues(raw['brandColors']);

  List<({String code, String label, List<String> equipmentTypes})>
  get services => [
    for (final item in ownerRows(raw['services']))
      if (item['deprecated'] != true)
        (
          code: item['code'] as String? ?? '',
          label: item['label'] as String? ?? '',
          equipmentTypes: ownerValues(item['equipmentTypes']),
        ),
  ];

  String label(String key, String code) =>
      axis(key).where((item) => item.code == code).firstOrNull?.label ?? code;
}

/// Rótulos em PT-BR dos itens que faltam para publicar.
const connectMissingLabels = {
  'displayName': 'Nome comercial',
  'description': 'Descrição com pelo menos 30 caracteres',
  'specialties': 'Ao menos uma especialidade',
  'services': 'Ao menos um serviço no catálogo',
  'businessHours': 'Horários de atendimento',
  'coverage': 'Área de atendimento',
  'storefront': 'Endereço da loja',
};

String connectStatusLabel(Object? status) => switch (status) {
  'PUBLISHED' => 'Publicado',
  'PAUSED' => 'Pausado',
  'UNPUBLISHED' => 'Despublicado',
  _ => 'Rascunho',
};

String connectEligibilityReason(Object? reason) => switch (reason) {
  'SUBSCRIPTION_INACTIVE' => 'A assinatura ou o teste não está vigente.',
  'PLAN_EXCLUDES_CONNECT' => 'O plano atual não inclui o Orbit Connect.',
  'ORGANIZATION_SUSPENDED' => 'A empresa está suspensa.',
  'ORGANIZATION_CLOSED' => 'A empresa foi encerrada.',
  'UNIT_INACTIVE' => 'A unidade está inativa.',
  _ => 'A empresa não está elegível ao Orbit Connect agora.',
};
