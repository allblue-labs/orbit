/// Propostas e contratação do Orbit Connect (CN-05).
///
/// Espelho de `ConnectProposalReadModel` e `ConnectContractReadModel`.
/// Dinheiro chega como texto decimal ("150.00") e assim fica: o app só
/// formata, nunca calcula — totais e arredondamento são do servidor.
library;

enum ProposalStatus {
  draft,
  sent,
  viewed,
  superseded,
  withdrawn,
  expired,
  declined,
  accepted,
}

ProposalStatus proposalStatusFromWire(Object? value) => switch (value) {
  'DRAFT' => ProposalStatus.draft,
  'SENT' => ProposalStatus.sent,
  'VIEWED' => ProposalStatus.viewed,
  'SUPERSEDED' => ProposalStatus.superseded,
  'WITHDRAWN' => ProposalStatus.withdrawn,
  'EXPIRED' => ProposalStatus.expired,
  'DECLINED' => ProposalStatus.declined,
  _ => ProposalStatus.accepted,
};

const proposalItemKinds = <String, String>{
  'SERVICE': 'Serviço',
  'LABOR': 'Mão de obra',
  'MATERIAL': 'Material',
  'VISIT': 'Visita técnica',
  'FEE': 'Taxa',
};

const paymentMethodLabels = <String, String>{
  'PIX': 'Pix',
  'CREDIT_CARD': 'Cartão de crédito',
  'DEBIT_CARD': 'Cartão de débito',
  'CASH': 'Dinheiro',
  'BANK_SLIP': 'Boleto',
  'BANK_TRANSFER': 'Transferência',
};

const proposalDeclineReasons = <String, String>{
  'PRICE': 'Preço acima do esperado',
  'TIMING': 'Prazo ou disponibilidade',
  'SCOPE': 'Não atende o que preciso',
  'CHOSE_ANOTHER': 'Escolhi outra empresa',
  'GAVE_UP': 'Não vou mais fazer o serviço',
  'OTHER': 'Outro motivo',
};

String? _s(Object? value) => value is String ? value : null;
DateTime? _date(Object? value) =>
    value is String ? DateTime.tryParse(value)?.toLocal() : null;

/// "1234.5" → "R$ 1.234,50". Só texto: sem `double`, sem perda.
String formatBrl(String value) {
  final negative = value.startsWith('-');
  final parts = value.replaceFirst('-', '').split('.');
  final integer = parts.first.isEmpty ? '0' : parts.first;
  final fraction = ('${parts.length > 1 ? parts[1] : ''}00').substring(0, 2);
  final grouped = integer.replaceAllMapped(
    RegExp(r'\B(?=(\d{3})+(?!\d))'),
    (_) => '.',
  );
  return '${negative ? '-' : ''}R\$ $grouped,$fraction';
}

/// "1.500" → "1,5" (quantidade para leitura).
String formatQuantity(String value) {
  final trimmed = value.contains('.')
      ? value.replaceFirst(RegExp(r'\.?0+$'), '')
      : value;
  return trimmed.replaceAll('.', ',');
}

class ProposalTotals {
  const ProposalTotals({
    required this.subtotal,
    required this.feesTotal,
    required this.discount,
    required this.total,
  });

  factory ProposalTotals.fromJson(Map<String, dynamic> json) => ProposalTotals(
    subtotal: _s(json['subtotal']) ?? '0.00',
    feesTotal: _s(json['feesTotal']) ?? '0.00',
    discount: _s(json['discount']) ?? '0.00',
    total: _s(json['total']) ?? '0.00',
  );

  final String subtotal;
  final String feesTotal;
  final String discount;
  final String total;
}

class ProposalItem {
  const ProposalItem({
    required this.position,
    required this.kind,
    required this.description,
    required this.unit,
    required this.quantity,
    required this.unitPrice,
    required this.discount,
    required this.total,
  });

  factory ProposalItem.fromJson(Map<String, dynamic> json) => ProposalItem(
    position: (json['position'] as num?)?.toInt() ?? 0,
    kind: _s(json['kind']) ?? 'SERVICE',
    description: _s(json['description']) ?? '',
    unit: _s(json['unit']) ?? 'UN',
    quantity: _s(json['quantity']) ?? '0',
    unitPrice: _s(json['unitPrice']) ?? '0.00',
    discount: _s(json['discount']) ?? '0.00',
    total: _s(json['total']) ?? '0.00',
  );

  final int position;
  final String kind;
  final String description;
  final String unit;
  final String quantity;
  final String unitPrice;
  final String discount;
  final String total;
}

class ProposalEvent {
  const ProposalEvent({
    required this.action,
    required this.label,
    required this.createdAt,
  });

  factory ProposalEvent.fromJson(Map<String, dynamic> json) => ProposalEvent(
    action: _s(json['action']) ?? '',
    label: _s(json['label']) ?? '',
    createdAt: _date(json['createdAt']) ?? DateTime.now(),
  );

  final String action;
  final String label;
  final DateTime createdAt;
}

class ProposalIssue {
  const ProposalIssue({required this.field, required this.message});

  factory ProposalIssue.fromJson(Map<String, dynamic> json) => ProposalIssue(
    field: _s(json['field']) ?? '',
    message: _s(json['message']) ?? '',
  );

  final String field;
  final String message;
}

class ConnectProposal {
  const ConnectProposal({
    required this.id,
    required this.opportunityId,
    required this.requestId,
    required this.requestCode,
    required this.companyLabel,
    required this.version,
    required this.kind,
    required this.status,
    required this.statusLabel,
    required this.current,
    required this.acceptable,
    required this.title,
    required this.summary,
    required this.totals,
    required this.discountReason,
    required this.items,
    required this.paymentTerms,
    required this.paymentMethods,
    required this.maxInstallments,
    required this.validUntil,
    required this.earliestStartDate,
    required this.availabilityNote,
    required this.estimatedDuration,
    required this.warrantyDays,
    required this.warrantyTerms,
    required this.materialsIncluded,
    required this.materialsNote,
    required this.notes,
    required this.limitations,
    required this.contentHash,
    required this.sentAt,
    required this.declineReason,
    required this.adjustmentRequestedAt,
    required this.rowVersion,
    required this.events,
    required this.sendIssues,
  });

  factory ConnectProposal.fromJson(Map<String, dynamic> json) {
    List<Map<String, dynamic>> list(Object? value) => [
      for (final entry in (value as List?) ?? const [])
        (entry as Map).cast<String, dynamic>(),
    ];
    return ConnectProposal(
      id: json['id'] as String,
      opportunityId: _s(json['opportunityId']) ?? '',
      requestId: _s(json['requestId']) ?? '',
      requestCode: _s(json['requestCode']) ?? '',
      companyLabel: _s(json['companyLabel']) ?? 'Empresa',
      version: (json['version'] as num?)?.toInt() ?? 1,
      kind: _s(json['kind']) ?? 'SERVICE_QUOTE',
      status: proposalStatusFromWire(json['status']),
      statusLabel: _s(json['statusLabel']) ?? '',
      current: json['current'] == true,
      acceptable: json['acceptable'] == true,
      title: _s(json['title']) ?? '',
      summary: _s(json['summary']),
      totals: ProposalTotals.fromJson(
        (json['totals'] as Map? ?? const {}).cast<String, dynamic>(),
      ),
      discountReason: _s(json['discountReason']),
      items: [
        for (final item in list(json['items'])) ProposalItem.fromJson(item),
      ],
      paymentTerms: _s(json['paymentTerms']),
      paymentMethods: [
        for (final method in (json['paymentMethods'] as List?) ?? const [])
          '$method',
      ],
      maxInstallments: (json['maxInstallments'] as num?)?.toInt(),
      validUntil: _date(json['validUntil']),
      earliestStartDate: _s(json['earliestStartDate']),
      availabilityNote: _s(json['availabilityNote']),
      estimatedDuration: _s(json['estimatedDuration']),
      warrantyDays: (json['warrantyDays'] as num?)?.toInt(),
      warrantyTerms: _s(json['warrantyTerms']),
      materialsIncluded: json['materialsIncluded'] == true,
      materialsNote: _s(json['materialsNote']),
      notes: _s(json['notes']),
      limitations: _s(json['limitations']),
      contentHash: _s(json['contentHash']),
      sentAt: _date(json['sentAt']),
      declineReason: _s(json['declineReason']),
      adjustmentRequestedAt: _date(json['adjustmentRequestedAt']),
      rowVersion: (json['rowVersion'] as num?)?.toInt() ?? 1,
      events: [
        for (final event in list(json['events'])) ProposalEvent.fromJson(event),
      ],
      sendIssues: [
        for (final issue in list(json['sendIssues']))
          ProposalIssue.fromJson(issue),
      ],
    );
  }

  final String id;
  final String opportunityId;
  final String requestId;
  final String requestCode;
  final String companyLabel;
  final int version;
  final String kind;
  final ProposalStatus status;
  final String statusLabel;
  final bool current;
  final bool acceptable;
  final String title;
  final String? summary;
  final ProposalTotals totals;
  final String? discountReason;
  final List<ProposalItem> items;
  final String? paymentTerms;
  final List<String> paymentMethods;
  final int? maxInstallments;
  final DateTime? validUntil;
  final String? earliestStartDate;
  final String? availabilityNote;
  final String? estimatedDuration;
  final int? warrantyDays;
  final String? warrantyTerms;
  final bool materialsIncluded;
  final String? materialsNote;
  final String? notes;
  final String? limitations;
  final String? contentHash;
  final DateTime? sentAt;
  final String? declineReason;
  final DateTime? adjustmentRequestedAt;
  final int rowVersion;
  final List<ProposalEvent> events;
  final List<ProposalIssue> sendIssues;

  bool get live =>
      status == ProposalStatus.sent || status == ProposalStatus.viewed;
  bool get isVisit => kind == 'TECHNICAL_VISIT';
  String get kindLabel => isVisit ? 'Visita técnica' : 'Orçamento de serviço';

  /// Conteúdo editável (rascunho da empresa).
  Map<String, Object?> toContent() => {
    'kind': kind,
    'title': title,
    'summary': summary,
    'items': [
      for (final item in items)
        {
          'kind': item.kind,
          'description': item.description,
          'unit': item.unit,
          'quantity': item.quantity,
          'unitPrice': item.unitPrice,
          if (item.discount != '0.00') 'discount': item.discount,
        },
    ],
    'discount': totals.discount == '0.00' ? null : totals.discount,
    'discountReason': discountReason,
    'paymentTerms': paymentTerms,
    'paymentMethods': paymentMethods,
    'maxInstallments': maxInstallments,
    'validUntil': validUntil?.toUtc().toIso8601String(),
    'earliestStartDate': earliestStartDate,
    'availabilityNote': availabilityNote,
    'estimatedDuration': estimatedDuration,
    'warrantyDays': warrantyDays,
    'warrantyTerms': warrantyTerms,
    'materialsIncluded': materialsIncluded,
    'materialsNote': materialsNote,
    'notes': notes,
    'limitations': limitations,
  };
}

class ProposalPreview {
  const ProposalPreview({
    required this.valid,
    required this.sendable,
    required this.issues,
    required this.totals,
  });

  factory ProposalPreview.fromJson(Map<String, dynamic> json) {
    final issues = [
      for (final key in const ['issues', 'sendIssues'])
        for (final issue in (json[key] as List?) ?? const [])
          ProposalIssue.fromJson((issue as Map).cast<String, dynamic>()),
    ];
    return ProposalPreview(
      valid: json['valid'] == true,
      sendable: json['sendable'] == true,
      issues: issues,
      totals: ProposalTotals.fromJson(
        (json['totals'] as Map? ?? const {}).cast<String, dynamic>(),
      ),
    );
  }

  final bool valid;
  final bool sendable;
  final List<ProposalIssue> issues;
  final ProposalTotals totals;
}

class ContractContact {
  const ContractContact({
    required this.fullName,
    required this.email,
    required this.phone,
    required this.address,
    required this.redacted,
  });

  factory ContractContact.fromJson(Map<String, dynamic> json) =>
      ContractContact(
        fullName: _s(json['fullName']),
        email: _s(json['email']),
        phone: _s(json['phone']),
        address: (json['address'] as Map?)?.cast<String, dynamic>(),
        redacted: json['redacted'] == true,
      );

  final String? fullName;
  final String? email;
  final String? phone;
  final Map<String, dynamic>? address;
  final bool redacted;

  String get addressLine {
    final a = address;
    if (a == null) return '';
    return [
      '${a['street'] ?? ''}, ${a['number'] ?? ''}',
      a['complement'],
      a['district'],
      '${a['city'] ?? ''}/${a['state'] ?? ''}',
    ].whereType<String>().where((part) => part.trim().isNotEmpty).join(' · ');
  }
}

class ConnectContract {
  const ConnectContract({
    required this.id,
    required this.opportunityId,
    required this.requestId,
    required this.proposalId,
    required this.requestCode,
    required this.proposalTitle,
    required this.proposalVersion,
    required this.companyLabel,
    required this.status,
    required this.stage,
    required this.stageLabel,
    required this.total,
    required this.acceptedAt,
    required this.scheduledFor,
    required this.contact,
    required this.events,
    required this.erpStatus,
    required this.erpQuoteId,
    required this.erpOperationId,
    required this.erpCustomerReused,
  });

  factory ConnectContract.fromJson(Map<String, dynamic> json) {
    final erp = (json['erp'] as Map?)?.cast<String, dynamic>();
    return ConnectContract(
      id: json['id'] as String,
      opportunityId: _s(json['opportunityId']) ?? '',
      requestId: _s(json['requestId']) ?? '',
      proposalId: _s(json['proposalId']) ?? '',
      requestCode: _s(json['requestCode']) ?? '',
      proposalTitle: _s(json['proposalTitle']) ?? '',
      proposalVersion: (json['proposalVersion'] as num?)?.toInt() ?? 1,
      companyLabel: _s(json['companyLabel']) ?? 'Empresa',
      status: _s(json['status']) ?? 'ACTIVE',
      stage: _s(json['stage']) ?? 'CONTRACTED',
      stageLabel: _s(json['stageLabel']) ?? '',
      total: _s(json['total']) ?? '0.00',
      acceptedAt: _date(json['acceptedAt']) ?? DateTime.now(),
      scheduledFor: _date(json['scheduledFor']),
      contact: json['contact'] is Map
          ? ContractContact.fromJson(
              (json['contact'] as Map).cast<String, dynamic>(),
            )
          : null,
      events: [
        for (final event in (json['events'] as List?) ?? const [])
          ProposalEvent.fromJson((event as Map).cast<String, dynamic>()),
      ],
      erpStatus: _s(erp?['status']),
      erpQuoteId: _s(erp?['quoteId']),
      erpOperationId: _s(erp?['operationId']),
      erpCustomerReused: erp?['customerReused'] == true,
    );
  }

  final String id;
  final String opportunityId;
  final String requestId;
  final String proposalId;
  final String requestCode;
  final String proposalTitle;
  final int proposalVersion;
  final String companyLabel;
  final String status;
  final String stage;
  final String stageLabel;
  final String total;
  final DateTime acceptedAt;
  final DateTime? scheduledFor;
  final ContractContact? contact;
  final List<ProposalEvent> events;
  final String? erpStatus;
  final String? erpQuoteId;
  final String? erpOperationId;
  final bool erpCustomerReused;

  bool get active => status == 'ACTIVE';
  bool get converted => erpStatus == 'DONE';
}

/// Dados que o consumidor confirma e autoriza no aceite.
class ContractContactInput {
  const ContractContactInput({
    required this.fullName,
    required this.phone,
    required this.street,
    required this.number,
    required this.district,
    required this.city,
    required this.state,
    required this.postalCode,
    this.complement,
  });

  final String fullName;
  final String phone;
  final String street;
  final String number;
  final String? complement;
  final String district;
  final String city;
  final String state;
  final String postalCode;

  Map<String, Object?> toJson() => {
    'fullName': fullName.trim(),
    'phone': phone.trim(),
    'address': {
      'street': street.trim(),
      'number': number.trim(),
      if (complement != null && complement!.trim().isNotEmpty)
        'complement': complement!.trim(),
      'district': district.trim(),
      'city': city.trim(),
      'state': state.trim().toUpperCase(),
      'postalCode': postalCode.trim(),
    },
  };
}
