import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../../core/errors/orbit_exception.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../../core/time/orbit_timezone.dart';
import '../../artifact/application/artifact_providers.dart';
import '../../artifact/application/document_downloader.dart';
import '../../artifact/data/document_file.dart';
import '../data/owner_repository.dart';
import 'owner_controls.dart';
import 'owner_tools.dart';

Future<void> showOwnerOperationPeriod(
  BuildContext context,
  OwnerTools tools,
  OwnerRow customer,
) => showDialog<void>(
  context: context,
  barrierDismissible: false,
  builder: (_) => _OwnerOperationPeriod(tools: tools, customer: customer),
);

class _OwnerOperationPeriod extends ConsumerStatefulWidget {
  const _OwnerOperationPeriod({required this.tools, required this.customer});

  final OwnerTools tools;
  final OwnerRow customer;

  @override
  ConsumerState<_OwnerOperationPeriod> createState() =>
      _OwnerOperationPeriodState();
}

class _OwnerOperationPeriodState extends ConsumerState<_OwnerOperationPeriod> {
  late final DateTime _today;
  late DateTimeRange _period;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final zone = OrbitTimezone.resolve([
      widget.tools.session.businessUnit?.timezone,
    ]);
    final civil = zone.at(DateTime.now());
    _today = DateTime(civil.year, civil.month, civil.day);
    _period = DateTimeRange(
      start: DateTime(civil.year, civil.month),
      end: _today,
    );
  }

  void _select(DateTimeRange value) => setState(() {
    _period = value;
    _error = null;
  });

  Future<void> _customPeriod() async {
    final period = await showDateRangePicker(
      context: context,
      firstDate: DateTime(2000),
      lastDate: _today,
      currentDate: _today,
      initialDateRange: _period,
      helpText: 'Período de conclusão',
      saveText: 'Selecionar',
    );
    if (mounted && period != null) _select(period);
  }

  bool get _tooLong {
    DateTime day(DateTime value) =>
        DateTime.utc(value.year, value.month, value.day);
    return day(_period.end).difference(day(_period.start)).inDays + 1 > 31;
  }

  Future<void> _generate() async {
    if (_busy || _tooLong) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    final files = ref.read(documentFileStoreProvider);
    final delivery = ref.read(documentDeliveryProvider);
    try {
      final format = DateFormat('yyyy-MM-dd', 'en_US');
      final pdf = await widget.tools.repo.operationPeriodPdf(
        ownerId(widget.customer),
        from: format.format(_period.start),
        to: format.format(_period.end),
      );
      if (!mounted) return;
      if (checkDocumentBytes(pdf.bytes) != null) {
        throw const OrbitException(
          kind: OrbitErrorKind.parse,
          publicMessage: 'Não foi possível abrir o PDF do relatório.',
        );
      }
      final path = await files.write(pdf.fileName, pdf.bytes);
      try {
        final result = await delivery.saveAs(
          path: path,
          fileName: pdf.fileName,
        );
        if (!mounted) return;
        if (result.phase == DownloadPhase.error) {
          setState(
            () => _error = OrbitException.publicCopyForAny(result.error),
          );
        } else if (result.phase == DownloadPhase.saved) {
          final messages = ScaffoldMessenger.maybeOf(context);
          setState(() => _busy = false);
          Navigator.of(context).pop();
          messages?.showSnackBar(
            const SnackBar(content: Text('Relatório salvo.')),
          );
        }
      } finally {
        await files.delete(path);
      }
    } on Object catch (error) {
      if (mounted) {
        setState(() => _error = OrbitException.publicCopyForAny(error));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final format = DateFormat('dd/MM/yyyy', 'pt_BR');
    final monthStart = DateTime(_today.year, _today.month);
    return PopScope(
      canPop: !_busy,
      child: AlertDialog(
        title: const Text('Relatório de atendimentos'),
        scrollable: true,
        content: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(ownerText(widget.customer), style: OrbitType.itemTitle),
            const SizedBox(height: OrbitSpacing.sm),
            const Text(
              'Um PDF com as OS concluídas no período, de até 31 dias.',
            ),
            const SizedBox(height: OrbitSpacing.sm),
            Wrap(
              spacing: OrbitSpacing.sm,
              children: [
                ActionChip(
                  label: const Text('Últimos 7 dias'),
                  onPressed: _busy
                      ? null
                      : () => _select(
                          DateTimeRange(
                            start: DateTime(
                              _today.year,
                              _today.month,
                              _today.day - 6,
                            ),
                            end: _today,
                          ),
                        ),
                ),
                ActionChip(
                  label: const Text('Este mês'),
                  onPressed: _busy
                      ? null
                      : () => _select(
                          DateTimeRange(start: monthStart, end: _today),
                        ),
                ),
                ActionChip(
                  label: const Text('Mês anterior'),
                  onPressed: _busy
                      ? null
                      : () => _select(
                          DateTimeRange(
                            start: DateTime(_today.year, _today.month - 1),
                            end: DateTime(_today.year, _today.month, 0),
                          ),
                        ),
                ),
              ],
            ),
            const SizedBox(height: OrbitSpacing.sm),
            OutlinedButton.icon(
              onPressed: _busy ? null : _customPeriod,
              icon: const Icon(Icons.date_range_outlined),
              label: Text(
                '${format.format(_period.start)} a ${format.format(_period.end)}',
              ),
            ),
            if (_tooLong || _error != null) ...[
              const SizedBox(height: OrbitSpacing.sm),
              Semantics(
                liveRegion: true,
                child: Text(
                  _error ?? 'Escolha até 31 dias, incluindo as duas datas.',
                  style: TextStyle(color: context.orbit.danger),
                ),
              ),
            ],
          ],
        ),
        actions: [
          TextButton(
            onPressed: _busy ? null : () => Navigator.of(context).pop(),
            child: const Text('Fechar'),
          ),
          FilledButton(
            onPressed: _busy || _tooLong ? null : _generate,
            child: Text(_busy ? 'Gerando PDF…' : 'Gerar e salvar PDF'),
          ),
        ],
      ),
    );
  }
}
