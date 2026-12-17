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
        bottomNavigationBar: NavigationBar(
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
    );
  }
}
