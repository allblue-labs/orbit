/// O rascunho do atendimento avulso, e o corpo que ele produz.
///
/// ## Por que fora da tela
///
/// Porque a decisão de **o que enviar** tem regras, e elas erram em silêncio:
/// mandar um endereço só com CEP cadastra um endereço que não diz onde é;
/// mandar `customerId` junto com os dados de um cliente novo faz o servidor
/// recusar depois de a pessoa ter preenchido tudo; mandar um equipamento sem
/// nome cria um aparelho anônimo no parque do cliente.
///
/// Numa `State` de widget isso não tem teste. Aqui tem.
library;

/// De onde vem o cliente deste atendimento.
enum WalkInOrigin {
  /// Já está na carteira.
  existing,

  /// Vai ser cadastrado agora.
  fresh,
}

/// Um equipamento que o técnico identificou na hora.
class WalkInEquipmentDraft {
  const WalkInEquipmentDraft({
    required this.name,
    this.category,
    this.manufacturer,
    this.model,
    this.serialNumber,
    this.location,
    this.identifier,
    this.identifierType,
    this.installationAt,
    this.warrantyUntil,
    this.specifications = const {},
  });

  final String name;
  final String? category;
  final String? manufacturer;
  final String? model;
  final String? serialNumber;
  final String? location;
  final String? identifier;
  final String? identifierType;
  final DateTime? installationAt;
  final DateTime? warrantyUntil;
  final Map<String, String> specifications;

  /// Só o nome é exigido: "Split do quarto" já identifica o aparelho para quem
  /// está no local. A placa com o número de série costuma estar atrás da
  /// condensadora, no telhado.
  bool get isUsable => name.trim().isNotEmpty;

  Map<String, dynamic> toJson() => {
    'name': name.trim(),
    ..._opcional('category', category),
    ..._opcional('manufacturer', manufacturer),
    ..._opcional('model', model),
    ..._opcional('serialNumber', serialNumber),
    ..._opcional('location', location),
    ..._opcional('identifier', identifier),
    if (identifier?.trim().isNotEmpty ?? false)
      ..._opcional('identifierType', identifierType),
    if (installationAt != null)
      'installationAt': DateTime.utc(
        installationAt!.year,
        installationAt!.month,
        installationAt!.day,
      ).toIso8601String(),
    if (warrantyUntil != null)
      'warrantyUntil': DateTime.utc(
        warrantyUntil!.year,
        warrantyUntil!.month,
        warrantyUntil!.day,
      ).toIso8601String(),
    if (specifications.isNotEmpty) 'specifications': specifications,
  };
}

/// O endereço preenchido na calçada.
class WalkInAddressDraft {
  const WalkInAddressDraft({
    this.postalCode,
    this.street,
    this.number,
    this.complement,
    this.district,
    this.city,
    this.state,
    this.stateCode,
    this.reference,
  });

  final String? postalCode;
  final String? street;
  final String? number;
  final String? complement;
  final String? district;
  final String? city;
  final String? state;
  final String? stateCode;

  /// Ponto de referência — em campo é o que de fato localiza.
  final String? reference;

  /// Há algo que valha enviar?
  ///
  /// Um endereço só com CEP não é endereço: o servidor o guardaria como texto
  /// livre do cliente e a aba Endereços mostraria uma linha que não diz onde é.
  bool get hasAnything => [
    postalCode,
    street,
    number,
    complement,
    district,
    city,
    state,
    stateCode,
    reference,
  ].any((value) => value?.trim().isNotEmpty ?? false);

  Map<String, dynamic> toJson() => {
    ..._opcional('postalCode', postalCode),
    ..._opcional('street', street),
    ..._opcional('number', number),
    ..._opcional('complement', complement),
    ..._opcional('district', district),
    ..._opcional('city', city),
    ..._opcional('state', state),
    ..._opcional('stateCode', stateCode),
    ..._opcional('reference', reference),
  };
}

/// O cliente que vai ser cadastrado agora.
class WalkInCustomerDraft {
  const WalkInCustomerDraft({
    required this.type,
    required this.legalName,
    this.tradeName,
    this.documentNumber,
    this.email,
    this.phone,
    this.contactName,
    this.address,
  });

  /// `COMPANY` ou `INDIVIDUAL`.
  final String type;
  final String legalName;
  final String? tradeName;
  final String? documentNumber;
  final String? email;
  final String? phone;
  final String? contactName;
  final WalkInAddressDraft? address;

  /// Um cliente sem nome não é cadastro: é uma linha anônima na carteira.
  bool get isUsable => legalName.trim().length >= 2;

  Map<String, dynamic> toJson() => {
    'type': type,
    'legalName': legalName.trim(),
    if (type == 'COMPANY') ..._opcional('tradeName', tradeName),
    ..._opcional('documentNumber', documentNumber),
    ..._opcional('email', email),
    ..._opcional('phone', phone),
    ..._opcional('contactName', contactName),
    if (address?.hasAnything ?? false) 'address': address!.toJson(),
  };
}

/// O segundo serviço da OS — "Instalação" no endereço novo depois da
/// "Desinstalação" no antigo, por exemplo.
///
/// O endereço vem de um dos dois jeitos, nunca dos dois: um já cadastrado do
/// cliente ([customerAddressId]) ou um novo ([address]), que o servidor
/// guarda no cadastro do cliente.
class WalkInSecondaryServiceDraft {
  const WalkInSecondaryServiceDraft({
    required this.kind,
    this.sameAddress = true,
    this.customerAddressId,
    this.address,
    this.sector,
  });

  final String kind;

  /// Feito no endereço do serviço primário — o padrão. Então não vai endereço
  /// nenhum: o servidor guarda o secundário sem endereço próprio, e quem lê
  /// entende "o mesmo do primário".
  final bool sameAddress;
  final String? customerAddressId;
  final WalkInAddressDraft? address;
  final String? sector;

  /// Endereço próprio pedido, mas sem cadastro escolhido nem rua e cidade.
  bool get missingAddress =>
      !sameAddress &&
      !(customerAddressId?.isNotEmpty ?? false) &&
      !((address?.street?.trim().isNotEmpty ?? false) &&
          (address?.city?.trim().isNotEmpty ?? false));

  Map<String, dynamic> toJson() => {
    'kind': kind,
    if (!sameAddress && (customerAddressId?.isNotEmpty ?? false))
      'customerAddressId': customerAddressId
    else if (!sameAddress && (address?.hasAnything ?? false))
      'address': address!.toJson(),
    ..._opcional('sector', sector),
  };
}

/// Um item de um serviço da OS: do catálogo ou avulso.
///
/// Do catálogo, o servidor copia nome e unidade do cadastro; o preço vai junto
/// porque pode ter sido ajustado aqui. Avulso, descrição e preço são
/// obrigatórios.
class WalkInServiceItemDraft {
  const WalkInServiceItemDraft({
    required this.slot,
    required this.description,
    required this.quantity,
    this.catalogItemId,
    this.unit = 'UN',
    this.unitPrice,
  });

  /// `PRIMARY` ou `SECONDARY`.
  final String slot;
  final String? catalogItemId;
  final String description;
  final String unit;
  final double quantity;
  final double? unitPrice;

  bool get fromCatalog => catalogItemId?.isNotEmpty ?? false;

  bool get isValid =>
      quantity > 0 &&
      (unitPrice ?? 0) >= 0 &&
      (fromCatalog || (description.trim().isNotEmpty && unitPrice != null));

  /// O valor da linha em centavos arredondados, como o servidor soma.
  double get total => ((quantity * (unitPrice ?? 0)) * 100).round() / 100;

  WalkInServiceItemDraft copyWith({double? quantity, double? unitPrice}) =>
      WalkInServiceItemDraft(
        slot: slot,
        description: description,
        quantity: quantity ?? this.quantity,
        catalogItemId: catalogItemId,
        unit: unit,
        unitPrice: unitPrice ?? this.unitPrice,
      );

  Map<String, dynamic> toJson() => {
    'slot': slot,
    if (fromCatalog)
      'catalogItemId': catalogItemId
    else
      'description': description.trim(),
    'quantity': quantity,
    if (unitPrice != null) 'unitPrice': unitPrice,
  };
}

/// Um checklist escolhido para um serviço da OS.
///
/// O modelo é do dono da organização; os itens extras valem só para este
/// atendimento e entram no checklist como itens de marcar.
class WalkInChecklistDraft {
  const WalkInChecklistDraft({
    required this.slot,
    required this.templateId,
    required this.name,
    this.extras = const [],
  });

  /// `PRIMARY` ou `SECONDARY`.
  final String slot;
  final String templateId;
  final String name;

  /// Os itens extras: (chave estável, rótulo).
  final List<({String key, String label})> extras;

  WalkInChecklistDraft withExtras(List<({String key, String label})> extras) =>
      WalkInChecklistDraft(
        slot: slot,
        templateId: templateId,
        name: name,
        extras: extras,
      );

  Map<String, dynamic> toJson() => {
    'templateId': templateId,
    'serviceSlot': slot,
    if (extras.isNotEmpty)
      'additionalItems': [
        for (final extra in extras)
          {'key': extra.key, 'label': extra.label, 'type': 'BOOLEAN'},
      ],
  };
}

/// O rascunho inteiro.
class WalkInDraft {
  const WalkInDraft({
    required this.origin,
    this.customerId,
    this.customer,
    this.assetIds = const [],
    this.equipment = const [],
    this.kind = 'MAINTENANCE',
    this.title,
    this.description,
    this.priority,
    this.sector,
    this.customerAddressId,
    this.secondaryService,
    this.serviceItems = const [],
    this.checklists = const [],
  });

  final WalkInOrigin origin;

  /// O cliente escolhido na carteira. Preenchido só quando `origin` é
  /// `existing`.
  final String? customerId;

  /// O cliente a cadastrar. Preenchido só quando `origin` é `fresh`.
  final WalkInCustomerDraft? customer;

  final List<String> assetIds;
  final List<WalkInEquipmentDraft> equipment;

  final String kind;
  final String? title;
  final String? description;
  final String? priority;
  final String? sector;

  /// O endereço do serviço primário, entre os do cliente existente. Nulo, o
  /// servidor usa o principal do cadastro.
  final String? customerAddressId;

  /// O segundo serviço da OS, opcional.
  final WalkInSecondaryServiceDraft? secondaryService;

  /// Os itens de cada serviço. Os do secundário só valem com ele.
  final List<WalkInServiceItemDraft> serviceItems;

  List<WalkInServiceItemDraft> get activeServiceItems => serviceItems
      .where((item) => secondaryService != null || item.slot == 'PRIMARY')
      .toList(growable: false);

  /// O valor da OS quando há itens: a soma das linhas.
  double get serviceItemsTotal =>
      (activeServiceItems.fold<double>(0, (soma, item) => soma + item.total) *
              100)
          .round() /
      100;

  /// Os checklists de cada serviço. Os do secundário só valem com ele; sem
  /// nenhum, o atendimento segue sem checklist, como sempre.
  final List<WalkInChecklistDraft> checklists;

  List<WalkInChecklistDraft> get activeChecklists => checklists
      .where((item) => secondaryService != null || item.slot == 'PRIMARY')
      .toList(growable: false);

  bool get _itensInvalidos => activeServiceItems.any((item) => !item.isValid);

  /// Os equipamentos que vale enviar: nome em branco não vira aparelho.
  List<WalkInEquipmentDraft> get usableEquipment =>
      equipment.where((item) => item.isUsable).toList(growable: false);

  /// O rascunho está pronto para abrir o atendimento?
  ///
  /// No cadastro avulso, um ou mais equipamentos acompanham o novo cliente.
  /// Para quem já está cadastrado, a ordem pode identificar os aparelhos depois.
  bool get isReady =>
      switch (origin) {
        WalkInOrigin.existing => (customerId?.isNotEmpty ?? false),
        WalkInOrigin.fresh =>
          (customer?.isUsable ?? false) && usableEquipment.isNotEmpty,
      } &&
      !(secondaryService?.missingAddress ?? false) &&
      !_itensInvalidos;

  /// Por que ainda não dá para abrir, na frase de quem está em campo.
  String? get blockedReason {
    if (isReady) return null;
    final base = switch (origin) {
      WalkInOrigin.existing => (customerId?.isNotEmpty ?? false),
      WalkInOrigin.fresh =>
        (customer?.isUsable ?? false) && usableEquipment.isNotEmpty,
    };
    if (base && (secondaryService?.missingAddress ?? false)) {
      return 'Informe rua e cidade do serviço secundário, ou considere o endereço do primeiro serviço.';
    }
    if (base && _itensInvalidos) {
      return 'Confira os serviços da OS: cada um precisa de quantidade e valor.';
    }
    return switch (origin) {
      WalkInOrigin.existing => 'Escolha o cliente deste atendimento.',
      WalkInOrigin.fresh =>
        (customer?.isUsable ?? false)
            ? 'Adicione ao menos um equipamento para o novo cliente.'
            : 'Informe ao menos o nome do cliente.',
    };
  }

  /// O corpo do comando.
  ///
  /// `customerId` e `customer` são mutuamente exclusivos: o servidor recusa os
  /// dois juntos, e deixar essa recusa para a resposta faria a pessoa descobrir
  /// o erro depois de preencher o formulário inteiro.
  Map<String, dynamic> toJson() => {
    if (origin == WalkInOrigin.existing && customerId != null)
      'customerId': customerId,
    if (origin == WalkInOrigin.fresh && customer != null)
      'customer': customer!.toJson(),
    if (origin == WalkInOrigin.existing && assetIds.isNotEmpty)
      'assetIds': assetIds,
    if (usableEquipment.isNotEmpty)
      'equipment': usableEquipment
          .map((item) => item.toJson())
          .toList(growable: false),
    'kind': kind,
    ..._opcional('title', title),
    ..._opcional('description', description),
    ..._opcional('priority', priority),
    ..._opcional('sector', sector),
    if (origin == WalkInOrigin.existing &&
        (customerAddressId?.isNotEmpty ?? false))
      'customerAddressId': customerAddressId,
    if (secondaryService != null)
      'secondaryService': secondaryService!.toJson(),
    if (activeServiceItems.isNotEmpty)
      'serviceItems': activeServiceItems
          .map((item) => item.toJson())
          .toList(growable: false),
    if (activeChecklists.isNotEmpty)
      'checklists': activeChecklists
          .map((item) => item.toJson())
          .toList(growable: false),
  };
}

/// Inclui a chave só quando há texto: `''` sobrescreveria o cadastro com nada.
Map<String, dynamic> _opcional(String key, String? value) {
  final limpo = value?.trim();
  return limpo != null && limpo.isNotEmpty ? {key: limpo} : const {};
}
