/// Qualidade do ar interior do PMOC, no aplicativo do proprietário.
///
/// ```text
/// GET /pmoc/plans/:planId/air-quality
/// GET /pmoc/air-quality/attachments/:id/url   (não usado aqui)
/// ```
///
/// Leitura: as coletas do plano, cada medição com o valor e a unidade do
/// laudo, o limite que o responsável técnico declarou e o resultado que o
/// servidor calculou a partir dele. O registro, os limites e as ações
/// corretivas são feitos na Web, onde o laudo é anexado.
///
/// O aplicativo não decide se um valor está bom: sem limite declarado pelo
/// RT a medição aparece como "Sem referência".
library;

import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../../core/design/orbit_primitives.dart';
import '../data/owner_repository.dart';
import 'owner_controls.dart';
import 'owner_records.dart';
import 'owner_style.dart';
import 'owner_tools.dart';

/// O que o servidor concluiu sobre uma medição.
OwnerBadgeData airQualityOutcome(Object? outcome) => switch (outcome) {
  'WITHIN' => (label: 'Dentro da referência', tone: OrbitTone.success),
  'OUTSIDE' => (label: 'Fora da referência', tone: OrbitTone.danger),
  _ => (label: 'Sem referência', tone: OrbitTone.neutral),
};

final _formato = NumberFormat('#,##0.####', 'pt_BR');

String _numero(Object? value) => value is num ? _formato.format(value) : '';

/// "1.180 ppm", "52,5 %".
String airQualityValue(Object? value, Object? unit) {
  final numero = _numero(value);
  final sufixo = unit is String && unit.isNotEmpty ? ' $unit' : '';
  return numero.isEmpty ? '' : '$numero$sufixo';
}

/// "40 – 65 %", "≤ 1.000 ppm", "≥ 10 °C"; vazio sem limite.
String airQualityLimit(OwnerRow? limit, Object? unit) {
  if (limit == null) return '';
  final sufixo = unit is String && unit.isNotEmpty ? ' $unit' : '';
  final min = limit['min'];
  final max = limit['max'];
  if (min is num && max is num) {
    return '${_numero(min)} – ${_numero(max)}$sufixo';
  }
  if (max is num) return '≤ ${_numero(max)}$sufixo';
  if (min is num) return '≥ ${_numero(min)}$sufixo';
  return '';
}

/// Uma linha por medição: ambiente, parâmetro, valor, limite e resultado.
String airQualityMeasurementLine(OwnerRow m) {
  final limite = airQualityLimit(
    m['limit'] is Map ? ownerRow(m['limit']) : null,
    m['unit'],
  );
  return [
    ownerText(m, ['environmentName']),
    ownerText(m, ['parameterLabel']),
    airQualityValue(m['value'], m['unit']),
    if (limite.isNotEmpty) 'limite $limite',
    airQualityOutcome(m['outcome']).label,
  ].where((parte) => parte.isNotEmpty).join(' · ');
}

/// As coletas do plano, da mais recente para a mais antiga.
OwnerRecords ownerPmocAirQuality(
  OwnerTools tools,
  String planId,
) => OwnerRecords(
  title: 'Qualidade do ar',
  icon: Icons.air_outlined,
  emptyMessage:
      'Nenhuma avaliação registrada. O registro e o laudo são feitos na Web.',
  load: (_, _, _) async {
    final visao = await tools.repo.read(
      '/pmoc/plans/${Uri.encodeComponent(planId)}/air-quality',
    );
    return OwnerPage(ownerRows(visao['assessments']));
  },
  caption: (row) =>
      'Coleta de ${ownerInstant(tools.zone, ownerString(row, 'collectedAt'))}',
  subtitle: (row) {
    final medicoes = ownerRows(row['measurements']);
    final fora = medicoes.where((m) => m['outcome'] == 'OUTSIDE').length;
    return [
      ownerText(ownerRow(row['collector'])),
      '${medicoes.length} ${medicoes.length == 1 ? 'medição' : 'medições'}',
      if (fora > 0) '$fora fora da referência',
    ].where((parte) => parte.isNotEmpty).join(' · ');
  },
  badge: (row) => row['status'] == 'VOIDED'
      ? (label: 'Anulada', tone: OrbitTone.neutral)
      : ownerRows(row['measurements']).any((m) => m['outcome'] == 'OUTSIDE')
      ? (label: 'Requer atenção', tone: OrbitTone.danger)
      : (label: 'Registrada', tone: OrbitTone.success),
  open: (context, row) => _detalhe(context, tools, row),
);

Future<bool> _detalhe(BuildContext context, OwnerTools tools, OwnerRow row) {
  final medicoes = ownerRows(row['measurements']);
  final acoes = medicoes
      .expand((m) => ownerRows(m['correctiveActions']))
      .toList();
  final anulada = ownerRow(row['voided']);
  final anexos = ownerRows(row['attachments']);
  return ownerActions(
    context,
    'Coleta de ${ownerInstant(tools.zone, ownerString(row, 'collectedAt'))}',
    const [],
    icon: Icons.air_outlined,
    eyebrow: 'Qualidade do ar',
    subtitle: ownerText(ownerRow(row['collector'])),
    badge: row['status'] == 'VOIDED'
        ? (label: 'Anulada', tone: OrbitTone.neutral)
        : null,
    details: [
      for (final m in medicoes) '• ${airQualityMeasurementLine(m)}',
      if (acoes.isNotEmpty) '',
      for (final a in acoes)
        '${a['status'] == 'RESOLVED'
            ? 'Ação encerrada'
            : a['overdue'] == true
            ? 'Ação vencida'
            : 'Ação aberta'}: ${ownerText(a, ['description'])}',
    ].join('\n'),
    facts: [
      if (anulada.isNotEmpty)
        ('Motivo da anulação', ownerText(anulada, ['reason'])),
      ('Laboratório', ownerString(row, 'laboratoryName')),
      ('Acreditação', ownerString(row, 'laboratoryAccreditation')),
      ('Laudo do laboratório', ownerString(row, 'reportNumber')),
      ('Referência do laudo', ownerString(row, 'referenceStandard')),
      (
        'Laudo do Orbit',
        switch (ownerString(ownerRow(row['report']), 'code')) {
          final code? => '$code (abrir na Web)',
          null => null,
        },
      ),
      ('Anexos', anexos.isEmpty ? null : '${anexos.length} (abrir na Web)'),
    ],
  );
}
