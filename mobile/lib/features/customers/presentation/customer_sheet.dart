/// O cliente, sem sair da carteira.
///
/// Mostra o que a pessoa precisa para decidir — quanto há em aberto, quando
/// foi a última visita, quando é a próxima —, os equipamentos instalados e,
/// num só lugar, o que se pode fazer com o cliente: atendimento, histórico,
/// documentos, orçamento e acesso ao app.
///
/// ## Anatomia
///
/// Folha de altura fixa, com cabeçalho (quem é) e ação principal (iniciar um
/// atendimento) sempre visíveis; o meio rola. Antes a folha abria pela
/// metade, cada função era um botão contornado solto sob um título, e a
/// ação principal disputava espaço com "Histórico".
///
/// ## Documentos por papel
///
/// Quem opera em campo vê ordem de serviço e relatório de visita técnica:
/// são os documentos do trabalho dela. Recibo e orçamento são financeiros, e
/// só aparecem para quem tem `financial.read` — a permissão é do servidor, e
/// esta tela apenas obedece. Esconder um botão não protege nada sozinho; o
/// endpoint continua sendo a autoridade.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../app/providers.dart';
import '../../../core/contracts/mobile_field_contracts.dart';
import '../../../core/design/orbit_primitives.dart';
import '../../../core/design/orbit_sheet.dart';
import '../../../core/presentation/brazilian_document.dart';
import '../../../core/presentation/orbit_format.dart';
import '../../../core/routing/orbit_router.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../field/application/field_providers.dart';
import 'customer_access_sheet.dart';
import 'customer_equipment.dart';
import 'new_quote_sheet.dart';

/// Os tipos de documento que cada papel enxerga.
///
/// Lista explícita, e não "tudo menos": um tipo novo de documento financeiro
/// apareceria para todo mundo se a regra fosse por exclusão.
const documentosDeCampo = <String>{'SERVICE_ORDER', 'RVT', 'PMOC'};
const documentosFinanceiros = <String>{'RECEIPT', 'QUOTE'};

Future<void> showCustomerSheet(
  BuildContext context,
  MobileFieldCustomerContract cliente,
) {
  return showOrbitSheet<void>(
    context: context,
    fullHeight: true,
    heightFactor: 0.92,
    backgroundColor: context.orbit.background,
    builder: (context) => _Folha(cliente: cliente),
  );
}

/// As iniciais do nome: "Clínica das Acácias" → "CA".
String customerInitials(String name) {
  final palavras = name
      .split(RegExp(r'\s+'))
      .where((p) => p.length > 2 || p == name.trim())
      .where((p) => p.isNotEmpty)
      .toList();
  if (palavras.isEmpty) return name.isEmpty ? '?' : name[0].toUpperCase();
  final primeira = palavras.first[0];
  final ultima = palavras.length > 1 ? palavras.last[0] : '';
  return (primeira + ultima).toUpperCase();
}

/// O monograma do cliente, em placa de cor da marca.
class CustomerMonogram extends StatelessWidget {
  const CustomerMonogram({super.key, required this.name, this.size = 48});
  final String name;
  final double size;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return ExcludeSemantics(
      child: Container(
        width: size,
        height: size,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(size * 0.32),
          gradient: LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: [palette.accent, palette.accentStrong],
          ),
          boxShadow: OrbitShadow.brand,
        ),
        child: Text(
          customerInitials(name),
          style: OrbitType.sectionTitle.copyWith(
            color: Colors.white,
            fontSize: size * 0.36,
            fontWeight: FontWeight.w700,
            letterSpacing: 0.5,
          ),
        ),
      ),
    );
  }
}

class _Folha extends ConsumerWidget {
  const _Folha({required this.cliente});

  final MobileFieldCustomerContract cliente;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    final veFinanceiro = session?.hasPermission('financial.read') ?? false;
    final router = GoRouter.of(context);
    final documento = formatBrazilianDocument(cliente.documentNumber);
    final razao =
        cliente.legalName.trim().isNotEmpty &&
            cliente.legalName.trim() != cliente.name.trim()
        ? cliente.legalName.trim()
        : null;
    final format = OrbitFormat.of(context);

    final acoes = <_Acao>[
      _Acao(
        icon: Icons.history_rounded,
        title: 'Histórico',
        caption: 'Atendimentos deste cliente',
        onTap: () {
          Navigator.of(context).pop();
          _abrirHistorico(router, ref);
        },
      ),
      _Acao(
        icon: Icons.folder_copy_outlined,
        title: 'Ver documentos',
        caption: veFinanceiro
            ? 'Ordens, relatórios, recibos e orçamentos'
            : 'Ordens de serviço e relatórios',
        onTap: () {
          Navigator.of(context).pop();
          context.go(OrbitRoutes.documents);
        },
      ),
      if (session?.canCreateFieldQuote ?? false)
        _Acao(
          icon: Icons.request_quote_outlined,
          title: 'Abrir orçamento',
          caption: 'Proposta com assinatura do cliente',
          tone: OrbitTone.intelligence,
          onTap: () async {
            final criado = await showNewQuoteSheet(context, cliente);
            if (criado && context.mounted) Navigator.of(context).pop();
          },
        ),

      /* O acesso do cliente ao app — só para quem pode alterar o cadastro
         do cliente, a mesma regra do servidor. */
      if (session?.hasPermission('customers.update') ?? false)
        _Acao(
          icon: Icons.key_rounded,
          title: 'Acesso do cliente',
          caption: 'Equipamentos e chamados pelo app',
          tone: OrbitTone.success,
          onTap: () => showCustomerAccessSheet(context, cliente),
        ),
    ];

    return OrbitSheetScaffold(
      leading: CustomerMonogram(name: cliente.name),
      title: cliente.name,
      subtitle: [?razao, if (documento.isNotEmpty) documento].join('\n'),
      headerBottom: Padding(
        padding: const EdgeInsets.fromLTRB(
          OrbitSpacing.gutter,
          0,
          OrbitSpacing.gutter,
          OrbitSpacing.md,
        ),
        child: Row(
          children: [
            Expanded(
              child: _Indicador(
                rotulo: 'Em aberto',
                valor: '${cliente.openCount}',
                destaque: cliente.openCount > 0,
              ),
            ),
            const SizedBox(width: OrbitSpacing.sm),
            Expanded(
              child: _Indicador(
                rotulo: 'Concluídos',
                valor: '${cliente.completedCount}',
              ),
            ),
            const SizedBox(width: OrbitSpacing.sm),
            Expanded(
              child: cliente.nextServiceAt != null
                  ? _Indicador(
                      rotulo: 'Próximo',
                      valor: format.dateHourOf(cliente.nextServiceAt),
                      compacto: true,
                    )
                  : _Indicador(
                      rotulo: 'Última visita',
                      valor: cliente.lastServiceAt == null
                          ? 'Sem visitas'
                          : format.dateHourOf(cliente.lastServiceAt),
                      compacto: true,
                    ),
            ),
          ],
        ),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(
          OrbitSpacing.gutter,
          OrbitSpacing.lg,
          OrbitSpacing.gutter,
          OrbitSpacing.xl,
        ),
        children: [
          if (cliente.nextServiceAt != null &&
              cliente.lastServiceAt != null) ...[
            _Agenda(ultima: format.dateHourOf(cliente.lastServiceAt)),
            const SizedBox(height: OrbitSpacing.lg),
          ],
          const CustomerSheetHeading(title: 'Ações'),
          const SizedBox(height: OrbitSpacing.ms),
          _GradeDeAcoes(acoes: acoes),
          const SizedBox(height: OrbitSpacing.xl),
          CustomerEquipmentSection(
            customerId: cliente.id,
            customerName: cliente.name,
          ),
        ],
      ),
      footer: _acaoPrincipal(context, ref, session?.canCreateWalkIn ?? false),
    );
  }

  Widget _acaoPrincipal(BuildContext context, WidgetRef ref, bool podeAbrir) {
    final router = GoRouter.of(context);
    const tamanho = Size.fromHeight(52);
    if (podeAbrir) {
      return FilledButton.icon(
        style: FilledButton.styleFrom(minimumSize: tamanho),
        onPressed: () {
          Navigator.of(context).pop();
          router.push(
            OrbitRoutes.walkIn(
              customerId: cliente.id,
              customerName: cliente.name,
            ),
          );
        },
        icon: const Icon(Icons.add_rounded, size: 20),
        label: const Text(
          'Iniciar um atendimento',
          textAlign: TextAlign.center,
        ),
      );
    }
    return FilledButton.icon(
      style: FilledButton.styleFrom(minimumSize: tamanho),
      onPressed: cliente.openCount == 0
          ? null
          : () {
              Navigator.of(context).pop();
              _abrirHistorico(router, ref);
            },
      icon: const Icon(Icons.play_arrow_rounded, size: 20),
      label: Text(
        cliente.openCount == 0 ? 'Nada em aberto' : 'Ir para os atendimentos',
        textAlign: TextAlign.center,
      ),
    );
  }

  /// Leva à fila **já filtrada** por este cliente.
  ///
  /// É o histórico e a lista de trabalho ao mesmo tempo: a tela de
  /// Atendimentos tem os recortes, e duplicar a lista aqui seria manter duas
  /// implementações do mesmo filtro.
  void _abrirHistorico(GoRouter router, WidgetRef ref) {
    ref.read(workQueueFilterProvider.notifier).state = WorkQueueFilter(
      customerId: cliente.id,
      customerName: cliente.name,
    );
    router.go(OrbitRoutes.workQueue);
  }
}

/// Um número do cliente, num bloco.
class _Indicador extends StatelessWidget {
  const _Indicador({
    required this.rotulo,
    required this.valor,
    this.destaque = false,
    this.compacto = false,
  });

  final String rotulo;
  final String valor;
  final bool destaque;
  final bool compacto;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Semantics(
      label: '$rotulo: $valor',
      excludeSemantics: true,
      child: Container(
        padding: const EdgeInsets.symmetric(
          horizontal: OrbitSpacing.ms,
          vertical: OrbitSpacing.sm + 2,
        ),
        decoration: BoxDecoration(
          color: destaque ? palette.accentSoft : palette.surface,
          borderRadius: OrbitRadius.card,
          border: Border.all(
            color: destaque
                ? palette.accent.withValues(alpha: 0.35)
                : palette.border,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            /* Um valor longo (data e hora) encolhe em vez de cortar. */
            SizedBox(
              height: 26,
              child: FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.centerLeft,
                child: Text(
                  valor,
                  maxLines: 1,
                  style: (compacto ? OrbitType.itemTitle : OrbitType.metric)
                      .copyWith(
                        color: destaque ? palette.accentStrong : palette.ink,
                        fontSize: compacto ? 15 : 22,
                        height: 1.1,
                      ),
                ),
              ),
            ),
            const SizedBox(height: 2),
            Text(
              rotulo,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: OrbitType.caption.copyWith(
                color: destaque ? palette.accentStrong : palette.inkSubtle,
                fontSize: 12,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// A última visita, quando o indicador mostra a próxima.
class _Agenda extends StatelessWidget {
  const _Agenda({required this.ultima});
  final String ultima;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Row(
      children: [
        Icon(Icons.event_repeat_rounded, size: 18, color: palette.inkSubtle),
        const SizedBox(width: OrbitSpacing.sm),
        Expanded(
          child: Text(
            'Última visita em $ultima',
            style: OrbitType.caption.copyWith(color: palette.inkMuted),
          ),
        ),
      ],
    );
  }
}

class _Acao {
  const _Acao({
    required this.icon,
    required this.title,
    required this.caption,
    required this.onTap,
    this.tone = OrbitTone.info,
  });
  final IconData icon;
  final String title;
  final String caption;
  final VoidCallback onTap;
  final OrbitTone tone;
}

/// As ações em cartões, duas por linha.
class _GradeDeAcoes extends StatelessWidget {
  const _GradeDeAcoes({required this.acoes});
  final List<_Acao> acoes;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final colunas =
            constraints.maxWidth < 320 ||
                MediaQuery.textScalerOf(context).scale(14) > 18
            ? 1
            : 2;
        final largura =
            (constraints.maxWidth - OrbitSpacing.sm * (colunas - 1)) / colunas;
        return Wrap(
          spacing: OrbitSpacing.sm,
          runSpacing: OrbitSpacing.sm,
          children: [
            for (final acao in acoes)
              SizedBox(
                width: largura,
                child: _CartaoDeAcao(acao: acao),
              ),
          ],
        );
      },
    );
  }
}

class _CartaoDeAcao extends StatelessWidget {
  const _CartaoDeAcao({required this.acao});
  final _Acao acao;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final (Color fundo, Color tinta) = switch (acao.tone) {
      OrbitTone.success => (palette.successSoft, palette.success),
      OrbitTone.intelligence => (
        palette.intelligenceSoft,
        palette.intelligence,
      ),
      OrbitTone.warning => (palette.warningSoft, palette.warning),
      _ => (palette.accentSoft, palette.accentStrong),
    };
    return Material(
      color: palette.surface,
      shape: RoundedRectangleBorder(
        borderRadius: OrbitRadius.card,
        side: BorderSide(color: palette.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: acao.onTap,
        child: Padding(
          padding: const EdgeInsets.all(OrbitSpacing.ms),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  OrbitIconPlate(
                    icon: acao.icon,
                    size: 36,
                    background: fundo,
                    foreground: tinta,
                  ),
                  const Spacer(),
                  Icon(
                    Icons.arrow_outward_rounded,
                    size: 16,
                    color: palette.inkDisabled,
                  ),
                ],
              ),
              const SizedBox(height: OrbitSpacing.ms),
              Text(
                acao.title,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: OrbitType.itemTitle.copyWith(color: palette.ink),
              ),
              const SizedBox(height: 2),
              Text(
                acao.caption,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: OrbitType.caption.copyWith(
                  color: palette.inkSubtle,
                  fontSize: 12,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
