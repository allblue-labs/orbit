/// A ordem de serviço na área do proprietário — o mesmo roteiro da web.
///
/// Cinco etapas, na ordem do painel: cliente e local; serviço e equipamentos
/// (com o serviço secundário); agenda e equipe; valores e checklist; revisão.
/// O serviço secundário usa o endereço do primeiro por padrão; desligado, o
/// endereço é um dos do cliente ou um novo, com busca por CEP. Cada serviço
/// tem os seus itens (do catálogo ou outros) e o seu checklist, com itens
/// extras. Com itens, o valor da OS é a soma deles.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:timezone/timezone.dart' as tz;

import '../../../core/contracts/walk_in_contracts.dart';
import '../../../core/design/orbit_wizard.dart';
import '../../../core/presentation/orbit_format.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../walk_in/data/walk_in_draft.dart';
import '../../walk_in/presentation/widgets/walk_in_fields.dart'
    show PostalCodeInputFormatter;
import '../../walk_in/presentation/widgets/walk_in_service_checklists.dart';
import '../../walk_in/presentation/widgets/walk_in_service_items.dart';
import '../data/owner_repository.dart';
import 'owner_controls.dart';
import 'owner_tools.dart';

const ownerOperationKinds = {
  'MAINTENANCE': 'Manutenção',
  'INSTALLATION': 'Instalação',
  'UNINSTALLATION': 'Desinstalação',
  'INSPECTION': 'Inspeção',
  'DELIVERY': 'Entrega',
  'OTHER': 'Outro',
};

const ownerOperationPriorities = {
  'LOW': 'Baixa',
  'NORMAL': 'Normal',
  'HIGH': 'Alta',
  'URGENT': 'Urgente',
};

/// Abre o roteiro. Devolve `true` quando a OS foi salva.
Future<bool> showOwnerOperationWizard(
  BuildContext context,
  OwnerTools tools, {
  OwnerRow? current,
  OwnerRow? customer,
  String? code,
  required Future<void> Function(
    BuildContext context,
    List<String> users,
    String? start,
    String? end, {
    String? exclude,
  })
  checkSchedule,
}) async =>
    await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        fullscreenDialog: true,
        builder: (_) => OwnerOperationWizard(
          tools: tools,
          current: current,
          customer: customer,
          code: code,
          checkSchedule: checkSchedule,
        ),
      ),
    ) ??
    false;

class OwnerOperationWizard extends StatefulWidget {
  const OwnerOperationWizard({
    super.key,
    required this.tools,
    required this.checkSchedule,
    this.current,
    this.customer,
    this.code,
  });

  final OwnerTools tools;
  final OwnerRow? current;
  final OwnerRow? customer;
  final String? code;
  final Future<void> Function(
    BuildContext context,
    List<String> users,
    String? start,
    String? end, {
    String? exclude,
  })
  checkSchedule;

  @override
  State<OwnerOperationWizard> createState() => _OwnerOperationWizardState();
}

class _OwnerOperationWizardState extends State<OwnerOperationWizard> {
  OwnerTools get tools => widget.tools;
  bool get creating => widget.current == null;
  OwnerRow get row => widget.current ?? const {};

  late final String? customerId = widget.customer == null
      ? ownerString(row, 'customerId')
      : ownerId(widget.customer!);
  late final String customerName = ownerText(
    widget.customer ?? ownerRow(row['customer']),
  );

  late final _title = TextEditingController(text: ownerString(row, 'title'));
  late final _description = TextEditingController(
    text: ownerString(row, 'description'),
  );
  late final _sector = TextEditingController(text: ownerString(row, 'sector'));
  late final _secondarySector = TextEditingController(
    text: ownerString(ownerRow(row['secondaryService']), 'sector'),
  );
  late final _amount = TextEditingController(
    text: _amountText(row['manualAmount']),
  );

  late String _kind = ownerString(row, 'kind') ?? 'MAINTENANCE';
  late String _priority = ownerString(row, 'priority') ?? 'NORMAL';
  late OwnerRow? _address = rowOrNull(row['customerAddress']);

  /* Serviço secundário. */
  late final OwnerRow? _secondaryAtual = rowOrNull(row['secondaryService']);
  late bool _secondary = _secondaryAtual != null;
  late String _secondaryKind =
      ownerString(_secondaryAtual ?? const {}, 'kind') ?? 'INSTALLATION';
  late bool _secondarySame = _secondaryAtual?['customerAddressId'] == null;
  late OwnerRow? _secondaryAddress = rowOrNull(
    _secondaryAtual?['customerAddress'],
  );

  /* Agenda e equipe. */
  late DateTime? _start = tools.instant(row, 'scheduledStart');
  late DateTime? _end = tools.instant(row, 'scheduledEnd');
  List<OwnerRow> _assets = const [];
  OwnerRow? _technician;
  List<OwnerRow> _assistants = const [];

  /* Valores e checklist. */
  late bool _amountVisible = row['amountVisibleInField'] == true;
  late List<WalkInServiceItemDraft> _items = [
    for (final item in ownerRows(row['serviceItems']))
      WalkInServiceItemDraft(
        slot: ownerString(item, 'slot') ?? 'PRIMARY',
        catalogItemId: ownerString(item, 'catalogItemId'),
        description: ownerString(item, 'description') ?? '',
        unit: ownerString(item, 'unit') ?? 'UN',
        quantity: double.tryParse('${item['quantity']}') ?? 1,
        unitPrice: double.tryParse('${item['unitPrice']}'),
      ),
  ];
  List<WalkInChecklistDraft> _checklists = const [];
  final Set<String> _removedChecklists = {};

  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _title.dispose();
    _description.dispose();
    _sector.dispose();
    _secondarySector.dispose();
    _amount.dispose();
    super.dispose();
  }

  static String _amountText(Object? value) {
    final number = double.tryParse('${value ?? ''}');
    return number == null ? '' : number.toStringAsFixed(2).replaceAll('.', ',');
  }

  /* ---------------------------------------------------------------- */
  /* Derivados                                                         */
  /* ---------------------------------------------------------------- */

  List<WalkInServiceItemDraft> get _activeItems => _items
      .where((item) => _secondary || item.slot == 'PRIMARY')
      .toList(growable: false);

  double get _itemsTotal =>
      (_activeItems.fold<double>(0, (sum, item) => sum + item.total) * 100)
          .round() /
      100;

  List<OwnerRow> _existingChecklists(String slot) => [
    for (final item in ownerRows(row['checklistExecutions']))
      if (item['status'] != 'CANCELLED' &&
          (ownerString(item, 'serviceSlot') ?? 'PRIMARY') == slot &&
          !_removedChecklists.contains(ownerId(item)))
        item,
  ];

  List<WalkInChecklistDraft> get _activeChecklists => _checklists
      .where((item) => _secondary || item.slot == 'PRIMARY')
      .toList(growable: false);

  String _kindLabel(String kind) => ownerOperationKinds[kind] ?? kind;

  /* ---------------------------------------------------------------- */
  /* Catálogo e modelos, pelas rotas da área do proprietário            */
  /* ---------------------------------------------------------------- */

  Future<List<WalkInCatalogServiceContract>> _loadServices() async =>
      (await tools.repo.options(
            '/catalog/products',
            query: {'kind': 'SERVICE', 'status': 'ACTIVE', 'limit': 100},
          ))
          .where(
            (item) =>
                item['businessUnitId'] == null ||
                item['businessUnitId'] == tools.unitId,
          )
          .map(WalkInCatalogServiceContract.fromJson)
          .toList(growable: false);

  Future<List<WalkInChecklistTemplateContract>> _loadTemplates() async =>
      (await tools.repo.options(
            '/checklist-templates',
            query: {'isActive': true, 'latestOnly': true, 'limit': 100},
          ))
          .map(
            (item) => WalkInChecklistTemplateContract(
              id: ownerId(item),
              name: ownerText(item, ['name']),
              operationKind: ownerString(item, 'operationKind'),
              isGeneral: item['isGeneral'] == true,
              itemCount: ownerRows(item['items']).length,
            ),
          )
          .toList(growable: false);

  /* ---------------------------------------------------------------- */
  /* Validação por etapa                                               */
  /* ---------------------------------------------------------------- */

  String? _issue(int step) => switch (step) {
    1 when _title.text.trim().length < 2 => 'Informe o título do serviço.',
    1 when _secondary && !_secondarySame && _secondaryAddress == null =>
      'Escolha o endereço do serviço secundário, ou considere o endereço do primeiro serviço.',
    2 when _start != null && _end != null && !_end!.isAfter(_start!) =>
      'O término precisa ser depois do início.',
    3 when _activeItems.any((item) => !item.isValid) =>
      'Confira os serviços da OS: cada um precisa de quantidade e valor.',
    3
        when _activeItems.isEmpty &&
            _amount.text.trim().isNotEmpty &&
            parseWalkInDecimal(_amount.text) == null =>
      'Valor manual inválido.',
    _ => null,
  };

  /* ---------------------------------------------------------------- */
  /* Salvar                                                            */
  /* ---------------------------------------------------------------- */

  Future<void> _save() async {
    if (_saving) return;
    for (var step = 0; step < 4; step++) {
      if (_issue(step) case final issue?) {
        setState(() => _error = issue);
        return;
      }
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final tech = creating
          ? (_technician == null ? null : ownerId(_technician!))
          : ownerString(row, 'responsibleFieldTechnicianId');
      final assistants = creating
          ? _assistants.map(ownerId).toList()
          : ownerRows(
              row['auxiliaryTechnicians'],
            ).map((item) => item['userId'] as String).toList();
      final start = _start?.toUtc().toIso8601String();
      final end = _end?.toUtc().toIso8601String();
      await widget.checkSchedule(
        context,
        [?tech, ...assistants],
        start,
        end,
        exclude: creating ? null : ownerId(row),
      );

      final itens = _activeItems.map((item) => item.toJson()).toList();
      final input = <String, dynamic>{
        'title': _title.text.trim(),
        'kind': _kind,
        'priority': _priority,
        'description': _description.text.trim(),
        'sector': _sector.text.trim(),
        if (_address != null) 'customerAddressId': ownerId(_address!),
        'scheduledStart': start,
        'scheduledEnd': end,
        'manualAmount': itens.isEmpty ? parseWalkInDecimal(_amount.text) : null,
        'amountVisibleInField': _amountVisible,
        ..._secondaryInput(),
      };
      final checklists = _activeChecklists
          .map((item) => item.toJson())
          .toList();

      if (creating) {
        await tools.repo.post('/operations', {
          ...input,
          'code': widget.code,
          'businessUnitId': tools.unitId,
          'customerId': customerId,
          'assetIds': _assets.map(ownerId).toList(),
          'responsibleFieldTechnicianId': ?tech,
          if (assistants.isNotEmpty) 'auxiliaryTechnicianIds': assistants,
          if (itens.isNotEmpty) 'serviceItems': itens,
          if (checklists.isNotEmpty) 'checklists': checklists,
        });
      } else {
        final path = '/operations/${ownerId(row)}';
        /* Como na web: na edição a lista de serviços vai sempre, e é ela que
           vale — vazia, a OS volta a usar o valor manual. */
        await tools.repo.update(path, {...input, 'serviceItems': itens});
        for (final id in _removedChecklists) {
          await tools.repo.post('/checklist-executions/$id/cancel');
        }
        for (final checklist in checklists) {
          await tools.repo.post('$path/checklists', checklist);
        }
      }
      if (mounted) Navigator.of(context).pop(true);
    } on OwnerFormCancelled {
      if (mounted) setState(() => _saving = false);
    } catch (error) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = ownerError(error);
        });
      }
    }
  }

  /// O secundário no corpo. Desligado numa edição, `null` remove o secundário
  /// inteiro — o servidor tira junto os serviços e os checklists abertos dele.
  OwnerRow _secondaryInput() {
    if (!_secondary) {
      return _secondaryAtual != null ? const {'secondaryKind': null} : const {};
    }
    return {
      'secondaryKind': _secondaryKind,
      'secondaryCustomerAddressId': _secondarySame || _secondaryAddress == null
          ? null
          : ownerId(_secondaryAddress!),
      'secondarySector': _secondarySector.text.trim(),
    };
  }

  /* ---------------------------------------------------------------- */
  /* Tela                                                              */
  /* ---------------------------------------------------------------- */

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final steps = [
      ('Cliente e local', 'Quem será atendido e onde.', _localStep()),
      (
        'Serviço e equipamentos',
        'O que será feito e, se houver, o serviço secundário.',
        _serviceStep(),
      ),
      ('Agenda e equipe', 'Quando e quem executa.', _scheduleStep()),
      (
        'Valores e checklist',
        'Os serviços de cada parte da OS e o roteiro de conferência.',
        _valuesStep(),
      ),
      ('Revisão', 'Confira antes de salvar.', _reviewStep()),
    ];
    return PopScope(
      canPop: !_saving,
      child: Scaffold(
        backgroundColor: palette.background,
        appBar: AppBar(
          title: Text(
            creating ? 'Nova OS · $customerName' : 'Editar ordem de serviço',
          ),
        ),
        /* Tocar fora de um campo fecha o teclado, em qualquer etapa. */
        body: GestureDetector(
          behavior: HitTestBehavior.translucent,
          onTap: () => FocusScope.of(context).unfocus(),
          child: SafeArea(
            child: SingleChildScrollView(
              padding: ownerPadding,
              keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
              child: OrbitWizard(
                preserveStepState: true,
                onBeforeStepChanged: (current, next) async {
                  if (_saving) return false;
                  if (next > current) {
                    for (var step = current; step < next; step++) {
                      if (_issue(step) case final issue?) {
                        setState(() => _error = issue);
                        return false;
                      }
                    }
                  }
                  if (_error != null) setState(() => _error = null);
                  return true;
                },
                footer: _error == null
                    ? null
                    : Padding(
                        padding: const EdgeInsets.only(bottom: OrbitSpacing.md),
                        child: Text(
                          _error!,
                          style: TextStyle(color: palette.danger),
                        ),
                      ),
                steps: [
                  for (final (index, (title, hint, child)) in steps.indexed)
                    OrbitWizardStep(
                      title: title,
                      hint: hint,
                      child: child,
                      forward: index == steps.length - 1
                          ? OrbitWizardForward(
                              label: creating
                                  ? 'Criar OS'
                                  : 'Salvar alterações',
                              onPressed: _save,
                              pending: _saving,
                            )
                          : null,
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _gap() => const SizedBox(height: OrbitSpacing.md);

  Widget _pickTile({
    required String label,
    required String value,
    required VoidCallback? onTap,
    String? help,
    IconData icon = Icons.chevron_right,
  }) {
    final palette = context.orbit;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(10),
          child: InputDecorator(
            decoration: InputDecoration(
              labelText: label,
              suffixIcon: onTap == null ? null : Icon(icon),
            ),
            child: Text(
              value,
              style: OrbitType.body.copyWith(color: palette.ink),
            ),
          ),
        ),
        if (help != null)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(
              help,
              style: OrbitType.caption.copyWith(color: palette.inkSubtle),
            ),
          ),
      ],
    );
  }

  Widget _choice(
    String label,
    String value,
    Map<String, String> options,
    ValueChanged<String> onChanged,
  ) => DropdownButtonFormField<String>(
    initialValue: value,
    isExpanded: true,
    decoration: InputDecoration(labelText: label),
    items: [
      for (final entry in options.entries)
        DropdownMenuItem(value: entry.key, child: Text(entry.value)),
    ],
    onChanged: _saving
        ? null
        : (selected) {
            if (selected != null) setState(() => onChanged(selected));
          },
  );

  /* Etapa 1 — cliente e local */
  Widget _localStep() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      _pickTile(label: 'Cliente', value: customerName, onTap: null),
      _gap(),
      _AddressPicker(
        tools: tools,
        customerId: customerId,
        label: _secondary
            ? 'Endereço do serviço primário'
            : 'Endereço do atendimento',
        value: _address,
        onChanged: (value) => setState(() => _address = value),
      ),
      _gap(),
      TextField(
        controller: _sector,
        maxLength: 120,
        decoration: const InputDecoration(
          labelText: 'Setor',
          hintText: 'Auditório, Sala 2, Cozinha…',
          helperText: 'Opcional — o ponto exato dentro do endereço.',
        ),
      ),
    ],
  );

  /* Etapa 2 — serviço e equipamentos */
  Widget _serviceStep() {
    final palette = context.orbit;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          controller: _title,
          maxLength: 220,
          textCapitalization: TextCapitalization.sentences,
          decoration: const InputDecoration(labelText: 'Título *'),
        ),
        _gap(),
        _choice(
          _secondary ? 'Serviço primário *' : 'Tipo de serviço *',
          _kind,
          ownerOperationKinds,
          (value) => _kind = value,
        ),
        _gap(),
        if (!_secondary)
          Align(
            alignment: Alignment.centerLeft,
            child: OutlinedButton.icon(
              key: const ValueKey('owner-operation.secondary.add'),
              onPressed: () => setState(() => _secondary = true),
              icon: const Icon(Icons.add, size: 18),
              label: const Text('Adicionar serviço secundário'),
            ),
          )
        else
          Container(
            decoration: BoxDecoration(
              color: palette.surfaceMuted,
              borderRadius: OrbitRadius.card,
              border: Border.all(color: palette.border, width: 0.75),
            ),
            padding: const EdgeInsets.all(OrbitSpacing.ms),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        'Serviço secundário',
                        style: OrbitType.label.copyWith(color: palette.ink),
                      ),
                    ),
                    TextButton.icon(
                      onPressed: () => setState(() {
                        _secondary = false;
                        _secondarySame = true;
                        _secondaryAddress = null;
                        /* Os serviços e checklists do secundário saem com ele. */
                        _items = _items
                            .where((item) => item.slot == 'PRIMARY')
                            .toList();
                        _checklists = _checklists
                            .where((item) => item.slot == 'PRIMARY')
                            .toList();
                      }),
                      icon: const Icon(Icons.delete_outline, size: 18),
                      label: const Text('Remover'),
                    ),
                  ],
                ),
                const SizedBox(height: OrbitSpacing.sm),
                _choice(
                  'Tipo *',
                  _secondaryKind,
                  ownerOperationKinds,
                  (value) => _secondaryKind = value,
                ),
                _gap(),
                TextField(
                  controller: _secondarySector,
                  maxLength: 120,
                  decoration: const InputDecoration(
                    labelText: 'Setor',
                    hintText: 'Auditório, Sala 2, Cozinha…',
                  ),
                ),
                CheckboxListTile(
                  key: const ValueKey('owner-operation.secondary.same'),
                  contentPadding: EdgeInsets.zero,
                  controlAffinity: ListTileControlAffinity.leading,
                  value: _secondarySame,
                  title: const Text(
                    'Considerar o endereço do primeiro serviço',
                  ),
                  subtitle: Text(
                    _secondarySame
                        ? 'O serviço secundário é feito no mesmo endereço do primário.'
                        : 'Escolha abaixo onde o serviço secundário é feito.',
                  ),
                  onChanged: (value) => setState(() {
                    _secondarySame = value ?? true;
                    if (_secondarySame) _secondaryAddress = null;
                  }),
                ),
                if (!_secondarySame)
                  _AddressPicker(
                    tools: tools,
                    customerId: customerId,
                    label: 'Endereço do serviço secundário *',
                    value: _secondaryAddress,
                    allowClear: false,
                    onChanged: (value) =>
                        setState(() => _secondaryAddress = value),
                  ),
              ],
            ),
          ),
        _gap(),
        TextField(
          controller: _description,
          maxLength: 4000,
          minLines: 3,
          maxLines: 6,
          /* Multilinha no iOS não tem "Concluído" por padrão: o Enter só
             quebrava linha e o teclado não saía. */
          keyboardType: TextInputType.text,
          textInputAction: TextInputAction.done,
          onSubmitted: (_) => FocusScope.of(context).unfocus(),
          textCapitalization: TextCapitalization.sentences,
          decoration: const InputDecoration(
            labelText: 'Solicitação do cliente',
          ),
        ),
        if (creating && customerId != null) ...[
          _gap(),
          _pickTile(
            label: 'Equipamentos',
            value: _assets.isEmpty
                ? 'Nenhum selecionado'
                : _assets.map((item) => ownerText(item)).join(', '),
            onTap: () async {
              final result = await ownerPick(
                context,
                title: 'Equipamentos',
                many: true,
                selected: _assets,
                load: (search) => tools.equipment(customerId!, search),
              );
              if (result != null && mounted) {
                setState(() => _assets = result);
              }
            },
          ),
        ],
      ],
    );
  }

  /* Etapa 3 — agenda e equipe */
  Widget _scheduleStep() {
    String label(DateTime? value) => value == null
        ? 'Não definido'
        : '${ownerDateLabel(ownerDate(value))} ${ownerTime(value)}';
    Future<void> pick(bool isStart) async {
      final current =
          (isStart ? _start : _end) ?? _start ?? tools.zone.at(DateTime.now());
      final day = await showDatePicker(
        context: context,
        initialDate: current,
        firstDate: DateTime(2000),
        lastDate: DateTime(2200),
      );
      if (!mounted || day == null) return;
      final time = await showTimePicker(
        context: context,
        initialTime: TimeOfDay.fromDateTime(current),
      );
      if (!mounted || time == null) return;
      final value = tz.TZDateTime(
        tools.zone.location,
        day.year,
        day.month,
        day.day,
        time.hour,
        time.minute,
      );
      setState(() => isStart ? _start = value : _end = value);
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _pickTile(
          label: 'Início previsto',
          value: label(_start),
          icon: Icons.event_outlined,
          onTap: () => pick(true),
        ),
        _gap(),
        _pickTile(
          label: 'Término previsto',
          value: label(_end),
          icon: Icons.event_outlined,
          help: 'Opcional. Horários no fuso ${tools.zone.name}.',
          onTap: () => pick(false),
        ),
        _gap(),
        _choice(
          'Prioridade',
          _priority,
          ownerOperationPriorities,
          (value) => _priority = value,
        ),
        _gap(),
        if (creating) ...[
          _pickTile(
            label: 'Técnico em campo',
            value: _technician == null
                ? 'Definir depois'
                : ownerText(_technician!),
            onTap: () async {
              final result = await ownerPick(
                context,
                title: 'Técnico em campo',
                allowClear: true,
                selected: [?_technician],
                load: tools.technicians,
              );
              if (result != null && mounted) {
                setState(() => _technician = result.firstOrNull);
              }
            },
          ),
          _gap(),
          _pickTile(
            label: 'Auxiliares',
            value: _assistants.isEmpty
                ? 'Nenhum'
                : _assistants.map((item) => ownerText(item)).join(', '),
            onTap: () async {
              final result = await ownerPick(
                context,
                title: 'Auxiliares',
                many: true,
                selected: _assistants,
                load: (search) => tools.technicians(search, assistant: true),
              );
              if (result != null && mounted) {
                setState(() => _assistants = result);
              }
            },
          ),
        ] else
          _pickTile(
            label: 'Técnico responsável',
            value:
                ownerText(ownerRow(row['responsibleFieldTechnician'])).isEmpty
                ? 'Não atribuído'
                : ownerText(ownerRow(row['responsibleFieldTechnician'])),
            help: 'Para trocar, use "Atribuir técnico em campo" na OS.',
            onTap: null,
          ),
      ],
    );
  }

  /* Etapa 4 — valores e checklist */
  Widget _valuesStep() {
    final palette = context.orbit;
    final primaryLabel = _kindLabel(_kind);
    final secondaryLabel = _secondary ? _kindLabel(_secondaryKind) : null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        WalkInServiceItems(
          items: _items,
          primaryLabel: primaryLabel,
          secondaryLabel: secondaryLabel,
          loadServices: _loadServices,
          onChanged: (items) => setState(() => _items = items),
        ),
        if (_activeItems.isEmpty) ...[
          _gap(),
          TextField(
            controller: _amount,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [
              FilteringTextInputFormatter.allow(RegExp(r'[0-9.,]')),
            ],
            decoration: const InputDecoration(
              labelText: r'Valor manual (R$)',
              hintText: '0,00',
              helperText:
                  'Opcional, quando a OS não tem serviços listados. Vazio usa o orçamento vinculado; zero é sem cobrança.',
              helperMaxLines: 3,
            ),
          ),
        ],
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          value: _amountVisible,
          title: const Text('Mostrar o valor ao técnico em campo'),
          subtitle: Text(
            _activeItems.isNotEmpty
                ? 'Exibe a soma dos serviços da OS.'
                : 'Exibe o valor manual ou, se vazio, o total do orçamento vinculado.',
          ),
          onChanged: (value) => setState(() => _amountVisible = value),
        ),
        if (!creating) ...[
          for (final slot in ['PRIMARY', if (_secondary) 'SECONDARY'])
            if (_existingChecklists(slot) case final existentes
                when existentes.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: OrbitSpacing.ms),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      slot == 'PRIMARY'
                          ? (_secondary
                                ? 'Checklists já na OS — serviço primário'
                                : 'Checklists já na OS')
                          : 'Checklists já na OS — serviço secundário',
                      style: OrbitType.caption.copyWith(
                        color: palette.inkMuted,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    for (final item in existentes)
                      ListTile(
                        contentPadding: EdgeInsets.zero,
                        dense: true,
                        title: Text(
                          ownerText(item, ['templateName']).isEmpty
                              ? 'Checklist'
                              : ownerText(item, ['templateName']),
                        ),
                        subtitle: Text(
                          item['status'] == 'COMPLETED'
                              ? 'Concluído'
                              : 'Em andamento · ${item['progress'] ?? 0}%',
                        ),
                        trailing: item['status'] == 'IN_PROGRESS'
                            ? IconButton(
                                tooltip: 'Remover checklist',
                                icon: const Icon(Icons.close, size: 18),
                                onPressed: () => setState(
                                  () => _removedChecklists.add(ownerId(item)),
                                ),
                              )
                            : null,
                      ),
                  ],
                ),
              ),
        ],
        WalkInServiceChecklists(
          checklists: _checklists,
          primaryKind: _kind,
          primaryLabel: primaryLabel,
          secondaryKind: _secondary ? _secondaryKind : null,
          secondaryLabel: secondaryLabel,
          loadTemplates: _loadTemplates,
          onChanged: (items) => setState(() => _checklists = items),
        ),
      ],
    );
  }

  /* Etapa 5 — revisão */
  Widget _reviewStep() {
    final palette = context.orbit;
    String services(String slot) {
      final lista = _activeItems.where((item) => item.slot == slot);
      return lista.isEmpty
          ? 'Nenhum'
          : lista
                .map(
                  (item) =>
                      '${item.quantity == item.quantity.roundToDouble() ? item.quantity.toStringAsFixed(0) : item.quantity} × ${item.description} — ${OrbitFormat.currency(item.total)}',
                )
                .join('\n');
    }

    String checklists(String slot) {
      final nomes = [
        for (final item in _existingChecklists(slot))
          ownerText(item, ['templateName']),
        for (final item in _activeChecklists.where((c) => c.slot == slot))
          '${item.name}${item.extras.isEmpty ? '' : ' (+${item.extras.length} extra)'}',
      ].where((name) => name.isNotEmpty);
      return nomes.isEmpty ? 'Nenhum' : nomes.join(', ');
    }

    final manual = parseWalkInDecimal(_amount.text);
    final amount = _activeItems.isNotEmpty
        ? '${OrbitFormat.currency(_itemsTotal)} (soma dos serviços)'
        : manual != null
        ? OrbitFormat.currency(manual)
        : 'Usar o orçamento vinculado';
    final entries = <(String, String)>[
      ('Cliente', customerName),
      (
        _secondary ? 'Endereço do serviço primário' : 'Endereço',
        _address == null ? 'Principal do cadastro' : ownerText(_address!),
      ),
      ('Setor', _sector.text.trim().isEmpty ? 'Não informado' : _sector.text),
      ('Título', _title.text),
      (_secondary ? 'Serviço primário' : 'Tipo', _kindLabel(_kind)),
      if (_secondary) ...[
        ('Serviço secundário', _kindLabel(_secondaryKind)),
        (
          'Endereço do serviço secundário',
          _secondarySame || _secondaryAddress == null
              ? 'Mesmo endereço do serviço primário'
              : ownerText(_secondaryAddress!),
        ),
        (
          'Setor do serviço secundário',
          _secondarySector.text.trim().isEmpty
              ? 'Não informado'
              : _secondarySector.text,
        ),
      ],
      ('Prioridade', ownerOperationPriorities[_priority] ?? _priority),
      (
        'Início previsto',
        _start == null
            ? 'Não definido'
            : '${ownerDateLabel(ownerDate(_start!))} ${ownerTime(_start!)}',
      ),
      if (creating) ...[
        (
          'Técnico em campo',
          _technician == null ? 'Definir depois' : ownerText(_technician!),
        ),
        (
          'Equipamentos',
          _assets.isEmpty
              ? 'Nenhum selecionado'
              : _assets.map((item) => ownerText(item)).join(', '),
        ),
      ],
      (
        _secondary ? 'Serviços do primário' : 'Serviços da OS',
        services('PRIMARY'),
      ),
      if (_secondary) ('Serviços do secundário', services('SECONDARY')),
      (
        _secondary ? 'Checklists do primário' : 'Checklists',
        checklists('PRIMARY'),
      ),
      if (_secondary) ('Checklists do secundário', checklists('SECONDARY')),
      ('Valor do atendimento', amount),
      (
        'Valor no aplicativo',
        _amountVisible ? 'Visível para o técnico' : 'Não exibir ao técnico',
      ),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final (label, value) in entries)
          Padding(
            padding: const EdgeInsets.only(bottom: OrbitSpacing.ms),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  style: OrbitType.caption.copyWith(color: palette.inkSubtle),
                ),
                const SizedBox(height: 2),
                Text(value, style: OrbitType.body.copyWith(color: palette.ink)),
              ],
            ),
          ),
      ],
    );
  }
}

/* ------------------------------------------------------------------ */
/* Endereço: um dos do cliente ou um novo, com busca por CEP           */
/* ------------------------------------------------------------------ */

class _AddressPicker extends StatelessWidget {
  const _AddressPicker({
    required this.tools,
    required this.customerId,
    required this.label,
    required this.value,
    required this.onChanged,
    this.allowClear = true,
  });

  final OwnerTools tools;
  final String? customerId;
  final String label;
  final OwnerRow? value;
  final ValueChanged<OwnerRow?> onChanged;
  final bool allowClear;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final id = customerId;
    if (id == null) {
      return Text(
        'Sem cliente vinculado — não há endereços para escolher.',
        style: OrbitType.caption.copyWith(color: palette.inkSubtle),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: () async {
            final result = await ownerPick(
              context,
              title: label.replaceAll(' *', ''),
              allowClear: allowClear,
              selected: [?value],
              load: (search) => tools.addresses(id, search),
            );
            if (result != null) onChanged(result.firstOrNull);
          },
          child: InputDecorator(
            decoration: InputDecoration(
              labelText: label,
              suffixIcon: const Icon(Icons.chevron_right),
            ),
            child: Text(
              value == null
                  ? (allowClear ? 'Principal do cadastro' : 'Escolher endereço')
                  : ownerText(value!),
              style: OrbitType.body.copyWith(color: palette.ink),
            ),
          ),
        ),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: () async {
              final created = await showModalBottomSheet<OwnerRow>(
                context: context,
                useSafeArea: true,
                isScrollControlled: true,
                showDragHandle: true,
                builder: (_) => _NewAddressSheet(tools: tools, customerId: id),
              );
              if (created != null) onChanged(created);
            },
            icon: const Icon(Icons.add_location_alt_outlined, size: 18),
            label: const Text('Novo endereço'),
          ),
        ),
      ],
    );
  }
}

class _NewAddressSheet extends StatefulWidget {
  const _NewAddressSheet({required this.tools, required this.customerId});

  final OwnerTools tools;
  final String customerId;

  @override
  State<_NewAddressSheet> createState() => _NewAddressSheetState();
}

class _NewAddressSheetState extends State<_NewAddressSheet> {
  final _label = TextEditingController();
  final _cep = TextEditingController();
  final _street = TextEditingController();
  final _number = TextEditingController();
  final _complement = TextEditingController();
  final _district = TextEditingController();
  final _city = TextEditingController();
  final _state = TextEditingController();
  final _notes = TextEditingController();
  bool _searching = false;
  bool _saving = false;
  String? _message;

  @override
  void dispose() {
    for (final controller in [
      _label,
      _cep,
      _street,
      _number,
      _complement,
      _district,
      _city,
      _state,
      _notes,
    ]) {
      controller.dispose();
    }
    super.dispose();
  }

  Future<void> _lookup() async {
    final digits = _cep.text.replaceAll(RegExp(r'\D'), '');
    if (digits.length != 8 || _searching) return;
    setState(() {
      _searching = true;
      _message = null;
    });
    try {
      final found = await widget.tools.repo.read(
        '/lookups/postal-code/$digits',
      );
      if (!mounted) return;
      setState(() {
        void fill(TextEditingController controller, String key) {
          final value = ownerString(found, key)?.trim() ?? '';
          if (value.isNotEmpty) controller.text = value;
        }

        fill(_street, 'street');
        fill(_district, 'district');
        fill(_city, 'city');
        fill(_state, 'stateCode');
        _message = 'Endereço preenchido pelo CEP. Confira e informe o número.';
      });
    } catch (error) {
      if (mounted) {
        setState(
          () => _message =
              'Não encontramos esse CEP. Preencha o endereço manualmente.',
        );
      }
    } finally {
      if (mounted) setState(() => _searching = false);
    }
  }

  Future<void> _save() async {
    if (_saving) return;
    if (_label.text.trim().isEmpty ||
        _street.text.trim().isEmpty ||
        _city.text.trim().isEmpty) {
      setState(() => _message = 'Informe a identificação, a rua e a cidade.');
      return;
    }
    setState(() {
      _saving = true;
      _message = null;
    });
    try {
      String? text(TextEditingController controller) =>
          present(controller.text.trim());
      final created = await widget.tools.repo
          .create('/customers/${widget.customerId}/addresses', {
            'label': _label.text.trim(),
            'postalCode': ?text(_cep),
            'street': _street.text.trim(),
            'number': ?text(_number),
            'complement': ?text(_complement),
            'district': ?text(_district),
            'city': _city.text.trim(),
            'stateCode': ?text(_state)?.toUpperCase(),
            'notes': ?text(_notes),
          });
      if (!mounted) return;
      Navigator.of(context).pop({
        ...created,
        'name': [
          _label.text.trim(),
          [
            _street.text.trim(),
            _number.text.trim(),
          ].where((part) => part.isNotEmpty).join(', '),
        ].where((part) => part.isNotEmpty).join(' · '),
      });
    } catch (error) {
      if (mounted) {
        setState(() {
          _saving = false;
          _message = ownerError(error);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    Widget field(
      TextEditingController controller,
      String label, {
      TextInputType? keyboard,
      int? maxLength,
      List<TextInputFormatter>? formatters,
      Widget? suffix,
      ValueChanged<String>? onChanged,
    }) => Padding(
      padding: const EdgeInsets.only(bottom: OrbitSpacing.sm),
      child: TextField(
        controller: controller,
        keyboardType: keyboard,
        maxLength: maxLength,
        inputFormatters: formatters,
        onChanged: onChanged,
        decoration: InputDecoration(
          labelText: label,
          counterText: '',
          suffixIcon: suffix,
        ),
      ),
    );
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SingleChildScrollView(
        padding: ownerPadding,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              'Novo endereço do cliente',
              style: OrbitType.sectionTitle.copyWith(color: palette.ink),
            ),
            const SizedBox(height: OrbitSpacing.md),
            field(_label, 'Identificação do local *', maxLength: 120),
            field(
              _cep,
              'CEP',
              keyboard: TextInputType.number,
              formatters: const [PostalCodeInputFormatter()],
              suffix: _searching
                  ? const Padding(
                      padding: EdgeInsets.all(12),
                      child: SizedBox.square(
                        dimension: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      ),
                    )
                  : IconButton(
                      tooltip: 'Buscar CEP',
                      icon: const Icon(Icons.search),
                      onPressed: _lookup,
                    ),
              onChanged: (value) {
                if (value.replaceAll(RegExp(r'\D'), '').length == 8) {
                  _lookup();
                }
              },
            ),
            field(_street, 'Rua *', maxLength: 255),
            field(_number, 'Número', maxLength: 30),
            field(_complement, 'Complemento', maxLength: 120),
            field(_district, 'Bairro', maxLength: 120),
            field(_city, 'Cidade *', maxLength: 120),
            field(_state, 'UF', maxLength: 2),
            field(_notes, 'Ponto de referência', maxLength: 400),
            if (_message != null)
              Padding(
                padding: const EdgeInsets.only(bottom: OrbitSpacing.sm),
                child: Text(
                  _message!,
                  style: OrbitType.caption.copyWith(color: palette.inkMuted),
                ),
              ),
            FilledButton(
              onPressed: _saving ? null : _save,
              child: _saving
                  ? const SizedBox.square(
                      dimension: 20,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Text('Salvar endereço'),
            ),
          ],
        ),
      ),
    );
  }
}
