/// Qualidade do ar interior do PMOC, no aplicativo do proprietário.
///
/// ```text
/// GET  /pmoc/plans/:planId/air-quality
/// POST /pmoc/plans/:planId/air-quality/assessments        registrar coleta
/// GET  /pmoc/air-quality/assessments/:id/report           estado do laudo
/// POST /pmoc/air-quality/assessments/:id/report           preparar
/// PUT  /pmoc/air-quality/assessments/:id/report/opinion   parecer
/// POST /pmoc/air-quality/assessments/:id/report/approve   aprovar e assinar
/// POST /pmoc/air-quality/assessments/:id/report/render    emitir o PDF
/// GET  /pmoc/report-documents/manifests/:id/download      baixar
/// ```
///
/// As coletas do plano, cada medição com o valor e a unidade do laudo, o
/// limite que o responsável técnico declarou e o resultado que o servidor
/// calculou a partir dele. Pelo app: registrar a coleta e levar o laudo do
/// parecer ao PDF. Limites, ações corretivas e anexos continuam na Web.
///
/// O laudo é aprovado pelo RT do plano, ou pelo proprietário com a
/// responsabilidade técnica ligada; baixar e compartilhar o laudo emitido é
/// do proprietário e do RT do plano — o servidor decide os dois.
///
/// O aplicativo não decide se um valor está bom: sem limite declarado pelo
/// RT a medição aparece como "Sem referência".
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../../core/design/orbit_primitives.dart';
import '../../documents/application/document_sharing.dart';
import '../../documents/application/documents_providers.dart';
import '../../pmoc/application/pmoc_providers.dart';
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

/// Os parâmetros que o servidor aceita, com a unidade do laudo.
const airQualityParameters = <String, ({String label, String unit})>{
  'CO2': (label: 'Dióxido de carbono (CO₂)', unit: 'ppm'),
  'TEMPERATURE': (label: 'Temperatura de bulbo seco', unit: '°C'),
  'RELATIVE_HUMIDITY': (label: 'Umidade relativa', unit: '%'),
  'AIR_VELOCITY': (label: 'Velocidade do ar', unit: 'm/s'),
  'FUNGI': (label: 'Fungos', unit: 'UFC/m³'),
  'FUNGI_INDOOR_OUTDOOR_RATIO': (
    label: 'Relação interior/exterior de fungos',
    unit: 'I/E',
  ),
  'TOTAL_PARTICULATE': (label: 'Aerodispersoides totais', unit: 'µg/m³'),
  'PM10': (label: 'Material particulado MP10', unit: 'µg/m³'),
  'PM2_5': (label: 'Material particulado MP2,5', unit: 'µg/m³'),
  'OTHER': (label: 'Outro parâmetro', unit: ''),
};

/// As coletas do plano, da mais recente para a mais antiga.
OwnerRecords ownerPmocAirQuality(
  OwnerTools tools,
  String planId,
) => OwnerRecords(
  title: 'Qualidade do ar',
  icon: Icons.air_outlined,
  emptyMessage: tools.can('pmoc', 'pmoc.manage')
      ? 'Nenhuma avaliação registrada. Toque em "Registrar coleta" para começar.'
      : 'Nenhuma avaliação registrada.',
  createLabel: 'Registrar coleta',
  create: tools.can('pmoc', 'pmoc.manage')
      ? (context) => _registrar(context, tools, planId)
      : null,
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
    final laudo = ownerRow(row['report']);
    return [
      ownerText(ownerRow(row['collector'])),
      '${medicoes.length} ${medicoes.length == 1 ? 'medição' : 'medições'}',
      if (fora > 0) '$fora fora da referência',
      if (laudo.isNotEmpty) airQualityReportStage(laudo).label,
    ].where((parte) => parte.isNotEmpty).join(' · ');
  },
  badge: (row) => row['status'] == 'VOIDED'
      ? (label: 'Anulada', tone: OrbitTone.neutral)
      : ownerRows(row['measurements']).any((m) => m['outcome'] == 'OUTSIDE')
      ? (label: 'Requer atenção', tone: OrbitTone.danger)
      : (label: 'Registrada', tone: OrbitTone.success),
  open: (context, row) => _detalhe(context, tools, row),
);

/// Em que pé está o laudo: rascunho, aprovado, gerando, emitido.
OwnerBadgeData airQualityReportStage(OwnerRow laudo) {
  final status = laudo['status'];
  final render = laudo['renderStatus'];
  if (laudo['outdated'] == true) {
    return (label: 'Laudo desatualizado', tone: OrbitTone.warning);
  }
  if (status == 'APPROVED' || status == 'COMPLETED') {
    return switch (render) {
      'READY' => (label: 'Laudo emitido', tone: OrbitTone.success),
      'PENDING' ||
      'RENDERING' => (label: 'Gerando o PDF', tone: OrbitTone.warning),
      'FAILED' => (label: 'Falha ao gerar o PDF', tone: OrbitTone.danger),
      _ => (label: 'Laudo aprovado', tone: OrbitTone.info),
    };
  }
  return (label: 'Laudo em rascunho', tone: OrbitTone.neutral);
}

/// Registrar a coleta pelo app: os dados da coleta e, uma a uma, as
/// medições. Limites e ações corretivas continuam com o RT, na Web.
Future<bool> _registrar(
  BuildContext context,
  OwnerTools tools,
  String planId,
) async {
  final plano = '/pmoc/plans/${Uri.encodeComponent(planId)}';
  final visao = await tools.repo.read('$plano/air-quality');
  final ambientes = {
    for (final e in ownerRows(visao['environments']))
      ownerId(e): ownerText(e, ['name']),
  };
  if (ambientes.isEmpty) {
    throw const OwnerInputError(
      'Cadastre os ambientes do plano antes de registrar a coleta.',
    );
  }
  if (!context.mounted) return false;
  OwnerRow? coleta;
  final continuar = await ownerForm(
    context,
    title: 'Registrar coleta',
    action: 'Continuar para as medições',
    zone: tools.zone,
    fields: [
      OwnerFormField(
        'collectedAt',
        'Data e hora da coleta',
        time: true,
        required: true,
        initial: tools.now,
      ),
      OwnerFormField(
        'collectorName',
        'Quem coletou',
        required: true,
        maxLength: 160,
        initial: tools.session.user.displayName,
      ),
      const OwnerFormField('laboratoryName', 'Laboratório', maxLength: 220),
      const OwnerFormField(
        'reportNumber',
        'Nº do laudo do laboratório',
        maxLength: 120,
      ),
    ],
    save: (values, _) async => coleta = values,
  );
  if (!continuar || coleta == null || !context.mounted) return false;

  final medicoes = <OwnerRow>[];
  while (true) {
    if (!context.mounted) return false;
    OwnerRow? medicao;
    final adicionou = await ownerForm(
      context,
      title: 'Medição ${medicoes.length + 1}',
      action: 'Adicionar medição',
      fields: [
        OwnerFormField(
          'environmentId',
          'Ambiente',
          required: true,
          choices: ambientes,
        ),
        const OwnerFormField(
          'samplingPoint',
          'Ponto de coleta',
          maxLength: 160,
          help: 'Ex.: "Centro da sala". "Ar externo" é a amostra de fora.',
        ),
        OwnerFormField(
          'parameter',
          'Parâmetro',
          required: true,
          choices: {
            for (final p in airQualityParameters.entries) p.key: p.value.label,
          },
          fills: (value) => {'unit': airQualityParameters[value]?.unit ?? ''},
        ),
        const OwnerFormField(
          'value',
          'Valor medido',
          required: true,
          numeric: true,
        ),
        const OwnerFormField(
          'unit',
          'Unidade',
          required: true,
          maxLength: 30,
          fillable: true,
        ),
        const OwnerFormField(
          'method',
          'Método ou instrumento',
          required: true,
          maxLength: 300,
        ),
      ],
      save: (values, _) async => medicao = values,
    );
    if (!adicionou || medicao == null) break;
    medicoes.add(medicao!);
    if (!context.mounted) return false;
    final mais = await ownerConfirm(
      context,
      'Adicionar outra medição?',
      '${medicoes.length} ${medicoes.length == 1 ? 'medição pronta' : 'medições prontas'}. '
          'Adicione outra ou registre a coleta agora.',
      label: 'Adicionar outra',
    );
    if (!mais) break;
  }
  if (medicoes.isEmpty || !context.mounted) return false;
  if (!await ownerConfirm(
    context,
    'Registrar a coleta?',
    '${medicoes.length} ${medicoes.length == 1 ? 'medição' : 'medições'} em '
        '${ownerInstant(tools.zone, isoInstant(coleta!, 'collectedAt'))}.',
    label: 'Registrar',
  )) {
    return false;
  }
  await tools.repo.post('$plano/air-quality/assessments', {
    'collectedAt': isoInstant(coleta!, 'collectedAt'),
    'collectorName': coleta!['collectorName'],
    if (coleta!['laboratoryName'] case final String nome
        when nome.trim().isNotEmpty)
      'laboratoryName': nome,
    if (coleta!['reportNumber'] case final String numero
        when numero.trim().isNotEmpty)
      'reportNumber': numero,
    'measurements': [
      for (final m in medicoes)
        {
          'environmentId': m['environmentId'],
          if (m['samplingPoint'] case final String ponto
              when ponto.trim().isNotEmpty)
            'samplingPoint': ponto,
          'parameter': m['parameter'],
          'value': double.parse(decimalText(m, 'value')!),
          'unit': m['unit'],
          'method': m['method'],
        },
    ],
  });
  return true;
}

Future<bool> _detalhe(
  BuildContext context,
  OwnerTools tools,
  OwnerRow row,
) async {
  final medicoes = ownerRows(row['measurements']);
  final acoes = medicoes
      .expand((m) => ownerRows(m['correctiveActions']))
      .toList();
  final anulada = ownerRow(row['voided']);
  final anexos = ownerRows(row['attachments']);
  final rota =
      '/pmoc/air-quality/assessments/${Uri.encodeComponent(ownerId(row))}/report';
  final registrada = row['status'] != 'VOIDED';

  /* O laudo pelo servidor: etapa, parecer, quem aprova e o PDF emitido. */
  final estado = registrada
      ? await tools.repo.read(rota)
      : const <String, Object?>{};
  if (!context.mounted) return false;
  final laudo = ownerRow(estado['report']);
  final aprova = estado['canApprove'] == true;
  final status = laudo['status'];
  final aprovado = status == 'APPROVED' || status == 'COMPLETED';
  final emitido = laudo['renderStatus'] == 'READY';
  final gerando = const [
    'PENDING',
    'RENDERING',
  ].contains(laudo['renderStatus']);
  final manifestId = ownerString(laudo, 'manifestId');
  final gere = tools.can('pmoc', 'pmoc.manage');

  return ownerActions(
    context,
    'Coleta de ${ownerInstant(tools.zone, ownerString(row, 'collectedAt'))}',
    [
      if (registrada && laudo.isEmpty && gere)
        OwnerAction('Preparar laudo', Icons.description_outlined, () async {
          await tools.repo.post(rota);
          return true;
        }),
      if (laudo.isNotEmpty && laudo['outdated'] == true && !aprovado && gere)
        OwnerAction(
          'Atualizar o laudo com a avaliação',
          Icons.refresh,
          () async {
            await tools.repo.post('$rota?refresh=true');
            return true;
          },
        ),
      if (laudo.isNotEmpty && !aprovado && laudo['outdated'] != true && gere)
        OwnerAction(
          ownerString(laudo, 'opinion') == null
              ? 'Escrever o parecer'
              : 'Editar o parecer',
          Icons.edit_note_outlined,
          () => ownerForm(
            context,
            title: 'Parecer técnico',
            fields: [
              OwnerFormField(
                'opinion',
                'Parecer',
                required: true,
                lines: 6,
                maxLength: 8000,
                initial: ownerString(laudo, 'opinion'),
              ),
              OwnerFormField(
                'recommendations',
                'Recomendações',
                lines: 3,
                maxLength: 8000,
                initial: ownerString(laudo, 'recommendations'),
              ),
            ],
            save: (values, _) => tools.repo.put('$rota/opinion', {
              'opinion': values['opinion'],
              'recommendations': values['recommendations'] ?? '',
            }),
          ),
        ),
      if (laudo.isNotEmpty &&
          !aprovado &&
          laudo['outdated'] != true &&
          aprova &&
          ownerString(laudo, 'opinion') != null)
        OwnerAction(
          'Aprovar, assinar e emitir PDF',
          Icons.verified_outlined,
          () async {
            if (!await ownerConfirm(
              context,
              'Aprovar o laudo?',
              'Sua assinatura salva e seu registro profissional entram no '
                  'laudo, e o PDF é gerado. Depois disso o laudo não muda.',
              label: 'Aprovar e assinar',
            )) {
              return false;
            }
            await tools.repo.post('$rota/approve');
            await tools.repo.post('$rota/render');
            return true;
          },
        ),
      if (aprovado && !emitido && !gerando)
        OwnerAction(
          laudo['renderStatus'] == 'FAILED'
              ? 'Gerar o PDF novamente'
              : 'Emitir PDF',
          Icons.picture_as_pdf_outlined,
          () async {
            await tools.repo.post('$rota/render');
            return true;
          },
        ),
      if (gerando)
        OwnerAction('Consultar o PDF', Icons.refresh, () async => true),
      if (emitido && manifestId != null)
        OwnerAction('Baixar ou compartilhar o laudo', Icons.ios_share, () async {
          final container = ProviderScope.containerOf(context);
          final sharing = container.read(documentSharingProvider);
          final pmoc = container.read(pmocRepositoryProvider);
          final box = context.findRenderObject();
          final origin = box is RenderBox && box.hasSize
              ? box.localToGlobal(Offset.zero) & box.size
              : null;
          await for (final state in sharing.shareWith(
            access: () => pmoc.documentAccess(manifestId),
            fileName:
                '${ownerString(laudo, 'code') ?? 'laudo-qualidade-do-ar'}.pdf',
            subject: ownerString(laudo, 'title'),
            origin: origin,
          )) {
            if (state.phase == SharePhase.error) {
              throw state.error ??
                  const OwnerInputError(
                    'Não foi possível compartilhar o laudo.',
                  );
            }
          }
          return false;
        }),
    ],
    icon: Icons.air_outlined,
    eyebrow: 'Qualidade do ar',
    subtitle: ownerText(ownerRow(row['collector'])),
    badge: row['status'] == 'VOIDED'
        ? (label: 'Anulada', tone: OrbitTone.neutral)
        : laudo.isEmpty
        ? null
        : airQualityReportStage(laudo),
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
      ('Laudo do Orbit', ownerString(laudo, 'code')),
      if (laudo.isNotEmpty && !aprovado && !aprova)
        (
          'Aprovação',
          'Aguardando o responsável técnico do plano aprovar e assinar.',
        ),
      if (laudo['renderStatus'] == 'FAILED')
        ('Falha do PDF', ownerString(laudo, 'renderError')),
      ('Anexos', anexos.isEmpty ? null : '${anexos.length} (abrir na Web)'),
    ],
  );
}
