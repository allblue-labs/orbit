/// Contratos das conversas do Orbit Connect (CN-04).
///
/// Espelham `/v1/connect/conversations/*` (consumidor) e
/// `/v1/connect/company/conversations/*` (empresa), contrato versionado 1
/// (`contractVersion`). Uma conversa pertence a uma solicitação e a uma
/// empresa destinatária; não existe conversa solta.
library;

enum ConversationStatus { open, readOnly, closed }

ConversationStatus _status(Object? value) => switch (value) {
  'OPEN' => ConversationStatus.open,
  'READ_ONLY' => ConversationStatus.readOnly,
  _ => ConversationStatus.closed,
};

enum MessageSide { party, company, system }

MessageSide _side(Object? value) => switch (value) {
  'PARTY' => MessageSide.party,
  'COMPANY' => MessageSide.company,
  _ => MessageSide.system,
};

class ConversationAttachment {
  const ConversationAttachment({
    required this.id,
    required this.mimeType,
    required this.byteSize,
    required this.fileName,
    this.pageCount,
  });

  factory ConversationAttachment.fromJson(Object? json) {
    final map = _map(json);
    return ConversationAttachment(
      id: _str(map['id']) ?? '',
      mimeType: _str(map['mimeType']) ?? '',
      byteSize: _int(map['byteSize']) ?? 0,
      fileName: _str(map['fileName']) ?? 'arquivo',
      pageCount: _int(map['pageCount']),
    );
  }

  final String id;
  final String mimeType;
  final int byteSize;
  final String fileName;
  final int? pageCount;

  bool get isImage => mimeType.startsWith('image/');
}

class ConversationMessage {
  const ConversationMessage({
    required this.id,
    required this.seq,
    required this.isSystem,
    required this.side,
    required this.mine,
    required this.senderLabel,
    required this.createdAt,
    this.body,
    this.systemCode,
    this.systemText,
    this.redacted = false,
    this.attachments = const [],
    this.clientKey,
  });

  factory ConversationMessage.fromJson(Object? json) {
    final map = _map(json);
    return ConversationMessage(
      id: _str(map['id']) ?? '',
      seq: _int(map['seq']) ?? 0,
      isSystem: map['kind'] == 'SYSTEM',
      side: _side(map['senderSide']),
      mine: map['mine'] == true,
      senderLabel: _str(map['senderLabel']) ?? '',
      body: _str(map['body']),
      systemCode: _str(map['systemCode']),
      systemText: _str(map['systemText']),
      redacted: map['redacted'] == true,
      attachments: [
        for (final item in _list(map['attachments']))
          ConversationAttachment.fromJson(item),
      ],
      clientKey: _str(map['clientKey']),
      createdAt:
          DateTime.tryParse(_str(map['createdAt']) ?? '')?.toLocal() ??
          DateTime.now(),
    );
  }

  final String id;
  final int seq;
  final bool isSystem;
  final MessageSide side;
  final bool mine;
  final String senderLabel;
  final String? body;
  final String? systemCode;
  final String? systemText;
  final bool redacted;
  final List<ConversationAttachment> attachments;
  final String? clientKey;
  final DateTime createdAt;
}

class ConversationRequestRef {
  const ConversationRequestRef({
    required this.id,
    required this.code,
    required this.serviceLabel,
    required this.status,
  });

  factory ConversationRequestRef.fromJson(Object? json) {
    final map = _map(json);
    return ConversationRequestRef(
      id: _str(map['id']) ?? '',
      code: _str(map['code']) ?? '',
      serviceLabel:
          _str(map['serviceLabel']) ?? _str(map['serviceCode']) ?? 'Serviço',
      status: _str(map['status']) ?? '',
    );
  }

  final String id;
  final String code;
  final String serviceLabel;
  final String status;
}

class ConversationSummary {
  const ConversationSummary({
    required this.id,
    required this.status,
    required this.statusLabel,
    required this.canSend,
    required this.recipientId,
    required this.request,
    required this.counterpartLabel,
    required this.lastSeq,
    required this.unreadCount,
    this.statusReason,
    this.companySlug,
    this.lastMessageAt,
  });

  factory ConversationSummary.fromJson(Object? json) {
    final map = _map(json);
    return ConversationSummary(
      id: _str(map['id']) ?? '',
      status: _status(map['status']),
      statusReason: _str(map['statusReason']),
      statusLabel: _str(map['statusLabel']) ?? '',
      canSend: map['canSend'] == true,
      recipientId: _str(map['recipientId']) ?? '',
      request: ConversationRequestRef.fromJson(map['request']),
      counterpartLabel: _str(map['counterpartLabel']) ?? '',
      companySlug: _str(map['companySlug']),
      lastSeq: _int(map['lastSeq']) ?? 0,
      lastMessageAt: DateTime.tryParse(
        _str(map['lastMessageAt']) ?? '',
      )?.toLocal(),
      unreadCount: _int(map['unreadCount']) ?? 0,
    );
  }

  final String id;
  final ConversationStatus status;
  final String? statusReason;
  final String statusLabel;
  final bool canSend;
  final String recipientId;
  final ConversationRequestRef request;
  final String counterpartLabel;
  final String? companySlug;
  final int lastSeq;
  final DateTime? lastMessageAt;
  final int unreadCount;
}

class ConversationDetail extends ConversationSummary {
  const ConversationDetail({
    required super.id,
    required super.status,
    required super.statusLabel,
    required super.canSend,
    required super.recipientId,
    required super.request,
    required super.counterpartLabel,
    required super.lastSeq,
    required super.unreadCount,
    required this.partyLastReadSeq,
    required this.companyLastReadSeq,
    required this.hiddenMessageCount,
    required this.privacyNotice,
    required this.maxBodyLength,
    required this.maxAttachmentBytes,
    super.statusReason,
    super.companySlug,
    super.lastMessageAt,
  });

  factory ConversationDetail.fromJson(Object? json) {
    final map = _map(json);
    final base = ConversationSummary.fromJson(map);
    final limits = _map(map['limits']);
    return ConversationDetail(
      id: base.id,
      status: base.status,
      statusReason: base.statusReason,
      statusLabel: base.statusLabel,
      canSend: base.canSend,
      recipientId: base.recipientId,
      request: base.request,
      counterpartLabel: base.counterpartLabel,
      companySlug: base.companySlug,
      lastSeq: base.lastSeq,
      lastMessageAt: base.lastMessageAt,
      unreadCount: base.unreadCount,
      partyLastReadSeq: _int(map['partyLastReadSeq']) ?? 0,
      companyLastReadSeq: _int(map['companyLastReadSeq']) ?? 0,
      hiddenMessageCount: _int(map['hiddenMessageCount']) ?? 0,
      privacyNotice: _str(map['privacyNotice']) ?? '',
      maxBodyLength: _int(limits['maxBodyLength']) ?? 2000,
      maxAttachmentBytes: _int(limits['maxAttachmentBytes']) ?? 700000,
    );
  }

  final int partyLastReadSeq;
  final int companyLastReadSeq;
  final int hiddenMessageCount;
  final String privacyNotice;
  final int maxBodyLength;
  final int maxAttachmentBytes;

  /// Até onde o **outro lado** leu (indicador nas minhas mensagens).
  int readByOther({required bool asCompany}) =>
      asCompany ? partyLastReadSeq : companyLastReadSeq;
}

class ConversationPage {
  const ConversationPage({
    required this.items,
    required this.nextCursor,
    required this.unreadTotal,
  });

  factory ConversationPage.fromJson(Object? json) {
    final map = _map(json);
    return ConversationPage(
      items: [
        for (final item in _list(map['items']))
          ConversationSummary.fromJson(item),
      ],
      nextCursor: _str(map['nextCursor']),
      unreadTotal: _int(map['unreadTotal']) ?? 0,
    );
  }

  static const empty = ConversationPage(
    items: [],
    nextCursor: null,
    unreadTotal: 0,
  );

  final List<ConversationSummary> items;
  final String? nextCursor;
  final int unreadTotal;
}

class MessagePage {
  const MessagePage({
    required this.items,
    required this.hasOlder,
    required this.latestSeq,
    required this.conversation,
    required this.pollAfter,
  });

  factory MessagePage.fromJson(Object? json) {
    final map = _map(json);
    return MessagePage(
      items: [
        for (final item in _list(map['items']))
          ConversationMessage.fromJson(item),
      ],
      hasOlder: map['hasOlder'] == true,
      latestSeq: _int(map['latestSeq']) ?? 0,
      conversation: ConversationDetail.fromJson(map['conversation']),
      pollAfter: Duration(milliseconds: _int(map['pollAfterMs']) ?? 0),
    );
  }

  final List<ConversationMessage> items;
  final bool hasOlder;
  final int latestSeq;
  final ConversationDetail conversation;

  /// Zero: conversa encerrada, não há o que consultar.
  final Duration pollAfter;
}

const conversationReportReasons = <(String, String)>[
  ('SPAM', 'Spam ou propaganda'),
  ('HARASSMENT', 'Assédio ou ofensa'),
  ('FRAUD', 'Tentativa de golpe'),
  ('INAPPROPRIATE', 'Conteúdo impróprio'),
  ('PERSONAL_DATA', 'Pedido indevido de dados pessoais'),
  ('OTHER', 'Outro motivo'),
];

Map<String, dynamic> _map(Object? value) =>
    value is Map ? value.cast<String, dynamic>() : const {};
List<Object?> _list(Object? value) => value is List ? value : const [];
String? _str(Object? value) => value is String ? value : null;
int? _int(Object? value) => value is num ? value.toInt() : null;
