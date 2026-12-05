/// Os itens de cada serviço da OS aberta em campo.
///
/// Um bloco por serviço — o primário e, quando existe, o secundário. Em cada
/// um, serviços do catálogo ("Produtos e Serviços", já precificados) e outros
/// serviços descritos à mão. Com itens, o valor da OS é a soma deles.
///
/// Tudo opcional: sem itens, a OS abre como sempre abriu.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/contracts/walk_in_contracts.dart';
import '../../../../core/errors/orbit_exception.dart';
import '../../../../core/presentation/orbit_format.dart';
import '../../../../core/theme/orbit_theme.dart';
import '../../application/walk_in_providers.dart';
import '../../data/walk_in_draft.dart';
import 'walk_in_fields.dart';

/// "1,5" ou "1.5" → 1.5; inválido → null.
double? parseWalkInDecimal(String value, {int decimals = 2}) {
  final texto = value.trim().replaceAll(' ', '');
  if (texto.isEmpty) return null;
  final normalizado = texto.contains(',')
      ? texto.replaceAll('.', '').replaceAll(',', '.')
      : texto;
  if (!RegExp('^\\d+(\\.\\d{1,$decimals})?\$').hasMatch(normalizado)) {
    return null;
  }
  return double.tryParse(normalizado);
}

String _formatarQuantidade(double valor) => valor == valor.roundToDouble()
    ? valor.toStringAsFixed(0)
    : valor.toString().replaceAll('.', ',');

String _precoParaCampo(double? valor) =>
    valor == null ? '' : valor.toStringAsFixed(2).replaceAll('.', ',');

class WalkInServiceItems extends StatelessWidget {
  const WalkInServiceItems({
    super.key,
    required this.items,
    required this.primaryLabel,
    required this.onChanged,
    this.secondaryLabel,
    this.loadServices,
  });

  final List<WalkInServiceItemDraft> items;

  /// De onde vem o catálogo. Nulo, o do atendimento avulso; a área do
  /// proprietário passa o dela, da unidade escolhida.
  final Future<List<WalkInCatalogServiceContract>> Function()? loadServices;

  /// O tipo do serviço primário, em português.
  final String primaryLabel;

  /// O tipo do secundário; nulo quando a OS tem um serviço só.
  final String? secondaryLabel;
  final ValueChanged<List<WalkInServiceItemDraft>> onChanged;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final ativos = items
        .where((item) => secondaryLabel != null || item.slot == 'PRIMARY')
        .toList(growable: false);
    final total =
        (ativos.fold<double>(0, (soma, item) => soma + item.total) * 100)
            .round() /
        100;

    return Container(
      margin: const EdgeInsets.only(top: OrbitSpacing.ms),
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
              Icon(
                Icons.receipt_long_outlined,
                size: 18,
                color: palette.inkMuted,
              ),
              const SizedBox(width: OrbitSpacing.sm),
              Expanded(
                child: Text(
                  'Serviços da OS',
                  style: OrbitType.label.copyWith(color: palette.ink),
                ),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            'Opcional. Escolha serviços do catálogo ou adicione outros. '
            'Com serviços, o valor da OS é a soma deles.',
            style: OrbitType.caption.copyWith(color: palette.inkSubtle),
          ),
          _Bloco(
            titulo: secondaryLabel == null
                ? 'Serviço — $primaryLabel'
                : 'Serviço primário — $primaryLabel',
            slot: 'PRIMARY',
            items: items,
            onChanged: onChanged,
            loadServices: loadServices,
          ),
          if (secondaryLabel != null)
            _Bloco(
              titulo: 'Serviço secundário — $secondaryLabel',
              slot: 'SECONDARY',
              items: items,
              onChanged: onChanged,
              loadServices: loadServices,
            ),
          if (ativos.isNotEmpty) ...[
            const SizedBox(height: OrbitSpacing.ms),
            Divider(height: 1, thickness: 0.75, color: palette.border),
            const SizedBox(height: OrbitSpacing.sm),
            Row(
              children: [
                Expanded(
                  child: Text(
                    'Valor da OS',
                    style: OrbitType.label.copyWith(color: palette.ink),
                  ),
                ),
                Text(
                  OrbitFormat.currency(total),
                  key: const ValueKey('walk-in.services.total'),
                  style: OrbitType.label.copyWith(color: palette.ink),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

class _Bloco extends StatelessWidget {
  const _Bloco({
    required this.titulo,
    required this.slot,
    required this.items,
    required this.onChanged,
    this.loadServices,
  });

  final String titulo;
  final String slot;
  final List<WalkInServiceItemDraft> items;
  final ValueChanged<List<WalkInServiceItemDraft>> onChanged;
  final Future<List<WalkInCatalogServiceContract>> Function()? loadServices;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final doBloco = [
      for (final (indice, item) in items.indexed)
        if (item.slot == slot) (indice, item),
    ];

    Future<void> editar(int indice, WalkInServiceItemDraft item) async {
      final editado = await _mostrarItem(context, slot: slot, inicial: item);
      if (editado == null) return;
      onChanged([...items]..[indice] = editado);
    }

    return Padding(
      padding: const EdgeInsets.only(top: OrbitSpacing.ms),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            titulo,
            style: OrbitType.caption.copyWith(
              color: palette.inkMuted,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: OrbitSpacing.xs),
          if (doBloco.isEmpty)
            Text(
              'Nenhum serviço adicionado.',
              style: OrbitType.caption.copyWith(color: palette.inkSubtle),
            ),
          for (final (indice, item) in doBloco)
            Material(
              color: palette.surface,
              borderRadius: BorderRadius.circular(10),
              child: InkWell(
                borderRadius: BorderRadius.circular(10),
                onTap: () => editar(indice, item),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(
                    OrbitSpacing.ms,
                    OrbitSpacing.sm,
                    0,
                    OrbitSpacing.sm,
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              item.description,
                              style: OrbitType.body.copyWith(
                                color: palette.ink,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              '${_formatarQuantidade(item.quantity)} ${item.unit} × '
                              '${OrbitFormat.currency(item.unitPrice ?? 0)}'
                              '${item.fromCatalog ? ' · catálogo' : ''}',
                              style: OrbitType.caption.copyWith(
                                color: palette.inkSubtle,
                              ),
                            ),
                          ],
                        ),
                      ),
                      Text(
                        OrbitFormat.currency(item.total),
                        style: OrbitType.label.copyWith(color: palette.ink),
                      ),
                      IconButton(
                        tooltip: 'Remover ${item.description}',
                        icon: const Icon(Icons.close, size: 18),
                        onPressed: () =>
                            onChanged([...items]..removeAt(indice)),
                      ),
                    ],
                  ),
                ),
              ),
            ).withBottomGap(),
          const SizedBox(height: OrbitSpacing.xs),
          Wrap(
            spacing: OrbitSpacing.sm,
            runSpacing: OrbitSpacing.xs,
            children: [
              OutlinedButton.icon(
                key: ValueKey('walk-in.services.catalog.$slot'),
                onPressed: () async {
                  final servico = await _mostrarCatalogo(
                    context,
                    load: loadServices,
                  );
                  if (servico == null) return;
                  var item = WalkInServiceItemDraft(
                    slot: slot,
                    catalogItemId: servico.id,
                    description: servico.name,
                    unit: servico.unit,
                    quantity: 1,
                    unitPrice: servico.salePrice,
                  );
                  /* Sem preço no cadastro, o valor é pedido antes de entrar. */
                  if (servico.salePrice == null) {
                    if (!context.mounted) return;
                    final comValor = await _mostrarItem(
                      context,
                      slot: slot,
                      inicial: item,
                    );
                    if (comValor == null) return;
                    item = comValor;
                  }
                  onChanged([...items, item]);
                },
                icon: const Icon(Icons.playlist_add, size: 18),
                label: const Text('Do catálogo'),
              ),
              TextButton.icon(
                key: ValueKey('walk-in.services.other.$slot'),
                onPressed: () async {
                  final novo = await _mostrarItem(context, slot: slot);
                  if (novo != null) onChanged([...items, novo]);
                },
                icon: const Icon(Icons.add, size: 18),
                label: const Text('Outro serviço'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

extension on Widget {
  Widget withBottomGap() => Padding(
    padding: const EdgeInsets.only(bottom: OrbitSpacing.xs),
    child: this,
  );
}

/* ------------------------------------------------------------------ */
/* Folhas                                                              */
/* ------------------------------------------------------------------ */

Future<WalkInCatalogServiceContract?> _mostrarCatalogo(
  BuildContext context, {
  Future<List<WalkInCatalogServiceContract>> Function()? load,
}) => showModalBottomSheet<WalkInCatalogServiceContract>(
  context: context,
  isScrollControlled: true,
  showDragHandle: true,
  backgroundColor: context.orbit.background,
  builder: (context) => Padding(
    padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
    child: _FolhaDoCatalogo(load: load),
  ),
);

class _FolhaDoCatalogo extends ConsumerStatefulWidget {
  const _FolhaDoCatalogo({this.load});

  final Future<List<WalkInCatalogServiceContract>> Function()? load;

  @override
  ConsumerState<_FolhaDoCatalogo> createState() => _FolhaDoCatalogoState();
}

class _FolhaDoCatalogoState extends ConsumerState<_FolhaDoCatalogo> {
  final _busca = TextEditingController();

  @override
  void dispose() {
    _busca.dispose();
    super.dispose();
  }

  late final _carga = widget.load?.call();

  @override
  Widget build(BuildContext context) => _carga == null
      ? _corpo(context, ref.watch(walkInServicesProvider))
      : FutureBuilder(
          future: _carga,
          builder: (context, snapshot) => _corpo(context, _comoAsync(snapshot)),
        );

  Widget _corpo(
    BuildContext context,
    AsyncValue<List<WalkInCatalogServiceContract>> servicos,
  ) {
    final palette = context.orbit;
    final termo = _busca.text.trim().toLowerCase();
    return SafeArea(
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.7,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: OrbitSpacing.gutter),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Serviços do catálogo',
                style: OrbitType.sectionTitle.copyWith(color: palette.ink),
              ),
              const SizedBox(height: OrbitSpacing.sm),
              TextField(
                controller: _busca,
                onChanged: (_) => setState(() {}),
                decoration: const InputDecoration(
                  isDense: true,
                  hintText: 'Buscar por nome ou código',
                  prefixIcon: Icon(Icons.search, size: 20),
                ),
              ),
              const SizedBox(height: OrbitSpacing.sm),
              Expanded(
                child: servicos.when(
                  loading: () =>
                      const Center(child: CircularProgressIndicator()),
                  error: (error, _) => Center(
                    child: Text(
                      OrbitException.publicCopyForAny(
                        error,
                        prefixo: 'O catálogo não carregou.',
                      ),
                      textAlign: TextAlign.center,
                      style: OrbitType.body.copyWith(color: palette.inkMuted),
                    ),
                  ),
                  data: (lista) {
                    final filtrados = lista
                        .where(
                          (item) =>
                              termo.isEmpty ||
                              item.name.toLowerCase().contains(termo) ||
                              (item.sku?.toLowerCase().contains(termo) ??
                                  false),
                        )
                        .toList(growable: false);
                    if (filtrados.isEmpty) {
                      return Center(
                        child: Text(
                          lista.isEmpty
                              ? 'Nenhum serviço ativo no catálogo. Use "Outro serviço".'
                              : 'Nenhum serviço encontrado.',
                          textAlign: TextAlign.center,
                          style: OrbitType.body.copyWith(
                            color: palette.inkMuted,
                          ),
                        ),
                      );
                    }
                    return ListView.separated(
                      itemCount: filtrados.length,
                      separatorBuilder: (_, _) =>
                          Divider(height: 1, color: palette.border),
                      itemBuilder: (context, indice) {
                        final servico = filtrados[indice];
                        return ListTile(
                          contentPadding: EdgeInsets.zero,
                          title: Text(servico.name),
                          subtitle: servico.sku == null
                              ? null
                              : Text(servico.sku!),
                          trailing: Text(
                            servico.salePrice == null
                                ? 'Sem preço'
                                : OrbitFormat.currency(servico.salePrice),
                            style: OrbitType.label.copyWith(color: palette.ink),
                          ),
                          onTap: () => Navigator.of(context).pop(servico),
                        );
                      },
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Novo serviço avulso, ou edição de quantidade e valor de um existente.
Future<WalkInServiceItemDraft?> _mostrarItem(
  BuildContext context, {
  required String slot,
  WalkInServiceItemDraft? inicial,
}) => showModalBottomSheet<WalkInServiceItemDraft>(
  context: context,
  isScrollControlled: true,
  showDragHandle: true,
  backgroundColor: context.orbit.background,
  builder: (context) => Padding(
    padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
    child: _FolhaDoItem(slot: slot, inicial: inicial),
  ),
);

class _FolhaDoItem extends StatefulWidget {
  const _FolhaDoItem({required this.slot, this.inicial});

  final String slot;
  final WalkInServiceItemDraft? inicial;

  @override
  State<_FolhaDoItem> createState() => _FolhaDoItemState();
}

class _FolhaDoItemState extends State<_FolhaDoItem> {
  late final _descricao = TextEditingController(
    text: widget.inicial?.description ?? '',
  );
  late final _quantidade = TextEditingController(
    text: _quantidadeInicial(widget.inicial?.quantity),
  );
  late final _valor = TextEditingController(
    text: _precoParaCampo(widget.inicial?.unitPrice),
  );
  String? _erro;

  static String _quantidadeInicial(double? valor) =>
      valor == null ? '1' : _formatarQuantidade(valor);

  @override
  void dispose() {
    _descricao.dispose();
    _quantidade.dispose();
    _valor.dispose();
    super.dispose();
  }

  bool get _doCatalogo => widget.inicial?.fromCatalog ?? false;

  void _salvar() {
    final descricao = _descricao.text.trim();
    final quantidade = parseWalkInDecimal(_quantidade.text, decimals: 3);
    final valor = parseWalkInDecimal(_valor.text);
    final erro = !_doCatalogo && descricao.isEmpty
        ? 'Descreva o serviço.'
        : quantidade == null || quantidade <= 0
        ? 'Informe a quantidade, maior que zero.'
        : valor == null
        ? 'Informe o valor do serviço, como 150,00.'
        : null;
    if (erro != null) {
      setState(() => _erro = erro);
      return;
    }
    Navigator.of(context).pop(
      WalkInServiceItemDraft(
        slot: widget.slot,
        catalogItemId: widget.inicial?.catalogItemId,
        description: _doCatalogo ? widget.inicial!.description : descricao,
        unit: widget.inicial?.unit ?? 'UN',
        quantity: quantidade!,
        unitPrice: valor,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(
          OrbitSpacing.gutter,
          0,
          OrbitSpacing.gutter,
          OrbitSpacing.md,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              _doCatalogo
                  ? widget.inicial!.description
                  : widget.inicial == null
                  ? 'Outro serviço'
                  : 'Editar serviço',
              style: OrbitType.sectionTitle.copyWith(color: palette.ink),
            ),
            const SizedBox(height: OrbitSpacing.ms),
            if (!_doCatalogo)
              WalkInField(
                label: 'Descrição',
                controller: _descricao,
                maxLength: 255,
                hint: 'Troca de capacitor, visita técnica…',
              ),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: WalkInField(
                    label: 'Quantidade',
                    controller: _quantidade,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                  ),
                ),
                const SizedBox(width: OrbitSpacing.sm),
                Expanded(
                  flex: 2,
                  child: WalkInField(
                    label: 'Valor unitário (R\$)',
                    controller: _valor,
                    hint: '0,00',
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                  ),
                ),
              ],
            ),
            if (_erro != null) ...[
              Text(
                _erro!,
                style: OrbitType.caption.copyWith(color: palette.danger),
              ),
              const SizedBox(height: OrbitSpacing.sm),
            ],
            FilledButton(
              key: const ValueKey('walk-in.services.save'),
              onPressed: _salvar,
              child: Text(widget.inicial == null ? 'Adicionar' : 'Salvar'),
            ),
          ],
        ),
      ),
    );
  }
}

/// O resultado de um carregador avulso no mesmo formato do provider.
AsyncValue<T> _comoAsync<T>(AsyncSnapshot<T> snapshot) => snapshot.hasError
    ? AsyncValue.error(
        snapshot.error!,
        snapshot.stackTrace ?? StackTrace.current,
      )
    : snapshot.hasData
    ? AsyncValue.data(snapshot.data as T)
    : const AsyncValue.loading();
