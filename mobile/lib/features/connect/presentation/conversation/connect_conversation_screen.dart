/// Tela de conversa do Orbit Connect (CN-04), dos dois lados.
///
/// Sempre de uma solicitação e de uma empresa: o topo mostra a que pedido a
/// conversa pertence (a empresa expande para ver a solicitação inteira). Não
/// é rede social nem chat público — sem perfis, sem busca de pessoas, sem
/// grupos. Claro e escuro seguem o tema da superfície que abriu a tela.
library;

import 'dart:async';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../../../../core/contracts/connect_conversation_contracts.dart';
import '../../../../core/theme/orbit_theme.dart';
import '../../application/conversation_controller.dart';
import '../../data/connect_conversation_repository.dart';

/// Abre a conversa a partir de um carregador (por id ou pela oportunidade).
class ConnectConversationScreen extends ConsumerStatefulWidget {
  const ConnectConversationScreen({
    required this.repository,
    required this.load,
    this.contextBuilder,
    this.canSend = true,
    super.key,
  });

  final ConnectConversationRepository repository;
  final Future<ConversationDetail> Function() load;

  /// Bloco de contexto acima das mensagens (a solicitação, para a empresa).
  final Widget Function(BuildContext, ConversationDetail)? contextBuilder;

  /// Permissão de responder (a empresa pode só ler).
  final bool canSend;

  @override
  ConsumerState<ConnectConversationScreen> createState() =>
      _ConversationScreenState();
}

class _ConversationScreenState extends ConsumerState<ConnectConversationScreen>
    with WidgetsBindingObserver {
  ConversationController? controller;
  Object? failure;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _open();
  }

  Future<void> _open() async {
    setState(() => failure = null);
    try {
      final detail = await widget.load();
      if (!mounted) return;
      final created = ConversationController(
        repository: widget.repository,
        initial: detail,
      )..start();
      setState(() => controller = created);
    } on Object catch (error) {
      if (mounted) setState(() => failure = error);
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      controller?.resume();
    } else if (state == AppLifecycleState.paused) {
      controller?.pause();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    controller?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final current = controller;
    return Scaffold(
      backgroundColor: palette.background,
      appBar: AppBar(
        title: Text(
          current == null ? 'Conversa' : current.detail.counterpartLabel,
          overflow: TextOverflow.ellipsis,
        ),
        actions: [
          if (current != null)
            IconButton(
              tooltip: 'Denunciar comunicação abusiva',
              icon: const Icon(Icons.flag_outlined),
              onPressed: () => _report(context, current),
            ),
        ],
      ),
      body: current == null
          ? failure == null
                ? const Center(child: CircularProgressIndicator())
                : _Failure(
                    text: conversationErrorText(failure!),
                    onRetry: _open,
                  )
          : ListenableBuilder(
              listenable: current,
              builder: (context, _) => _Thread(
                controller: current,
                canSend: widget.canSend,
                contextBlock: widget.contextBuilder?.call(
                  context,
                  current.detail,
                ),
              ),
            ),
    );
  }

  Future<void> _report(
    BuildContext context,
    ConversationController controller,
  ) async {
    final sent = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      useSafeArea: true,
      backgroundColor: context.orbit.surface,
      builder: (_) => _ReportSheet(controller: controller),
    );
    if (sent == true && context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Denúncia registrada. A equipe do Orbit vai analisar.'),
        ),
      );
    }
  }
}

class _Thread extends StatefulWidget {
  const _Thread({
    required this.controller,
    required this.canSend,
    this.contextBlock,
  });

  final ConversationController controller;
  final bool canSend;
  final Widget? contextBlock;

  @override
  State<_Thread> createState() => _ThreadState();
}

class _ThreadState extends State<_Thread> {
  final text = TextEditingController();
  OutgoingFile? file;
  String? fileError;

  @override
  void initState() {
    super.initState();
    text.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    text.dispose();
    super.dispose();
  }

  Future<void> _pick() async {
    final choice = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      backgroundColor: context.orbit.surface,
      builder: (sheet) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined),
              title: const Text('Tirar foto'),
              onTap: () => Navigator.of(sheet).pop('camera'),
            ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: const Text('Foto da galeria'),
              onTap: () => Navigator.of(sheet).pop('gallery'),
            ),
            ListTile(
              leading: const Icon(Icons.picture_as_pdf_outlined),
              title: const Text('Documento PDF'),
              onTap: () => Navigator.of(sheet).pop('pdf'),
            ),
          ],
        ),
      ),
    );
    if (choice == null) return;
    try {
      Uint8List? bytes;
      String name = 'arquivo';
      if (choice == 'pdf') {
        final result = await FilePicker.platform.pickFiles(
          type: FileType.custom,
          allowedExtensions: const ['pdf'],
          withData: true,
        );
        final picked = result?.files.singleOrNull;
        bytes = picked?.bytes;
        name = picked?.name ?? 'documento.pdf';
      } else {
        final picked = await ImagePicker().pickImage(
          source: choice == 'camera' ? ImageSource.camera : ImageSource.gallery,
          maxWidth: 1920,
          imageQuality: 85,
        );
        bytes = await picked?.readAsBytes();
        name = picked?.name ?? 'foto.jpg';
      }
      if (bytes == null) return;
      final prepared = prepareConversationFile(bytes, name);
      setState(() {
        file = prepared;
        fileError = null;
      });
    } on Object catch (error) {
      setState(() => fileError = conversationErrorText(error));
    }
  }

  void _send() {
    final body = text.text;
    final attached = file;
    if (body.trim().isEmpty && attached == null) return;
    text.clear();
    setState(() => file = null);
    unawaited(widget.controller.send(body: body, file: attached));
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final c = widget.controller;
    final detail = c.detail;
    final open = detail.status == ConversationStatus.open;
    final writable = open && detail.canSend && widget.canSend;
    if (c.loading) return const Center(child: CircularProgressIndicator());
    if (c.loadError != null) {
      return _Failure(text: c.loadError!, onRetry: c.refreshNow);
    }
    final items = c.visible;
    return Column(
      children: [
        if (c.offline)
          Container(
            width: double.infinity,
            color: palette.warningSoft,
            padding: const EdgeInsets.symmetric(
              horizontal: OrbitSpacing.md,
              vertical: OrbitSpacing.xs,
            ),
            child: Text(
              'Sem conexão. Reconectando…',
              style: OrbitType.caption.copyWith(color: palette.ink),
            ),
          ),
        Expanded(
          child: ListView(
            key: const Key('conversation-messages'),
            reverse: true,
            padding: const EdgeInsets.all(OrbitSpacing.md),
            children: [
              // Ordem invertida: o fim da lista fica junto do campo de envio.
              for (final item in c.pending.reversed)
                _PendingBubble(item: item, controller: c),
              for (final message in items.reversed)
                message.isSystem
                    ? _SystemLine(message: message)
                    : _Bubble(
                        message: message,
                        conversationId: c.id,
                        repository: c.repository,
                        read: message.mine && c.readByOther >= message.seq,
                      ),
              if (c.hasOlder)
                Center(
                  child: TextButton(
                    onPressed: c.loadingOlder ? null : c.loadOlder,
                    child: c.loadingOlder
                        ? const SizedBox.square(
                            dimension: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Text('Mensagens anteriores'),
                  ),
                ),
              if (!open) _ClosedBanner(detail: detail, asCompany: c.asCompany),
              _Notice(text: detail.privacyNotice),
              if (widget.contextBlock != null) widget.contextBlock!,
            ],
          ),
        ),
        if (writable)
          _Composer(
            controller: text,
            file: file,
            fileError: fileError,
            maxLength: detail.maxBodyLength,
            onPick: _pick,
            onRemoveFile: () => setState(() => file = null),
            onSend: _send,
            firstCompanyReply:
                c.asCompany && !items.any((m) => m.mine && !m.isSystem),
          )
        else if (open && !widget.canSend)
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.all(OrbitSpacing.md),
              child: Text(
                'Seu acesso permite ler a conversa, mas não responder.',
                style: OrbitType.caption.copyWith(color: palette.inkSubtle),
              ),
            ),
          ),
      ],
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.text});
  final String text;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    if (text.isEmpty) return const SizedBox.shrink();
    return Container(
      margin: const EdgeInsets.only(bottom: OrbitSpacing.sm),
      padding: const EdgeInsets.all(OrbitSpacing.ms),
      decoration: BoxDecoration(
        color: palette.surfaceSunken,
        borderRadius: OrbitRadius.card,
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.shield_outlined, size: 18, color: palette.inkMuted),
          const SizedBox(width: OrbitSpacing.sm),
          Expanded(
            child: Text(
              text,
              style: OrbitType.caption.copyWith(color: palette.inkMuted),
            ),
          ),
        ],
      ),
    );
  }
}

class _ClosedBanner extends StatelessWidget {
  const _ClosedBanner({required this.detail, required this.asCompany});
  final ConversationDetail detail;
  final bool asCompany;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final count = detail.hiddenMessageCount;
    final hidden = !asCompany || count == 0
        ? ''
        : count == 1
        ? ' 1 mensagem do consumidor deixou de ficar visível.'
        : ' $count mensagens do consumidor deixaram de ficar visíveis.';
    return Container(
      margin: const EdgeInsets.only(bottom: OrbitSpacing.sm),
      padding: const EdgeInsets.all(OrbitSpacing.ms),
      decoration: BoxDecoration(
        border: Border.all(color: palette.border),
        borderRadius: OrbitRadius.card,
      ),
      child: Row(
        children: [
          Icon(Icons.lock_outline, size: 18, color: palette.inkMuted),
          const SizedBox(width: OrbitSpacing.sm),
          Expanded(
            child: Text(
              detail.status == ConversationStatus.closed
                  ? 'Conversa encerrada.$hidden'
                  : 'Conversa somente leitura: a solicitação não está mais '
                        'ativa.$hidden',
              style: OrbitType.caption.copyWith(color: palette.inkMuted),
            ),
          ),
        ],
      ),
    );
  }
}

class _SystemLine extends StatelessWidget {
  const _SystemLine({required this.message});
  final ConversationMessage message;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: OrbitSpacing.sm),
    child: Text(
      '${message.systemText ?? 'Atualização da solicitação'} · '
      '${_time(message.createdAt)}',
      textAlign: TextAlign.center,
      style: OrbitType.caption.copyWith(color: context.orbit.inkSubtle),
    ),
  );
}

class _Bubble extends StatelessWidget {
  const _Bubble({
    required this.message,
    required this.conversationId,
    required this.repository,
    required this.read,
  });

  final ConversationMessage message;
  final String conversationId;
  final ConnectConversationRepository repository;
  final bool read;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final mine = message.mine;
    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        constraints: BoxConstraints(
          maxWidth: MediaQuery.sizeOf(context).width * 0.78,
        ),
        margin: const EdgeInsets.only(bottom: OrbitSpacing.sm),
        padding: const EdgeInsets.symmetric(
          horizontal: OrbitSpacing.ms,
          vertical: OrbitSpacing.sm,
        ),
        decoration: BoxDecoration(
          color: mine ? palette.accentSoft : palette.surface,
          border: mine ? null : Border.all(color: palette.border),
          borderRadius: OrbitRadius.card,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (!mine)
              Text(
                message.senderLabel,
                style: OrbitType.caption.copyWith(color: palette.inkSubtle),
              ),
            if (message.redacted)
              Text(
                'Conteúdo removido.',
                style: OrbitType.body.copyWith(
                  color: palette.inkSubtle,
                  fontStyle: FontStyle.italic,
                ),
              )
            else if (message.body != null)
              SelectableText(
                message.body!,
                style: OrbitType.body.copyWith(color: palette.ink),
              ),
            for (final file in message.attachments)
              _Attachment(
                file: file,
                conversationId: conversationId,
                repository: repository,
              ),
            const SizedBox(height: 2),
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  _time(message.createdAt),
                  style: OrbitType.caption.copyWith(color: palette.inkSubtle),
                ),
                if (mine) ...[
                  const SizedBox(width: 4),
                  Icon(
                    read ? Icons.done_all : Icons.done,
                    size: 14,
                    color: read ? palette.accent : palette.inkSubtle,
                    semanticLabel: read ? 'Lida' : 'Enviada',
                  ),
                ],
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _PendingBubble extends StatelessWidget {
  const _PendingBubble({required this.item, required this.controller});
  final PendingMessage item;
  final ConversationController controller;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final failed = item.state == PendingState.failed;
    return Align(
      alignment: Alignment.centerRight,
      child: Container(
        constraints: BoxConstraints(
          maxWidth: MediaQuery.sizeOf(context).width * 0.78,
        ),
        margin: const EdgeInsets.only(bottom: OrbitSpacing.sm),
        padding: const EdgeInsets.all(OrbitSpacing.sm),
        decoration: BoxDecoration(
          color: failed ? palette.dangerSoft : palette.accentSoft,
          borderRadius: OrbitRadius.card,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (item.body != null)
              Text(
                item.body!,
                style: OrbitType.body.copyWith(color: palette.ink),
              ),
            if (item.file != null)
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(Icons.attach_file, size: 14, color: palette.inkMuted),
                  Flexible(
                    child: Text(
                      item.file!.fileName,
                      overflow: TextOverflow.ellipsis,
                      style: OrbitType.caption.copyWith(
                        color: palette.inkMuted,
                      ),
                    ),
                  ),
                ],
              ),
            if (!failed)
              Text(
                'Enviando…',
                style: OrbitType.caption.copyWith(color: palette.inkSubtle),
              )
            else ...[
              Text(
                'Não enviada. ${item.error ?? ''}',
                style: OrbitType.caption.copyWith(color: palette.danger),
              ),
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextButton(
                    onPressed: () => controller.retry(item),
                    child: const Text('Tentar de novo'),
                  ),
                  TextButton(
                    onPressed: () => controller.discard(item),
                    child: const Text('Descartar'),
                  ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// Anexo privado: baixado pela API autenticada, sem URL pública.
class _Attachment extends StatefulWidget {
  const _Attachment({
    required this.file,
    required this.conversationId,
    required this.repository,
  });

  final ConversationAttachment file;
  final String conversationId;
  final ConnectConversationRepository repository;

  @override
  State<_Attachment> createState() => _AttachmentState();
}

class _AttachmentState extends State<_Attachment> {
  Future<Uint8List>? bytes;

  @override
  void initState() {
    super.initState();
    if (widget.file.isImage) bytes = _load();
  }

  Future<Uint8List> _load() =>
      widget.repository.file(widget.conversationId, widget.file.id);

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    if (!widget.file.isImage) {
      return Padding(
        padding: const EdgeInsets.only(top: OrbitSpacing.xs),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.picture_as_pdf_outlined, size: 18, color: palette.ink),
            const SizedBox(width: 4),
            Flexible(
              child: Text(
                '${widget.file.fileName}'
                '${widget.file.pageCount == null ? '' : ' · ${widget.file.pageCount} pág.'}',
                style: OrbitType.caption.copyWith(color: palette.ink),
              ),
            ),
          ],
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(top: OrbitSpacing.xs),
      child: FutureBuilder<Uint8List>(
        future: bytes,
        builder: (context, snapshot) {
          if (snapshot.hasError) {
            return Text(
              'Imagem indisponível.',
              style: OrbitType.caption.copyWith(color: palette.inkSubtle),
            );
          }
          if (!snapshot.hasData) {
            return const SizedBox.square(
              dimension: 120,
              child: Center(child: CircularProgressIndicator(strokeWidth: 2)),
            );
          }
          return ClipRRect(
            borderRadius: OrbitRadius.field,
            child: Image.memory(
              snapshot.data!,
              height: 160,
              fit: BoxFit.cover,
              semanticLabel: widget.file.fileName,
            ),
          );
        },
      ),
    );
  }
}

class _Composer extends StatelessWidget {
  const _Composer({
    required this.controller,
    required this.file,
    required this.fileError,
    required this.maxLength,
    required this.onPick,
    required this.onRemoveFile,
    required this.onSend,
    required this.firstCompanyReply,
  });

  final TextEditingController controller;
  final OutgoingFile? file;
  final String? fileError;
  final int maxLength;
  final VoidCallback onPick;
  final VoidCallback onRemoveFile;
  final VoidCallback onSend;
  final bool firstCompanyReply;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final warn = contactHint.hasMatch(controller.text);
    return SafeArea(
      top: false,
      child: Container(
        decoration: BoxDecoration(
          color: palette.surface,
          border: Border(top: BorderSide(color: palette.border)),
        ),
        padding: const EdgeInsets.fromLTRB(
          OrbitSpacing.sm,
          OrbitSpacing.sm,
          OrbitSpacing.sm,
          OrbitSpacing.sm,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (warn)
              Padding(
                padding: const EdgeInsets.only(bottom: OrbitSpacing.xs),
                child: Text(
                  'Parece um telefone, e-mail ou documento. Compartilhe '
                  'contatos só quando forem necessários para o atendimento.',
                  style: OrbitType.caption.copyWith(color: palette.warning),
                ),
              ),
            if (firstCompanyReply)
              Padding(
                padding: const EdgeInsets.only(bottom: OrbitSpacing.xs),
                child: Text(
                  'A primeira resposta também registra ciência da '
                  'oportunidade.',
                  style: OrbitType.caption.copyWith(color: palette.inkSubtle),
                ),
              ),
            if (file != null)
              InputChip(
                avatar: const Icon(Icons.attach_file, size: 16),
                label: Text(file!.fileName, overflow: TextOverflow.ellipsis),
                onDeleted: onRemoveFile,
              ),
            if (fileError != null)
              Text(
                fileError!,
                style: OrbitType.caption.copyWith(color: palette.danger),
              ),
            Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                IconButton(
                  tooltip: 'Anexar foto ou PDF',
                  icon: const Icon(Icons.attach_file),
                  onPressed: onPick,
                ),
                Expanded(
                  child: TextField(
                    key: const Key('conversation-input'),
                    controller: controller,
                    minLines: 1,
                    maxLines: 5,
                    maxLength: maxLength,
                    textCapitalization: TextCapitalization.sentences,
                    decoration: const InputDecoration(
                      hintText: 'Mensagem',
                      counterText: '',
                    ),
                  ),
                ),
                IconButton(
                  key: const Key('conversation-send'),
                  tooltip: 'Enviar',
                  icon: const Icon(Icons.send),
                  color: palette.accent,
                  onPressed: controller.text.trim().isEmpty && file == null
                      ? null
                      : onSend,
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _ReportSheet extends StatefulWidget {
  const _ReportSheet({required this.controller});
  final ConversationController controller;

  @override
  State<_ReportSheet> createState() => _ReportSheetState();
}

class _ReportSheetState extends State<_ReportSheet> {
  String reason = 'HARASSMENT';
  String? messageId;
  final note = TextEditingController();
  final key = newMessageKey();
  bool busy = false;
  String? error;

  @override
  void dispose() {
    note.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await widget.controller.report(
        reason: reason,
        idempotencyKey: key,
        messageId: messageId,
        note: note.text,
      );
      if (mounted) Navigator.of(context).pop(true);
    } on Object catch (failure) {
      if (mounted) setState(() => error = conversationErrorText(failure));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final theirs = widget.controller.visible
        .where((m) => !m.mine && !m.isSystem)
        .toList()
        .reversed
        .take(10)
        .toList();
    return Padding(
      padding: EdgeInsets.fromLTRB(
        OrbitSpacing.md,
        0,
        OrbitSpacing.md,
        MediaQuery.viewInsetsOf(context).bottom + OrbitSpacing.md,
      ),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              'Denunciar comunicação abusiva',
              style: OrbitType.sectionTitle.copyWith(color: palette.ink),
            ),
            const SizedBox(height: OrbitSpacing.xs),
            Text(
              'A denúncia fica registrada para a equipe do Orbit. A outra '
              'parte não é avisada.',
              style: OrbitType.caption.copyWith(color: palette.inkMuted),
            ),
            const SizedBox(height: OrbitSpacing.sm),
            RadioGroup<String>(
              groupValue: reason,
              onChanged: (value) => setState(() => reason = value ?? reason),
              child: Column(
                children: [
                  for (final option in conversationReportReasons)
                    RadioListTile<String>(
                      value: option.$1,
                      title: Text(option.$2),
                      dense: true,
                    ),
                ],
              ),
            ),
            if (theirs.isNotEmpty)
              DropdownButtonFormField<String?>(
                initialValue: messageId,
                decoration: const InputDecoration(
                  labelText: 'Mensagem (opcional)',
                ),
                items: [
                  const DropdownMenuItem(
                    value: null,
                    child: Text('A conversa toda'),
                  ),
                  for (final message in theirs)
                    DropdownMenuItem(
                      value: message.id,
                      child: Text(
                        (message.body ?? 'Anexo'),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                ],
                onChanged: (value) => setState(() => messageId = value),
              ),
            TextField(
              controller: note,
              maxLength: 500,
              decoration: const InputDecoration(
                labelText: 'Observação (opcional)',
              ),
            ),
            if (error != null)
              Text(
                error!,
                style: OrbitType.caption.copyWith(color: palette.danger),
              ),
            const SizedBox(height: OrbitSpacing.sm),
            FilledButton(
              onPressed: busy ? null : _submit,
              style: FilledButton.styleFrom(backgroundColor: palette.danger),
              child: const Text('Denunciar'),
            ),
          ],
        ),
      ),
    );
  }
}

class _Failure extends StatelessWidget {
  const _Failure({required this.text, required this.onRetry});
  final String text;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(OrbitSpacing.xl),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.cloud_off_outlined, size: 40, color: palette.inkSubtle),
            const SizedBox(height: OrbitSpacing.sm),
            Text(
              text,
              textAlign: TextAlign.center,
              style: OrbitType.body.copyWith(color: palette.inkMuted),
            ),
            const SizedBox(height: OrbitSpacing.md),
            OutlinedButton(
              onPressed: onRetry,
              child: const Text('Tentar novamente'),
            ),
          ],
        ),
      ),
    );
  }
}

String _time(DateTime at) {
  String two(int value) => value.toString().padLeft(2, '0');
  return '${two(at.day)}/${two(at.month)} ${two(at.hour)}:${two(at.minute)}';
}
