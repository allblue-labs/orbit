import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers.dart';
import '../../../core/contracts/pmoc_contracts.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../artifact/application/artifact_providers.dart';
import '../../artifact/application/document_downloader.dart';
import '../../documents/application/documents_providers.dart';
import '../application/pmoc_providers.dart';

final pmocTechnicalReviewsProvider = FutureProvider.autoDispose<List<PmocJson>>(
  (ref) => ref.watch(pmocRepositoryProvider).pendingTechnicalReviews(),
);

class PmocTechnicalReviews extends ConsumerWidget {
  const PmocTechnicalReviews({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    if (session == null ||
        !session.hasPermission('pmoc.read') ||
        !session.hasCapability('pmoc.read')) {
      return const SizedBox.shrink();
    }
    final pending = ref.watch(pmocTechnicalReviewsProvider).valueOrNull;
    if (pending == null || pending.isEmpty) return const SizedBox.shrink();

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: OrbitSpacing.gutter),
      child: ListTile(
        contentPadding: EdgeInsets.zero,
        leading: const Icon(Icons.fact_check_outlined),
        title: const Text('Revisões técnicas de PMOC'),
        subtitle: Text(
          pending.length == 1
              ? '1 relatório aguarda sua aprovação'
              : '${pending.length} relatórios aguardam sua aprovação',
        ),
        trailing: const Icon(Icons.chevron_right),
        onTap: () => showModalBottomSheet<void>(
          context: context,
          useSafeArea: true,
          showDragHandle: true,
          isScrollControlled: true,
          builder: (_) => const _ReviewList(),
        ),
      ),
    );
  }
}

class _ReviewList extends ConsumerWidget {
  const _ReviewList();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final pending = ref.watch(pmocTechnicalReviewsProvider);
    return FractionallySizedBox(
      heightFactor: 0.75,
      child: ListView(
        padding: const EdgeInsets.all(OrbitSpacing.gutter),
        children: [
          Text(
            'Revisões técnicas de PMOC',
            style: Theme.of(context).textTheme.titleLarge,
          ),
          const SizedBox(height: OrbitSpacing.md),
          ...pending.when(
            loading: () => const [LinearProgressIndicator()],
            error: (_, _) => [
              TextButton(
                onPressed: () => ref.invalidate(pmocTechnicalReviewsProvider),
                child: const Text('Tentar carregar novamente'),
              ),
            ],
            data: (rows) => rows.isEmpty
                ? const [Text('Você não tem relatórios aguardando aprovação.')]
                : [
                    for (final row in rows)
                      ListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(row['title'] as String),
                        subtitle: row['customerName'] is String
                            ? Text(row['customerName'] as String)
                            : null,
                        trailing: const Icon(Icons.chevron_right),
                        onTap: () => showModalBottomSheet<bool>(
                          context: context,
                          useSafeArea: true,
                          showDragHandle: true,
                          isScrollControlled: true,
                          builder: (_) => _TechnicalReview(row: row),
                        ),
                      ),
                  ],
          ),
        ],
      ),
    );
  }
}

class _TechnicalReview extends ConsumerStatefulWidget {
  const _TechnicalReview({required this.row});
  final PmocJson row;

  @override
  ConsumerState<_TechnicalReview> createState() => _TechnicalReviewState();
}

class _TechnicalReviewState extends ConsumerState<_TechnicalReview> {
  bool _busy = false;
  bool _draftOpened = false;
  String? _error;
  String get _id => widget.row['executionId'] as String;

  Future<void> _run(Future<void> Function() action) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } catch (error) {
      if (mounted) {
        setState(() => _error = OrbitException.publicCopyForAny(error));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _openDraft() => _run(() async {
    final files = ref.read(documentFileStoreProvider);
    final delivery = ref.read(documentDeliveryProvider);
    final bytes = await ref
        .read(pmocRepositoryProvider)
        .technicalReviewDraft(_id);
    if (!mounted) return;
    final path = await files.write('rascunho-execucao-pmoc.pdf', bytes);
    try {
      if (!mounted) return;
      final opened = await delivery.open(path);
      if (opened.phase == DownloadPhase.error) {
        throw opened.error ?? StateError('Não foi possível abrir o rascunho.');
      }
      if (mounted) setState(() => _draftOpened = true);
    } finally {
      await files.delete(path);
    }
  });

  Future<void> _approve() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: const Text('Confirmar aprovação técnica'),
        content: const Text(
          'Confirme que revisou os dados e as evidências. Sua assinatura, seu registro profissional e a data da aprovação vão constar no relatório.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog),
            child: const Text('Voltar'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(dialog, true),
            child: const Text('Confirmar aprovação'),
          ),
        ],
      ),
    );
    if (!mounted || confirmed != true) return;
    await _run(() async {
      await ref.read(pmocRepositoryProvider).approveTechnicalReview(_id);
      if (!mounted) return;
      ref.invalidate(pmocTechnicalReviewsProvider);
      ref.invalidate(documentsControllerProvider);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Relatório aprovado. O PDF está sendo gerado.'),
        ),
      );
      Navigator.pop(context, true);
    });
  }

  /// Devolver em vez de aprovar: o motivo vai para quem atendeu corrigir.
  Future<void> _return() async {
    final reason = await showDialog<String>(
      context: context,
      builder: (_) => const _ReturnReasonDialog(),
    );
    if (!mounted || reason == null) return;
    await _run(() async {
      await ref.read(pmocRepositoryProvider).returnTechnicalReview(_id, reason);
      if (!mounted) return;
      ref.invalidate(pmocTechnicalReviewsProvider);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Relatório devolvido para correção.')),
      );
      Navigator.pop(context, true);
    });
  }

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.all(OrbitSpacing.gutter),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          widget.row['title'] as String,
          style: Theme.of(context).textTheme.titleLarge,
        ),
        const SizedBox(height: OrbitSpacing.md),
        if (_busy) const LinearProgressIndicator(),
        if (_error case final message?)
          Text(message, style: TextStyle(color: context.orbit.danger)),
        OutlinedButton.icon(
          onPressed: _busy ? null : _openDraft,
          icon: const Icon(Icons.picture_as_pdf_outlined),
          label: const Text('Abrir rascunho para revisar'),
        ),
        const SizedBox(height: OrbitSpacing.sm),
        FilledButton(
          onPressed: _busy || !_draftOpened ? null : _approve,
          child: const Text('Aprovar relatório'),
        ),
        const SizedBox(height: OrbitSpacing.sm),
        OutlinedButton.icon(
          onPressed: _busy || !_draftOpened ? null : _return,
          icon: const Icon(Icons.undo_outlined),
          label: const Text('Devolver para correção'),
        ),
        const SizedBox(height: OrbitSpacing.sm),
      ],
    ),
  );
}

/// Pede o motivo da devolução; volta `null` se a pessoa desistir.
class _ReturnReasonDialog extends StatefulWidget {
  const _ReturnReasonDialog();

  @override
  State<_ReturnReasonDialog> createState() => _ReturnReasonDialogState();
}

class _ReturnReasonDialogState extends State<_ReturnReasonDialog> {
  final _reason = TextEditingController();

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('Devolver para correção'),
    content: TextField(
      controller: _reason,
      maxLines: 4,
      maxLength: 1000,
      onChanged: (_) => setState(() {}),
      decoration: const InputDecoration(
        labelText: 'O que precisa ser corrigido',
        helperText: 'Ao menos 10 caracteres.',
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: const Text('Voltar'),
      ),
      TextButton(
        onPressed: _reason.text.trim().length < 10
            ? null
            : () => Navigator.pop(context, _reason.text.trim()),
        child: const Text('Devolver'),
      ),
    ],
  );
}
