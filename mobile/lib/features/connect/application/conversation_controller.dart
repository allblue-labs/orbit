/// Estado de uma conversa aberta na tela (CN-04).
///
/// - **Atualização:** polling incremental (`after=<último seq>`) no intervalo
///   que a API sugere (`pollAfterMs`). Falha de rede dobra a espera até 60 s
///   e mostra "Reconectando"; o primeiro sucesso volta ao normal. Em segundo
///   plano o polling para; ao voltar, consulta na hora. Push só sinaliza.
/// - **Envio:** cada mensagem nasce com uma chave do cliente. "Tentar de
///   novo" reenvia com a mesma chave; se a primeira tentativa tinha chegado,
///   o servidor devolve a mensagem gravada em vez de criar outra.
/// - **Leitura:** o que está na tela é marcado como lido; o ponteiro só
///   avança no servidor.
library;

import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';

import '../../../core/contracts/connect_conversation_contracts.dart';
import '../../../core/errors/orbit_exception.dart';
import '../data/connect_conversation_repository.dart';

enum PendingState { sending, failed }

class PendingMessage {
  PendingMessage({required this.key, this.body, this.file});

  final String key;
  final String? body;
  final OutgoingFile? file;
  PendingState state = PendingState.sending;
  String? error;
}

/// Chave por mensagem: nunca reaproveitada entre mensagens diferentes.
String newMessageKey() {
  final random = Random.secure();
  return 'app-${List.generate(12, (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0')).join()}';
}

/// Texto que parece telefone, e-mail ou CPF: só um lembrete, não bloqueia.
final contactHint = RegExp(
  r'(\b\d{4,5}[-\s]?\d{4}\b|@[a-z0-9-]+\.[a-z]|\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b)',
  caseSensitive: false,
);

String conversationErrorText(Object error) {
  if (error is OrbitException) {
    if (error.isOffline) return 'Sem conexão.';
    final wait = error.retryAfter;
    if (wait != null) {
      final minutes = (wait.inSeconds / 60).ceil();
      return '${error.publicMessage} Tente em cerca de $minutes min.';
    }
    return error.publicMessage;
  }
  return 'Não foi possível concluir. Tente novamente.';
}

class ConversationController extends ChangeNotifier {
  ConversationController({
    required this.repository,
    required ConversationDetail initial,
    Duration maxBackoff = const Duration(seconds: 60),
  }) : _maxBackoff = maxBackoff,
       detail = initial,
       _readSent = initial.asCompanyReadSeq(repository.asCompany);

  final ConnectConversationRepository repository;
  final Duration _maxBackoff;

  ConversationDetail detail;
  final List<ConversationMessage> messages = [];
  final List<PendingMessage> pending = [];
  bool loading = true;
  bool hasOlder = false;
  bool loadingOlder = false;
  bool offline = false;
  String? loadError;

  Timer? _timer;
  Duration _backoff = Duration.zero;
  bool _paused = false;
  bool _disposed = false;
  bool _ticking = false;
  int _latest = 0;
  int _readSent;

  String get id => detail.id;
  bool get asCompany => repository.asCompany;
  int get readByOther => detail.readByOther(asCompany: asCompany);

  /// Mensagens confirmadas que não estão mais pendentes.
  List<ConversationMessage> get visible => [
    for (final message in messages)
      if (!pending.any((p) => p.key == message.clientKey)) message,
  ];

  void start() => unawaited(_tick());

  /// Aplicativo em segundo plano: sem consultas até voltar.
  void pause() {
    _paused = true;
    _timer?.cancel();
  }

  void resume() {
    if (!_paused) return;
    _paused = false;
    _timer?.cancel();
    unawaited(_tick());
  }

  /// Aviso (push) chegou com a tela aberta: consulta na hora.
  void refreshNow() {
    _timer?.cancel();
    unawaited(_tick());
  }

  Future<void> _tick() async {
    if (_disposed || _paused || _ticking) return;
    _ticking = true;
    try {
      final page = _latest == 0
          ? await repository.messages(id)
          : await repository.messages(id, after: _latest);
      if (_disposed) return;
      if (_latest == 0) hasOlder = page.hasOlder;
      _apply(page.items);
      detail = page.conversation;
      loading = false;
      loadError = null;
      offline = false;
      _backoff = Duration.zero;
      _notify();
      unawaited(_markRead());
      _schedule(page.pollAfter);
    } on Object catch (error) {
      if (_disposed) return;
      final network = error is OrbitException && error.isOffline;
      if (loading && !network) {
        loading = false;
        loadError = conversationErrorText(error);
        _notify();
        return;
      }
      offline = true;
      _backoff = _backoff == Duration.zero
          ? const Duration(seconds: 4)
          : Duration(
              milliseconds: min(
                _backoff.inMilliseconds * 2,
                _maxBackoff.inMilliseconds,
              ),
            );
      _notify();
      _schedule(_backoff);
    } finally {
      _ticking = false;
    }
  }

  void _schedule(Duration wait) {
    _timer?.cancel();
    if (_disposed || _paused || wait == Duration.zero) return;
    _timer = Timer(wait, () => unawaited(_tick()));
  }

  void _apply(List<ConversationMessage> incoming) {
    if (incoming.isEmpty) return;
    final bySeq = {for (final m in messages) m.seq: m};
    for (final m in incoming) {
      bySeq[m.seq] = m;
    }
    messages
      ..clear()
      ..addAll(bySeq.values.toList()..sort((a, b) => a.seq.compareTo(b.seq)));
    _latest = max(_latest, messages.last.seq);
  }

  Future<void> _markRead() async {
    if (_latest <= _readSent || _paused) return;
    final target = _latest;
    _readSent = target;
    try {
      detail = await repository.markRead(id, target);
      _notify();
    } on Object {
      _readSent = 0; // tenta de novo na próxima consulta
    }
  }

  Future<void> loadOlder() async {
    if (messages.isEmpty || loadingOlder) return;
    loadingOlder = true;
    _notify();
    try {
      final page = await repository.messages(id, before: messages.first.seq);
      hasOlder = page.hasOlder;
      _apply(page.items);
    } on Object {
      // Fica o botão para tentar de novo.
    } finally {
      loadingOlder = false;
      _notify();
    }
  }

  /// Enfileira e envia. Devolve quando a tentativa termina.
  Future<void> send({String? body, OutgoingFile? file}) {
    final text = body?.trim();
    if ((text == null || text.isEmpty) && file == null) return Future.value();
    final item = PendingMessage(key: newMessageKey(), body: text, file: file);
    pending.add(item);
    _notify();
    return _deliver(item);
  }

  /// Mesma chave da primeira tentativa: nunca duplica.
  Future<void> retry(PendingMessage item) => _deliver(item);

  void discard(PendingMessage item) {
    pending.remove(item);
    _notify();
  }

  Future<void> _deliver(PendingMessage item) async {
    item
      ..state = PendingState.sending
      ..error = null;
    _notify();
    try {
      final sent = await repository.send(
        id,
        clientKey: item.key,
        body: item.body,
        file: item.file,
      );
      if (_disposed) return;
      _apply([sent.message]);
      _readSent = max(_readSent, sent.message.seq);
      pending.remove(item);
      _notify();
    } on Object catch (error) {
      if (_disposed) return;
      item
        ..state = PendingState.failed
        ..error = conversationErrorText(error);
      if (error is OrbitException &&
          error.code == 'CONNECT_CONVERSATION_READ_ONLY') {
        refreshNow();
      }
      _notify();
    }
  }

  Future<void> report({
    required String reason,
    required String idempotencyKey,
    String? messageId,
    String? note,
  }) => repository.report(
    id,
    reason: reason,
    idempotencyKey: idempotencyKey,
    messageId: messageId,
    note: note,
  );

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _timer?.cancel();
    super.dispose();
  }
}

extension on ConversationDetail {
  int asCompanyReadSeq(bool asCompany) =>
      asCompany ? companyLastReadSeq : partyLastReadSeq;
}
