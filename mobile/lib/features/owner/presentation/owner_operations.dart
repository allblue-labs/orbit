import 'package:flutter/material.dart';
import 'package:timezone/timezone.dart' as tz;

import '../data/owner_repository.dart';
import 'owner_controls.dart';
import 'owner_operation_wizard.dart';
import 'owner_records.dart';
import 'owner_tools.dart';

OwnerRecords ownerOperations(OwnerTools tools, {bool today = false}) {
  final now = tools.now;
  final start = tz.TZDateTime(
    tools.zone.location,
    now.year,
    now.month,
    now.day,
  ).toUtc();
  final end = tz.TZDateTime(
    tools.zone.location,
    now.year,
    now.month,
    now.day + 1,
  ).toUtc().subtract(const Duration(milliseconds: 1));
  return OwnerRecords(
    title: today ? 'Operações de hoje' : 'Operações e OS',
    search: true,
    createLabel: 'Nova ordem de serviço',
    create: tools.can('operations', 'operations.create') && tools.unitId != null
        ? (context) => _createOperation(context, tools)
        : null,
    load: (search, page, _) => tools.repo.list(
      '/operations',
      query: {
        ...ownerPageQuery(search, page, unitId: tools.unitId),
        if (today) ...{
          'scheduledFrom': start.toIso8601String(),
          'scheduledTo': end.toIso8601String(),
        },
      },
    ),
    icon: Icons.assignment_outlined,
    subtitle: (row) => _operationCaption(row, tools),
    open: (context, row) => showOwnerOperationActions(context, tools, row),
  );
}

/// Quando primeiro: é o que se procura numa lista de OS.
String _operationCaption(OwnerRow row, OwnerTools tools) => [
  ownerInstant(tools.zone, ownerString(row, 'scheduledStart')),
  ownerText(ownerRow(row['customer'])),
  ownerText(row, ['serviceOrderCode', 'code']),
  ownerText(ownerRow(row['responsibleFieldTechnician'])),
].where((part) => part.isNotEmpty).join(' · ');

Future<bool> _createOperation(BuildContext context, OwnerTools tools) async {
  final customer = await tools.customer(context);
  if (customer == null || !context.mounted) return false;
  return showOwnerOperationWizard(
    context,
    tools,
    customer: customer,
    code: ownerCode('OS'),
    checkSchedule: (context, users, start, end, {exclude}) =>
        _checkSchedule(context, tools, users, start, end, exclude: exclude),
  );
}

Future<bool> _operationForm(
  BuildContext context,
  OwnerTools tools, {
  required OwnerRow current,
}) => showOwnerOperationWizard(
  context,
  tools,
  current: current,
  checkSchedule: (context, users, start, end, {exclude}) =>
      _checkSchedule(context, tools, users, start, end, exclude: exclude),
);

Future<void> _checkSchedule(
  BuildContext context,
  OwnerTools tools,
  List<String> users,
  String? start,
  String? end, {
  String? exclude,
}) async {
  if (users.isEmpty || start == null) return;
  final warnings = await tools.repo.commandList('/operations/schedule-check', {
    'userIds': users.toSet().toList(),
    'scheduledStart': start,
    if (end != null) 'scheduledEnd': end,
    if (exclude != null) 'excludeOperationId': exclude,
  });
  if (warnings.isEmpty) return;
  if (!context.mounted ||
      !await ownerConfirm(
        context,
        'Horário próximo de outro atendimento',
        warnings
            .take(3)
            .map(
              (row) => [
                ownerText(row, ['userName']),
                ownerText(row),
                ownerInstant(tools.zone, ownerString(row, 'startsAt')),
              ].where((part) => part.isNotEmpty).join(' · '),
            )
            .join('\n'),
        label: 'Manter horário',
      )) {
    throw const OwnerFormCancelled();
  }
}

Future<bool> showOwnerOperationActions(
  BuildContext context,
  OwnerTools tools,
  OwnerRow summary,
) async {
  final path = '/operations/${ownerId(summary)}';
  final row = await tools.repo.read(path);
  if (!context.mounted) return false;
  final finished = const {'COMPLETED', 'CANCELLED'}.contains(row['status']);
  return ownerActions(
    context,
    ownerText(row),
    [
      if (finished &&
          tools.session.isOwner &&
          ownerValues(row['transitions']).contains('OPEN'))
        OwnerAction('Reabrir atendimento', Icons.lock_open, () async {
          if (!await ownerConfirm(
            context,
            'Reabrir atendimento?',
            'O histórico e os documentos anteriores ficam disponíveis.',
            label: 'Reabrir',
          )) {
            return false;
          }
          await tools.repo.update('$path/status', {'status': 'OPEN'});
          return true;
        }),
      if (!finished && tools.can('operations', 'operations.update'))
        OwnerAction(
          'Editar ou reagendar',
          Icons.edit_calendar_outlined,
          () => _operationForm(context, tools, current: row),
        ),
      if (!finished && tools.can('operations', 'operations.assign'))
        OwnerAction(
          'Atribuir técnico em campo',
          Icons.person_add_alt,
          () async {
            final result = await ownerPick(
              context,
              title: 'Técnico em campo',
              load: tools.technicians,
            );
            if (!context.mounted || result == null || result.isEmpty) {
              return false;
            }
            final technician = ownerId(result.first);
            try {
              await _checkSchedule(
                context,
                tools,
                [technician],
                ownerString(row, 'scheduledStart'),
                ownerString(row, 'scheduledEnd'),
                exclude: ownerId(row),
              );
            } on OwnerFormCancelled {
              return false;
            }
            await tools.repo.update('$path/responsible-field-technician', {
              'userId': technician,
            });
            return true;
          },
        ),
      if (tools.can('operations', 'operations.history.read'))
        OwnerAction('Acompanhar histórico', Icons.history, () async {
          await ownerOpenRecords(
            context,
            OwnerRecords(
              title: 'Linha do tempo',
              load: (_, _, _) async => OwnerPage(
                ownerRows((await tools.repo.read('$path/timeline'))['events']),
              ),
              icon: Icons.history_rounded,
              badge: (_) => null,
              caption: (item) => _historyCaption(item),
              subtitle: (item) => [
                ownerInstant(tools.zone, ownerString(item, 'createdAt')),
                ownerText(ownerRow(item['user'])),
              ].where((part) => part.isNotEmpty).join(' · '),
            ),
          );
          return false;
        }),
      if (ownerValues(row['transitions']).contains('CANCELLED') &&
          tools.can('operations', 'operations.status.update'))
        OwnerAction(
          'Cancelar atendimento',
          Icons.cancel_outlined,
          () => ownerForm(
            context,
            title: 'Cancelar atendimento',
            action: 'Confirmar cancelamento',
            fields: const [
              OwnerFormField(
                'reason',
                'Motivo',
                required: true,
                maxLength: 500,
                lines: 3,
              ),
            ],
            save: (values, _) => tools.repo.update('$path/status', {
              'status': 'CANCELLED',
              'reason': values['reason'],
            }),
          ),
        ),
      if (row['status'] == 'CANCELLED' &&
          tools.can('operations', 'operations.delete'))
        OwnerAction(
          'Remover ordem de serviço',
          Icons.delete_outline,
          () => tools.remove(context, path, 'ordem de serviço'),
        ),
    ],
    icon: Icons.assignment_outlined,
    eyebrow: 'Ordem de serviço',
    subtitle: ownerText(row, ['serviceOrderCode', 'code']),
    badge: ownerBadge(row),
    facts: [
      ('Cliente', ownerText(ownerRow(row['customer']))),
      (
        'Agendado para',
        ownerInstant(tools.zone, ownerString(row, 'scheduledStart')),
      ),
      (
        'Técnico responsável',
        ownerText(ownerRow(row['responsibleFieldTechnician'])),
      ),
      if (rowOrNull(row['secondaryService']) case final other?)
        (
          'Serviço secundário',
          [
            ownerOperationKinds[other['kind']] ?? ownerText(other, ['kind']),
            ownerText(ownerRow(other['customerAddress'])),
          ].where((part) => part.isNotEmpty).join(' · '),
        ),
      if (ownerRows(row['serviceItems']).isNotEmpty)
        (
          'Serviços da OS',
          ownerRows(
            row['serviceItems'],
          ).map((item) => ownerText(item, ['description'])).join(', '),
        ),
      (
        'Equipamentos',
        ownerRows(row['assets']).map((item) => ownerText(item)).join(', '),
      ),
      ('Descrição', ownerText(row, ['description'])),
    ],
  );
}

String _historyCaption(OwnerRow item) {
  final status = ownerStatus(item['toStatus']);
  if (status.isNotEmpty) return status;
  return switch (item['action']) {
    'CREATED' => 'Atendimento criado',
    'UPDATED' => 'Dados atualizados',
    'ASSIGNED' => 'Técnico atribuído',
    'UNASSIGNED' => 'Atribuição removida',
    'ASSIGNMENT_AUTHORIZED' => 'Atendimento autorizado',
    'ASSIGNMENT_AUTHORIZATION_REVOKED' => 'Autorização retirada',
    _ => 'Atendimento atualizado',
  };
}
