/// Onde o atendimento estava quando o sistema encerrou o aplicativo.
///
/// ## Por que existe
///
/// No Android, abrir a câmera ou a galeria põe **outro** aplicativo em
/// primeiro plano. Em aparelhos com pouca memória — o caso comum em campo — o
/// sistema encerra o processo do Orbit enquanto a pessoa fotografa. Ao voltar,
/// o Flutter começa do zero: a etapa do roteiro vivia só em memória, e o
/// técnico caía de novo no início do atendimento, sem a foto que acabou de
/// tirar.
///
/// O que foi **registrado** nunca se perdeu — checklist, materiais e fotos
/// confirmadas estão no journal de comandos e na fila de mídia. Faltava lembrar
/// **onde** a pessoa estava. É só isso que este arquivo guarda.
///
/// ## Quando vale
///
/// Vale para os dois roteiros de campo — o atendimento (OS e visita técnica)
/// e o atendimento de PMOC. Cada um se identifica por uma [attendanceKey] e
/// diz por qual [AttendanceResumePoint.route] se volta a ele.
///
/// O ponto é gravado ao entrar no roteiro e a cada troca de etapa, e apagado
/// quando a pessoa sai da tela. Sair normalmente nunca deixa ponto para trás;
/// só o encerramento pelo sistema (ou o app fechado à força) deixa. Por isso a
/// presença do ponto, na abertura, quer dizer "o app morreu no meio do
/// atendimento".
library;

import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../app/providers.dart' show sharedPreferencesProvider;

/// Depois disso o ponto é velho demais para ser o mesmo atendimento em curso.
const attendanceResumeWindow = Duration(hours: 8);

/// Usuário, organização e unidade — o mesmo recorte de `fieldScopeKey`.
/// Retomar o atendimento de outra pessoa ou de outra unidade seria pior do que
/// não retomar.
String attendanceScopeKey({
  required String? userId,
  required String? organizationId,
  required String? businessUnitId,
}) => [
  userId ?? 'anon',
  organizationId ?? 'sem-org',
  businessUnitId ?? 'sem-unidade',
].join('.');

/// O atendimento de uma OS ou de uma visita técnica.
String operationAttendanceKey(String operationId, {String? rvtExecutionId}) =>
    rvtExecutionId == null
    ? 'operation:$operationId'
    : 'operation:$operationId:rvt:$rvtExecutionId';

/// O atendimento de um equipamento num ciclo de PMOC.
String pmocAttendanceKey({
  required String planId,
  required String cycleId,
  required String assetId,
}) => 'pmoc:$planId:$cycleId:$assetId';

final class AttendanceResumePoint {
  const AttendanceResumePoint({
    required this.scopeKey,
    required this.attendanceKey,
    required this.route,
    required this.step,
    required this.savedAt,
    this.draft,
  });

  final String scopeKey;

  /// Qual atendimento — ver [operationAttendanceKey] e [pmocAttendanceKey].
  final String attendanceKey;

  /// Por onde se volta a ele, como o roteador o endereça.
  final String route;

  /// A etapa em que a pessoa estava. Quem retoma limita ao que o roteiro
  /// permite: nunca além da confirmação sem o aceite.
  final int step;
  final DateTime savedAt;

  /// O que a etapa atual tinha de preenchido e ainda não foi enviado — no
  /// PMOC, as respostas do roteiro e a data de realização, que só seguem ao
  /// servidor quando a pessoa avança. Opaco aqui: cada roteiro lê o seu.
  final Map<String, Object?>? draft;

  bool isFor(String attendanceKey) => this.attendanceKey == attendanceKey;

  Map<String, Object?> toJson() => {
    'scopeKey': scopeKey,
    'attendanceKey': attendanceKey,
    'route': route,
    'step': step,
    'savedAt': savedAt.toUtc().toIso8601String(),
    if (draft != null) 'draft': draft,
  };

  static AttendanceResumePoint? tryParse(String? raw) {
    if (raw == null) return null;
    try {
      final json = jsonDecode(raw) as Map<String, Object?>;
      return AttendanceResumePoint(
        scopeKey: json['scopeKey']! as String,
        attendanceKey: json['attendanceKey']! as String,
        route: json['route']! as String,
        step: (json['step']! as num).toInt(),
        savedAt: DateTime.parse(json['savedAt']! as String),
        draft: (json['draft'] as Map?)?.cast<String, Object?>(),
      );
    } on Object {
      return null;
    }
  }
}

abstract interface class AttendanceResumeStore {
  /// O ponto ainda válido, ou `null`. Um ponto vencido ou ilegível é apagado.
  AttendanceResumePoint? read({DateTime? now});
  Future<void> save(AttendanceResumePoint point);

  /// Apaga o ponto. Com [attendanceKey], só se for desse atendimento — sair
  /// de um atendimento não pode apagar o ponto de outro que o substituiu.
  Future<void> clear({String? attendanceKey});
}

class PreferencesAttendanceResumeStore implements AttendanceResumeStore {
  PreferencesAttendanceResumeStore(this._preferences);

  static const key = 'orbit.attendance.resume.v2';
  final SharedPreferences _preferences;

  @override
  AttendanceResumePoint? read({DateTime? now}) {
    final point = AttendanceResumePoint.tryParse(_preferences.getString(key));
    if (point == null) {
      if (_preferences.containsKey(key)) _preferences.remove(key);
      return null;
    }
    final age = (now ?? DateTime.now()).difference(point.savedAt);
    if (age.isNegative || age > attendanceResumeWindow) {
      _preferences.remove(key);
      return null;
    }
    return point;
  }

  @override
  Future<void> save(AttendanceResumePoint point) =>
      _preferences.setString(key, jsonEncode(point.toJson()));

  @override
  Future<void> clear({String? attendanceKey}) async {
    if (attendanceKey != null) {
      final current = AttendanceResumePoint.tryParse(
        _preferences.getString(key),
      );
      if (current != null && !current.isFor(attendanceKey)) return;
    }
    await _preferences.remove(key);
  }
}

/// Sem preferências (testes de widget que não as montam), não há o que
/// lembrar — e o roteiro segue funcionando como antes.
class _ForgetfulAttendanceResumeStore implements AttendanceResumeStore {
  const _ForgetfulAttendanceResumeStore();

  @override
  AttendanceResumePoint? read({DateTime? now}) => null;

  @override
  Future<void> save(AttendanceResumePoint point) async {}

  @override
  Future<void> clear({String? attendanceKey}) async {}
}

final attendanceResumeStoreProvider = Provider<AttendanceResumeStore>((ref) {
  try {
    return PreferencesAttendanceResumeStore(
      ref.watch(sharedPreferencesProvider),
    );
  } on UnimplementedError {
    return const _ForgetfulAttendanceResumeStore();
  }
});
