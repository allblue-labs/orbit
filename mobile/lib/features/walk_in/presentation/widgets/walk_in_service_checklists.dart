/// Os checklists de cada serviço da OS aberta em campo.
///
/// Um bloco por serviço — o primário e, quando existe, o secundário. Em cada
/// um, os modelos de checklist da organização e, se precisar, itens extras de
/// marcar que valem só para este atendimento (entram no primeiro checklist do
/// serviço, como na web).
///
/// Tudo opcional: sem checklist, o atendimento segue em branco, como sempre.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/contracts/walk_in_contracts.dart';
import '../../../../core/errors/orbit_exception.dart';
import '../../../../core/theme/orbit_theme.dart';
import '../../application/walk_in_providers.dart';
import '../../data/walk_in_draft.dart';

class WalkInServiceChecklists extends StatelessWidget {
  const WalkInServiceChecklists({
    super.key,
    required this.checklists,
    required this.primaryKind,
    required this.primaryLabel,
    required this.onChanged,
    this.secondaryKind,
    this.secondaryLabel,
    this.loadTemplates,
  });

  /// De onde vêm os modelos. Nulo, os do atendimento avulso.
  final Future<List<WalkInChecklistTemplateContract>> Function()? loadTemplates;

  final List<WalkInChecklistDraft> checklists;
  final String primaryKind;
  final String primaryLabel;

  /// Tipo e rótulo do secundário; nulos quando a OS tem um serviço só.
  final String? secondaryKind;
  final String? secondaryLabel;
  final ValueChanged<List<WalkInChecklistDraft>> onChanged;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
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
              Icon(Icons.checklist_rtl, size: 18, color: palette.inkMuted),
              const SizedBox(width: OrbitSpacing.sm),
              Expanded(
                child: Text(
                  'Checklists do atendimento',
                  style: OrbitType.label.copyWith(color: palette.ink),
                ),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            'Opcional. Cada serviço pode ter o seu checklist, com itens extras '
            'só para este atendimento.',
            style: OrbitType.caption.copyWith(color: palette.inkSubtle),
          ),
          _Bloco(
            titulo: secondaryLabel == null
                ? 'Serviço — $primaryLabel'
                : 'Serviço primário — $primaryLabel',
            slot: 'PRIMARY',
            kind: primaryKind,
            checklists: checklists,
            onChanged: onChanged,
            loadTemplates: loadTemplates,
          ),
          if (secondaryLabel != null)
            _Bloco(
              titulo: 'Serviço secundário — $secondaryLabel',
              slot: 'SECONDARY',
              kind: secondaryKind ?? primaryKind,
              checklists: checklists,
              onChanged: onChanged,
              loadTemplates: loadTemplates,
            ),
        ],
      ),
    );
  }
}

class _Bloco extends StatelessWidget {
  const _Bloco({
    required this.titulo,
    required this.slot,
    required this.kind,
    required this.checklists,
    required this.onChanged,
    this.loadTemplates,
  });

  final String titulo;
  final String slot;
  final String kind;
  final List<WalkInChecklistDraft> checklists;
  final ValueChanged<List<WalkInChecklistDraft>> onChanged;
  final Future<List<WalkInChecklistTemplateContract>> Function()? loadTemplates;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final doBloco = [
      for (final (indice, item) in checklists.indexed)
        if (item.slot == slot) (indice, item),
    ];
    final primeiro = doBloco.isEmpty ? null : doBloco.first;

    void remover(int indice) {
      final removido = checklists[indice];
      final restantes = [...checklists]..removeAt(indice);
      /* Os extras moram no primeiro checklist do serviço: saindo ele, passam
         para o próximo, para não sumirem junto. */
      if (removido.extras.isNotEmpty) {
        final proximo = restantes.indexWhere((item) => item.slot == slot);
        if (proximo >= 0) {
          restantes[proximo] = restantes[proximo].withExtras([
            ...removido.extras,
            ...restantes[proximo].extras,
          ]);
        }
      }
      onChanged(restantes);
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
              'Sem checklist.',
              style: OrbitType.caption.copyWith(color: palette.inkSubtle),
            ),
          for (final (indice, item) in doBloco)
            Padding(
              padding: const EdgeInsets.only(bottom: OrbitSpacing.xs),
              child: Material(
                color: palette.surface,
                borderRadius: BorderRadius.circular(10),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(
                    OrbitSpacing.ms,
                    OrbitSpacing.xs,
                    0,
                    OrbitSpacing.xs,
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              item.name,
                              style: OrbitType.body.copyWith(
                                color: palette.ink,
                              ),
                            ),
                          ),
                          IconButton(
                            tooltip: 'Remover ${item.name}',
                            icon: const Icon(Icons.close, size: 18),
                            onPressed: () => remover(indice),
                          ),
                        ],
                      ),
                      for (final (posicao, extra) in item.extras.indexed)
                        Row(
                          children: [
                            Icon(
                              Icons.add_task,
                              size: 16,
                              color: palette.inkSubtle,
                            ),
                            const SizedBox(width: OrbitSpacing.xs),
                            Expanded(
                              child: Text(
                                extra.label,
                                style: OrbitType.caption.copyWith(
                                  color: palette.inkMuted,
                                ),
                              ),
                            ),
                            IconButton(
                              tooltip: 'Remover item ${extra.label}',
                              visualDensity: VisualDensity.compact,
                              icon: const Icon(Icons.close, size: 16),
                              onPressed: () => onChanged(
                                [...checklists]
                                  ..[indice] = item.withExtras(
                                    [...item.extras]..removeAt(posicao),
                                  ),
                              ),
                            ),
                          ],
                        ),
                    ],
                  ),
                ),
              ),
            ),
          Wrap(
            spacing: OrbitSpacing.sm,
            runSpacing: OrbitSpacing.xs,
            children: [
              OutlinedButton.icon(
                key: ValueKey('walk-in.checklists.add.$slot'),
                onPressed: () async {
                  final modelo = await _mostrarModelos(
                    context,
                    kind: kind,
                    load: loadTemplates,
                    escolhidos: {
                      for (final (_, item) in doBloco) item.templateId,
                    },
                  );
                  if (modelo == null) return;
                  onChanged([
                    ...checklists,
                    WalkInChecklistDraft(
                      slot: slot,
                      templateId: modelo.id,
                      name: modelo.name,
                    ),
                  ]);
                },
                icon: const Icon(Icons.playlist_add_check, size: 18),
                label: const Text('Adicionar checklist'),
              ),
              if (primeiro != null)
                TextButton.icon(
                  key: ValueKey('walk-in.checklists.extra.$slot'),
                  onPressed: () async {
                    final rotulo = await _pedirItemExtra(context);
                    if (rotulo == null) return;
                    final (indice, item) = primeiro;
                    onChanged(
                      [...checklists]
                        ..[indice] = item.withExtras([
                          ...item.extras,
                          (
                            key:
                                'EXTRA_${DateTime.now().microsecondsSinceEpoch}',
                            label: rotulo,
                          ),
                        ]),
                    );
                  },
                  icon: const Icon(Icons.add, size: 18),
                  label: const Text('Item extra'),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

/* ------------------------------------------------------------------ */
/* Folhas                                                              */
/* ------------------------------------------------------------------ */

Future<String?> _pedirItemExtra(BuildContext context) async {
  final controller = TextEditingController();
  final rotulo = await showDialog<String>(
    context: context,
    builder: (context) => AlertDialog(
      title: const Text('Item extra do checklist'),
      content: TextField(
        controller: controller,
        autofocus: true,
        maxLength: 220,
        textCapitalization: TextCapitalization.sentences,
        decoration: const InputDecoration(
          hintText: 'Ex.: Conferir dreno da condensadora',
        ),
        onSubmitted: (valor) => Navigator.of(context).pop(valor),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Cancelar'),
        ),
        FilledButton(
          onPressed: () => Navigator.of(context).pop(controller.text),
          child: const Text('Adicionar'),
        ),
      ],
    ),
  );
  controller.dispose();
  final limpo = rotulo?.trim();
  return limpo == null || limpo.isEmpty ? null : limpo;
}

Future<WalkInChecklistTemplateContract?> _mostrarModelos(
  BuildContext context, {
  required String kind,
  required Set<String> escolhidos,
  Future<List<WalkInChecklistTemplateContract>> Function()? load,
}) => showModalBottomSheet<WalkInChecklistTemplateContract>(
  context: context,
  isScrollControlled: true,
  showDragHandle: true,
  backgroundColor: context.orbit.background,
  builder: (context) =>
      _FolhaDeModelos(kind: kind, escolhidos: escolhidos, load: load),
);

class _FolhaDeModelos extends ConsumerStatefulWidget {
  const _FolhaDeModelos({
    required this.kind,
    required this.escolhidos,
    this.load,
  });

  final String kind;
  final Set<String> escolhidos;
  final Future<List<WalkInChecklistTemplateContract>> Function()? load;

  @override
  ConsumerState<_FolhaDeModelos> createState() => _FolhaDeModelosState();
}

class _FolhaDeModelosState extends ConsumerState<_FolhaDeModelos> {
  late final _carga = widget.load?.call();

  String get kind => widget.kind;
  Set<String> get escolhidos => widget.escolhidos;

  @override
  Widget build(BuildContext context) => _carga == null
      ? _corpo(context, ref.watch(walkInChecklistTemplatesProvider))
      : FutureBuilder(
          future: _carga,
          builder: (context, snapshot) => _corpo(context, _comoAsync(snapshot)),
        );

  Widget _corpo(
    BuildContext context,
    AsyncValue<List<WalkInChecklistTemplateContract>> modelos,
  ) {
    final palette = context.orbit;
    return SafeArea(
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.6,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: OrbitSpacing.gutter),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Modelos de checklist',
                style: OrbitType.sectionTitle.copyWith(color: palette.ink),
              ),
              const SizedBox(height: OrbitSpacing.sm),
              Expanded(
                child: modelos.when(
                  loading: () =>
                      const Center(child: CircularProgressIndicator()),
                  error: (error, _) => Center(
                    child: Text(
                      OrbitException.publicCopyForAny(
                        error,
                        prefixo: 'Os modelos não carregaram.',
                      ),
                      textAlign: TextAlign.center,
                      style: OrbitType.body.copyWith(color: palette.inkMuted),
                    ),
                  ),
                  data: (lista) {
                    /* Os que servem a este tipo de serviço vêm primeiro. */
                    final disponiveis =
                        lista
                            .where((item) => !escolhidos.contains(item.id))
                            .toList()
                          ..sort(
                            (a, b) =>
                                (a.servesKind(kind) ? 0 : 1) -
                                (b.servesKind(kind) ? 0 : 1),
                          );
                    if (disponiveis.isEmpty) {
                      return Center(
                        child: Text(
                          lista.isEmpty
                              ? 'Nenhum modelo de checklist ativo na organização.'
                              : 'Todos os modelos já estão neste serviço.',
                          textAlign: TextAlign.center,
                          style: OrbitType.body.copyWith(
                            color: palette.inkMuted,
                          ),
                        ),
                      );
                    }
                    return ListView.separated(
                      itemCount: disponiveis.length,
                      separatorBuilder: (_, _) =>
                          Divider(height: 1, color: palette.border),
                      itemBuilder: (context, indice) {
                        final modelo = disponiveis[indice];
                        return ListTile(
                          contentPadding: EdgeInsets.zero,
                          title: Text(modelo.name),
                          subtitle: Text(
                            '${modelo.itemCount} ${modelo.itemCount == 1 ? 'item' : 'itens'}'
                            '${modelo.servesKind(kind) ? '' : ' · outro tipo de serviço'}',
                          ),
                          onTap: () => Navigator.of(context).pop(modelo),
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

/// O resultado de um carregador avulso no mesmo formato do provider.
AsyncValue<T> _comoAsync<T>(AsyncSnapshot<T> snapshot) => snapshot.hasError
    ? AsyncValue.error(
        snapshot.error!,
        snapshot.stackTrace ?? StackTrace.current,
      )
    : snapshot.hasData
    ? AsyncValue.data(snapshot.data as T)
    : const AsyncValue.loading();
