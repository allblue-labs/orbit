/// O shell público do Orbit Connect: mapa em tela cheia e uma barra de
/// navegação flutuante com Explorar, Pedidos, Toolkit e Conta.
///
/// Só existe com o Connect ligado (build + servidor). Desligado, nenhuma
/// destas rotas é alcançável e o app abre no login profissional, como sempre.
library;

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/orbit_theme.dart';

abstract final class ConnectRoutes {
  static const explore = '/explorar';
  static const requests = '/pedidos';
  static const toolkit = '/toolkit';
  static const account = '/conta';

  static const all = [explore, requests, toolkit, account];
}

/// A rota pertence ao shell público? Compara segmento, não prefixo.
bool isConnectPublicPath(String location) => ConnectRoutes.all.any(
  (root) => location == root || location.startsWith('$root/'),
);

/// Claro ou escuro conforme o aparelho, só nas superfícies públicas do
/// Connect (shell, perfil, pedidos, assistente). O restante do app segue
/// no tema claro.
class ConnectThemeScope extends StatelessWidget {
  const ConnectThemeScope({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.platformBrightnessOf(context) != Brightness.dark) {
      return child;
    }
    return Theme(data: OrbitTheme.connectDark(), child: child);
  }
}

/// Altura reservada à barra flutuante (com a margem inferior).
const connectNavigationReserve = 96.0;

class ConnectShell extends StatelessWidget {
  const ConnectShell({super.key, required this.navigationShell});

  final StatefulNavigationShell navigationShell;

  static const _items = [
    (Icons.explore_outlined, Icons.explore, 'Explorar'),
    (Icons.receipt_long_outlined, Icons.receipt_long, 'Pedidos'),
    (Icons.handyman_outlined, Icons.handyman, 'Toolkit'),
    (Icons.person_outline, Icons.person, 'Conta'),
  ];

  @override
  Widget build(BuildContext context) =>
      ConnectThemeScope(child: Builder(builder: _build));

  Widget _build(BuildContext context) {
    return Scaffold(
      extendBody: true,
      body: Stack(
        children: [
          Positioned.fill(child: navigationShell),
          Positioned(
            left: OrbitSpacing.md,
            right: OrbitSpacing.md,
            bottom: MediaQuery.paddingOf(context).bottom + OrbitSpacing.ms,
            child: _FloatingNavigation(
              currentIndex: navigationShell.currentIndex,
              onSelected: (index) => navigationShell.goBranch(
                index,
                initialLocation: index == navigationShell.currentIndex,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _FloatingNavigation extends StatelessWidget {
  const _FloatingNavigation({
    required this.currentIndex,
    required this.onSelected,
  });

  final int currentIndex;
  final ValueChanged<int> onSelected;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Semantics(
      container: true,
      label: 'Navegação do Orbit Connect',
      child: Container(
        height: 68,
        padding: const EdgeInsets.symmetric(horizontal: OrbitSpacing.xs),
        decoration: BoxDecoration(
          color: palette.surface,
          borderRadius: const BorderRadius.all(Radius.circular(24)),
          border: Border.all(color: palette.border),
          boxShadow: const [
            BoxShadow(
              color: Color(0x24171F30),
              blurRadius: 24,
              offset: Offset(0, 8),
            ),
          ],
        ),
        child: Row(
          children: [
            for (var index = 0; index < ConnectShell._items.length; index++)
              Expanded(
                child: _NavigationItem(
                  icon: ConnectShell._items[index].$1,
                  selectedIcon: ConnectShell._items[index].$2,
                  label: ConnectShell._items[index].$3,
                  selected: index == currentIndex,
                  onTap: () => onSelected(index),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _NavigationItem extends StatelessWidget {
  const _NavigationItem({
    required this.icon,
    required this.selectedIcon,
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final IconData icon;
  final IconData selectedIcon;
  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final color = selected ? palette.accent : palette.inkSubtle;
    return Semantics(
      button: true,
      selected: selected,
      label: label,
      excludeSemantics: true,
      child: InkWell(
        borderRadius: const BorderRadius.all(Radius.circular(18)),
        onTap: onTap,
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            AnimatedContainer(
              duration: const Duration(milliseconds: 180),
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
              decoration: BoxDecoration(
                color: selected ? palette.accentSoft : Colors.transparent,
                borderRadius: OrbitRadius.pill,
              ),
              child: Icon(
                selected ? selectedIcon : icon,
                color: color,
                size: 22,
              ),
            ),
            const SizedBox(height: 2),
            Text(
              label,
              maxLines: 1,
              style: OrbitType.caption.copyWith(
                color: color,
                fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
