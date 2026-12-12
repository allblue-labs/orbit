import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/design/orbit_primitives.dart';
import '../../../core/time/orbit_timezone.dart';
import '../data/owner_repository.dart';
import 'owner_controls.dart';
import 'owner_pmoc_air_quality.dart';
import 'owner_pmoc_environments.dart';
import 'owner_pmoc_options.dart';
import 'owner_documents.dart';
import 'owner_notification_record_screen.dart';
import 'owner_pmoc_signature.dart';
import 'owner_records.dart';
import 'owner_style.dart' show OwnerBadgeData;
import 'owner_tools.dart';
import '../../../core/contracts/mobile_field_contracts.dart';
import '../../../core/contracts/pmoc_contracts.dart';
import '../../pmoc/application/pmoc_providers.dart';
import '../../pmoc/presentation/pmoc_entry.dart';

OwnerRecords ownerPmoc(OwnerTools tools, {bool embedded = false}) =>
    OwnerRecords(
      title: 'Planos de PMOC',
      embedded: embedded,
      search: true,
      createLabel: 'Novo PMOC',
      emptyMessage: tools.responsibleOnly
          ? 'Nenhum PMOC com você como responsável técnico.'
          : null,
      create:
          !tools.responsibleOnly &&
              tools.can('pmoc', 'pmoc.manage') &&
              tools.unitId != null
          ? (context) async {
              final customer = await tools.customer(context);
              if (customer == null || !context.mounted) return false;
              return _pmocForm(context, tools, customer: customer);
            }
          : null,
      load: (search, page, _) => tools.repo.list(
        '/pmoc/plans',
        query: ownerPageQuery(search, page, unitId: tools.unitId),
      ),
      icon: Icons.event_repeat_outlined,
      subtitle: (row) => _planCaption(row, 'compliance', 'nextDueOn'),
      badge: pmocBadge,
      open: (context, row) => _pmocActions(context, tools, row),
    );

/// O que ainda falta num plano ativo: a assinatura do cliente.
///
/// O plano ativo já gera ciclo e agenda; sem o contrato assinado ele aparece
/// como **Pendente**, com o motivo. Servidor antigo (sem `contractSignature`)
/// devolve `null` e o selo volta a ser o status.
String? pmocSignatureNote(OwnerRow row) {
  if (row['status'] != 'ACTIVE') return null;
  return switch (ownerRow(row['contractSignature'])['status']) {
    'PENDING' => 'Aguardando assinatura do cliente',
    'EXPIRED' => 'Pedido de assinatura vencido',
    'NOT_SENT' => 'Contrato ainda não enviado ao cliente',
    _ => null,
  };
}

OwnerBadgeData? pmocBadge(OwnerRow row) => pmocSignatureNote(row) == null
    ? ownerBadge(row)
    : (label: 'Pendente', tone: OrbitTone.warning);

String _planCaption(OwnerRow row, [String? dates, String? key]) => [
  ownerText(row, ['code']),
  ownerText(ownerRow(row['customer'])),
  pmocSignatureNote(row) ?? ownerStatus(row['status']),
  if (dates != null && key != null)
    ownerDateLabel(ownerString(ownerRow(row[dates]), key)),
].where((part) => part.isNotEmpty).join(' · ');

/// O documento sugerido pelo registro profissional do RT.
///
/// Engenheiro (CREA) responde por ART; técnico (CRT ou CFT) por TRT. Sem
/// registro compatível, `null`: o documento continua opcional.
({String type, String number})? pmocSuggestedResponsibility(OwnerRow? rt) {
  final credential = ownerRow(rt?['professionalCredential']);
  final number = ownerString(credential, 'registrationNumber')?.trim();
  if (number == null || number.isEmpty) return null;
  return switch (ownerString(credential, 'type')) {
    'CREA' => (type: 'ART', number: number),
    'CRT' || 'CFT' => (type: 'TRT', number: number),
    _ => null,
  };
}

Future<bool> _pmocForm(
  BuildContext context,
  OwnerTools tools, {
  OwnerRow? current,
  OwnerRow? customer,
}) {
  final row = current ?? {};
  final validity = ownerRow(row['validity']);
  final frequency = ownerRow(row['frequency']);
  final config = ownerRow(row['configuration']);
  final responsibilityRecord = ownerRow(config['responsibilityRecord']);
  final reviewRequired = config['reviewRequired'] as bool? ?? false;
  final documentation = Map.of(ownerRow(config['technicalDocumentation']))
    ..removeWhere(
      (key, value) =>
          value == null || (key == 'environments' && ownerRows(value).isEmpty),
    );
  var environments = pmocEnvironmentSelection(
    ownerRows(documentation['environments']),
  );
  final location = ownerRow(config['serviceLocation']);
  final locationLabel = pmocLocationLabel(config['serviceLocation']);
  final initialAddress = locationLabel == null
      ? rowOrNull(location)
      : {...location, 'label': locationLabel};
  final rawScope = config['scope'];
  final scopeDetails = Map.of(ownerRow(rawScope))..remove('description');
  final initialScope =
      present(
        rawScope is String
            ? rawScope
            : ownerString(ownerRow(rawScope), 'description'),
      ) ??
      '';
  final serviceTypes = config['serviceTypes'];
  final savedTypes = serviceTypes is String
      ? pmocLines(serviceTypes)
      : ownerValues(serviceTypes).map((value) => value.trim()).toList();
  final types = pmocSplitKnown(pmocServiceTypes, savedTypes);
  final initialTypes = pmocMerge(types.known, types.other.join('\n'));
  final guidance = pmocSplitKnown(
    pmocEmergencyGuidance,
    pmocLines(ownerString(documentation, 'emergencyProcedures')),
  );
  final editableSchedule = current == null || row['status'] == 'DRAFT';
  final customerId = ownerId(customer ?? ownerRow(row['customer']));
  /* O plano criado numa tentativa anterior cuja ativação falhou. */
  String? createdId;
  return ownerForm(
    context,
    title: current == null
        ? 'Novo PMOC · ${ownerText(customer!)}'
        : 'Editar PMOC',
    zone: tools.zone,
    sections: const {
      'name': 'Plano e equipe',
      'units': 'Roteiros e local',
      'establishmentName': 'Local e ambientes',
      'startsOn': 'Vigência',
    },
    fields: [
      OwnerFormField(
        'name',
        'Nome do plano',
        required: true,
        initial: row['name'],
      ),
      OwnerFormField(
        'responsible',
        'Responsável técnico',
        required: true,
        initial: rowOrNull(row['technicalResponsible']),
        pick: (search) => tools.technicians(search, responsible: true),
        /* O registro do RT sugere o documento; a pessoa troca pelo número
           da ART/TRT do contrato quando houver. */
        fills: (picked) {
          final record = pmocSuggestedResponsibility(
            picked is OwnerRow ? picked : null,
          );
          return {
            'responsibilityType': record?.type ?? 'UNSPECIFIED',
            'responsibilityNumber': record?.number,
          };
        },
      ),
      OwnerFormField(
        'responsibilityType',
        'Documento de responsabilidade',
        initial: responsibilityRecord['type'] ?? 'UNSPECIFIED',
        choices: const {
          'UNSPECIFIED': 'Não informado',
          'ART': 'ART — engenheiro (CREA)',
          'TRT': 'TRT — técnico (CRT/CFT)',
        },
        help:
            'O documento que o responsável técnico emitiu no conselho dele '
            'para este PMOC. Ao escolher o RT, vem preenchido com o registro '
            'dele (CREA, CRT ou CFT); troque pelo número da ART ou do TRT '
            'quando houver, ou deixe «Não informado».',
      ),
      OwnerFormField(
        'responsibilityNumber',
        'Número da ART ou do TRT',
        initial: responsibilityRecord['number'],
        maxLength: 100,
        fillable: true,
        help: 'Como está impresso no documento.',
      ),
      OwnerFormField(
        'reviewRequired',
        'Exigir aprovação técnica dos relatórios',
        initial: reviewRequired,
        toggle: true,
        help:
            'O PDF final fica disponível após a aprovação do responsável '
            'técnico.',
      ),
      OwnerFormField(
        'technician',
        'Técnico em campo',
        initial: rowOrNull(row['technician']),
        pick: tools.technicians,
      ),
      if (current == null)
        OwnerFormField(
          'assets',
          'Equipamentos cobertos',
          many: true,
          required: true,
          pick: (search) => tools.equipment(customerId, search),
        ),
      OwnerFormField(
        'units',
        'Unidades e roteiros do PMOC',
        many: true,
        initial: ownerRows(row['units']),
        pick: (search) async => (await tools.repo.options(
          '/pmoc/units',
        )).where((row) => matches(row, search)).toList(),
      ),
      OwnerFormField(
        'address',
        'Endereço da instalação',
        initial: initialAddress,
        pick: (search) => tools.addresses(customerId, search),
        help:
            'Onde ficam os equipamentos. Em branco, vale o endereço do '
            'cliente.',
      ),
      const OwnerFormField(
        'installationAddressText',
        'Outro endereço (se não estiver na lista)',
        maxLength: 500,
      ),
      OwnerFormField(
        'serviceTypeOptions',
        'Serviços incluídos no plano',
        many: true,
        initial: pmocOptionRows(types.known),
        pick: (search) async => pmocOptionRows(
          pmocServiceTypes.where(
            (item) => item.toLowerCase().contains(search.toLowerCase()),
          ),
        ),
        help: 'Toque para marcar os serviços que o plano cobre.',
      ),
      OwnerFormField(
        'serviceTypes',
        'Outros serviços (opcional, um por linha)',
        initial: types.other.join('\n'),
        lines: 2,
        maxLength: 2000,
      ),
      OwnerFormField(
        'scope',
        'Observações sobre o escopo (opcional)',
        initial: initialScope,
        lines: 2,
        maxLength: 4000,
        help:
            'Só o que os serviços marcados não explicam, como exclusões ou '
            'combinados com o cliente.',
      ),
      OwnerFormField(
        'establishmentName',
        'Nome do local (opcional)',
        initial: documentation['establishmentName'],
        help:
            'Como o local é conhecido, se for diferente do nome do cliente. '
            'Ex.: Clínica Boa Saúde — unidade Centro.',
      ),
      OwnerFormField(
        'customerRole',
        'O cliente é, em relação ao imóvel',
        initial: documentation['customerRole'] ?? 'UNSPECIFIED',
        choices: const {
          'UNSPECIFIED': 'Não informado',
          'OWNER': 'Proprietário (dono do imóvel)',
          'TENANT': 'Locatário (aluga o imóvel)',
          'REPRESENTATIVE': 'Preposto (síndico, administradora)',
        },
      ),
      OwnerFormField(
        'environments',
        'Ambientes climatizados',
        initial: environments,
        select: (context) async {
          final result = await ownerPmocEnvironments(context, environments);
          if (result?.value case final selected?) environments = selected;
          return result;
        },
        help:
            'Cada sala ou área atendida pelo ar-condicionado, como '
            '«Recepção» ou «Sala de reunião 2». As medições de qualidade do '
            'ar são registradas por ambiente.',
      ),
      OwnerFormField(
        'emergencyOptions',
        'O que fazer em caso de falha ou emergência',
        many: true,
        initial: pmocOptionRows(guidance.known),
        pick: (search) async => pmocOptionRows(
          pmocEmergencyGuidance.where(
            (item) => item.toLowerCase().contains(search.toLowerCase()),
          ),
        ),
        help:
            'Toque para marcar as orientações que valem para este local. '
            'Elas aparecem no documento do plano.',
      ),
      OwnerFormField(
        'emergencyProcedures',
        'Outras orientações (opcional)',
        initial: guidance.other.join('\n'),
        lines: 2,
        maxLength: 3000,
      ),
      OwnerFormField(
        'installationProjectReference',
        'Projeto de instalação (opcional)',
        initial: documentation['installationProjectReference'],
        maxLength: 500,
        help:
            'Código ou revisão do projeto, se houver. Ex.: PRJ-AC-012 rev. 3.',
      ),
      if (editableSchedule) ...[
        OwnerFormField(
          'startsOn',
          'Início da vigência',
          date: true,
          required: true,
          initial:
              DateTime.tryParse(ownerString(validity, 'startsOn') ?? '') ??
              tools.now,
        ),
        OwnerFormField(
          'endsOn',
          'Fim da vigência',
          date: true,
          initial: DateTime.tryParse(ownerString(validity, 'endsOn') ?? ''),
        ),
        OwnerFormField(
          'frequencyAmount',
          'Intervalo',
          required: true,
          numeric: true,
          initial: frequency['amount'] ?? 1,
          maxLength: 3,
        ),
        OwnerFormField(
          'frequencyUnit',
          'Periodicidade',
          required: true,
          initial: frequency['unit'] ?? 'MONTHS',
          choices: const {
            'DAYS': 'Dias',
            'WEEKS': 'Semanas',
            'MONTHS': 'Meses',
            'YEARS': 'Anos',
          },
        ),
      ],
      OwnerFormField(
        'notes',
        'Observações',
        initial: row['notes'],
        lines: 3,
        maxLength: 4000,
      ),
    ],
    save: (values, _) async {
      final manualAddress = ownerString(values, 'installationAddressText');
      final address = manualAddress == null
          ? _serviceLocation(values['address'])
          : {'address': manualAddress};
      final scope = ownerString(values, 'scope')?.trim() ?? '';
      final serviceTypes = pmocMerge(
        pmocChosen(pmocServiceTypes, values['serviceTypeOptions']),
        ownerString(values, 'serviceTypes'),
      );
      final emergency = pmocMerge(
        pmocChosen(pmocEmergencyGuidance, values['emergencyOptions']),
        ownerString(values, 'emergencyProcedures'),
      ).join('\n');
      final frequencyAmount = int.tryParse(
        ownerString(values, 'frequencyAmount') ?? '',
      );
      if (editableSchedule &&
          (frequencyAmount == null ||
              frequencyAmount < 1 ||
              frequencyAmount > 120)) {
        throw const OwnerInputError('Informe um intervalo inteiro de 1 a 120.');
      }
      final startsOn = isoDate(values, 'startsOn');
      final endsOn = isoDate(values, 'endsOn');
      if (endsOn != null &&
          startsOn != null &&
          endsOn.compareTo(startsOn) < 0) {
        throw const OwnerInputError(
          'O fim da vigência deve ser igual ou posterior ao início.',
        );
      }
      final technicalDocumentation = <String, Object?>{
        for (final key in [
          'establishmentName',
          'customerRole',
          'installationProjectReference',
        ])
          if (ownerString(values, key) case final value?
              when key != 'customerRole' || value != 'UNSPECIFIED')
            key: value,
        if (emergency.isNotEmpty) 'emergencyProcedures': emergency,
        if (ownerRows(environments['items']).isNotEmpty)
          'environments': environments['items'],
      };
      final documentationChanged =
          technicalDocumentation.length != documentation.length ||
          technicalDocumentation.entries.any(
            (entry) =>
                jsonEncode(documentation[entry.key]) != jsonEncode(entry.value),
          );
      final recordType = ownerString(values, 'responsibilityType');
      final recordNumber = ownerString(values, 'responsibilityNumber');
      final recordChanged =
          recordType != (responsibilityRecord['type'] ?? 'UNSPECIFIED') ||
          recordNumber != responsibilityRecord['number'];
      if (recordChanged &&
          (recordType == 'ART' || recordType == 'TRT') &&
          recordNumber == null) {
        throw const OwnerInputError('Informe o número da ART ou do TRT.');
      }
      final input = {
        'name': values['name'],
        'technicalResponsibleUserId': pickId(values['responsible']),
        if (recordChanged)
          'responsibilityRecord': recordType == 'ART' || recordType == 'TRT'
              ? {'type': recordType, 'number': recordNumber}
              : null,
        if (current == null ||
            (values['reviewRequired'] == true) != reviewRequired)
          'reviewRequired': values['reviewRequired'] == true,
        if (pickId(values['technician']) case final id?) 'technicianUserId': id,
        'unitIds': pickIds(values['units']),
        if (documentationChanged)
          'technicalDocumentation': technicalDocumentation,
        if (manualAddress != null ||
            (!identical(values['address'], initialAddress) &&
                (current != null || address.isNotEmpty)))
          'serviceLocation': address,
        if (scope != initialScope)
          'scope': {
            ...scopeDetails,
            if (scope.isNotEmpty) 'description': scope,
          },
        if (jsonEncode(serviceTypes) != jsonEncode(initialTypes))
          'serviceTypes': serviceTypes,
        if (editableSchedule) ...{
          'startsOn': startsOn,
          if (endsOn != null) 'endsOn': endsOn,
          'frequencyAmount': frequencyAmount,
          'frequencyUnit': values['frequencyUnit'],
        },
        'notes': values['notes'] ?? '',
      };
      if (current != null) {
        return tools.repo.update('/pmoc/plans/${ownerId(row)}', input);
      }
      /* Cria e ativa, como o assistente da web. O plano nascia em rascunho
         e ficava lá: nada gerava ciclo nem agenda, e nada na tela dizia por
         quê. O contrato à espera do cliente não segura o plano: ele fica
         ativo e a assinatura aparece como pendente. Se a ativação falhar, o
         plano já existe e salvar de novo só tenta ativar, sem duplicar. */
      createdId ??= ownerId(
        await tools.repo.create('/pmoc/plans', {
          ...input,
          'businessUnitId': tools.unitId,
          'customerId': customerId,
          'assetIds': pickIds(values['assets']),
        }),
      );
      try {
        await tools.repo.post('/pmoc/plans/$createdId/activate');
      } catch (error) {
        throw OwnerInputError(
          'O PMOC foi criado, mas não foi ativado: ${ownerError(error)} '
          'Toque em salvar para tentar ativar de novo.',
        );
      }
    },
  );
}

OwnerRow _serviceLocation(Object? value) {
  final row = ownerRow(value);
  return {
    for (final key in [
      'id',
      'label',
      'street',
      'number',
      'district',
      'complement',
      'city',
      'stateCode',
      'postalCode',
    ])
      if (present(ownerString(row, key)) case final text?) key: text,
    if (present(ownerString(row, 'state') ?? ownerString(row, 'stateCode'))
        case final state?)
      'state': state,
  };
}

Future<bool> _pmocActions(
  BuildContext context,
  OwnerTools tools,
  OwnerRow summary,
) async {
  final path = '/pmoc/plans/${ownerId(summary)}';
  final row = await tools.repo.read(path);
  if (!context.mounted) return false;
  final transitions = ownerValues(row['allowedTransitions']);
  /* O RT acompanha; editar e encerrar o contrato é de quem o administra. */
  final manage = !tools.responsibleOnly && tools.can('pmoc', 'pmoc.manage');
  return ownerActions(
    context,
    ownerText(row),
    [
      if (manage &&
          const ['DRAFT', 'ACTIVE', 'SUSPENDED'].contains(row['status']))
        OwnerAction(
          'Editar plano',
          Icons.edit_outlined,
          () => _pmocForm(context, tools, current: row),
        ),
      OwnerAction('Ciclos e execuções', Icons.event_repeat_outlined, () async {
        await ownerOpenRecords(context, _pmocCycles(tools, ownerId(row)));
        return false;
      }),
      OwnerAction('Equipamentos cobertos', Icons.handyman_outlined, () async {
        await ownerOpenRecords(context, _pmocEquipment(tools, path, row));
        return false;
      }),
      if (!tools.responsibleOnly)
        OwnerAction('Contrato', Icons.description_outlined, () async {
          /* Por cima da lista, como as outras telas da área: pela rota, a
             tela do contrato abria atrás da Área do proprietário. */
          await Navigator.of(context).push<void>(
            MaterialPageRoute(
              builder: (_) => OwnerNotificationRecordScreen(
                recordId: ownerId(row),
                kind: OwnerNotificationRecordKind.pmocContract,
              ),
            ),
          );
          return false;
        }),
      if (manage && ownerPmocCanRequestSignature(row))
        OwnerAction(
          'Pedir assinatura do cliente',
          Icons.draw_outlined,
          description: 'No app do cliente ou por link',
          () => ownerPmocSignature(context, tools.repo, row),
        ),
      OwnerAction('Qualidade do ar', Icons.air_outlined, () async {
        await ownerOpenRecords(
          context,
          ownerPmocAirQuality(tools, ownerId(row)),
        );
        return false;
      }),
      if (manage) ...[
        if (transitions.contains('ACTIVE'))
          OwnerAction(
            'Ativar plano',
            Icons.play_circle_outline,
            () => _pmocTransition(
              context,
              tools,
              path,
              'activate',
              'Ativar plano',
            ),
          ),
        if (transitions.contains('SUSPENDED'))
          OwnerAction(
            'Suspender plano',
            Icons.pause_circle_outline,
            () => _pmocTransition(
              context,
              tools,
              path,
              'suspend',
              'Suspender plano',
            ),
          ),
        if (transitions.contains('CANCELLED'))
          OwnerAction(
            'Cancelar plano',
            Icons.cancel_outlined,
            () => _pmocTransition(
              context,
              tools,
              path,
              'cancel',
              'Cancelar plano',
            ),
          ),
      ],
    ],
    icon: Icons.event_repeat_outlined,
    eyebrow: 'Plano de PMOC',
    subtitle: ownerText(row, ['code']),
    badge: pmocBadge(row),
    facts: [
      ('Cliente', ownerText(ownerRow(row['customer']))),
      if (pmocSignatureNote(row) case final note?) ('Contrato', note),
      (
        'Próximo vencimento',
        ownerDateLabel(ownerString(ownerRow(row['compliance']), 'nextDueOn')),
      ),
      (
        'Vigência',
        [
          ownerDateLabel(ownerString(ownerRow(row['validity']), 'startsOn')),
          ownerDateLabel(ownerString(ownerRow(row['validity']), 'endsOn')),
        ].where((part) => part.isNotEmpty).join(' até '),
      ),
    ],
  );
}

Future<bool> _pmocTransition(
  BuildContext context,
  OwnerTools tools,
  String path,
  String command,
  String label,
) => ownerForm(
  context,
  title: label,
  action: label,
  fields: [
    OwnerFormField(
      'reason',
      'Motivo',
      maxLength: 500,
      lines: 3,
      required: command != 'activate',
    ),
  ],
  save: (values, _) => tools.repo.post('$path/$command', {
    if (values['reason'] case final String reason) 'reason': reason,
  }),
);

OwnerRecords _pmocEquipment(OwnerTools tools, String path, OwnerRow plan) {
  final manage =
      !tools.responsibleOnly &&
      tools.can('pmoc', 'pmoc.manage') &&
      plan['status'] != 'CANCELLED';
  final customerId = ownerId(ownerRow(plan['customer']));
  return OwnerRecords(
    title: 'Equipamentos cobertos',
    load: (_, _, _) => tools.repo.list('$path/equipment'),
    icon: Icons.handyman_outlined,
    caption: (row) => ownerText(ownerRow(row['asset'])),
    createLabel: 'Adicionar equipamento',
    create: !manage
        ? null
        : (context) async {
            final all = await tools.repo.options('$path/equipment');
            final covered = all
                .map((row) => ownerId(ownerRow(row['asset'])))
                .toSet();
            if (!context.mounted) return false;
            final choice = await ownerPick(
              context,
              title: 'Equipamento',
              load: (search) async => (await tools.equipment(
                customerId,
                search,
              )).where((row) => !covered.contains(ownerId(row))).toList(),
            );
            if (choice == null || choice.isEmpty) return false;
            await tools.repo.post('$path/equipment', {
              'assetId': ownerId(choice.first),
            });
            return true;
          },
    open: !manage
        ? null
        : (context, row) => ownerActions(
            context,
            ownerText(ownerRow(row['asset'])),
            icon: Icons.handyman_outlined,
            eyebrow: 'Coberto pelo plano',
            [
              OwnerAction(
                'Retirar do plano',
                Icons.remove_circle_outline,
                () => tools.remove(
                  context,
                  '$path/equipment/${ownerId(row)}',
                  'cobertura do equipamento',
                  description: 'O histórico das execuções será preservado.',
                ),
              ),
            ],
          ),
  );
}

OwnerRecords _pmocCycles(OwnerTools tools, String planId) => OwnerRecords(
  title: 'Ciclos de PMOC',
  load: (_, _, _) => tools.repo.list('/pmoc/plans/$planId/executions'),
  icon: Icons.event_available_outlined,
  caption: (row) => 'Ciclo ${row['sequenceNumber'] ?? ''}',
  subtitle: (row) => [
    ownerDateLabel(ownerString(row, 'dueOn')),
    ownerStatus(row['status']),
  ].where((part) => part.isNotEmpty).join(' · '),
  open: (context, row) async {
    await ownerOpenRecords(
      context,
      _pmocExecutions(tools, planId, ownerId(row)),
    );
    return false;
  },
);

Future<bool> showOwnerPmocAttendance(
  BuildContext context,
  OwnerTools tools,
  String planId,
  String cycleId,
  String assetId,
) async {
  final records = _pmocExecutions(tools, planId, cycleId);
  final rows = await tools.repo.options(
    '/pmoc/plans/$planId/cycles/$cycleId/equipment-executions',
  );
  if (!context.mounted) return false;
  for (final row in rows) {
    if (ownerId(ownerRow(row['equipment'])) != assetId) continue;
    final actions = ownerValues(ownerRow(row['management'])['allowedActions']);
    if (actions.isNotEmpty) return records.open!(context, row);
    break;
  }
  return _pmocActions(context, tools, {'id': planId});
}

Future<bool> showOwnerRvtAttendance(
  BuildContext context,
  OwnerTools tools,
  String occurrenceId,
) async {
  final preparation = await tools.repo.read(
    '/rvt/occurrences/$occurrenceId/preparation',
  );
  final configurationId = ownerId(ownerRow(preparation['configuration']));
  final path = '/rvt/configurations/$configurationId';
  final configuration = await tools.repo.read(path);
  if (!context.mounted) return false;
  final records = _rvtVisits(tools, path, configuration);
  for (final row in ownerRows(configuration['occurrences'])) {
    if (ownerId(row) == occurrenceId && row['executionId'] == null) {
      return records.open!(context, row);
    }
  }
  await ownerOpenRecords(context, records);
  return false;
}

OwnerRecords _pmocExecutions(OwnerTools tools, String planId, String cycleId) {
  final cycle = '/pmoc/plans/$planId/cycles/$cycleId';
  return OwnerRecords(
    title: 'Execuções por equipamento',
    load: (_, _, _) => tools.repo.list('$cycle/equipment-executions'),
    icon: Icons.handyman_outlined,
    caption: (row) => ownerText(ownerRow(row['equipment'])),
    subtitle: (row) => [
      ownerText(ownerRow(row['plannedFieldTechnician'])),
      ownerInstant(
        tools.zone,
        ownerString(ownerRow(row['schedule']), 'scheduledFor'),
      ),
    ].where((part) => part.isNotEmpty).join(' · '),
    open: (context, row) {
      final equipment = ownerRow(row['equipment']);
      final permissions = ownerRow(row['management']);
      /* O RT acompanha a execução; agendar e cancelar é de quem escala. */
      final actions = tools.responsibleOnly
          ? const <String>[]
          : ownerValues(permissions['allowedActions']);
      final schedule = ownerRow(row['schedule']);
      final path = '$cycle/equipment/${ownerId(equipment)}';
      final version = permissions['version'];
      return ownerActions(
        context,
        ownerText(equipment),
        [
          /* "Iniciar", e não "Abrir": abrir é a ação do atendimento avulso. E
             inicia de fato — pela mesma porta da fila —, em vez de levar a uma
             tela que pedia para abrir de novo. */
          if (tools.session.isOwner &&
              ownerRow(row['eligibility'])['ready'] == true &&
              const ['NOT_STARTED', 'IN_PROGRESS'].contains(row['status']))
            OwnerAction(
              row['status'] == 'IN_PROGRESS'
                  ? 'Continuar atendimento'
                  : 'Iniciar atendimento',
              Icons.play_circle_outline,
              () => enterPmocAttendance(
                context,
                PmocAddressContract(
                  planId: planId,
                  cycleId: cycleId,
                  assetId: ownerId(equipment),
                ),
                start: true,
              ),
            ),
          if (rowOrNull(ownerRow(row['execution'])['artifactExecution'])
              case final artifact?)
            OwnerAction(
              'Relatório da execução',
              Icons.picture_as_pdf_outlined,
              description: 'Visualizar, baixar ou compartilhar',
              () =>
                  _pmocReport(context, ownerId(artifact), ownerText(equipment)),
            ),
          if (actions.contains('EDIT') && version is String)
            OwnerAction(
              row['status'] == 'CANCELLED'
                  ? 'Reabrir e reagendar'
                  : 'Agendar ou reatribuir',
              Icons.edit_calendar_outlined,
              () => ownerForm(
                context,
                title: 'Agendar execução',
                zone: tools.zone,
                fields: [
                  OwnerFormField(
                    'technician',
                    'Técnico em campo',
                    initial: rowOrNull(row['plannedFieldTechnician']),
                    pick: tools.technicians,
                  ),
                  OwnerFormField(
                    'scheduledFor',
                    'Data e hora',
                    time: true,
                    initial: tools.instant(schedule, 'scheduledFor'),
                  ),
                  OwnerFormField(
                    'notes',
                    'Observações',
                    initial: schedule['notes'],
                    maxLength: 1000,
                    lines: 3,
                  ),
                ],
                save: (values, _) => tools.repo.update('$path/schedule', {
                  'expectedVersion': version,
                  'responsibleFieldTechnicianId': pickId(values['technician']),
                  'scheduledFor': isoInstant(values, 'scheduledFor'),
                  'notes': values['notes'] ?? '',
                }),
              ),
            ),
          if (actions.contains('CANCEL') && version is String)
            OwnerAction(
              'Cancelar execução',
              Icons.cancel_outlined,
              () => ownerForm(
                context,
                title: 'Cancelar execução',
                action: 'Confirmar cancelamento',
                fields: const [
                  OwnerFormField(
                    'reason',
                    'Motivo',
                    required: true,
                    lines: 3,
                    maxLength: 1000,
                  ),
                ],
                save: (values, _) => tools.repo.post('$path/cancel', {
                  'expectedVersion': version,
                  'reason': values['reason'],
                }),
              ),
            ),
        ],
        icon: Icons.handyman_outlined,
        eyebrow: 'Execução de PMOC',
        badge: ownerBadge(row),
        facts: [
          (
            'Técnico em campo',
            ownerText(ownerRow(row['plannedFieldTechnician'])),
          ),
          (
            'Agendado para',
            ownerInstant(tools.zone, ownerString(schedule, 'scheduledFor')),
          ),
          ('Observações', ownerText(schedule, ['notes'])),
          (
            'Motivo do cancelamento',
            ownerText(schedule, ['cancellationReason']),
          ),
          (
            'Notas da execução',
            ownerText(ownerRow(row['execution']), ['notes']),
          ),
        ],
      );
    },
  );
}

/// O relatório de uma execução de PMOC, quando já foi emitido.
///
/// A revisão distribuível é a aprovada (ou a única, sem aprovação do RT).
/// Antes dela não há o que entregar, e a pessoa é avisada em vez de esperar.
Future<bool> _pmocReport(
  BuildContext context,
  String artifactExecutionId,
  String equipment,
) async {
  final repository = ProviderScope.containerOf(
    context,
    listen: false,
  ).read(pmocRepositoryProvider);
  final revision = distributableRevision(
    await repository.documentRevisions(artifactExecutionId),
  );
  if (!context.mounted) return false;
  if (revision == null) {
    throw const OwnerInputError(
      'O relatório desta execução ainda não está pronto. Ele fica disponível '
      'depois de emitido (e aprovado pelo RT, quando o plano exige).',
    );
  }
  final title = 'Relatório de PMOC · $equipment';
  await ownerDocumentSheet(
    context,
    title: title,
    subtitle: 'Revisão ${revision.revision}',
    fileName: 'relatorio-pmoc.pdf',
    fetch: (downloader) => downloader.fetchWith(
      access: () => repository.documentAccess(revision.id),
      fileName: 'relatorio-pmoc.pdf',
    ),
  );
  return false;
}

OwnerRecords ownerRvt(OwnerTools tools) => OwnerRecords(
  title: 'Visitas técnicas (RVT)',
  search: true,
  createLabel: 'Novo RVT',
  create: tools.can('rvt', 'rvt.manage') && tools.unitId != null
      ? (context) async {
          final customer = await tools.customer(context);
          if (customer == null || !context.mounted) return false;
          return _rvtForm(context, tools, customer: customer);
        }
      : null,
  load: (search, _, cursor) => tools.repo.list(
    '/rvt/configurations',
    query: {
      'businessUnitId': tools.unitId,
      'limit': 25,
      'cursor': cursor,
      'search': search,
    },
  ),
  icon: Icons.event_note_outlined,
  subtitle: (row) => _planCaption(row),
  open: (context, summary) => _rvtActions(context, tools, summary),
);

Future<bool> _rvtForm(
  BuildContext context,
  OwnerTools tools, {
  OwnerRow? current,
  OwnerRow? customer,
}) {
  final row = current ?? {};
  final coverage = ownerRow(row['coverage']);
  final location = ownerRow(row['serviceLocation']);
  final customerId = ownerId(customer ?? ownerRow(row['customer']));
  final timezone = OrbitTimezone.resolve([
    ownerString(row, 'timezone'),
    tools.session.businessUnit?.timezone,
    tools.zone.name,
  ]);
  final code = ownerCode('RVT');
  return ownerForm(
    context,
    title: current == null
        ? 'Novo RVT · ${ownerText(customer!)}'
        : 'Editar RVT',
    zone: timezone,
    sections: const {
      'name': 'Identificação',
      'start': 'Agenda',
      'address': 'Local e equipe',
    },
    fields: [
      OwnerFormField(
        'name',
        'Nome do atendimento',
        initial: row['name'],
        required: true,
      ),
      OwnerFormField(
        'type',
        'Tipo de manutenção',
        initial: rowOrNull(row['maintenanceType']),
        required: true,
        pick: (search) async => (await tools.repo.options(
          '/rvt/maintenance-types',
        )).where((row) => matches(row, search)).toList(),
      ),
      if (current == null)
        const OwnerFormField(
          'mode',
          'Tipo de agenda',
          initial: 'ONE_TIME',
          required: true,
          choices: {
            'ONE_TIME': 'Visita única',
            'RECURRING': 'Visitas recorrentes',
          },
        ),
      OwnerFormField(
        'start',
        'Data da primeira visita',
        required: true,
        date: true,
        initial:
            DateTime.tryParse(ownerString(coverage, 'start') ?? '') ??
            tools.now,
      ),
      if (current == null || row['scheduleMode'] == 'RECURRING')
        OwnerFormField(
          'end',
          'Fim da vigência (para recorrência)',
          date: true,
          initial: DateTime.tryParse(ownerString(coverage, 'end') ?? ''),
        ),
      OwnerFormField(
        'hour',
        'Hora prevista (HH:mm)',
        initial: row['startTime'] ?? '09:00',
        required: true,
        maxLength: 5,
      ),
      OwnerFormField(
        'address',
        'Endereço cadastrado',
        initial: rowOrNull(location),
        pick: (search) => tools.addresses(customerId, search),
      ),
      OwnerFormField(
        'assets',
        'Equipamentos',
        initial: ownerRows(row['equipment']),
        many: true,
        required: true,
        pick: (search) => tools.equipment(customerId, search),
      ),
      OwnerFormField(
        'technician',
        'Técnico em campo',
        initial: rowOrNull(row['defaultResponsibleFieldTechnician']),
        pick: tools.technicians,
      ),
      OwnerFormField(
        'responsible',
        'Responsável técnico',
        initial: rowOrNull(row['technicalResponsible']),
        pick: (search) => tools.technicians(search, responsible: true),
      ),
      OwnerFormField(
        'notes',
        'Orientações da visita',
        initial: ownerRow(row['procedure'])['description'],
        lines: 3,
        maxLength: 4000,
      ),
    ],
    save: (values, _) {
      final recurring = (row['scheduleMode'] ?? values['mode']) == 'RECURRING';
      final start = isoDate(values, 'start')!;
      final end = isoDate(values, 'end');
      final hour = values['hour'] as String;
      if (!RegExp(r'^([01]\d|2[0-3]):[0-5]\d$').hasMatch(hour)) {
        throw const OwnerInputError(
          'Informe a hora no formato HH:mm, entre 00:00 e 23:59.',
        );
      }
      if (recurring && (end == null || end.compareTo(start) < 0)) {
        throw const OwnerInputError(
          'Informe o fim da vigência para as visitas recorrentes.',
        );
      }
      final address = _serviceLocation(values['address']);
      if (address.isEmpty) {
        throw const OwnerInputError(
          'Selecione um endereço cadastrado para a visita.',
        );
      }
      final input = {
        'name': values['name'],
        'maintenanceTypeId': pickId(values['type']),
        'coverageStart': start,
        if (recurring) 'coverageEnd': end,
        'startTime': hour,
        'timezone': timezone.name,
        'serviceLocation': address,
        'equipmentIds': pickIds(values['assets']),
        'defaultResponsibleFieldTechnicianId': pickId(values['technician']),
        'technicalResponsibleUserId': pickId(values['responsible']),
        'requiresTechnicalResponsible': pickId(values['responsible']) != null,
        'procedure': {
          ...ownerRow(row['procedure']),
          'description': values['notes'] ?? '',
        },
      };
      return current == null
          ? tools.repo.post('/rvt/configurations', {
              ...input,
              'businessUnitId': tools.unitId,
              'customerId': customerId,
              'code': code,
              'scheduleMode': values['mode'],
            })
          : tools.repo.update('/rvt/configurations/${ownerId(row)}', input);
    },
  );
}

Future<bool> _rvtActions(
  BuildContext context,
  OwnerTools tools,
  OwnerRow summary,
) async {
  final path = '/rvt/configurations/${ownerId(summary)}';
  final row = await tools.repo.read(path);
  if (!context.mounted) return false;
  final manage = tools.can('rvt', 'rvt.manage') && row['status'] == 'ACTIVE';
  return ownerActions(
    context,
    ownerText(row),
    [
      if (manage)
        OwnerAction(
          'Editar RVT',
          Icons.edit_outlined,
          () => _rvtForm(context, tools, current: row),
        ),
      OwnerAction(
        'Visitas e atendimentos',
        Icons.event_note_outlined,
        () async {
          await ownerOpenRecords(context, _rvtVisits(tools, path, row));
          return false;
        },
      ),
      if (manage)
        OwnerAction('Cancelar RVT', Icons.cancel_outlined, () async {
          if (!await ownerConfirm(
            context,
            'Cancelar RVT?',
            'As visitas previstas serão canceladas e o histórico de atendimentos será preservado.',
            label: 'Cancelar RVT',
          )) {
            return false;
          }
          await tools.repo.remove(path);
          return true;
        }),
    ],
    icon: Icons.event_note_outlined,
    eyebrow: 'Visita técnica (RVT)',
    subtitle: ownerText(row, ['code']),
    badge: ownerBadge(row),
    facts: [
      ('Cliente', ownerText(ownerRow(row['customer']))),
      (
        'Técnico padrão',
        ownerText(ownerRow(row['defaultResponsibleFieldTechnician'])),
      ),
      (
        'Equipamentos',
        ownerRows(row['equipment']).map((item) => ownerText(item)).join(', '),
      ),
    ],
  );
}

OwnerRecords _rvtVisits(OwnerTools tools, String path, OwnerRow configuration) {
  final manage =
      tools.can('rvt', 'rvt.manage') && configuration['status'] == 'ACTIVE';
  final occurrences = '$path/occurrences';
  final timezone = OrbitTimezone.resolve([
    ownerString(configuration, 'timezone'),
    tools.zone.name,
  ]);
  return OwnerRecords(
    title: 'Visitas · ${ownerText(configuration)}',
    load: (_, _, _) async =>
        OwnerPage(ownerRows((await tools.repo.read(path))['occurrences'])),
    icon: Icons.event_outlined,
    caption: (row) =>
        'Visita ${row['sequence'] ?? row['sequenceNumber'] ?? ''}',
    subtitle: (row) => [
      ownerInstant(timezone, ownerString(row, 'scheduledFor')),
      ownerStatus(row['status']),
    ].where((part) => part.isNotEmpty).join(' · '),
    createLabel: 'Nova visita',
    create: manage
        ? (context) => _visitForm(context, tools, configuration, occurrences)
        : null,
    open: (context, row) {
      final visit = '$occurrences/${ownerId(row)}';
      final editable =
          manage &&
          const ['SCHEDULED', 'CANCELLED'].contains(row['status']) &&
          row['executionId'] == null;
      final assets = ownerRows(configuration['equipment']).where(
        (asset) => ownerValues(row['equipmentIds']).contains(ownerId(asset)),
      );
      return ownerActions(
        context,
        'Visita ${row['sequence'] ?? ''}',
        [
          if (editable)
            OwnerAction(
              'Reagendar ou reatribuir',
              Icons.edit_calendar_outlined,
              () => _visitForm(
                context,
                tools,
                configuration,
                occurrences,
                current: row,
              ),
            ),
          if (editable && row['status'] == 'SCHEDULED')
            OwnerAction('Cancelar visita', Icons.cancel_outlined, () async {
              if (!await ownerConfirm(
                context,
                'Cancelar visita?',
                'O agendamento será cancelado.',
                label: 'Cancelar visita',
              )) {
                return false;
              }
              await tools.repo.update(visit, {'status': 'CANCELLED'});
              return true;
            }),
          if (editable)
            OwnerAction(
              'Remover visita',
              Icons.delete_outline,
              () => tools.remove(context, visit, 'visita'),
            ),
        ],
        icon: Icons.event_outlined,
        eyebrow: ownerText(configuration),
        badge: ownerBadge(row),
        facts: [
          (
            'Data e hora',
            ownerInstant(timezone, ownerString(row, 'scheduledFor')),
          ),
          ('Equipamentos', assets.map((asset) => ownerText(asset)).join(', ')),
        ],
      );
    },
  );
}

Future<bool> _visitForm(
  BuildContext context,
  OwnerTools tools,
  OwnerRow configuration,
  String path, {
  OwnerRow? current,
}) async {
  final row = current ?? {};
  final timezone = OrbitTimezone.resolve([
    ownerString(configuration, 'timezone'),
    tools.zone.name,
  ]);
  final scheduled = DateTime.tryParse(ownerString(row, 'scheduledFor') ?? '');
  final choices = ownerRows(configuration['equipment']);
  final technicians = await tools.technicians('');
  if (!context.mounted) return false;
  final technicianId =
      row['responsibleFieldTechnicianId'] ??
      pickId(configuration['defaultResponsibleFieldTechnician']);
  return ownerForm(
    context,
    title: current == null ? 'Nova visita' : 'Reagendar ou reatribuir visita',
    zone: timezone,
    fields: [
      OwnerFormField(
        'scheduled',
        'Data e hora',
        required: true,
        time: true,
        initial: scheduled == null ? null : timezone.at(scheduled),
      ),
      OwnerFormField(
        'technician',
        'Técnico em campo',
        initial: technicians
            .where((row) => ownerId(row) == technicianId)
            .firstOrNull,
        pick: tools.technicians,
      ),
      OwnerFormField(
        'assets',
        'Equipamentos',
        many: true,
        required: true,
        initial: current == null
            ? choices
            : choices
                  .where(
                    (asset) => ownerValues(
                      row['equipmentIds'],
                    ).contains(ownerId(asset)),
                  )
                  .toList(),
        pick: (search) async =>
            choices.where((row) => matches(row, search)).toList(),
      ),
    ],
    save: (values, _) {
      final scheduled = values['scheduled'] as DateTime;
      final input = {
        'scheduledDate': ownerDate(scheduled),
        'startTime': ownerTime(scheduled),
        'responsibleFieldTechnicianId': pickId(values['technician']),
        'equipmentIds': pickIds(values['assets']),
        'status': 'SCHEDULED',
      };
      return current == null
          ? tools.repo.post(path, input)
          : tools.repo.update('$path/${ownerId(row)}', input);
    },
  );
}
