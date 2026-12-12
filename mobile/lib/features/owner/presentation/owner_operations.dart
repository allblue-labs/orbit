import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:timezone/timezone.dart' as tz;

import '../../../core/contracts/mobile_field_artifact_contracts.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../artifact/application/artifact_providers.dart';

import '../data/owner_repository.dart';
import 'owner_controls.dart';
import 'owner_documents.dart';
import 'owner_operation_wizard.dart';
import 'owner_records.dart';
import 'owner_tools.dart';

/// O recorte de datas da lista de operações.
enum OwnerOperationPeriod {
  all('Todas'),
  today('Hoje'),
  tomorrow('Amanhã'),
  week('Próximos 7 dias');

  const OwnerOperationPeriod(this.label);
  final String label;
}

/// Os status que valem filtro, na ordem em que o trabalho anda.
const ownerOperationStatusFilters = {
  'OPEN': 'Em aberto',
  'SCHEDULED': 'Agendadas',
  'IN_PROGRESS': 'Em andamento',
  'PAUSED': 'Pausadas',
  'COMPLETED': 'Concluídas',
  'CANCELLED': 'Canceladas',
};

/// A janela do período no fuso da empresa, em UTC para a API.
///
/// Começo e fim do dia são do fuso de [tools], não do aparelho: o "hoje" do
/// dono é o da agenda da empresa.
({String from, String to})? ownerOperationWindow(
  OwnerOperationPeriod period,
  DateTime now,
  tz.Location location,
) {
  final (int start, int days) = switch (period) {
    OwnerOperationPeriod.all => (0, 0),
    OwnerOperationPeriod.today => (0, 1),
    OwnerOperationPeriod.tomorrow => (1, 1),
    OwnerOperationPeriod.week => (0, 7),
  };
  if (days == 0) return null;
  final from = tz.TZDateTime(location, now.year, now.month, now.day + start);
  final to = tz.TZDateTime(
    location,
    now.year,
    now.month,
    now.day + start + days,
  ).subtract(const Duration(milliseconds: 1));
  return (
    from: from.toUtc().toIso8601String(),
    to: to.toUtc().toIso8601String(),
  );
}

/// Operações e OS: uma tela só, com filtros de período e status.
///
/// Antes eram duas entradas ("Operações de hoje" e "Operações e OS") sobre
/// a mesma lista; a de hoje filtrava pela data agendada e aparecia vazia
/// sempre que o dia não tinha OS com horário. Agora "Hoje" é um filtro, e a
/// tela abre em [period] (todas, por padrão).
class OwnerOperationsScreen extends StatefulWidget {
  const OwnerOperationsScreen({
    super.key,
    required this.tools,
    this.period = OwnerOperationPeriod.all,
  });

  final OwnerTools tools;
  final OwnerOperationPeriod period;

  @override
  State<OwnerOperationsScreen> createState() => _OwnerOperationsScreenState();
}

class _OwnerOperationsScreenState extends State<OwnerOperationsScreen> {
  late var _period = widget.period;
  String? _status;

  @override
  Widget build(BuildContext context) {
    final tools = widget.tools;
    final window = ownerOperationWindow(
      _period,
      tools.now,
      tools.zone.location,
    );
    final filtered = _period != OwnerOperationPeriod.all || _status != null;
    return OwnerRecords(
      title: 'Operações e OS',
      search: true,
      searchLabel: 'Buscar por cliente, código ou técnico',
      reloadKey: (_period, _status),
      header: _OperationFilters(
        period: _period,
        status: _status,
        onPeriod: (value) => setState(() => _period = value),
        onStatus: (value) => setState(() => _status = value),
        onClear: filtered
            ? () => setState(() {
                _period = OwnerOperationPeriod.all;
                _status = null;
              })
            : null,
      ),
      emptyMessage: filtered
          ? 'Nenhuma operação com esses filtros. OS sem data agendada só '
                'aparecem em «Todas».'
          : null,
      createLabel: 'Nova ordem de serviço',
      create:
          tools.can('operations', 'operations.create') && tools.unitId != null
          ? (context) => _createOperation(context, tools)
          : null,
      load: (search, page, _) => tools.repo.list(
        '/operations',
        query: {
          ...ownerPageQuery(search, page, unitId: tools.unitId),
          if (window != null) ...{
            'scheduledFrom': window.from,
            'scheduledTo': window.to,
          },
          if (_status case final status?) 'status': status,
        },
      ),
      icon: Icons.assignment_outlined,
      subtitle: (row) => _operationCaption(row, tools),
      open: (context, row) => showOwnerOperationActions(context, tools, row),
    );
  }
}

class _OperationFilters extends StatelessWidget {
  const _OperationFilters({
    required this.period,
    required this.status,
    required this.onPeriod,
    required this.onStatus,
    this.onClear,
  });

  final OwnerOperationPeriod period;
  final String? status;
  final ValueChanged<OwnerOperationPeriod> onPeriod;
  final ValueChanged<String?> onStatus;
  final VoidCallback? onClear;

  Widget _row(List<Widget> chips) => SingleChildScrollView(
    scrollDirection: Axis.horizontal,
    padding: const EdgeInsets.symmetric(horizontal: OrbitSpacing.gutter),
    child: Row(
      children: [
        for (final chip in chips)
          Padding(
            padding: const EdgeInsets.only(right: OrbitSpacing.sm),
            child: chip,
          ),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: OrbitSpacing.xs),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _row([
          for (final value in OwnerOperationPeriod.values)
            ChoiceChip(
              key: Key('owner-operations-period-${value.name}'),
              label: Text(value.label),
              selected: period == value,
              onSelected: (_) => onPeriod(value),
            ),
        ]),
        const SizedBox(height: OrbitSpacing.xs),
        _row([
          ChoiceChip(
            label: const Text('Todos os status'),
            selected: status == null,
            onSelected: (_) => onStatus(null),
          ),
          for (final MapEntry(:key, :value)
              in ownerOperationStatusFilters.entries)
            ChoiceChip(
              key: Key('owner-operations-status-$key'),
              label: Text(value),
              selected: status == key,
              onSelected: (_) => onStatus(status == key ? null : key),
            ),
          if (onClear != null)
            TextButton.icon(
              onPressed: onClear,
              icon: const Icon(Icons.filter_alt_off_outlined, size: 18),
              label: const Text('Limpar'),
            ),
        ]),
      ],
    ),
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
      if (row['status'] == 'COMPLETED')
        OwnerAction(
          'Documento da OS',
          Icons.picture_as_pdf_outlined,
          description: 'Visualizar, baixar ou compartilhar',
          () => _operationDocument(context, row),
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

/// O PDF da OS concluída, o mesmo que o técnico entrega em campo.
///
/// Sem documento emitido (OS concluída sem gerar o PDF), a pessoa é avisada
/// em vez de abrir uma folha que não tem o que entregar.
Future<bool> _operationDocument(BuildContext context, OwnerRow row) async {
  final repository = ProviderScope.containerOf(
    context,
    listen: false,
  ).read(artifactRepositoryProvider);
  final preparation = await repository.preparation(
    sourceType: FieldArtifactSourceType.operation,
    sourceId: ownerId(row),
  );
  final artifact = preparation.existingArtifact;
  if (!context.mounted) return false;
  if (artifact == null || !artifact.downloadAvailable) {
    throw const OwnerInputError(
      'O documento desta OS ainda não foi gerado. Ele é emitido no app ao '
      'concluir o atendimento.',
    );
  }
  final code = ownerText(row, ['serviceOrderCode', 'code']);
  final fileName = '${code.isEmpty ? 'ordem-de-servico' : code}.pdf';
  await ownerDocumentSheet(
    context,
    title: code.isEmpty ? 'Ordem de serviço' : 'Ordem de serviço $code',
    subtitle: ownerText(ownerRow(row['customer'])),
    fileName: fileName,
    fetch: (downloader) =>
        downloader.fetch(artifactId: artifact.id, fileName: fileName),
  );
  return false;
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
