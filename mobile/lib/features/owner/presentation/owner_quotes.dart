import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/contracts/mobile_field_contracts.dart';
import '../../../core/presentation/orbit_format.dart';
import '../../artifact/application/artifact_providers.dart';
import '../../artifact/application/document_downloader.dart';
import '../../artifact/data/document_file.dart';
import '../../customers/presentation/new_quote_sheet.dart';
import '../data/owner_repository.dart';
import 'owner_controls.dart';
import 'owner_records.dart';
import 'owner_tools.dart';

Future<bool> openOwnerQuotes(
  BuildContext context,
  OwnerTools tools, {
  OwnerRow? customer,
}) async {
  await Navigator.of(context).push<void>(
    MaterialPageRoute(
      builder: (_) => _OwnerQuotesPage(tools: tools, customer: customer),
    ),
  );
  return false;
}

class _OwnerQuotesPage extends ConsumerWidget {
  const _OwnerQuotesPage({required this.tools, this.customer});

  final OwnerTools tools;
  final OwnerRow? customer;

  @override
  Widget build(BuildContext context, WidgetRef ref) => OwnerRecords(
    title: 'Orçamentos',
    caption: (row) => ownerText(row, ['title', 'code']),
    icon: Icons.request_quote_outlined,
    search: true,
    searchLabel: 'Buscar por título ou código',
    emptyMessage: 'Nenhum orçamento encontrado.',
    createLabel: 'Novo orçamento',
    create: tools.can('quotes', 'quotes.manage') ? _create : null,
    load: (search, page, _) => tools.repo.list(
      '/quotes',
      query: {
        ...ownerPageQuery(search, page),
        if (customer != null) 'customerId': ownerId(customer!),
      },
    ),
    subtitle: (row) => [
      ownerText(row, ['code']),
      ownerString(ownerRow(row['customer']), 'displayName'),
    ].whereType<String>().where((item) => item.isNotEmpty).join(' · '),
    amount: (row) => _amount(row),
    open: (context, row) => _openQuote(context, ref, row),
  );

  Future<bool> _create(BuildContext context) async {
    final selected = customer ?? await tools.customer(context);
    if (selected == null || !context.mounted) return false;
    return showNewQuoteSheet(
      context,
      MobileFieldCustomerContract(
        id: ownerId(selected),
        name: ownerText(selected),
        legalName: ownerText(selected, ['legalName']),
        openCount: 0,
        completedCount: 0,
      ),
    );
  }

  Future<bool> _openQuote(
    BuildContext context,
    WidgetRef ref,
    OwnerRow row,
  ) async {
    final id = ownerId(row);
    final quote = await tools.repo.read('/quotes/$id');
    if (!context.mounted) return false;
    final transitions = ownerRow(quote['transitions']);
    final canRequest =
        tools.can('quotes', 'quotes.send') &&
        (transitions['canSend'] == true || transitions['canApprove'] == true);
    final signed = quote['customerAccepted'] == true;
    return ownerActions(
      context,
      ownerText(quote, ['title']),
      [
        OwnerAction(
          signed ? 'Conferir PDF assinado' : 'Conferir PDF',
          Icons.picture_as_pdf_outlined,
          () => _pdf(ref, quote, save: false),
        ),
        OwnerAction(
          'Baixar PDF',
          Icons.file_download_outlined,
          () => _pdf(ref, quote, save: true),
        ),
        if (canRequest)
          OwnerAction(
            'Solicitar assinatura no app',
            Icons.draw_outlined,
            () async {
              final result = await tools.repo.create(
                '/quotes/$id/signature-request',
                {},
              );
              if (context.mounted) {
                ScaffoldMessenger.of(context).showSnackBar(
                  SnackBar(
                    content: Text(
                      result['customerAppAccess'] == true
                          ? 'O orçamento está em Documentos no app do cliente.'
                          : 'Pedido registrado. O cliente ainda precisa de acesso ao app.',
                    ),
                  ),
                );
              }
              return true;
            },
          ),
      ],
      icon: Icons.request_quote_outlined,
      badge: ownerBadge(quote),
      facts: [
        ('Código', ownerText(quote, ['code'])),
        ('Cliente', ownerString(ownerRow(quote['customer']), 'displayName')),
        ('Total', _amount(quote)),
      ],
    );
  }

  Future<bool> _pdf(WidgetRef ref, OwnerRow quote, {required bool save}) async {
    final files = ref.read(documentFileStoreProvider);
    final delivery = ref.read(documentDeliveryProvider);
    final pdf = await tools.repo.quotePdf(ownerId(quote));
    if (checkDocumentBytes(pdf.bytes) != null) {
      throw const OwnerInputError('Não foi possível abrir o PDF do orçamento.');
    }
    final name = pdf.fileName ?? 'orcamento-${ownerText(quote, ['code'])}.pdf';
    final path = await files.write(name, pdf.bytes);
    try {
      final result = save
          ? await delivery.saveAs(path: path, fileName: name)
          : await delivery.open(path);
      if (result.phase == DownloadPhase.error) {
        throw result.error ??
            const OwnerInputError('Não foi possível obter o orçamento.');
      }
      return false;
    } finally {
      if (save) await files.delete(path);
    }
  }

  String? _amount(OwnerRow row) {
    final number = num.tryParse('${row['total']}');
    if (number == null) return null;
    return row['currency'] == 'BRL'
        ? OrbitFormat.currency(number)
        : '${row['currency']} $number';
  }
}
