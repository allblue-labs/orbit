/// Contratos das solicitações de serviço do Orbit Connect (CN-03).
///
/// Espelham `/v1/connect/requests/*` e `/v1/connect/request-forms`
/// (OpenAPI `party-connect-v1`). Uma solicitação não é orçamento nem
/// contratação: não há preço, aceite ou execução aqui.
library;

/// Código da taxonomia com o rótulo vigente.
class RequestCoded {
  const RequestCoded(this.code, this.label);

  factory RequestCoded.fromJson(Object? json) {
    final map = _map(json);
    final code = _str(map['code']) ?? '';
    return RequestCoded(code, _str(map['label']) ?? code);
  }

  final String code;
  final String label;
}

enum RequestStatus { draft, submitted, cancelled, expired, closed, unknown }

RequestStatus _status(Object? value) => switch (value) {
  'DRAFT' => RequestStatus.draft,
  'SUBMITTED' => RequestStatus.submitted,
  'CANCELLED' => RequestStatus.cancelled,
  'EXPIRED' => RequestStatus.expired,
  'CLOSED' => RequestStatus.closed,
  _ => RequestStatus.unknown,
};

/// Situação de entrega, dita sem rodeio: nunca "entregue" sem empresa.
enum RequestDelivery { notSent, delivered, awaitingDistribution, ended }

RequestDelivery _delivery(Object? value) => switch (value) {
  'DELIVERED' => RequestDelivery.delivered,
  'AWAITING_DISTRIBUTION' => RequestDelivery.awaitingDistribution,
  'ENDED' => RequestDelivery.ended,
  _ => RequestDelivery.notSent,
};

class RequestSite {
  const RequestSite({
    required this.latitude,
    required this.longitude,
    required this.source,
    this.accuracyM,
  });

  factory RequestSite.fromJson(Object? json) {
    final map = _map(json);
    return RequestSite(
      latitude: _num(map['latitude']) ?? 0,
      longitude: _num(map['longitude']) ?? 0,
      source: _str(map['source']) ?? 'MAP_PIN',
      accuracyM: _num(map['accuracyM']),
    );
  }

  final double latitude;
  final double longitude;

  /// `MAP_PIN` (toque no mapa) ou `DEVICE_GPS` (precisão de até 100 m).
  final String source;
  final double? accuracyM;

  Map<String, Object?> toJson() => {
    'latitude': latitude,
    'longitude': longitude,
    'source': source,
    if (source == 'DEVICE_GPS' && accuracyM != null)
      'accuracyM': accuracyM!.round().clamp(1, 100),
  };
}

class RequestAttachment {
  const RequestAttachment({
    required this.id,
    required this.position,
    required this.contentPath,
  });

  factory RequestAttachment.fromJson(Object? json) {
    final map = _map(json);
    return RequestAttachment(
      id: _str(map['id']) ?? '',
      position: _num(map['position'])?.toInt() ?? 0,
      contentPath: _str(map['contentPath']) ?? '',
    );
  }

  final String id;
  final int position;

  /// Caminho na API (`/api/v1/...`): binário privado, só com a sessão.
  final String contentPath;
}

class RequestRecipient {
  const RequestRecipient({
    required this.status,
    required this.statusLabel,
    required this.companyName,
    required this.respondBy,
    required this.declineReason,
    required this.declineNote,
  });

  factory RequestRecipient.fromJson(Object? json) {
    final map = _map(json);
    return RequestRecipient(
      status: _str(map['status']) ?? '',
      statusLabel: _str(map['statusLabel']) ?? '',
      companyName: _str(_map(map['company'])['name']),
      respondBy: _date(map['respondBy']),
      declineReason: _str(map['declineReason']),
      declineNote: _str(map['declineNote']),
    );
  }

  final String status;
  final String statusLabel;
  final String? companyName;
  final DateTime? respondBy;
  final String? declineReason;
  final String? declineNote;
}

class RequestHistoryEntry {
  const RequestHistoryEntry({
    required this.action,
    required this.label,
    required this.at,
  });

  factory RequestHistoryEntry.fromJson(Object? json) {
    final map = _map(json);
    return RequestHistoryEntry(
      action: _str(map['action']) ?? '',
      label: _str(map['label']) ?? '',
      at: _date(map['at']) ?? DateTime.fromMillisecondsSinceEpoch(0),
    );
  }

  final String action;
  final String label;
  final DateTime at;
}

class ConnectServiceRequest {
  const ConnectServiceRequest({
    required this.id,
    required this.code,
    required this.mode,
    required this.status,
    required this.statusLabel,
    required this.closeReason,
    required this.delivery,
    required this.version,
    required this.targetSlug,
    required this.targetName,
    required this.service,
    required this.equipment,
    required this.equipmentCount,
    required this.description,
    required this.details,
    required this.detailLines,
    required this.localityLabel,
    required this.site,
    required this.attachments,
    required this.recipients,
    required this.history,
    required this.allowedActions,
    required this.submittedAt,
    required this.createdAt,
    this.contracted = false,
  });

  factory ConnectServiceRequest.fromJson(Object? json) {
    final map = _map(json);
    final target = _map(map['target']);
    return ConnectServiceRequest(
      id: _str(map['id']) ?? '',
      code: _str(map['code']) ?? '',
      mode: _str(map['mode']) ?? 'DIRECT',
      status: _status(map['status']),
      statusLabel: _str(map['statusLabel']) ?? '',
      closeReason: _str(map['closeReason']),
      delivery: _delivery(map['delivery']),
      contracted: map['contracted'] == true,
      version: _num(map['version'])?.toInt() ?? 1,
      targetSlug: _str(target['slug']),
      targetName: _str(target['name']),
      service: RequestCoded.fromJson(map['service']),
      equipment: map['equipment'] == null
          ? null
          : RequestCoded.fromJson(map['equipment']),
      equipmentCount: _num(map['equipmentCount'])?.toInt(),
      description: _str(map['description']) ?? '',
      details: _map(map['details']),
      detailLines: [
        for (final line in _list(map['detailLines']))
          (
            label: _str(_map(line)['label']) ?? '',
            value: _str(_map(line)['value']) ?? '',
          ),
      ],
      localityLabel: _str(map['localityLabel']),
      site: map['site'] == null ? null : RequestSite.fromJson(map['site']),
      attachments: _list(
        map['attachments'],
      ).map(RequestAttachment.fromJson).toList(),
      recipients: _list(
        map['recipients'],
      ).map(RequestRecipient.fromJson).toList(),
      history: _list(map['history']).map(RequestHistoryEntry.fromJson).toList(),
      allowedActions: {
        for (final action in _list(map['allowedActions']))
          if (action is String) action,
      },
      submittedAt: _date(map['submittedAt']),
      createdAt: _date(map['createdAt']) ?? DateTime.now(),
    );
  }

  final String id;

  /// Protocolo para o consumidor (`CN-AAAA-NNNNNN`).
  final String code;
  final String mode;
  final RequestStatus status;
  final String statusLabel;
  final String? closeReason;
  final RequestDelivery delivery;

  /// CN-05: há contratação ativa (o estado segue `submitted`).
  final bool contracted;
  final int version;
  final String? targetSlug;
  final String? targetName;
  final RequestCoded service;
  final RequestCoded? equipment;
  final int? equipmentCount;
  final String description;
  final Map<String, Object?> details;
  final List<({String label, String value})> detailLines;
  final String? localityLabel;
  final RequestSite? site;
  final List<RequestAttachment> attachments;
  final List<RequestRecipient> recipients;
  final List<RequestHistoryEntry> history;
  final Set<String> allowedActions;
  final DateTime? submittedAt;
  final DateTime createdAt;

  bool get canCancel => allowedActions.contains('CANCEL');
  bool get canSubmit => allowedActions.contains('SUBMIT');
  bool get canEdit => allowedActions.contains('EDIT');
}

class ConnectRequestPage {
  const ConnectRequestPage({required this.items, required this.nextCursor});

  factory ConnectRequestPage.fromJson(Object? json) {
    final map = _map(json);
    return ConnectRequestPage(
      items: _list(map['items']).map(ConnectServiceRequest.fromJson).toList(),
      nextCursor: _str(map['nextCursor']),
    );
  }

  final List<ConnectServiceRequest> items;
  final String? nextCursor;
}

/// Um campo do formulário adaptado à categoria do serviço.
class RequestFormField {
  const RequestFormField({
    required this.key,
    required this.label,
    required this.kind,
    required this.required,
    required this.options,
  });

  factory RequestFormField.fromJson(Object? json) {
    final map = _map(json);
    return RequestFormField(
      key: _str(map['key']) ?? '',
      label: _str(map['label']) ?? '',
      kind: _str(map['kind']) ?? 'SINGLE',
      required: map['required'] == true,
      options: _list(map['options']).map(RequestCoded.fromJson).toList(),
    );
  }

  final String key;
  final String label;

  /// `SINGLE`, `MULTI` ou `BOOLEAN`.
  final String kind;
  final bool required;
  final List<RequestCoded> options;
}

class ConnectRequestForms {
  const ConnectRequestForms({
    required this.version,
    required this.byCategory,
    required this.privacyNotice,
    required this.maxAttachments,
  });

  factory ConnectRequestForms.fromJson(Object? json) {
    final map = _map(json);
    final byCategory = _map(map['byCategory']);
    return ConnectRequestForms(
      version: _num(map['version'])?.toInt() ?? 1,
      byCategory: {
        for (final entry in byCategory.entries)
          entry.key: _list(entry.value).map(RequestFormField.fromJson).toList(),
      },
      privacyNotice: _str(map['privacyNotice']) ?? '',
      maxAttachments: _num(map['maxAttachments'])?.toInt() ?? 4,
    );
  }

  final int version;
  final Map<String, List<RequestFormField>> byCategory;
  final String privacyNotice;
  final int maxAttachments;

  /// Campos comuns quando a categoria não tem formulário próprio.
  List<RequestFormField> fieldsFor(String? category) =>
      byCategory[category] ??
      byCategory['TECHNICAL_PROJECT'] ??
      const <RequestFormField>[];
}

Map<String, Object?> _map(Object? value) =>
    value is Map ? value.cast<String, Object?>() : const {};
List<Object?> _list(Object? value) => value is List ? value : const [];
String? _str(Object? value) =>
    value is String && value.trim().isNotEmpty ? value : null;
double? _num(Object? value) => value is num
    ? value.toDouble()
    : value is String
    ? double.tryParse(value)
    : null;
DateTime? _date(Object? value) =>
    value is String ? DateTime.tryParse(value)?.toLocal() : null;
