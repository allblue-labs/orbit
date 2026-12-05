/// Registrar uma evidência.
///
/// O fluxo é deliberadamente em dois tempos:
///
/// ```text
/// escolher  →  ver  →  confirmar  →  guardar  →  tentar enviar
/// ```
///
/// Enviar direto ao tocar o obturador parece mais rápido até a primeira foto
/// tremida ou do chão virar evidência de um atendimento — e evidência aceita
/// não se apaga do aparelho.
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/design/orbit_keyboard.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/contracts/mobile_evidence_contracts.dart';
import '../../../core/presentation/field_registry.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../sync/application/sync_providers.dart';
import '../application/evidence_providers.dart';
import '../data/evidence_intake.dart';
import '../data/media_capture.dart';

Future<void> showCaptureSheet(
  BuildContext context,
  FieldEvidenceTargetRef target, {
  required int limit,
  String? serviceSlot,
}) => showModalBottomSheet<void>(
  context: context,
  isScrollControlled: true,
  builder: (context) =>
      _CaptureSheet(target: target, limit: limit, serviceSlot: serviceSlot),
);

class _CaptureSheet extends ConsumerStatefulWidget {
  const _CaptureSheet({
    required this.target,
    required this.limit,
    this.serviceSlot,
  });

  final FieldEvidenceTargetRef target;
  final int limit;

  /// De qual serviço da OS são as fotos desta captura; nulo sem secundário.
  final String? serviceSlot;

  @override
  ConsumerState<_CaptureSheet> createState() => _CaptureSheetState();
}

class _CaptureSheetState extends ConsumerState<_CaptureSheet> {
  /// O arquivo escolhido, ainda **não** registrado.
  ///
  /// Enquanto está aqui, nada foi gravado no diretório do app e nada foi
  /// enviado. Cancelar não deixa rastro.
  final _picked = <CapturedFile>[];

  EvidenceCategory _category = EvidenceCategory.general;

  /// A legenda, opcional.
  ///
  /// O registro fotográfico do documento imprime uma legenda sob cada imagem, e
  /// o que ia para lá era o rótulo da **categoria**: três fotos de "Depois"
  /// saíam com a mesma frase embaixo das três. Opcional porque foto sem legenda
  /// continua sendo prova — e exigir texto transformaria registrar em redigir,
  /// de luva, no telhado.
  final _legenda = TextEditingController();

  String? _problem;
  bool _saving = false;
  bool _choosing = false;

  @override
  void dispose() {
    _legenda.dispose();
    super.dispose();
  }

  Future<void> _choose(Future<CapturedSelection> Function() pick) async {
    if (_choosing || _saving) return;
    setState(() {
      _problem = null;
      _choosing = true;
    });
    try {
      final selection = await pick();
      if (!mounted) return;
      final valid = selection.files.where(
        (file) => checkEvidenceFile(file.bytes).isValid,
      );
      setState(() {
        _picked.addAll(valid);
        final rejected =
            selection.failed + selection.files.length - _picked.length;
        if (rejected > 0) {
          _problem = rejected == 1
              ? 'Uma imagem não pôde ser adicionada.'
              : '$rejected imagens não puderam ser adicionadas.';
        }
      });
    } on CaptureException catch (error) {
      if (mounted) {
        setState(() => _problem = captureProblemLabels[error.problem.name]);
      }
    } on Object catch (error) {
      if (mounted) {
        setState(() => _problem = OrbitException.publicCopyForAny(error));
      }
    } finally {
      if (mounted) setState(() => _choosing = false);
    }
  }

  Future<void> _confirm() async {
    final scope = ref.read(commandScopeProvider);
    if (_picked.isEmpty || scope == null || _saving) return;

    final controller = ref.read(mediaUploadControllerProvider.notifier);
    final files = ref.read(mediaQueueProvider).files;
    final caption = _legenda.text;
    final failed = <String>[];
    var queued = false;
    setState(() {
      _saving = true;
      _problem = null;
    });
    try {
      for (final file in _picked.toList()) {
        if (!mounted) break;
        try {
          final media = await intakeEvidence(
            files: files,
            bytes: file.bytes,
            filename: file.filename,
            mimeType: checkEvidenceFile(file.bytes).mimeType!,
            scope: scope,
            target: widget.target,
            category: _category,
            caption: caption,
            serviceSlot: widget.serviceSlot,
            source: switch (file.origin) {
              CaptureOrigin.camera => EvidenceSource.camera,
              CaptureOrigin.gallery => EvidenceSource.gallery,
              CaptureOrigin.file => EvidenceSource.file,
            },
          );
          await controller.enqueue(media);
          queued = true;
          if (mounted) setState(() => _picked.remove(file));
        } on Object {
          failed.add(file.filename);
        }
      }
      if (queued && mounted) unawaited(controller.process());
      if (!mounted) return;
      if (failed.isEmpty) {
        Navigator.of(context).pop();
      } else {
        setState(() {
          _problem =
              'Não foi possível salvar: ${failed.join(', ')}. Tente novamente.';
        });
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final capture = ref.read(mediaCaptureSourceProvider);
    final multiple = _picked.length > 1;

    final form = Padding(
      padding: EdgeInsets.only(
        left: OrbitSpacing.md,
        right: OrbitSpacing.md,
        top: OrbitSpacing.md,
        bottom: MediaQuery.viewInsetsOf(context).bottom + OrbitSpacing.md,
      ),
      child: SingleChildScrollView(
        keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text(
              'Registrar evidência',
              style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: OrbitSpacing.sm),

            if (_problem case final String message) ...[
              Text(
                message,
                style: const TextStyle(fontSize: 13, color: OrbitColors.danger),
              ),
              const SizedBox(height: OrbitSpacing.sm),
            ],

            if (_choosing) const LinearProgressIndicator(),
            if (_picked.isEmpty) ...[
              /// A permissão é pedida aqui, quando a pessoa escolhe a origem —
              /// não na abertura do aplicativo.
              _SourceTile(
                icon: Icons.photo_camera_outlined,
                label: 'Tirar foto',
                onTap: _choosing
                    ? null
                    : () => _choose(() => singleCapture(capture.takePhoto())),
              ),
              _SourceTile(
                icon: Icons.photo_library_outlined,
                label: 'Escolher fotos da galeria',
                onTap: _choosing
                    ? null
                    : () => _choose(
                        () => capture.pickImages(limit: widget.limit),
                      ),
              ),
              _SourceTile(
                icon: Icons.description_outlined,
                label: 'Anexar PDF',
                onTap: _choosing
                    ? null
                    : () =>
                          _choose(() => singleCapture(capture.pickDocument())),
              ),
            ] else ...[
              if (multiple) Text('${_picked.length} fotos selecionadas'),
              for (final file in _picked)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: file.origin == CaptureOrigin.file
                      ? const Icon(Icons.description_outlined)
                      : Image.memory(
                          file.bytes,
                          width: 52,
                          height: 52,
                          fit: BoxFit.cover,
                          cacheWidth: 120,
                          errorBuilder: (_, _, _) =>
                              const Icon(Icons.broken_image_outlined),
                        ),
                  title: Text(
                    file.filename,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  trailing: IconButton(
                    tooltip: 'Retirar ${file.filename}',
                    onPressed: _saving
                        ? null
                        : () => setState(() => _picked.remove(file)),
                    icon: const Icon(Icons.close),
                  ),
                ),
              const SizedBox(height: OrbitSpacing.md),

              const Text(
                'Categoria',
                style: TextStyle(
                  fontSize: 12,
                  color: OrbitColors.textSecondary,
                ),
              ),
              const SizedBox(height: 4),
              Wrap(
                spacing: OrbitSpacing.sm,
                runSpacing: 4,
                children: [
                  for (final category in EvidenceCategory.values)
                    ChoiceChip(
                      label: Text(
                        evidenceCategoryLabel(evidenceCategoryWire(category)),
                      ),
                      selected: _category == category,
                      onSelected: _saving
                          ? null
                          : (_) => setState(() => _category = category),
                    ),
                ],
              ),
              const SizedBox(height: OrbitSpacing.md),

              Text(
                multiple
                    ? 'Legenda para as fotos (opcional)'
                    : 'Legenda (opcional)',
                style: const TextStyle(
                  fontSize: 12,
                  color: OrbitColors.textSecondary,
                ),
              ),
              const SizedBox(height: 4),
              TextField(
                controller: _legenda,
                enabled: !_saving,
                onTapOutside: (_) =>
                    FocusManager.instance.primaryFocus?.unfocus(),
                maxLength: 500,
                maxLines: 2,
                textCapitalization: TextCapitalization.sentences,
                decoration: const InputDecoration(
                  suffixIcon: OrbitKeyboardDismissButton(),
                  hintText: 'Evaporadora após limpeza química',
                  isDense: true,
                  counterText: '',
                ),
              ),
              const SizedBox(height: OrbitSpacing.md),

              FilledButton(
                onPressed: _saving ? null : _confirm,
                style: FilledButton.styleFrom(minimumSize: const Size(0, 48)),
                child: Text(
                  _saving
                      ? 'Salvando…'
                      : multiple
                      ? 'Confirmar evidências'
                      : 'Confirmar evidência',
                ),
              ),
              TextButton(
                /// Cancelar antes de confirmar não deixa arquivo para trás:
                /// nada foi gravado ainda.
                onPressed: _saving ? null : () => setState(_picked.clear),
                child: const Text('Refazer seleção'),
              ),
            ],
          ],
        ),
      ),
    );
    return PopScope(canPop: !_saving, child: form);
  }
}

class _SourceTile extends StatelessWidget {
  const _SourceTile({
    required this.icon,
    required this.label,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => ListTile(
    onTap: onTap,
    contentPadding: EdgeInsets.zero,
    leading: Icon(icon),
    title: Text(label, style: const TextStyle(fontSize: 15)),
    trailing: const Icon(Icons.chevron_right),
  );
}
