/// Os equipamentos de um cliente, a partir da ficha dele.
///
/// Antes a ficha do cliente não mostrava equipamento nenhum: para saber o
/// que havia instalado — e o que já foi feito em cada aparelho — era preciso
/// estar diante da etiqueta. Aqui a lista vem do cadastro e cada equipamento
/// abre a própria ficha: dados técnicos e o histórico de atendimentos.
///
/// ## Quem vê o quê
///
/// A lista usa a rota de campo (`customers.read`), a mesma que o roteiro de
/// atendimento avulso já consulta. O histórico é outra autorização no
/// servidor (`assets.read` + `operations.history.read`); quem não a tem vê os
/// dados do equipamento e um aviso no lugar do histórico, em vez de um erro.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers.dart';
import '../../../core/contracts/equipment_qr_contracts.dart';
import '../../../core/contracts/walk_in_contracts.dart';
import '../../../core/design/orbit_primitives.dart';
import '../../../core/design/orbit_sheet.dart';
import '../../../core/presentation/field_registry.dart';
import '../../../core/presentation/orbit_format.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../../core/widgets/section_states.dart';
import '../../equipment/application/equipment_qr_providers.dart';
import '../../walk_in/application/walk_in_providers.dart';

/// Os equipamentos cadastrados de um cliente, nas unidades da sessão.
final customerEquipmentProvider = FutureProvider.autoDispose
    .family<List<WalkInEquipmentContract>, String>(
      (ref, customerId) =>
          ref.watch(walkInRepositoryProvider).equipment(customerId),
    );

/// O ícone de um equipamento, pela categoria que o cadastro trouxer.
IconData equipmentIcon(String? category) {
  final c = (category ?? '').toLowerCase();
  if (c.contains('split') ||
      c.contains('ar') ||
      c.contains('clima') ||
      c.contains('hvac')) {
    return Icons.ac_unit_rounded;
  }
  if (c.contains('refriger') || c.contains('câmara') || c.contains('camara')) {
    return Icons.kitchen_outlined;
  }
  if (c.contains('chiller') || c.contains('torre')) {
    return Icons.water_drop_outlined;
  }
  if (c.contains('exaust') || c.contains('ventil')) {
    return Icons.air_rounded;
  }
  if (c.contains('elétr') || c.contains('eletr') || c.contains('gerador')) {
    return Icons.bolt_rounded;
  }
  return Icons.precision_manufacturing_outlined;
}

String _subtitle(WalkInEquipmentContract item) => [
  ?item.manufacturer?.trim().isEmpty == true ? null : item.manufacturer,
  ?item.model?.trim().isEmpty == true ? null : item.model,
].join(' · ');

/// A seção "Equipamentos" da ficha do cliente.
class CustomerEquipmentSection extends ConsumerWidget {
  const CustomerEquipmentSection({
    super.key,
    required this.customerId,
    required this.customerName,
  });

  final String customerId;
  final String customerName;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final palette = context.orbit;
    final equipment = ref.watch(customerEquipmentProvider(customerId));
    final total = equipment.valueOrNull?.length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        CustomerSheetHeading(
          title: 'Equipamentos',
          trailing: total == null || total == 0
              ? null
              : OrbitStatusBadge(label: '$total', tone: OrbitTone.info),
        ),
        const SizedBox(height: OrbitSpacing.ms),
        equipment.when(
          loading: () => const OrbitCard(child: SectionLoading(lines: 3)),
          error: (error, _) => OrbitCard(
            child: SectionError(
              error: error,
              onRetry: () =>
                  ref.invalidate(customerEquipmentProvider(customerId)),
            ),
          ),
          data: (items) => items.isEmpty
              ? Container(
                  padding: const EdgeInsets.all(OrbitSpacing.md),
                  decoration: BoxDecoration(
                    color: palette.surfaceMuted,
                    borderRadius: OrbitRadius.card,
                  ),
                  child: Row(
                    children: [
                      Icon(
                        Icons.inventory_2_outlined,
                        color: palette.inkSubtle,
                        size: 22,
                      ),
                      const SizedBox(width: OrbitSpacing.ms),
                      Expanded(
                        child: Text(
                          'Este cliente ainda não tem equipamentos cadastrados.',
                          style: OrbitType.caption.copyWith(
                            color: palette.inkMuted,
                          ),
                        ),
                      ),
                    ],
                  ),
                )
              : OrbitCard(
                  padding: EdgeInsets.zero,
                  child: Column(
                    children: [
                      for (final (index, item) in items.indexed) ...[
                        if (index > 0)
                          Divider(height: 1, indent: 68, color: palette.border),
                        _EquipmentRow(
                          item: item,
                          onTap: () => showCustomerEquipmentSheet(
                            context,
                            equipment: item,
                            customerName: customerName,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
        ),
      ],
    );
  }
}

class _EquipmentRow extends StatelessWidget {
  const _EquipmentRow({required this.item, required this.onTap});
  final WalkInEquipmentContract item;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final sub = _subtitle(item);
    return Semantics(
      button: true,
      label: 'Equipamento ${item.name}',
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: OrbitSpacing.md,
            vertical: OrbitSpacing.ms,
          ),
          child: Row(
            children: [
              OrbitIconPlate(icon: equipmentIcon(item.category), size: 40),
              const SizedBox(width: OrbitSpacing.ms),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      item.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: OrbitType.itemTitle.copyWith(color: palette.ink),
                    ),
                    if (sub.isNotEmpty || item.location != null) ...[
                      const SizedBox(height: 2),
                      Text(
                        [
                          if (sub.isNotEmpty) sub,
                          if (item.location?.trim().isNotEmpty == true)
                            item.location!,
                        ].join(' · '),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: OrbitType.caption.copyWith(
                          color: palette.inkSubtle,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              Icon(Icons.chevron_right_rounded, color: palette.inkDisabled),
            ],
          ),
        ),
      ),
    );
  }
}

/// Título de seção das folhas do cliente.
class CustomerSheetHeading extends StatelessWidget {
  const CustomerSheetHeading({super.key, required this.title, this.trailing});
  final String title;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      Expanded(
        child: Text(
          title.toUpperCase(),
          style: OrbitType.eyebrow.copyWith(
            color: context.orbit.inkSubtle,
            letterSpacing: 0.8,
          ),
        ),
      ),
      ?trailing,
    ],
  );
}

/// A ficha de um equipamento: dados técnicos e histórico de atendimentos.
Future<void> showCustomerEquipmentSheet(
  BuildContext context, {
  required WalkInEquipmentContract equipment,
  required String customerName,
}) => showOrbitSheet<void>(
  context: context,
  fullHeight: true,
  heightFactor: 0.92,
  backgroundColor: context.orbit.background,
  builder: (_) =>
      _EquipmentSheet(equipment: equipment, customerName: customerName),
);

class _EquipmentSheet extends ConsumerStatefulWidget {
  const _EquipmentSheet({required this.equipment, required this.customerName});
  final WalkInEquipmentContract equipment;
  final String customerName;

  @override
  ConsumerState<_EquipmentSheet> createState() => _EquipmentSheetState();
}

class _EquipmentSheetState extends ConsumerState<_EquipmentSheet> {
  int _page = 1;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final item = widget.equipment;
    final session = ref.watch(sessionProvider);
    final veHistorico =
        (session?.hasPermission('assets.read') ?? false) &&
        (session?.hasPermission('operations.history.read') ?? false);
    final ficha = <(IconData, String, String?)>[
      (Icons.category_outlined, 'Categoria', item.category),
      (Icons.factory_outlined, 'Fabricante', item.manufacturer),
      (Icons.memory_outlined, 'Modelo', item.model),
      (Icons.qr_code_2_rounded, 'Nº de série', item.serialNumber),
      (Icons.tag_rounded, 'Identificação', item.identifier),
      (Icons.place_outlined, 'Local', item.location),
    ].where((e) => e.$3?.trim().isNotEmpty == true).toList();

    return OrbitSheetScaffold(
      leading: OrbitIconPlate(icon: equipmentIcon(item.category)),
      title: item.name,
      subtitle: widget.customerName,
      body: ListView(
        padding: const EdgeInsets.fromLTRB(
          OrbitSpacing.gutter,
          OrbitSpacing.lg,
          OrbitSpacing.gutter,
          OrbitSpacing.xl,
        ),
        children: [
          const CustomerSheetHeading(title: 'Ficha técnica'),
          const SizedBox(height: OrbitSpacing.ms),
          if (ficha.isEmpty)
            OrbitCard(
              child: Text(
                'O cadastro deste equipamento não tem dados técnicos.',
                style: OrbitType.caption.copyWith(color: palette.inkMuted),
              ),
            )
          else
            _SpecGrid(entries: ficha),
          const SizedBox(height: OrbitSpacing.xl),
          CustomerSheetHeading(title: 'Histórico de atendimentos'),
          const SizedBox(height: OrbitSpacing.ms),
          if (!veHistorico)
            OrbitCard(
              tone: OrbitTone.info,
              child: Row(
                children: [
                  Icon(Icons.lock_outline_rounded, color: palette.inkMuted),
                  const SizedBox(width: OrbitSpacing.ms),
                  Expanded(
                    child: Text(
                      'Seu perfil não tem acesso ao histórico de equipamentos.',
                      style: OrbitType.caption.copyWith(
                        color: palette.inkMuted,
                      ),
                    ),
                  ),
                ],
              ),
            )
          else
            _History(
              assetId: item.id,
              page: _page,
              onPage: (page) => setState(() => _page = page),
            ),
        ],
      ),
    );
  }
}

/// Os dados técnicos em duas colunas, cada um num bloco próprio.
class _SpecGrid extends StatelessWidget {
  const _SpecGrid({required this.entries});
  final List<(IconData, String, String?)> entries;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return LayoutBuilder(
      builder: (context, constraints) {
        final colunas =
            constraints.maxWidth < 320 ||
                MediaQuery.textScalerOf(context).scale(14) > 18
            ? 1
            : 2;
        final largura =
            (constraints.maxWidth - OrbitSpacing.sm * (colunas - 1)) / colunas;
        return Wrap(
          spacing: OrbitSpacing.sm,
          runSpacing: OrbitSpacing.sm,
          children: [
            for (final (icon, label, value) in entries)
              Container(
                width: largura,
                padding: const EdgeInsets.all(OrbitSpacing.ms),
                decoration: BoxDecoration(
                  color: palette.surface,
                  borderRadius: OrbitRadius.card,
                  border: Border.all(color: palette.border),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Icon(icon, size: 14, color: palette.inkSubtle),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            label,
                            style: OrbitType.caption.copyWith(
                              color: palette.inkSubtle,
                              fontSize: 12,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: OrbitSpacing.xs),
                    SelectableText(
                      value!,
                      style: OrbitType.body.copyWith(
                        color: palette.ink,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                ),
              ),
          ],
        );
      },
    );
  }
}

/// O histórico em linha do tempo, página a página.
class _History extends ConsumerWidget {
  const _History({
    required this.assetId,
    required this.page,
    required this.onPage,
  });
  final String assetId;
  final int page;
  final ValueChanged<int> onPage;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final palette = context.orbit;
    final request = (assetId, page);
    final history = ref.watch(equipmentHistoryByIdProvider(request));
    return history.when(
      loading: () => const OrbitCard(child: SectionLoading(lines: 4)),
      error: (error, _) => OrbitCard(
        child: SectionError(
          error: error,
          onRetry: () => ref.invalidate(equipmentHistoryByIdProvider(request)),
        ),
      ),
      data: (data) {
        if (data.items.isEmpty) {
          return Container(
            padding: const EdgeInsets.all(OrbitSpacing.lg),
            decoration: BoxDecoration(
              color: palette.surfaceMuted,
              borderRadius: OrbitRadius.card,
            ),
            child: Column(
              children: [
                Icon(Icons.history_rounded, color: palette.inkSubtle, size: 28),
                const SizedBox(height: OrbitSpacing.sm),
                Text(
                  'Nenhum atendimento concluído neste equipamento.',
                  textAlign: TextAlign.center,
                  style: OrbitType.caption.copyWith(color: palette.inkMuted),
                ),
              ],
            ),
          );
        }
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final (index, item) in data.items.indexed)
              _TimelineEntry(
                item: item,
                first: index == 0,
                last: index == data.items.length - 1,
              ),
            if (data.totalPages > 1) ...[
              const SizedBox(height: OrbitSpacing.sm),
              Row(
                children: [
                  IconButton.outlined(
                    tooltip: 'Atendimentos mais recentes',
                    onPressed: page > 1 ? () => onPage(page - 1) : null,
                    icon: const Icon(Icons.chevron_left_rounded),
                  ),
                  Expanded(
                    child: Text(
                      'Página ${data.page} de ${data.totalPages}',
                      textAlign: TextAlign.center,
                      style: OrbitType.caption.copyWith(
                        color: palette.inkMuted,
                      ),
                    ),
                  ),
                  IconButton.outlined(
                    tooltip: 'Atendimentos mais antigos',
                    onPressed: page < data.totalPages
                        ? () => onPage(page + 1)
                        : null,
                    icon: const Icon(Icons.chevron_right_rounded),
                  ),
                ],
              ),
            ],
          ],
        );
      },
    );
  }
}

class _TimelineEntry extends StatelessWidget {
  const _TimelineEntry({
    required this.item,
    required this.first,
    required this.last,
  });
  final EquipmentServiceHistoryItem item;
  final bool first;
  final bool last;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final codigo = item.serviceOrderCode ?? item.code;
    final descricao = item.description?.trim() ?? '';
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            width: 28,
            child: Column(
              children: [
                Container(
                  width: 2,
                  height: 14,
                  color: first ? Colors.transparent : palette.border,
                ),
                Container(
                  width: 14,
                  height: 14,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: first ? palette.success : palette.surface,
                    border: Border.all(color: palette.success, width: 2),
                  ),
                ),
                Expanded(
                  child: Container(
                    width: 2,
                    color: last ? Colors.transparent : palette.border,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: OrbitSpacing.sm),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(bottom: OrbitSpacing.ms),
              child: OrbitCard(
                padding: const EdgeInsets.all(OrbitSpacing.md),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            OrbitFormat.of(
                              context,
                            ).dateHourOf(item.completedAt),
                            style: OrbitType.label.copyWith(
                              color: palette.accentStrong,
                            ),
                          ),
                        ),
                        OrbitStatusBadge(
                          label:
                              agendaEventTypeLabel(item.type) ??
                              'Ordem de serviço',
                          tone: OrbitTone.info,
                        ),
                      ],
                    ),
                    const SizedBox(height: OrbitSpacing.sm),
                    Text(
                      item.title,
                      style: OrbitType.itemTitle.copyWith(color: palette.ink),
                    ),
                    if (codigo.isNotEmpty ||
                        item.technicianName?.trim().isNotEmpty == true) ...[
                      const SizedBox(height: OrbitSpacing.xs),
                      Text(
                        [
                          if (codigo.isNotEmpty) codigo,
                          if (item.technicianName?.trim().isNotEmpty == true)
                            item.technicianName!,
                        ].join(' · '),
                        style: OrbitType.caption.copyWith(
                          color: palette.inkSubtle,
                        ),
                      ),
                    ],
                    if (descricao.isNotEmpty) ...[
                      const SizedBox(height: OrbitSpacing.ms),
                      Text(
                        descricao,
                        style: OrbitType.body.copyWith(color: palette.inkMuted),
                      ),
                    ],
                    if (item.observations.isNotEmpty) ...[
                      const SizedBox(height: OrbitSpacing.ms),
                      Container(
                        padding: const EdgeInsets.all(OrbitSpacing.ms),
                        decoration: BoxDecoration(
                          color: palette.surfaceMuted,
                          borderRadius: OrbitRadius.field,
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Observações',
                              style: OrbitType.caption.copyWith(
                                color: palette.inkSubtle,
                                fontSize: 12,
                              ),
                            ),
                            const SizedBox(height: OrbitSpacing.xs),
                            Text(
                              item.observations.join('\n\n'),
                              style: OrbitType.body.copyWith(
                                color: palette.ink,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
