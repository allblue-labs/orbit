/// O rascunho do atendimento avulso, antes de virar ordem.
///
/// ## O que estes testes protegem
///
/// As decisões de "o que enviar", que erram em silêncio: um endereço só com CEP
/// cadastra um endereço que não diz onde é; `customerId` junto com os dados de
/// um cliente novo faz o servidor recusar **depois** de a pessoa preencher tudo;
/// um equipamento sem nome cria um aparelho anônimo no parque do cliente.
library;

import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/features/walk_in/data/walk_in_draft.dart';

void main() {
  group('cliente da carteira', () {
    const rascunho = WalkInDraft(
      origin: WalkInOrigin.existing,
      customerId: 'cliente-1',
    );

    test('manda o identificador e nada de cliente novo', () {
      final corpo = rascunho.toJson();

      expect(corpo['customerId'], 'cliente-1');
      expect(corpo.containsKey('customer'), isFalse);
    });

    test('está pronto com o cliente escolhido', () {
      expect(rascunho.isReady, isTrue);
      expect(rascunho.blockedReason, isNull);
    });

    test('sem cliente escolhido, diz o que falta', () {
      const vazio = WalkInDraft(origin: WalkInOrigin.existing);

      expect(vazio.isReady, isFalse);
      expect(vazio.blockedReason, 'Escolha o cliente deste atendimento.');
    });

    /// Os dois caminhos nunca viajam juntos.
    ///
    /// O servidor recusa — e com razão: aceitar os dois o obrigaria a escolher
    /// qual vale. Deixar a recusa para a resposta faria a pessoa descobrir o
    /// erro depois do formulário inteiro.
    test('cliente novo preenchido por engano não viaja na origem carteira', () {
      const confuso = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'cliente-1',
        customer: WalkInCustomerDraft(
          type: 'COMPANY',
          legalName: 'Resto de um preenchimento anterior',
        ),
      );

      final corpo = confuso.toJson();

      expect(corpo.containsKey('customer'), isFalse);
      expect(corpo['customerId'], 'cliente-1');
    });

    test('equipamentos escolhidos viajam como ids', () {
      const comEquipamentos = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'cliente-1',
        assetIds: ['asset-1', 'asset-2'],
      );

      expect(comEquipamentos.toJson()['assetIds'], ['asset-1', 'asset-2']);
    });
  });

  group('cliente novo', () {
    const rascunho = WalkInDraft(
      origin: WalkInOrigin.fresh,
      customer: WalkInCustomerDraft(
        type: 'INDIVIDUAL',
        legalName: 'Maria Souza',
        documentNumber: '529.982.247-25',
        phone: '81999998888',
      ),
    );

    test('manda os dados do cliente e nada de identificador', () {
      final corpo = rascunho.toJson();
      final cliente = corpo['customer'] as Map<String, dynamic>;

      expect(corpo.containsKey('customerId'), isFalse);
      expect(cliente['type'], 'INDIVIDUAL');
      expect(cliente['legalName'], 'Maria Souza');
      expect(cliente['documentNumber'], '529.982.247-25');
    });

    test('nome em branco não está pronto', () {
      const semNome = WalkInDraft(
        origin: WalkInOrigin.fresh,
        customer: WalkInCustomerDraft(type: 'COMPANY', legalName: '  '),
      );

      expect(semNome.isReady, isFalse);
      expect(semNome.blockedReason, 'Informe ao menos o nome do cliente.');
    });

    /// Campo em branco não viaja: `''` sobrescreveria o cadastro com nada.
    test('campo vazio não entra no corpo', () {
      const comVazios = WalkInDraft(
        origin: WalkInOrigin.fresh,
        customer: WalkInCustomerDraft(
          type: 'COMPANY',
          legalName: 'Clima Norte',
          tradeName: '   ',
          email: '',
        ),
      );

      final cliente = comVazios.toJson()['customer'] as Map<String, dynamic>;

      expect(cliente.containsKey('tradeName'), isFalse);
      expect(cliente.containsKey('email'), isFalse);
    });

    /// Ids de equipamento da carteira não fazem sentido para cliente que
    /// nasce agora: ele não tem parque cadastrado.
    test('ids de equipamento não viajam com cliente novo', () {
      const comIds = WalkInDraft(
        origin: WalkInOrigin.fresh,
        customer: WalkInCustomerDraft(
          type: 'COMPANY',
          legalName: 'Clima Norte',
        ),
        assetIds: ['asset-de-outro-cliente'],
      );

      expect(comIds.toJson().containsKey('assetIds'), isFalse);
    });
  });

  group('endereço', () {
    test('endereço com rua e cidade viaja', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.fresh,
        customer: WalkInCustomerDraft(
          type: 'COMPANY',
          legalName: 'Clima Norte',
          address: WalkInAddressDraft(
            postalCode: '50030-230',
            street: 'Avenida Rio Branco',
            number: '120',
            city: 'Recife',
            stateCode: 'PE',
            reference: 'Portão azul ao lado da padaria',
          ),
        ),
      );

      final cliente = rascunho.toJson()['customer'] as Map<String, dynamic>;
      final endereco = cliente['address'] as Map<String, dynamic>;

      expect(endereco['street'], 'Avenida Rio Branco');
      expect(endereco['reference'], 'Portão azul ao lado da padaria');
    });

    /// Endereço totalmente vazio não viaja.
    ///
    /// Sem este corte, o cliente nasceria com um objeto de endereço vazio — e a
    /// aba Endereços mostraria uma linha que não diz onde é.
    test('endereço sem nada preenchido não entra no corpo', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.fresh,
        customer: WalkInCustomerDraft(
          type: 'COMPANY',
          legalName: 'Clima Norte',
          address: WalkInAddressDraft(),
        ),
      );

      final cliente = rascunho.toJson()['customer'] as Map<String, dynamic>;

      expect(cliente.containsKey('address'), isFalse);
    });

    test('só o ponto de referência já é endereço que vale enviar', () {
      /// Em campo é o que localiza: "casa amarela depois do posto" leva o
      /// próximo técnico melhor que um CEP de rua comprida.
      const endereco = WalkInAddressDraft(reference: 'Casa amarela');

      expect(endereco.hasAnything, isTrue);
    });
  });

  group('equipamentos identificados na hora', () {
    test('equipamento sem nome é descartado', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.fresh,
        customer: WalkInCustomerDraft(
          type: 'COMPANY',
          legalName: 'Clima Norte',
        ),
        equipment: [
          WalkInEquipmentDraft(name: '   '),
          WalkInEquipmentDraft(name: 'Split do quarto'),
        ],
      );

      final equipamentos = rascunho.toJson()['equipment'] as List<dynamic>;

      expect(equipamentos, hasLength(1));
      expect(
        (equipamentos.first as Map<String, dynamic>)['name'],
        'Split do quarto',
      );
    });

    /// Nenhum equipamento é legítimo.
    ///
    /// "Fui olhar e o problema é a rede elétrica" é um atendimento real, e
    /// exigir um aparelho aqui o travaria.
    test('sem equipamento nenhum, continua pronto', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'cliente-1',
      );

      expect(rascunho.isReady, isTrue);
      expect(rascunho.toJson().containsKey('equipment'), isFalse);
    });

    test('só o nome basta para o aparelho viajar', () {
      const equipamento = WalkInEquipmentDraft(name: 'Split da recepção');

      expect(equipamento.isUsable, isTrue);
      expect(equipamento.toJson(), {'name': 'Split da recepção'});
    });
  });

  group('dados do atendimento', () {
    test('a natureza padrão é manutenção', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'cliente-1',
      );

      expect(rascunho.toJson()['kind'], 'MAINTENANCE');
    });

    test('título em branco não viaja: o servidor compõe', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'cliente-1',
        title: '   ',
      );

      expect(rascunho.toJson().containsKey('title'), isFalse);
    });

    test('o que foi preenchido viaja', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'cliente-1',
        kind: 'INSPECTION',
        title: 'Vistoria de pré-instalação',
        description: 'Cliente quer avaliar ponto elétrico',
        priority: 'HIGH',
        sector: 'Recepção',
      );

      expect(rascunho.toJson(), {
        'customerId': 'cliente-1',
        'kind': 'INSPECTION',
        'title': 'Vistoria de pré-instalação',
        'description': 'Cliente quer avaliar ponto elétrico',
        'priority': 'HIGH',
        'sector': 'Recepção',
      });
    });
  });
  group('novo cliente com equipamentos', () {
    test('pede ao menos um equipamento antes de abrir o novo cadastro', () {
      const draft = WalkInDraft(
        origin: WalkInOrigin.fresh,
        customer: WalkInCustomerDraft(
          type: 'INDIVIDUAL',
          legalName: 'Maria Souza',
        ),
      );
      expect(draft.isReady, isFalse);
      expect(
        draft.blockedReason,
        'Adicione ao menos um equipamento para o novo cliente.',
      );
    });
    test('nomes do cliente e do equipamento bastam', () {
      const draft = WalkInDraft(
        origin: WalkInOrigin.fresh,
        customer: WalkInCustomerDraft(
          type: 'INDIVIDUAL',
          legalName: 'Maria Souza',
        ),
        equipment: [WalkInEquipmentDraft(name: 'Split da sala')],
      );
      expect(draft.isReady, isTrue);
      expect(draft.blockedReason, isNull);
    });
    test('pessoa física não envia nome fantasia deixado pelo cadastro PJ', () {
      const customer = WalkInCustomerDraft(
        type: 'INDIVIDUAL',
        legalName: 'Maria',
        tradeName: 'Empresa antiga',
      );
      expect(customer.toJson().containsKey('tradeName'), isFalse);
    });
    test('preserva identificação, datas civis e especificações opcionais', () {
      final equipment = WalkInEquipmentDraft(
        name: 'Split',
        category: 'EQUIPMENT',
        identifier: 'ET-1',
        identifierType: 'INTERNAL_CODE',
        installationAt: DateTime(2026, 10, 24),
        warrantyUntil: DateTime(2027, 10, 24),
        specifications: {'Capacidade': '12.000 BTU/h', 'Tensão': '220 V'},
      );
      expect(equipment.toJson(), {
        'name': 'Split',
        'category': 'EQUIPMENT',
        'identifier': 'ET-1',
        'identifierType': 'INTERNAL_CODE',
        'installationAt': '2026-10-24T00:00:00.000Z',
        'warrantyUntil': '2027-10-24T00:00:00.000Z',
        'specifications': {'Capacidade': '12.000 BTU/h', 'Tensão': '220 V'},
      });
    });
  });

  group('serviço secundário', () {
    test('sem secundário, o corpo não muda', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'cliente-1',
      );
      final corpo = rascunho.toJson();
      expect(corpo.containsKey('secondaryService'), isFalse);
      expect(corpo.containsKey('customerAddressId'), isFalse);
    });

    test('cliente da carteira: endereços cadastrados viajam por id', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'cliente-1',
        kind: 'UNINSTALLATION',
        customerAddressId: 'end-1',
        secondaryService: WalkInSecondaryServiceDraft(
          kind: 'INSTALLATION',
          sameAddress: false,
          customerAddressId: 'end-2',
          address: WalkInAddressDraft(street: 'ignorada', city: 'x'),
          sector: ' Recepção ',
        ),
      );
      final corpo = rascunho.toJson();
      expect(corpo['kind'], 'UNINSTALLATION');
      expect(corpo['customerAddressId'], 'end-1');
      expect(corpo['secondaryService'], {
        'kind': 'INSTALLATION',
        'customerAddressId': 'end-2',
        'sector': 'Recepção',
      });
    });

    test('cliente novo: endereço do secundário vai digitado', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.fresh,
        customer: WalkInCustomerDraft(type: 'COMPANY', legalName: 'Loja'),
        customerAddressId: 'nao-vai',
        secondaryService: WalkInSecondaryServiceDraft(
          kind: 'INSTALLATION',
          sameAddress: false,
          address: WalkInAddressDraft(street: 'Rua Nova', city: 'Recife'),
        ),
      );
      final corpo = rascunho.toJson();
      expect(corpo.containsKey('customerAddressId'), isFalse);
      expect(corpo['secondaryService'], {
        'kind': 'INSTALLATION',
        'address': {'street': 'Rua Nova', 'city': 'Recife'},
      });
    });

    test('padrão: o secundário usa o endereço do primeiro serviço', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'cliente-1',
        secondaryService: WalkInSecondaryServiceDraft(
          kind: 'INSTALLATION',
          customerAddressId: 'ignorado',
          address: WalkInAddressDraft(street: 'Ignorada', city: 'x'),
        ),
      );
      expect(rascunho.isReady, isTrue);
      expect(rascunho.toJson()['secondaryService'], {'kind': 'INSTALLATION'});
    });

    test('outro endereço sem rua e cidade segura a abertura', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'cliente-1',
        secondaryService: WalkInSecondaryServiceDraft(
          kind: 'INSTALLATION',
          sameAddress: false,
          address: WalkInAddressDraft(street: 'Rua Nova'),
        ),
      );
      expect(rascunho.isReady, isFalse);
      expect(rascunho.blockedReason, contains('serviço secundário'));
    });
  });

  group('serviços da OS', () {
    const catalogo = WalkInServiceItemDraft(
      slot: 'PRIMARY',
      catalogItemId: 'srv-1',
      description: 'Limpeza de split',
      quantity: 2,
      unitPrice: 150,
    );
    const avulso = WalkInServiceItemDraft(
      slot: 'SECONDARY',
      description: ' Instalação de suporte ',
      quantity: 1.5,
      unitPrice: 33.33,
    );

    test('vai o id do catálogo ou a descrição, e o total é a soma', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'c-1',
        secondaryService: WalkInSecondaryServiceDraft(kind: 'INSTALLATION'),
        serviceItems: [catalogo, avulso],
      );
      expect(rascunho.isReady, isTrue);
      expect(rascunho.serviceItemsTotal, 350.0);
      expect(rascunho.toJson()['serviceItems'], [
        {
          'slot': 'PRIMARY',
          'catalogItemId': 'srv-1',
          'quantity': 2.0,
          'unitPrice': 150.0,
        },
        {
          'slot': 'SECONDARY',
          'description': 'Instalação de suporte',
          'quantity': 1.5,
          'unitPrice': 33.33,
        },
      ]);
    });

    test('sem secundário, os itens dele não vão', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'c-1',
        serviceItems: [catalogo, avulso],
      );
      expect(rascunho.activeServiceItems, [catalogo]);
      expect(rascunho.serviceItemsTotal, 300.0);
    });

    test('sem itens, o corpo não leva a chave', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'c-1',
      );
      expect(rascunho.toJson().containsKey('serviceItems'), isFalse);
    });

    test('avulso sem valor bloqueia, com o motivo', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'c-1',
        serviceItems: [
          WalkInServiceItemDraft(
            slot: 'PRIMARY',
            description: 'Visita',
            quantity: 1,
          ),
        ],
      );
      expect(rascunho.isReady, isFalse);
      expect(rascunho.blockedReason, contains('serviços da OS'));
    });
  });

  group('checklists por serviço', () {
    const primario = WalkInChecklistDraft(
      slot: 'PRIMARY',
      templateId: 't-1',
      name: 'Limpeza',
      extras: [(key: 'EXTRA_1', label: 'Conferir dreno')],
    );
    const secundario = WalkInChecklistDraft(
      slot: 'SECONDARY',
      templateId: 't-2',
      name: 'Instalação',
    );

    test('cada checklist leva o serviço e os itens extras', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'c-1',
        secondaryService: WalkInSecondaryServiceDraft(kind: 'INSTALLATION'),
        checklists: [primario, secundario],
      );
      expect(rascunho.toJson()['checklists'], [
        {
          'templateId': 't-1',
          'serviceSlot': 'PRIMARY',
          'additionalItems': [
            {'key': 'EXTRA_1', 'label': 'Conferir dreno', 'type': 'BOOLEAN'},
          ],
        },
        {'templateId': 't-2', 'serviceSlot': 'SECONDARY'},
      ]);
    });

    test('sem secundário, os checklists dele não vão', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'c-1',
        checklists: [primario, secundario],
      );
      expect(rascunho.activeChecklists, [primario]);
    });

    test('sem checklist, o corpo não leva a chave', () {
      const rascunho = WalkInDraft(
        origin: WalkInOrigin.existing,
        customerId: 'c-1',
      );
      expect(rascunho.toJson().containsKey('checklists'), isFalse);
    });
  });
}
