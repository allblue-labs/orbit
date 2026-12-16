import 'package:flutter/material.dart';

import '../../../core/design/orbit_primitives.dart';

import '../data/owner_repository.dart';
import 'owner_controls.dart';
import 'owner_login.dart';
import 'owner_operation_period.dart';
import 'owner_quotes.dart';
import 'owner_records.dart';
import 'owner_tools.dart';

OwnerRecords ownerCustomers(OwnerTools tools) => OwnerRecords(
  title: 'Clientes',
  search: true,
  createLabel: 'Novo cliente',
  create: tools.can('customers', 'customers.create')
      ? (context) => _customerForm(context, tools)
      : null,
  load: (search, page, _) =>
      tools.repo.list('/customers', query: ownerPageQuery(search, page)),
  iconOf: _customerIcon,
  subtitle: (row) => [
    ownerText(row, ['documentNumber']),
    ownerText(row, ['phone', 'email']),
  ].where((text) => text.isNotEmpty).join(' · '),
  open: (context, row) => _customerActions(context, tools, row),
);

IconData _customerIcon(OwnerRow row) =>
    row['type'] == 'COMPANY' ? Icons.business_outlined : Icons.person_outline;

Future<bool> _customerActions(
  BuildContext context,
  OwnerTools tools,
  OwnerRow summary,
) async {
  final path = '/customers/${ownerId(summary)}';
  final row = await tools.repo.read(path);
  if (!context.mounted) return false;
  return ownerActions(
    context,
    ownerText(row),
    [
      if (tools.can('customers', 'customers.update'))
        OwnerAction(
          'Editar cadastro',
          Icons.edit_outlined,
          () => _customerForm(context, tools, current: row),
        ),
      if (tools.session.isOwner && tools.can('customers', 'customers.update'))
        OwnerAction(
          'Acesso do cliente',
          Icons.key_outlined,
          () => _customerAccess(context, tools, row),
        ),
      if (tools.can('operations', 'operations.read') &&
          tools.session.hasPermission('customers.read') &&
          tools.session.hasPermission('artifact_manifests.read') &&
          tools.session.hasCapability('operations.read'))
        OwnerAction(
          'Relatório de atendimentos',
          Icons.picture_as_pdf_outlined,
          () async {
            await showOwnerOperationPeriod(context, tools, row);
            return false;
          },
        ),
      if (tools.can('quotes', 'quotes.read'))
        OwnerAction(
          'Orçamentos',
          Icons.request_quote_outlined,
          () => openOwnerQuotes(context, tools, customer: row),
        ),
      OwnerAction('Endereços', Icons.location_on_outlined, () async {
        await ownerOpenRecords(context, _addresses(tools, row));
        return false;
      }),
      if (tools.access.areas.contains('equipment'))
        OwnerAction('Equipamentos', Icons.handyman_outlined, () async {
          await ownerOpenRecords(context, ownerEquipment(tools, customer: row));
          return false;
        }),
      if (tools.can('customers', 'customers.delete'))
        OwnerAction(
          'Remover cliente',
          Icons.delete_outline,
          () => tools.remove(context, path, 'cliente'),
        ),
    ],
    icon: _customerIcon(row),
    eyebrow: row['type'] == 'COMPANY' ? 'Pessoa jurídica' : 'Pessoa física',
    subtitle: ownerText(row, ['legalName']) == ownerText(row)
        ? null
        : ownerText(row, ['legalName']),
    badge: ownerBadge(row),
    facts: [
      (
        row['type'] == 'COMPANY' ? 'CNPJ' : 'CPF',
        ownerText(row, ['documentNumber']),
      ),
      ('E-mail', ownerText(row, ['email'])),
      ('Telefone', ownerText(row, ['phone'])),
      ('Observações', ownerText(row, ['notes'])),
    ],
  );
}

Future<bool> _customerAccess(
  BuildContext context,
  OwnerTools tools,
  OwnerRow customer,
) async {
  final path = '/customers/${ownerId(customer)}/portal';
  final access = await tools.repo.read('$path/access');
  if (!context.mounted) return false;

  final identity = ownerRow(access['identity']);
  final email = ownerText(identity, ['email']);
  const instructions =
      'No app Orbit, escolha “Sou cliente”. No primeiro acesso, defina uma nova senha.';

  Future<void> showCredentials(OwnerRow result) async {
    if (!context.mounted) return;
    await showOwnerTemporaryCredentials(
      context,
      email: ownerText(ownerRow(result['identity']), ['email']),
      password: ownerText(result, ['temporaryPassword']),
      instructions: instructions,
    );
  }

  if (identity['status'] == 'active') {
    final identityPath = '$path/identities/${ownerId(identity)}';
    return ownerActions(
      context,
      'Acesso do cliente',
      [
        OwnerAction('Gerar nova senha', Icons.key_outlined, () async {
          if (!await ownerConfirm(
            context,
            'Gerar nova senha?',
            'A senha atual deixa de valer. O cliente entra novamente com a senha temporária.',
            label: 'Gerar nova senha',
          )) {
            return false;
          }
          await showCredentials(
            await tools.repo.create('$identityPath/password', {}),
          );
          return true;
        }),
        OwnerAction('Desativar acesso', Icons.block_outlined, () async {
          if (!await ownerConfirm(
            context,
            'Desativar acesso?',
            'As sessões do cliente serão encerradas. Você poderá ativar o acesso novamente.',
            label: 'Desativar',
          )) {
            return false;
          }
          await tools.repo.post('$identityPath/disable');
          return true;
        }),
      ],
      subtitle: ownerText(customer),
      facts: [
        ('E-mail de acesso', email),
        (
          'Situação',
          identity['mustChangePassword'] == true
              ? 'Aguardando primeiro acesso'
              : 'Ativo',
        ),
      ],
    );
  }

  final domain = present(ownerString(access, 'domain'));
  if (domain == null) {
    throw const OwnerInputError(
      'O domínio de acesso da organização está indisponível.',
    );
  }
  OwnerRow? credentials;
  final created = await ownerForm(
    context,
    title: '${email.isEmpty ? 'Criar' : 'Ativar'} acesso do cliente',
    action: email.isEmpty ? 'Criar acesso' : 'Ativar acesso',
    fields: [
      OwnerFormField(
        'localPart',
        'E-mail de acesso',
        initial: email.isEmpty
            ? access['suggestedLocalPart']
            : email.split('@').first,
        required: true,
        maxLength: 64,
        suffixText: '@$domain',
      ),
    ],
    save: (values, _) async {
      final localPart = ownerLoginLocalPart(ownerText(values, ['localPart']));
      if (localPart.isEmpty) {
        throw const OwnerInputError(
          'Informe um nome de acesso com letras ou números.',
        );
      }
      credentials = await tools.repo.create('$path/access', {
        'localPart': localPart,
      });
    },
  );
  if (created && credentials != null) await showCredentials(credentials!);
  return created;
}

Future<bool> _customerForm(
  BuildContext context,
  OwnerTools tools, {
  OwnerRow? current,
}) {
  final row = current ?? {};
  return ownerForm(
    context,
    title: current == null ? 'Novo cliente' : 'Editar cliente',
    fields: [
      OwnerFormField(
        'type',
        'Tipo de cliente',
        initial: row['type'] ?? 'INDIVIDUAL',
        required: true,
        choices: const {
          'INDIVIDUAL': 'Pessoa física',
          'COMPANY': 'Pessoa jurídica',
        },
      ),
      OwnerFormField(
        'legalName',
        'Nome ou razão social',
        initial: row['legalName'],
        required: true,
        maxLength: 255,
      ),
      OwnerFormField(
        'tradeName',
        'Nome fantasia',
        initial: row['tradeName'],
        maxLength: 255,
      ),
      OwnerFormField(
        'documentNumber',
        'CPF ou CNPJ',
        initial: row['documentNumber'],
        keyboard: TextInputType.number,
        maxLength: 18,
      ),
      OwnerFormField(
        'email',
        'E-mail',
        initial: row['email'],
        keyboard: TextInputType.emailAddress,
        maxLength: 320,
      ),
      OwnerFormField(
        'phone',
        'Telefone',
        initial: row['phone'],
        keyboard: TextInputType.phone,
        maxLength: 32,
      ),
      OwnerFormField(
        'notes',
        'Observações',
        initial: row['notes'],
        lines: 3,
        maxLength: 2000,
      ),
      if (current != null)
        OwnerFormField(
          'status',
          'Situação',
          initial: row['status'],
          choices: const {
            'ACTIVE': 'Ativo',
            'INACTIVE': 'Inativo',
            'PROSPECT': 'Prospecto',
            'BLOCKED': 'Bloqueado',
          },
        ),
    ],
    save: (values, _) async {
      final input = Map<String, dynamic>.of(values)
        ..removeWhere((key, value) => value == null);
      if (input.containsKey('documentNumber')) {
        input['documentType'] = input['type'] == 'COMPANY' ? 'CNPJ' : 'CPF';
      }
      if (current == null) {
        await tools.repo.post('/customers', input);
      } else {
        await tools.repo.update('/customers/${ownerId(row)}', input);
      }
    },
  );
}

OwnerRecords _addresses(OwnerTools tools, OwnerRow customer) {
  final path = '/customers/${ownerId(customer)}/addresses';
  final canEdit = tools.can('customers', 'customers.update');
  return OwnerRecords(
    title: 'Endereços · ${ownerText(customer)}',
    createLabel: 'Novo endereço',
    create: canEdit ? (context) => _addressForm(context, tools, path) : null,
    load: (_, _, _) => tools.repo.list(path),
    icon: Icons.location_on_outlined,
    badge: (row) => row['isPrimary'] == true
        ? (label: 'Principal', tone: OrbitTone.info)
        : null,
    caption: (row) => ownerText(row, ['label']),
    subtitle: (row) => [
      ownerText(row, ['street']),
      ownerText(row, ['number']),
      ownerText(row, ['city']),
    ].where((part) => part.isNotEmpty).join(' · '),
    open: !canEdit
        ? null
        : (context, row) => ownerActions(
            context,
            ownerText(row, ['label']),
            icon: Icons.location_on_outlined,
            eyebrow: 'Endereço',
            facts: [
              (
                'Endereço',
                [
                  ownerText(row, ['street']),
                  ownerText(row, ['number']),
                  ownerText(row, ['complement']),
                ].where((part) => part.isNotEmpty).join(', '),
              ),
              ('Bairro', ownerText(row, ['district'])),
              (
                'Cidade',
                [
                  ownerText(row, ['city']),
                  ownerText(row, ['stateCode']),
                ].where((part) => part.isNotEmpty).join(' - '),
              ),
              ('CEP', ownerText(row, ['postalCode'])),
              ('Ponto de referência', ownerText(row, ['notes'])),
            ],
            [
              OwnerAction(
                'Editar endereço',
                Icons.edit_outlined,
                () => _addressForm(context, tools, path, current: row),
              ),
              OwnerAction(
                'Remover endereço',
                Icons.delete_outline,
                () =>
                    tools.remove(context, '$path/${ownerId(row)}', 'endereço'),
              ),
            ],
          ),
  );
}

Future<bool> _addressForm(
  BuildContext context,
  OwnerTools tools,
  String path, {
  OwnerRow? current,
}) {
  final row = current ?? {};
  return ownerForm(
    context,
    title: current == null ? 'Novo endereço' : 'Editar endereço',
    fields: [
      OwnerFormField(
        'label',
        'Identificação do local',
        initial: row['label'],
        required: true,
        maxLength: 120,
      ),
      OwnerFormField(
        'postalCode',
        'CEP',
        initial: row['postalCode'],
        keyboard: TextInputType.number,
        maxLength: 16,
      ),
      OwnerFormField(
        'street',
        'Rua',
        initial: row['street'],
        required: true,
        maxLength: 255,
      ),
      OwnerFormField('number', 'Número', initial: row['number'], maxLength: 30),
      OwnerFormField(
        'complement',
        'Complemento',
        initial: row['complement'],
        maxLength: 120,
      ),
      OwnerFormField(
        'district',
        'Bairro',
        initial: row['district'],
        maxLength: 120,
      ),
      OwnerFormField(
        'city',
        'Cidade',
        initial: row['city'],
        required: true,
        maxLength: 120,
      ),
      OwnerFormField(
        'stateCode',
        'UF',
        initial: row['stateCode'],
        maxLength: 2,
      ),
      OwnerFormField(
        'notes',
        'Ponto de referência',
        initial: row['notes'],
        lines: 2,
        maxLength: 400,
      ),
      OwnerFormField(
        'isPrimary',
        'Endereço principal',
        initial: row['isPrimary'] == true,
        toggle: true,
      ),
    ],
    save: (values, _) {
      final input = Map<String, dynamic>.of(values)
        ..removeWhere((_, value) => value == null);
      return current == null
          ? tools.repo.post(path, input)
          : tools.repo.update('$path/${ownerId(row)}', input);
    },
  );
}

OwnerRecords ownerEquipment(OwnerTools tools, {OwnerRow? customer}) =>
    OwnerRecords(
      title: customer == null
          ? 'Equipamentos'
          : 'Equipamentos · ${ownerText(customer)}',
      search: true,
      createLabel: 'Novo equipamento',
      create: tools.can('equipment', 'assets.create') && tools.unitId != null
          ? (context) async {
              final selected = customer ?? await tools.customer(context);
              if (selected == null || !context.mounted) return false;
              return _assetForm(context, tools, customer: selected);
            }
          : null,
      load: (search, page, _) => tools.repo.list(
        '/assets',
        query: {
          ...ownerPageQuery(search, page, unitId: tools.unitId),
          if (customer != null) 'customerId': ownerId(customer),
        },
      ),
      icon: Icons.handyman_outlined,
      subtitle: (row) => [
        ownerText(row, ['identifier', 'serialNumber']),
        if (customer == null) ownerText(ownerRow(row['customer'])),
        ownerText(row, ['location']),
      ].where((part) => part.isNotEmpty).join(' · '),
      open: (context, summary) async {
        final path = '/assets/${ownerId(summary)}';
        final row = await tools.repo.read(path);
        if (!context.mounted) return false;
        return ownerActions(
          context,
          ownerText(row),
          [
            if (tools.can('equipment', 'assets.update'))
              OwnerAction(
                'Editar equipamento',
                Icons.edit_outlined,
                () => _assetForm(context, tools, current: row),
              ),
            if (tools.can('equipment', 'assets.delete'))
              OwnerAction(
                'Remover equipamento',
                Icons.delete_outline,
                () => tools.remove(context, path, 'equipamento'),
              ),
          ],
          icon: Icons.handyman_outlined,
          eyebrow: 'Equipamento',
          badge: ownerBadge(row),
          facts: [
            ('Cliente', ownerText(ownerRow(row['customer']))),
            ('Fabricante', ownerText(row, ['manufacturer'])),
            ('Modelo', ownerText(row, ['model'])),
            ('Número de série', ownerText(row, ['serialNumber'])),
            ('Setor ou localização', ownerText(row, ['location'])),
          ],
        );
      },
    );

Future<bool> _assetForm(
  BuildContext context,
  OwnerTools tools, {
  OwnerRow? current,
  OwnerRow? customer,
}) {
  final row = current ?? {};
  final category = row['category'] as String? ?? 'EQUIPMENT';
  final categoryLabel = switch (category) {
    'EQUIPMENT' => 'Equipamento',
    'VEHICLE' => 'Veículo',
    'TOOL' => 'Ferramenta',
    'FACILITY' => 'Instalação',
    'OTHER' => 'Outro',
    _ => category,
  };
  return ownerForm(
    context,
    title: current == null
        ? 'Novo equipamento · ${ownerText(customer!)}'
        : 'Editar equipamento',
    fields: [
      OwnerFormField(
        'name',
        'Nome',
        initial: row['name'],
        required: true,
        maxLength: 180,
      ),
      OwnerFormField(
        'category',
        'Categoria',
        initial: category,
        readOnly: true,
        choices: {category: categoryLabel},
      ),
      OwnerFormField(
        'manufacturer',
        'Fabricante',
        initial: row['manufacturer'],
        maxLength: 120,
      ),
      OwnerFormField('model', 'Modelo', initial: row['model'], maxLength: 120),
      OwnerFormField(
        'serialNumber',
        'Número de série',
        initial: row['serialNumber'],
        maxLength: 120,
      ),
      OwnerFormField(
        'location',
        'Setor ou localização',
        initial: row['location'],
        maxLength: 255,
      ),
    ],
    save: (values, _) {
      final input = Map<String, dynamic>.of(values)
        ..remove('category')
        ..removeWhere((_, value) => value == null);
      return current == null
          ? tools.repo.post('/assets', {
              ...input,
              'category': 'EQUIPMENT',
              'businessUnitId': tools.unitId,
              'customerId': ownerId(customer!),
            })
          : tools.repo.update('/assets/${ownerId(row)}', input);
    },
  );
}
