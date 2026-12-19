/// O assistente de primeiros passos — tela inteira, tudo opcional.
///
/// Boas-vindas, assinatura, foto e biometria, nessa ordem. Cada etapa se pula
/// e o assistente inteiro se fecha por "Configurar depois": nada aqui é
/// condição para trabalhar. O que for configurado vale na hora, e o que ficar
/// para depois continua no perfil, no mesmo lugar de sempre.
library;

import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../../../app/providers.dart';
import '../../../core/design/orbit_signature_pad.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../../core/widgets/orbit_brand.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../authentication/application/biometric_login.dart';
import '../../authentication/domain/session.dart';
import '../../authentication/presentation/biometric_widgets.dart';
import '../../customer_portal/application/portal_providers.dart';
import '../../customer_portal/application/portal_session.dart';
import '../../customer_portal/presentation/portal_profile.dart';
import '../../profile/application/profile_providers.dart';
import '../../profile/presentation/avatar_change.dart';
import '../../profile/presentation/my_avatar.dart';
import '../../signature/application/signature_providers.dart';
import '../../signature/presentation/my_signature_screen.dart';
import '../../signature/presentation/widgets/professional_signature_preview.dart';
import '../application/first_steps.dart';

/// Abre o assistente por cima de tudo.
///
/// [onlyPending]: a abertura automática pula o que já está configurado; pelo
/// perfil, mostra todas as etapas.
Future<void> showFirstSteps(
  BuildContext context, {
  required FirstStepsStatus status,
  required bool onlyPending,
  BiometricAudience audience = BiometricAudience.team,
}) => Navigator.of(context, rootNavigator: true).push(
  MaterialPageRoute<void>(
    fullscreenDialog: true,
    builder: (_) => FirstStepsScreen(
      steps: firstStepsFor(status, onlyPending: onlyPending),
      initial: status,
      audience: audience,
    ),
  ),
);

class FirstStepsScreen extends ConsumerStatefulWidget {
  const FirstStepsScreen({
    super.key,
    required this.steps,
    required this.initial,
    this.audience = BiometricAudience.team,
  });

  final List<FirstStep> steps;

  /// O que estava configurado na abertura. Cada etapa passa a acompanhar o
  /// valor ao vivo assim que ele chega.
  final FirstStepsStatus initial;
  final BiometricAudience audience;

  @override
  ConsumerState<FirstStepsScreen> createState() => _FirstStepsScreenState();
}

class _FirstStepsScreenState extends ConsumerState<FirstStepsScreen> {
  int _index = 0;

  FirstStep get _step => widget.steps[_index];

  void _next() {
    if (_index < widget.steps.length - 1) {
      setState(() => _index += 1);
    } else {
      _close();
    }
  }

  void _back() {
    if (_index > 0) setState(() => _index -= 1);
  }

  void _close() => Navigator.of(context).pop();

  /// O que está configurado agora — ao vivo, com a abertura como reserva.
  FirstStepsStatus _live() {
    if (widget.audience == BiometricAudience.customer) {
      final profile = ref.watch(portalProfileProvider).valueOrNull;
      final biometric = ref
          .watch(customerFirstStepsBiometricProvider)
          .valueOrNull;
      return FirstStepsStatus(
        hasSignature:
            profile?.signature.available ?? widget.initial.hasSignature,
        hasPhoto: profile?.avatar.available ?? widget.initial.hasPhoto,
        biometricAvailable: widget.initial.biometricAvailable,
        biometricEnabled: biometric ?? widget.initial.biometricEnabled,
      );
    }
    final signature = ref.watch(signatureStatusProvider).valueOrNull;
    final photo = ref.watch(avatarBytesProvider);
    final biometric = ref.watch(biometricEnabledForMeProvider).valueOrNull;
    return FirstStepsStatus(
      hasSignature:
          signature?.signatureAvailable ?? widget.initial.hasSignature,
      hasPhoto: photo.hasValue ? photo.value != null : widget.initial.hasPhoto,
      biometricAvailable: widget.initial.biometricAvailable,
      biometricEnabled: biometric ?? widget.initial.biometricEnabled,
    );
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final status = _live();
    final step = _step;
    final last = step == FirstStep.done;
    final configurable = !last && step != FirstStep.welcome;
    final reduceMotion = MediaQuery.of(context).disableAnimations;

    return PopScope(
      canPop: _index == 0 || last,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _back();
      },
      child: Scaffold(
        backgroundColor: palette.background,
        body: SafeArea(
          child: Column(
            children: [
              _TopBar(
                total: widget.steps.length,
                index: _index,
                onBack: _index > 0 && !last ? _back : null,
                onLater: last ? null : _close,
              ),
              Expanded(
                child: AnimatedSwitcher(
                  duration: reduceMotion
                      ? Duration.zero
                      : const Duration(milliseconds: 260),
                  switchInCurve: Curves.easeOutCubic,
                  transitionBuilder: (child, animation) => FadeTransition(
                    opacity: animation,
                    child: SlideTransition(
                      position: Tween(
                        begin: const Offset(0.06, 0),
                        end: Offset.zero,
                      ).animate(animation),
                      child: child,
                    ),
                  ),
                  child: KeyedSubtree(
                    key: ValueKey(step),
                    child: switch (step) {
                      FirstStep.welcome => _WelcomeStep(
                        audience: widget.audience,
                      ),
                      FirstStep.signature
                          when widget.audience == BiometricAudience.customer =>
                        _PortalSignatureStep(
                          configured: status.hasSignature,
                          onSaved: _next,
                        ),
                      FirstStep.signature => _SignatureStep(
                        configured: status.hasSignature,
                        onSaved: _next,
                      ),
                      FirstStep.photo => _PhotoStep(
                        configured: status.hasPhoto,
                        audience: widget.audience,
                      ),
                      FirstStep.biometric => _BiometricStep(
                        configured: status.biometricEnabled,
                        audience: widget.audience,
                      ),
                      FirstStep.done => _DoneStep(
                        status: status,
                        audience: widget.audience,
                      ),
                    },
                  ),
                ),
              ),
              _BottomBar(
                primaryLabel: switch (step) {
                  FirstStep.welcome => 'Começar',
                  FirstStep.done => 'Começar a usar o Orbit',
                  _ when status.isConfigured(step) => 'Continuar',
                  _ => null,
                },
                onPrimary: _next,
                skipLabel: configurable && !status.isConfigured(step)
                    ? 'Pular esta etapa'
                    : null,
                onSkip: _next,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/* ------------------------------------------------------------------ */
/* Moldura                                                             */
/* ------------------------------------------------------------------ */

class _TopBar extends StatelessWidget {
  const _TopBar({
    required this.total,
    required this.index,
    required this.onBack,
    required this.onLater,
  });

  final int total;
  final int index;
  final VoidCallback? onBack;
  final VoidCallback? onLater;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Padding(
      padding: const EdgeInsets.fromLTRB(
        OrbitSpacing.xs,
        OrbitSpacing.xs,
        OrbitSpacing.sm,
        0,
      ),
      child: Row(
        children: [
          SizedBox(
            width: 48,
            child: onBack == null
                ? null
                : IconButton(
                    key: const Key('first_steps.back'),
                    tooltip: 'Voltar',
                    onPressed: onBack,
                    icon: const Icon(Icons.arrow_back_rounded),
                  ),
          ),
          Expanded(
            child: Semantics(
              label: 'Etapa ${index + 1} de $total',
              excludeSemantics: true,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  for (var i = 0; i < total; i += 1)
                    AnimatedContainer(
                      duration: const Duration(milliseconds: 200),
                      margin: const EdgeInsets.symmetric(horizontal: 3),
                      width: i == index ? 22 : 7,
                      height: 7,
                      decoration: BoxDecoration(
                        color: i <= index ? palette.accent : palette.border,
                        borderRadius: OrbitRadius.pill,
                      ),
                    ),
                ],
              ),
            ),
          ),
          SizedBox(
            width: 132,
            child: Align(
              alignment: Alignment.centerRight,
              child: onLater == null
                  ? null
                  : TextButton(
                      key: const Key('first_steps.later'),
                      onPressed: onLater,
                      child: const Text('Configurar depois'),
                    ),
            ),
          ),
        ],
      ),
    );
  }
}

class _BottomBar extends StatelessWidget {
  const _BottomBar({
    required this.primaryLabel,
    required this.onPrimary,
    required this.skipLabel,
    required this.onSkip,
  });

  final String? primaryLabel;
  final VoidCallback onPrimary;
  final String? skipLabel;
  final VoidCallback onSkip;

  @override
  Widget build(BuildContext context) {
    if (primaryLabel == null && skipLabel == null) {
      return const SizedBox(height: OrbitSpacing.md);
    }
    return Padding(
      padding: const EdgeInsets.fromLTRB(
        OrbitSpacing.gutter,
        OrbitSpacing.sm,
        OrbitSpacing.gutter,
        OrbitSpacing.md,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (primaryLabel case final label?)
            FilledButton(
              key: const Key('first_steps.next'),
              onPressed: onPrimary,
              style: FilledButton.styleFrom(minimumSize: const Size(0, 52)),
              child: Text(label),
            ),
          if (skipLabel case final label?)
            TextButton(
              key: const Key('first_steps.skip'),
              onPressed: onSkip,
              style: TextButton.styleFrom(minimumSize: const Size(0, 48)),
              child: Text(label),
            ),
        ],
      ),
    );
  }
}

/// O cabeçalho comum das etapas: ícone, título e a explicação.
class _StepScaffold extends StatelessWidget {
  const _StepScaffold({
    required this.icon,
    required this.title,
    required this.description,
    required this.children,
    this.configured = false,
    this.configuredLabel,
  });

  final IconData icon;
  final String title;
  final String description;
  final List<Widget> children;
  final bool configured;
  final String? configuredLabel;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return ListView(
      padding: const EdgeInsets.fromLTRB(
        OrbitSpacing.gutter,
        OrbitSpacing.lg,
        OrbitSpacing.gutter,
        OrbitSpacing.lg,
      ),
      children: [
        Container(
          width: 56,
          height: 56,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: palette.accentSoft,
            borderRadius: BorderRadius.circular(16),
          ),
          child: Icon(icon, size: 28, color: palette.accentStrong),
        ),
        const SizedBox(height: OrbitSpacing.md),
        Text(title, style: OrbitType.screenTitle.copyWith(color: palette.ink)),
        const SizedBox(height: OrbitSpacing.sm),
        Text(
          description,
          style: OrbitType.body.copyWith(color: palette.inkMuted),
        ),
        if (configured) ...[
          const SizedBox(height: OrbitSpacing.md),
          _ConfiguredChip(label: configuredLabel ?? 'Já configurado'),
        ],
        const SizedBox(height: OrbitSpacing.lg),
        ...children,
      ],
    );
  }
}

class _ConfiguredChip extends StatelessWidget {
  const _ConfiguredChip({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Align(
      alignment: Alignment.centerLeft,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
          color: palette.successSoft,
          borderRadius: OrbitRadius.pill,
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.check_circle_rounded, size: 16, color: palette.success),
            const SizedBox(width: 6),
            Text(
              label,
              style: OrbitType.caption.copyWith(
                color: palette.success,
                fontWeight: FontWeight.w600,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/* ------------------------------------------------------------------ */
/* Boas-vindas                                                         */
/* ------------------------------------------------------------------ */

class _WelcomeStep extends ConsumerWidget {
  const _WelcomeStep({required this.audience});
  final BiometricAudience audience;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final palette = context.orbit;
    final customer = audience == BiometricAudience.customer;
    final session = customer ? null : ref.watch(sessionProvider);
    final firstName = customer
        ? ref
              .watch(portalMeProvider)
              ?.displayName
              .trim()
              .split(RegExp(r'\s+'))
              .first
        : session?.user.firstName?.trim();
    final owner = session?.profile == OrbitProfile.owner;

    final features = customer
        ? const <(IconData, String, String)>[
            (
              Icons.support_agent_outlined,
              'Chamados',
              'Solicite um atendimento e acompanhe a resposta.',
            ),
            (
              Icons.ac_unit_outlined,
              'Equipamentos',
              'Consulte seus equipamentos e o histórico de atendimento.',
            ),
            (
              Icons.description_outlined,
              'Contratos e documentos',
              'Leia e assine contratos e acesse os documentos liberados pela empresa.',
            ),
          ]
        : <(IconData, String, String)>[
            (
              Icons.today_outlined,
              'Seu dia na tela inicial',
              'Atendimentos de hoje, atrasados, em andamento e os próximos, num só lugar.',
            ),
            (
              Icons.fact_check_outlined,
              'Atendimento guiado',
              'Checklist, fotos e a assinatura do cliente em etapas, do início à conclusão.',
            ),
            (
              Icons.cloud_off_outlined,
              'Funciona sem internet',
              'O que você registra fica no aparelho e sincroniza sozinho quando a conexão volta.',
            ),
            (
              Icons.qr_code_scanner_rounded,
              'Etiqueta do equipamento',
              'Leia o QR Code do equipamento e veja os dados e o histórico dele.',
            ),
            if (owner)
              (
                Icons.business_center_outlined,
                'Área do proprietário',
                'Crie e acompanhe ordens de serviço, clientes, PMOC e o financeiro de onde estiver.',
              ),
          ];

    return ListView(
      padding: const EdgeInsets.fromLTRB(
        OrbitSpacing.gutter,
        OrbitSpacing.lg,
        OrbitSpacing.gutter,
        OrbitSpacing.lg,
      ),
      children: [
        const Align(
          alignment: Alignment.centerLeft,
          child: OrbitSymbol(size: 56),
        ),
        const SizedBox(height: OrbitSpacing.md),
        Text(
          firstName == null || firstName.isEmpty
              ? 'Boas-vindas ao Orbit'
              : 'Boas-vindas ao Orbit, $firstName',
          style: OrbitType.heroTitle.copyWith(color: palette.ink),
        ),
        const SizedBox(height: OrbitSpacing.sm),
        Text(
          customer
              ? 'Configure seu acesso à área do cliente. Tudo é opcional e pode ser feito depois pelo perfil.'
              : 'Em poucos passos você deixa o app pronto para o trabalho em campo. '
                    'Tudo é opcional e pode ser feito depois, pelo seu perfil.',
          style: OrbitType.body.copyWith(color: palette.inkMuted),
        ),
        const SizedBox(height: OrbitSpacing.lg),
        for (final (icon, title, text) in features)
          Padding(
            padding: const EdgeInsets.only(bottom: OrbitSpacing.ms),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 40,
                  height: 40,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: palette.accentSoft,
                    borderRadius: OrbitRadius.field,
                  ),
                  child: Icon(icon, size: 20, color: palette.accentStrong),
                ),
                const SizedBox(width: OrbitSpacing.ms),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        style: OrbitType.itemTitle.copyWith(color: palette.ink),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        text,
                        style: OrbitType.caption.copyWith(
                          color: palette.inkMuted,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

/* ------------------------------------------------------------------ */
/* Assinatura                                                          */
/* ------------------------------------------------------------------ */

class _PortalSignatureStep extends ConsumerStatefulWidget {
  const _PortalSignatureStep({required this.configured, required this.onSaved});
  final bool configured;
  final VoidCallback onSaved;

  @override
  ConsumerState<_PortalSignatureStep> createState() =>
      _PortalSignatureStepState();
}

class _PortalSignatureStepState extends ConsumerState<_PortalSignatureStep> {
  bool _saving = false;

  Future<void> _capture() async {
    if (_saving) return;
    setState(() => _saving = true);
    try {
      final png = await Navigator.of(context).push<Uint8List>(
        MaterialPageRoute(
          fullscreenDialog: true,
          builder: (_) => const PortalSignatureCaptureScreen(),
        ),
      );
      if (png == null || !mounted) return;
      await ref.read(portalRepositoryProvider).setSignature(png);
      if (!mounted) return;
      ref.invalidate(portalProfileProvider);
      widget.onSaved();
    } on Object catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(OrbitException.publicCopyForAny(error))),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => _StepScaffold(
    icon: Icons.draw_outlined,
    title: 'Assinatura para contratos',
    description:
        'Guarde sua assinatura para reutilizá-la ao assinar seus contratos no Orbit.',
    configured: widget.configured,
    configuredLabel: 'Assinatura cadastrada',
    children: [
      FilledButton.icon(
        onPressed: _saving ? null : _capture,
        icon: const Icon(Icons.draw_outlined),
        label: Text(
          widget.configured ? 'Refazer assinatura' : 'Cadastrar assinatura',
        ),
      ),
    ],
  );
}

class _SignatureStep extends ConsumerStatefulWidget {
  const _SignatureStep({required this.configured, required this.onSaved});

  final bool configured;
  final VoidCallback onSaved;

  @override
  ConsumerState<_SignatureStep> createState() => _SignatureStepState();
}

class _SignatureStepState extends ConsumerState<_SignatureStep> {
  final _pad = OrbitSignatureController();

  /// Já configurada, o quadro só aparece para quem pedir a troca.
  bool _replacing = false;

  @override
  void dispose() {
    _pad.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final bytes = await _pad.exportar();
    if (bytes == null || !mounted) return;
    final result = await ref
        .read(signatureUploadControllerProvider.notifier)
        .submit(bytes: bytes, fileName: 'assinatura.png');
    if (result == null || !mounted) return;
    _pad.limpar();
    setState(() => _replacing = false);
    ScaffoldMessenger.maybeOf(
      context,
    )?.showSnackBar(const SnackBar(content: Text('Assinatura salva.')));
    widget.onSaved();
  }

  Future<void> _fromImage() async {
    await Navigator.of(
      context,
    ).push(MaterialPageRoute<void>(builder: (_) => const MySignatureScreen()));
    if (mounted) ref.invalidate(signatureStatusProvider);
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final upload = ref.watch(signatureUploadControllerProvider);
    final showPad = !widget.configured || _replacing;

    return _StepScaffold(
      icon: Icons.draw_outlined,
      title: 'Sua assinatura profissional',
      description:
          'Ela vai nos relatórios, ordens de serviço e laudos que você '
          'assinar. Cadastre uma vez e o Orbit usa sempre que precisar.',
      configured: widget.configured,
      configuredLabel: 'Assinatura cadastrada',
      children: [
        if (widget.configured && !_replacing) ...[
          const ProfessionalSignaturePreview(),
          const SizedBox(height: OrbitSpacing.sm),
          OutlinedButton(
            key: const Key('first_steps.signature.replace'),
            onPressed: () => setState(() => _replacing = true),
            style: OutlinedButton.styleFrom(minimumSize: const Size(0, 48)),
            child: const Text('Trocar assinatura'),
          ),
        ],
        if (showPad)
          ListenableBuilder(
            listenable: _pad,
            builder: (context, _) => Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                OrbitSignaturePad(
                  controller: _pad,
                  hint: 'Assine neste espaço',
                  enabled: !upload.isBusy,
                ),
                if (upload.error != null)
                  Padding(
                    padding: const EdgeInsets.only(top: OrbitSpacing.sm),
                    child: Text(
                      'Não foi possível salvar a assinatura. Confira a '
                      'conexão e tente de novo.',
                      style: OrbitType.caption.copyWith(color: palette.danger),
                    ),
                  ),
                const SizedBox(height: OrbitSpacing.sm),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton(
                        onPressed: upload.isBusy || !_pad.temTraco
                            ? null
                            : _pad.limpar,
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, 48),
                        ),
                        child: const Text('Limpar'),
                      ),
                    ),
                    const SizedBox(width: OrbitSpacing.sm),
                    Expanded(
                      child: FilledButton(
                        key: const Key('first_steps.signature.save'),
                        onPressed: upload.isBusy || !_pad.temTraco
                            ? null
                            : _save,
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(0, 48),
                        ),
                        child: Text(
                          upload.isBusy ? 'Salvando…' : 'Salvar assinatura',
                        ),
                      ),
                    ),
                  ],
                ),
                TextButton(
                  onPressed: upload.isBusy ? null : _fromImage,
                  child: const Text('Prefiro enviar uma imagem'),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

/* ------------------------------------------------------------------ */
/* Foto                                                                */
/* ------------------------------------------------------------------ */

class _PhotoStep extends ConsumerStatefulWidget {
  const _PhotoStep({required this.configured, required this.audience});

  final bool configured;
  final BiometricAudience audience;

  @override
  ConsumerState<_PhotoStep> createState() => _PhotoStepState();
}

class _PhotoStepState extends ConsumerState<_PhotoStep> {
  bool _busy = false;

  Future<void> _pick(ImageSource source) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      if (widget.audience == BiometricAudience.customer) {
        await pickAndSavePortalAvatar(context, ref, source);
      } else {
        await pickCropAndSaveAvatar(context, ref, source);
      }
    } on Object catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(OrbitException.publicCopyForAny(error))),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final customer = widget.audience == BiometricAudience.customer;
    final session = customer ? null : ref.watch(sessionProvider);
    final saving =
        !customer && ref.watch(profileEditControllerProvider).isLoading;
    final busy = _busy || saving;

    return _StepScaffold(
      icon: Icons.account_circle_outlined,
      title: 'Uma foto para o seu perfil',
      description: customer
          ? 'Personalize seu perfil no Orbit.'
          : 'Ajuda a equipe e os clientes a reconhecerem quem está no atendimento.',
      configured: widget.configured,
      configuredLabel: 'Foto cadastrada',
      children: [
        Center(
          child: customer
              ? const PortalAvatar(radius: 60)
              : MyAvatar(initials: session?.user.initials ?? '?', size: 120),
        ),
        const SizedBox(height: OrbitSpacing.lg),
        FilledButton.icon(
          key: const Key('first_steps.photo.camera'),
          onPressed: busy ? null : () => _pick(ImageSource.camera),
          style: FilledButton.styleFrom(minimumSize: const Size(0, 48)),
          icon: const Icon(Icons.photo_camera_outlined),
          label: Text(busy ? 'Salvando…' : 'Tirar foto'),
        ),
        const SizedBox(height: OrbitSpacing.sm),
        OutlinedButton.icon(
          key: const Key('first_steps.photo.gallery'),
          onPressed: busy ? null : () => _pick(ImageSource.gallery),
          style: OutlinedButton.styleFrom(minimumSize: const Size(0, 48)),
          icon: const Icon(Icons.photo_library_outlined),
          label: const Text('Escolher da galeria'),
        ),
      ],
    );
  }
}

/* ------------------------------------------------------------------ */
/* Biometria                                                           */
/* ------------------------------------------------------------------ */

class _BiometricStep extends ConsumerStatefulWidget {
  const _BiometricStep({required this.configured, required this.audience});

  final bool configured;
  final BiometricAudience audience;

  @override
  ConsumerState<_BiometricStep> createState() => _BiometricStepState();
}

class _BiometricStepState extends ConsumerState<_BiometricStep> {
  bool _busy = false;

  Future<void> _enable() async {
    setState(() => _busy = true);
    await toggleBiometric(context, ref, widget.audience, enable: true);
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) => _StepScaffold(
    icon: Icons.fingerprint_rounded,
    title: 'Entrar com biometria',
    description:
        'Da próxima vez, entre com a digital ou o rosto, sem digitar a '
        'senha. A biometria fica no aparelho — o Orbit nunca a recebe.',
    configured: widget.configured,
    configuredLabel: 'Biometria ativada neste aparelho',
    children: [
      if (!widget.configured &&
          (widget.audience == BiometricAudience.customer
              ? ref
                            .watch(
                              biometricEnabledProvider(
                                BiometricAudience.customer,
                              ),
                            )
                            .valueOrNull ==
                        true &&
                    ref
                            .watch(customerFirstStepsBiometricProvider)
                            .valueOrNull ==
                        false
              : ref.watch(biometricOfAnotherUserProvider).valueOrNull ==
                    true)) ...[
        Container(
          padding: const EdgeInsets.all(OrbitSpacing.ms),
          decoration: BoxDecoration(
            color: context.orbit.warningSoft,
            borderRadius: OrbitRadius.card,
          ),
          child: Text(
            'Neste aparelho a biometria já entra com outra conta. Ao ativar '
            'aqui, ela passa a entrar com a sua.',
            style: OrbitType.caption.copyWith(color: context.orbit.ink),
          ),
        ),
        const SizedBox(height: OrbitSpacing.md),
      ],
      if (!widget.configured) ...[
        FilledButton.icon(
          key: const Key('first_steps.biometric.enable'),
          onPressed: _busy ? null : _enable,
          style: FilledButton.styleFrom(minimumSize: const Size(0, 48)),
          icon: const Icon(Icons.fingerprint_rounded),
          label: const Text('Ativar biometria'),
        ),
        const SizedBox(height: OrbitSpacing.sm),
        Text(
          'Para ativar, o Orbit pede a sua senha uma vez.',
          style: OrbitType.caption.copyWith(color: context.orbit.inkSubtle),
          textAlign: TextAlign.center,
        ),
      ],
    ],
  );
}

/* ------------------------------------------------------------------ */
/* Conclusão                                                           */
/* ------------------------------------------------------------------ */

class _DoneStep extends StatelessWidget {
  const _DoneStep({required this.status, required this.audience});

  final FirstStepsStatus status;
  final BiometricAudience audience;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final items = <(FirstStep, String, String)>[
      (
        FirstStep.signature,
        audience == BiometricAudience.customer
            ? 'Assinatura para contratos'
            : 'Assinatura profissional',
        'Perfil → Assinatura',
      ),
      (
        FirstStep.photo,
        'Foto do perfil',
        audience == BiometricAudience.customer
            ? 'Perfil'
            : 'Perfil → Meus dados',
      ),
      if (status.biometricAvailable)
        (
          FirstStep.biometric,
          'Entrar com biometria',
          audience == BiometricAudience.customer
              ? 'Perfil → Conta'
              : 'Perfil → Configurações',
        ),
    ];
    final pending = items.where((item) => !status.isConfigured(item.$1));

    return _StepScaffold(
      icon: Icons.rocket_launch_outlined,
      title: pending.isEmpty ? 'Tudo pronto' : 'Pronto para começar',
      description: pending.isEmpty
          ? (audience == BiometricAudience.customer
                ? 'Sua área do cliente está pronta.'
                : 'Seu app está configurado. Bom trabalho!')
          : 'O que ficou para depois está no seu perfil, quando você quiser. '
                'O assistente também pode ser aberto de novo por lá.',
      children: [
        for (final (step, label, where) in items)
          Padding(
            padding: const EdgeInsets.only(bottom: OrbitSpacing.sm),
            child: Row(
              children: [
                Icon(
                  status.isConfigured(step)
                      ? Icons.check_circle_rounded
                      : Icons.radio_button_unchecked_rounded,
                  size: 22,
                  color: status.isConfigured(step)
                      ? palette.success
                      : palette.inkSubtle,
                ),
                const SizedBox(width: OrbitSpacing.ms),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        label,
                        style: OrbitType.itemTitle.copyWith(color: palette.ink),
                      ),
                      Text(
                        status.isConfigured(step)
                            ? 'Configurado'
                            : 'Depois em $where',
                        style: OrbitType.caption.copyWith(
                          color: palette.inkMuted,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}
