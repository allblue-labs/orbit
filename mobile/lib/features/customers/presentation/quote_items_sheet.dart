import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/design/orbit_primitives.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/presentation/orbit_format.dart';
import '../../../core/theme/orbit_theme.dart';
import '../application/customer_write_providers.dart';
import '../data/customer_write_repository.dart';

const mobileQuoteItemLimit = 100;

Future<List<QuoteLine>?> showQuoteItemsSheet(
  BuildContext context, {
  required int remaining,
}) {
  return showModalBottomSheet<List<QuoteLine>>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: true,
    backgroundColor: context.orbit.background,
    builder: (context) => _QuoteItemsSheet(remaining: remaining),
  );
}

class _ItemDraft {
  _ItemDraft({this.catalog})
    : description = catalog?['name'] as String? ?? '',
      price = catalog == null
          ? ''
          : (double.tryParse('${catalog['salePrice']}') ?? 0)
                .toStringAsFixed(2)
                .replaceAll('.', ',');

  final Map<String, dynamic>? catalog;
  String description;
  String quantity = '1';
  String price;

  double? _decimal(String text, int precision, double max) {
    final value = double.tryParse(text.trim().replaceAll(',', '.'));
    if (value == null || !value.isFinite || value < 0 || value > max) {
      return null;
    }
    return (value * precision).round() / precision == value ? value : null;
  }

  QuoteLine? get line {
    final name = description.trim();
    final units = _decimal(quantity, 1000, 9999999);
    final unitPrice = _decimal(price, 100, 999999999.99);
    if (name.length < 2 ||
        name.length > 255 ||
        units == null ||
        units == 0 ||
        unitPrice == null) {
      return null;
    }
    return QuoteLine(
      description: name,
      quantity: units,
      unitPrice: unitPrice,
      catalogItemId: catalog?['id'] as String?,
      unit: catalog?['unit'] as String?,
    );
  }
}

class _QuoteItemsSheet extends ConsumerStatefulWidget {
  const _QuoteItemsSheet({required this.remaining});
  final int remaining;

  @override
  ConsumerState<_QuoteItemsSheet> createState() => _QuoteItemsSheetState();
}

class _QuoteItemsSheetState extends ConsumerState<_QuoteItemsSheet> {
  final _catalogDrafts = <String, _ItemDraft>{};
  final _manualDrafts = <_ItemDraft>[];
  String _search = '';

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final catalogProvider = mobileQuoteCatalogProvider(_search);
    final catalog = ref.watch(catalogProvider);
    final items = catalog.asData?.value ?? const <Map<String, dynamic>>[];
    final visibleIds = items.map((row) => row['id']).toSet();
    final hiddenSelections = _catalogDrafts.entries
        .where((entry) => !visibleIds.contains(entry.key))
        .map((entry) => entry.value);
    final drafts = [..._catalogDrafts.values, ..._manualDrafts];
    final pendingLines = drafts.map((draft) => draft.line).nonNulls.toList();
    final subtotal = QuoteLine.subtotal(pendingLines);
    final count = drafts.length;
    final canAdd = count < widget.remaining;
    final canConfirm = count > 0 && count == pendingLines.length;

    return SizedBox(
      height: MediaQuery.sizeOf(context).height * .88,
      child: Padding(
        padding: EdgeInsets.only(
          bottom: MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: Column(
          children: [
            Expanded(
              child: ListView(
                keyboardDismissBehavior:
                    ScrollViewKeyboardDismissBehavior.onDrag,
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 20),
                children: [
                  Text('Serviços e materiais', style: OrbitType.sectionTitle),
                  const SizedBox(height: OrbitSpacing.xs),
                  Text(
                    'Selecione os itens e ajuste as quantidades e os preços aqui mesmo.',
                    style: OrbitType.caption.copyWith(color: palette.inkMuted),
                  ),
                  const SizedBox(height: OrbitSpacing.md),
                  TextField(
                    maxLength: 180,
                    decoration: const InputDecoration(
                      labelText: 'Buscar por nome ou SKU',
                      prefixIcon: Icon(Icons.search),
                      counterText: '',
                    ),
                    onChanged: (value) {
                      final search = value.trim();
                      if (_search != search) setState(() => _search = search);
                    },
                  ),
                  const SizedBox(height: OrbitSpacing.sm),
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: OutlinedButton.icon(
                      onPressed: canAdd
                          ? () => setState(
                              () => _manualDrafts.insert(0, _ItemDraft()),
                            )
                          : null,
                      icon: const Icon(Icons.add),
                      label: const Text('Adicionar serviço avulso'),
                    ),
                  ),
                  if (!canAdd)
                    Padding(
                      padding: const EdgeInsets.only(top: OrbitSpacing.sm),
                      child: Text(
                        'Limite de ${widget.remaining} itens nesta seleção.',
                        style: OrbitType.caption.copyWith(
                          color: palette.inkMuted,
                        ),
                      ),
                    ),
                  for (final draft in _manualDrafts)
                    Padding(
                      key: ObjectKey(draft),
                      padding: const EdgeInsets.only(top: OrbitSpacing.sm),
                      child: OrbitCard(
                        padding: const EdgeInsets.all(OrbitSpacing.ms),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Row(
                              children: [
                                Icon(
                                  Icons.build_outlined,
                                  color: palette.accentStrong,
                                  size: 20,
                                ),
                                const SizedBox(width: OrbitSpacing.sm),
                                const Expanded(
                                  child: Text(
                                    'Serviço avulso',
                                    style: OrbitType.itemTitle,
                                  ),
                                ),
                                IconButton(
                                  onPressed: () => setState(
                                    () => _manualDrafts.remove(draft),
                                  ),
                                  tooltip: 'Remover serviço avulso',
                                  icon: const Icon(Icons.close),
                                ),
                              ],
                            ),
                            _ItemFields(
                              draft: draft,
                              onChanged: () => setState(() {}),
                            ),
                          ],
                        ),
                      ),
                    ),
                  if (hiddenSelections.isNotEmpty) ...[
                    const SizedBox(height: OrbitSpacing.lg),
                    const Text(
                      'Selecionados fora da busca',
                      style: OrbitType.itemTitle,
                    ),
                    for (final draft in hiddenSelections)
                      _catalogTile(draft.catalog!, draft, canAdd),
                  ],
                  const SizedBox(height: OrbitSpacing.lg),
                  const Text('Catálogo', style: OrbitType.itemTitle),
                  if (catalog.isLoading)
                    const Padding(
                      padding: EdgeInsets.all(OrbitSpacing.md),
                      child: Center(child: CircularProgressIndicator()),
                    )
                  else if (catalog.hasError)
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(OrbitException.publicCopyForAny(catalog.error!)),
                        TextButton(
                          onPressed: () => ref.invalidate(catalogProvider),
                          child: const Text('Tentar novamente'),
                        ),
                      ],
                    )
                  else if (items.isEmpty)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: OrbitSpacing.ms),
                      child: Text('Nenhum item encontrado no catálogo.'),
                    ),
                  for (final row in items)
                    _catalogTile(row, _catalogDrafts[row['id']], canAdd),
                ],
              ),
            ),
            DecoratedBox(
              decoration: BoxDecoration(
                color: palette.surface,
                border: Border(top: BorderSide(color: palette.border)),
              ),
              child: SafeArea(
                top: false,
                minimum: const EdgeInsets.fromLTRB(16, 12, 16, 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Expanded(
                          child: Text(
                            'Subtotal da seleção',
                            style: OrbitType.caption,
                          ),
                        ),
                        const SizedBox(width: OrbitSpacing.sm),
                        Flexible(
                          child: Text(
                            OrbitFormat.currency(subtotal),
                            textAlign: TextAlign.end,
                            style: OrbitType.itemTitle,
                          ),
                        ),
                      ],
                    ),
                    if (count != pendingLines.length)
                      Padding(
                        padding: const EdgeInsets.only(top: OrbitSpacing.xs),
                        child: Text(
                          'Confira a descrição, a quantidade e o preço dos itens marcados.',
                          style: OrbitType.caption.copyWith(
                            color: palette.inkMuted,
                          ),
                        ),
                      ),
                    const SizedBox(height: OrbitSpacing.sm),
                    FilledButton(
                      onPressed: canConfirm
                          ? () => Navigator.of(context).pop(pendingLines)
                          : null,
                      child: Text(
                        count == 0
                            ? 'Adicionar itens ao orçamento'
                            : 'Adicionar $count ${count == 1 ? 'item' : 'itens'} ao orçamento',
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _catalogTile(
    Map<String, dynamic> row,
    _ItemDraft? draft,
    bool canAdd,
  ) {
    final palette = context.orbit;
    final id = row['id'] as String;
    final price = double.tryParse('${row['salePrice']}') ?? 0;
    final sku = row['sku'] as String?;
    final selected = draft != null;
    return Padding(
      key: ValueKey(id),
      padding: const EdgeInsets.only(top: OrbitSpacing.sm),
      child: Material(
        color: palette.surface,
        shape: RoundedRectangleBorder(
          borderRadius: OrbitRadius.card,
          side: BorderSide(color: selected ? palette.accent : palette.border),
        ),
        clipBehavior: Clip.antiAlias,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            CheckboxListTile(
              value: selected,
              selected: selected,
              selectedTileColor: palette.accentSoft,
              controlAffinity: ListTileControlAffinity.trailing,
              title: Text(row['name'] as String, style: OrbitType.itemTitle),
              subtitle: Text(
                [
                  if (sku != null && sku.isNotEmpty) sku,
                  OrbitFormat.currency(price),
                ].join(' · '),
              ),
              onChanged: selected || canAdd
                  ? (checked) => setState(() {
                      if (checked == true) {
                        _catalogDrafts[id] = _ItemDraft(catalog: row);
                      } else {
                        _catalogDrafts.remove(id);
                      }
                    })
                  : null,
            ),
            if (draft != null)
              Padding(
                padding: const EdgeInsets.all(OrbitSpacing.ms),
                child: _ItemFields(
                  draft: draft,
                  onChanged: () => setState(() {}),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _ItemFields extends StatelessWidget {
  const _ItemFields({required this.draft, required this.onChanged});
  final _ItemDraft draft;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    const numeric = TextInputType.numberWithOptions(decimal: true);
    final total = draft.line?.total;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextFormField(
          initialValue: draft.description,
          maxLength: 255,
          textCapitalization: TextCapitalization.sentences,
          textInputAction: TextInputAction.next,
          decoration: const InputDecoration(
            labelText: 'Descrição',
            counterText: '',
          ),
          onChanged: (value) {
            draft.description = value;
            onChanged();
          },
        ),
        const SizedBox(height: OrbitSpacing.sm),
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: TextFormField(
                initialValue: draft.quantity,
                keyboardType: numeric,
                textInputAction: TextInputAction.next,
                scrollPadding: const EdgeInsets.only(bottom: 104),
                decoration: const InputDecoration(labelText: 'Quantidade'),
                onChanged: (value) {
                  draft.quantity = value;
                  onChanged();
                },
              ),
            ),
            const SizedBox(width: OrbitSpacing.sm),
            Expanded(
              child: TextFormField(
                initialValue: draft.price,
                keyboardType: numeric,
                scrollPadding: const EdgeInsets.only(bottom: 104),
                decoration: const InputDecoration(
                  labelText: 'Preço unitário',
                  prefixText: 'R\$ ',
                ),
                onChanged: (value) {
                  draft.price = value;
                  onChanged();
                },
              ),
            ),
          ],
        ),
        const SizedBox(height: OrbitSpacing.sm),
        Align(
          alignment: AlignmentDirectional.centerEnd,
          child: Text(
            total == null
                ? 'Subtotal do item —'
                : 'Subtotal do item: ${OrbitFormat.currency(total)}',
            style: OrbitType.caption.copyWith(color: context.orbit.inkMuted),
          ),
        ),
      ],
    );
  }
}
