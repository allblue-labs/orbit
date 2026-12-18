/// As folhas inferiores do app: moldura, cabeçalho e rodapé fixo.
///
/// ## Por que uma moldura só
///
/// Cada folha montava a sua: uma com a alça do sistema, outra sem; uma com o
/// título solto no topo da rolagem, outra com os botões no fim da lista, onde
/// caíam fora da tela no primeiro formulário longo. O resultado era um app que
/// mudava de cara a cada toque.
///
/// Aqui a folha tem sempre a mesma anatomia:
///
/// - **alça** e **cabeçalho fixos** — o que é e como sair;
/// - **corpo** que rola sozinho quando o conteúdo passa da altura;
/// - **rodapé fixo** com as ações, acima do teclado e da barra do sistema.
///
/// ## Altura
///
/// [showOrbitSheet] com `fullHeight` reserva a altura inteira da folha
/// (`heightFactor` da área disponível) **independentemente do conteúdo**: um
/// roteiro de etapas não pode encolher e crescer a cada passo. Sem
/// `fullHeight`, a folha acompanha o conteúdo até o mesmo teto e rola dali
/// para cima.
library;

import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme/orbit_theme.dart';

/// Raio do topo das folhas.
const orbitSheetRadius = BorderRadius.vertical(top: Radius.circular(24));

/// Abre uma folha inferior com a moldura do app.
Future<T?> showOrbitSheet<T>({
  required BuildContext context,
  required WidgetBuilder builder,
  bool fullHeight = false,
  double heightFactor = 0.94,
  bool isDismissible = true,
  bool enableDrag = true,
  Color? backgroundColor,
}) {
  return showModalBottomSheet<T>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    isDismissible: isDismissible,
    enableDrag: enableDrag,
    backgroundColor: backgroundColor ?? context.orbit.surface,
    shape: const RoundedRectangleBorder(borderRadius: orbitSheetRadius),
    clipBehavior: Clip.antiAlias,
    builder: (sheetContext) => OrbitSheetFrame(
      fullHeight: fullHeight,
      heightFactor: heightFactor,
      child: builder(sheetContext),
    ),
  );
}

/// A altura da folha e o espaço do teclado.
///
/// Com `fullHeight`, a folha ocupa `heightFactor` da área disponível e, com o
/// teclado aberto, **encolhe o corpo** em vez de subir inteira: o cabeçalho
/// continua visível e o rodapé fica logo acima do teclado.
class OrbitSheetFrame extends StatelessWidget {
  const OrbitSheetFrame({
    super.key,
    required this.child,
    this.fullHeight = false,
    this.heightFactor = 0.94,
  });

  final Widget child;
  final bool fullHeight;
  final double heightFactor;

  @override
  Widget build(BuildContext context) {
    final inset = MediaQuery.viewInsetsOf(context).bottom;
    return LayoutBuilder(
      builder: (context, constraints) {
        final available = constraints.hasBoundedHeight
            ? constraints.maxHeight
            : MediaQuery.sizeOf(context).height;
        final ceiling = math.max(0.0, available * heightFactor);
        final room = math.max(0.0, math.min(ceiling, available - inset));
        return Padding(
          padding: EdgeInsets.only(bottom: inset),
          child: fullHeight
              ? SizedBox(height: room, child: child)
              : ConstrainedBox(
                  constraints: BoxConstraints(maxHeight: room),
                  child: child,
                ),
        );
      },
    );
  }
}

/// A anatomia de uma folha: alça, cabeçalho, corpo e rodapé.
///
/// O [body] recebe a altura que sobra e deve rolar sozinho (uma `ListView`,
/// por exemplo). Para folhas que acompanham o conteúdo, use `shrinkWrap` na
/// lista: a folha encolhe até ele.
class OrbitSheetScaffold extends StatelessWidget {
  const OrbitSheetScaffold({
    super.key,
    required this.title,
    required this.body,
    this.subtitle,
    this.leading,
    this.trailing,
    this.footer,
    this.headerBottom,
    this.onClose,
    this.closeEnabled = true,
    this.expand = true,
  });

  final String title;
  final String? subtitle;

  /// Ao lado do título: um avatar, um ícone em placa.
  final Widget? leading;

  /// Entre o título e o fechar: uma ação curta do cabeçalho.
  final Widget? trailing;

  /// Abaixo do cabeçalho, fixo: abas, um resumo, uma busca.
  final Widget? headerBottom;

  final Widget body;

  /// Fixo no pé da folha, acima do teclado.
  final Widget? footer;

  /// `null` fecha a folha.
  final VoidCallback? onClose;
  final bool closeEnabled;

  /// Corpo ocupa toda a altura restante (folhas de altura fixa). Falso, o
  /// corpo encolhe até o conteúdo.
  final bool expand;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Column(
      mainAxisSize: expand ? MainAxisSize.max : MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const OrbitSheetHandle(),
        Padding(
          padding: const EdgeInsets.fromLTRB(
            OrbitSpacing.ml,
            OrbitSpacing.sm,
            OrbitSpacing.ms,
            OrbitSpacing.ms,
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              if (leading case final lead?) ...[
                lead,
                const SizedBox(width: OrbitSpacing.ms),
              ],
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      title,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: OrbitType.screenTitle.copyWith(
                        color: palette.ink,
                        fontSize: 19,
                      ),
                    ),
                    if (subtitle case final sub?) ...[
                      const SizedBox(height: 2),
                      Text(
                        sub,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: OrbitType.caption.copyWith(
                          color: palette.inkSubtle,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              if (trailing case final trail?) ...[
                const SizedBox(width: OrbitSpacing.sm),
                trail,
              ],
              const SizedBox(width: OrbitSpacing.xs),
              OrbitSheetCloseButton(
                onPressed: closeEnabled
                    ? (onClose ?? () => Navigator.of(context).maybePop())
                    : null,
              ),
            ],
          ),
        ),
        if (headerBottom case final bottom?) bottom,
        Divider(height: 1, thickness: 1, color: palette.border),
        Flexible(fit: expand ? FlexFit.tight : FlexFit.loose, child: body),
        if (footer case final foot?) OrbitSheetFooter(child: foot),
      ],
    );
  }
}

/// A alça de arrastar, no topo da folha.
class OrbitSheetHandle extends StatelessWidget {
  const OrbitSheetHandle({super.key});

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 10, bottom: 4),
    child: Center(
      child: Container(
        width: 40,
        height: 4,
        decoration: BoxDecoration(
          color: context.orbit.borderStrong,
          borderRadius: OrbitRadius.pill,
        ),
      ),
    ),
  );
}

/// Fechar, num círculo discreto.
class OrbitSheetCloseButton extends StatelessWidget {
  const OrbitSheetCloseButton({super.key, required this.onPressed});
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return IconButton(
      tooltip: 'Fechar',
      onPressed: onPressed,
      style: IconButton.styleFrom(
        backgroundColor: palette.surfaceSunken,
        foregroundColor: palette.inkMuted,
        fixedSize: const Size.square(36),
        minimumSize: const Size.square(36),
        padding: EdgeInsets.zero,
      ),
      icon: const Icon(Icons.close_rounded, size: 20),
    );
  }
}

/// O pé fixo das folhas e roteiros: superfície, filete e a área segura.
class OrbitSheetFooter extends StatelessWidget {
  const OrbitSheetFooter({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: palette.surface,
        border: Border(top: BorderSide(color: palette.border)),
      ),
      child: SafeArea(
        top: false,
        minimum: const EdgeInsets.fromLTRB(
          OrbitSpacing.md,
          OrbitSpacing.ms,
          OrbitSpacing.md,
          OrbitSpacing.ms,
        ),
        child: child,
      ),
    );
  }
}

/// Um ícone numa placa suave — o "avatar" de uma folha sem pessoa.
class OrbitIconPlate extends StatelessWidget {
  const OrbitIconPlate({
    super.key,
    required this.icon,
    this.size = 44,
    this.background,
    this.foreground,
  });

  final IconData icon;
  final double size;
  final Color? background;
  final Color? foreground;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: background ?? palette.accentSoft,
        borderRadius: BorderRadius.circular(size * 0.3),
      ),
      child: Icon(
        icon,
        size: size * 0.5,
        color: foreground ?? palette.accentStrong,
      ),
    );
  }
}
