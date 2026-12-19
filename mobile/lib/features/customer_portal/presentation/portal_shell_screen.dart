/// A área do cliente: três páginas e o perfil.
///
/// Nada da equipe aparece aqui — nem fila, nem agenda, nem atalhos de gestão.
/// O cliente não tem como chegar a uma rota da equipe: o roteador o mantém
/// dentro de `/cliente`, e o servidor recusa o token dele em qualquer rota
/// interna.
library;

import '../../authentication/application/biometric_login.dart';
import '../../authentication/presentation/biometric_widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/theme/orbit_theme.dart';
import '../application/portal_session.dart';
import '../application/portal_providers.dart';
import 'portal_contracts_page.dart';
import 'portal_pages.dart';
import 'portal_profile.dart';
import 'service_requests_page.dart';

class PortalShellScreen extends ConsumerStatefulWidget {
  const PortalShellScreen({super.key});

  @override
  ConsumerState<PortalShellScreen> createState() => _PortalShellScreenState();
}

class _PortalShellScreenState extends ConsumerState<PortalShellScreen>
    with WidgetsBindingObserver {
  static const _documentsTab = 4;
  int _pagina = 0;

  static const _titulos = [
    'Início',
    'Chamados',
    'Equipamentos',
    'Contratos',
    'Documentos',
  ];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      ref.invalidate(portalQuoteProposalsProvider);
    }
  }

  void _openPage(int index) {
    if (index == _documentsTab && _pagina != _documentsTab) {
      ref.invalidate(portalQuoteProposalsProvider);
    }
    setState(() => _pagina = index);
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final me = ref.watch(portalMeProvider);
    final pendentes =
        ref.watch(portalContractsProvider).valueOrNull?.pending.length ?? 0;
    final pendingQuotes =
        ref.watch(portalQuoteProposalsProvider).valueOrNull?.pending.length ??
        0;
    return BiometricOfferGate(
      audience: BiometricAudience.customer,
      settingsHint: 'Perfil → Conta',
      child: Scaffold(
        backgroundColor: palette.background,
        appBar: AppBar(
          titleSpacing: OrbitSpacing.gutter,
          title: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(_titulos[_pagina], style: OrbitType.sectionTitle),
              if (me != null)
                Text(
                  me.customerName,
                  style: OrbitType.caption.copyWith(color: palette.inkMuted),
                ),
            ],
          ),
          actions: [
            Padding(
              padding: const EdgeInsets.only(right: OrbitSpacing.sm),
              child: IconButton(
                tooltip: 'Seu perfil',
                onPressed: () => showPortalProfileSheet(context),
                icon: const PortalAvatar(),
              ),
            ),
          ],
        ),
        body: IndexedStack(
          index: _pagina,
          children: [
            PortalHomePage(onOpenTab: _openPage),
            const PortalServiceRequestsPage(),
            const PortalEquipmentPage(),
            const PortalContractsPage(),
            const PortalDocumentsPage(),
          ],
        ),
        bottomNavigationBar: PortalFittedNavigationLabels(
          labels: _rotulosNavegacao,
          child: NavigationBar(
            selectedIndex: _pagina,
            onDestinationSelected: _openPage,
            destinations: [
              const NavigationDestination(
                icon: Icon(Icons.home_outlined),
                selectedIcon: Icon(Icons.home),
                label: 'Início',
              ),
              const NavigationDestination(
                icon: Icon(Icons.support_agent_outlined),
                selectedIcon: Icon(Icons.support_agent),
                label: 'Chamados',
              ),
              const NavigationDestination(
                icon: Icon(Icons.ac_unit_outlined),
                selectedIcon: Icon(Icons.ac_unit),
                label: 'Equipamentos',
              ),
              NavigationDestination(
                icon: Badge(
                  isLabelVisible: pendentes > 0,
                  label: Text('$pendentes'),
                  child: const Icon(Icons.handshake_outlined),
                ),
                selectedIcon: Badge(
                  isLabelVisible: pendentes > 0,
                  label: Text('$pendentes'),
                  child: const Icon(Icons.handshake),
                ),
                label: 'Contratos',
              ),
              NavigationDestination(
                icon: Badge(
                  isLabelVisible: pendingQuotes > 0,
                  child: const Icon(Icons.description_outlined),
                ),
                selectedIcon: Badge(
                  isLabelVisible: pendingQuotes > 0,
                  child: const Icon(Icons.description),
                ),
                label: 'Documentos',
              ),
            ],
          ),
        ),
      ),
    );
  }
}

const _rotulosNavegacao = [
  'Início',
  'Chamados',
  'Equipamentos',
  'Contratos',
  'Documentos',
];

/// Mantém cada rótulo da barra inferior em uma linha.
///
/// O `NavigationBar` dá a cada destino a largura da tela dividida pelo número
/// de destinos e limita a escala do rótulo a 1,3×; o rótulo é um texto sem
/// limite de linhas. Em telas estreitas (320 px) ou com texto ampliado,
/// "Equipamentos" não cabe e o Flutter quebra a palavra no meio
/// ("Equipam/entos"). Aqui o rótulo mais largo é medido com o mesmo estilo e
/// a mesma escala efetiva e, só quando não cabe, o tamanho da fonte da barra
/// é reduzido o necessário. Onde cabe (390 px, 1,0×), nada muda. O nome
/// completo continua na semântica e na dica (toque longo) de cada destino.
class PortalFittedNavigationLabels extends StatelessWidget {
  const PortalFittedNavigationLabels({
    required this.labels,
    required this.child,
    super.key,
  });

  final List<String> labels;
  final Widget child;

  /// O mesmo teto de escala que o `NavigationBar` aplica ao rótulo.
  static const _maxLabelScale = 1.3;

  /// Margem, ao reduzir, contra arredondamento subpixel entre medir e
  /// desenhar.
  static const _margin = 1.0;

  @override
  Widget build(BuildContext context) {
    final theme = NavigationBarTheme.of(context);
    final resolve = theme.labelTextStyle;
    TextStyle? style(Set<WidgetState> states) => resolve?.resolve(states);
    final selected = style({WidgetState.selected});
    if (selected == null || selected.fontSize == null || labels.isEmpty) {
      return child;
    }
    final scaler = MediaQuery.textScalerOf(
      context,
    ).clamp(maxScaleFactor: _maxLabelScale);
    return LayoutBuilder(
      builder: (context, constraints) {
        final slot = constraints.maxWidth / labels.length;
        var widest = 0.0;
        for (final label in labels) {
          final painter = TextPainter(
            text: TextSpan(text: label, style: selected),
            textDirection: Directionality.of(context),
            textScaler: scaler,
            maxLines: 1,
          )..layout();
          if (painter.width > widest) widest = painter.width;
          painter.dispose();
        }
        // A medida é arredondada para cima: "Equipamentos" a 390 px e 1,0×
        // mede 77,3 px num espaço de 78 px e cabe; aí nada pode mudar.
        if (widest.ceilToDouble() <= slot) return child;
        final factor = (slot - _margin) / widest;
        return NavigationBarTheme(
          data: theme.copyWith(
            labelTextStyle: WidgetStateProperty.resolveWith((states) {
              final base = style(states) ?? selected;
              return base.copyWith(
                fontSize: (base.fontSize ?? selected.fontSize!) * factor,
              );
            }),
          ),
          child: child,
        );
      },
    );
  }
}
