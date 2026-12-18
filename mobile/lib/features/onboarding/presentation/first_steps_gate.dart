/// Abre os primeiros passos uma vez, logo depois do primeiro acesso.
///
/// Mora no shell da equipe, no lugar do convite de biometria: o assistente já
/// tem a etapa de biometria, e os dois juntos perguntariam a mesma coisa duas
/// vezes. Quando o assistente não abre — já apareceu, ou não foi possível
/// conferir o que está configurado —, vale o convite de sempre.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers.dart';
import '../../authentication/application/biometric_login.dart';
import '../../authentication/presentation/biometric_widgets.dart';
import '../../customer_portal/application/portal_session.dart';
import '../application/first_steps.dart';
import 'first_steps_screen.dart';

class FirstStepsGate extends ConsumerStatefulWidget {
  const FirstStepsGate({
    super.key,
    required this.child,
    this.audience = BiometricAudience.team,
  });

  final Widget child;
  final BiometricAudience audience;

  @override
  ConsumerState<FirstStepsGate> createState() => _FirstStepsGateState();
}

class _FirstStepsGateState extends ConsumerState<FirstStepsGate> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _run());
  }

  /// Quem já está com o assistente em preparo ou aberto.
  ///
  /// O shell pode ser montado duas vezes seguidas na troca de sessão; as duas
  /// montagens veriam "ainda não apareceu" enquanto a consulta está no ar, e o
  /// assistente abriria em dobro.
  static final Set<String> _inFlight = {};

  Future<void> _run() async {
    if (!mounted) return;
    final customer = widget.audience == BiometricAudience.customer;
    final me = customer ? ref.read(portalMeProvider) : null;
    if (customer && (me == null || me.mustChangePassword)) return;
    final userId = customer
        ? 'customer.${me!.organizationSlug}.${me.identityId}'
        : ref.read(sessionProvider)?.user.id;
    final store = ref.read(firstStepsStoreProvider);
    if (userId != null && userId.isNotEmpty && !store.wasShown(userId)) {
      /* Outra montagem já está cuidando disto. */
      if (!_inFlight.add(userId)) return;
      try {
        await _open(userId, store);
      } finally {
        _inFlight.remove(userId);
      }
      return;
    }
    if (!mounted) return;
    await maybeOfferBiometric(
      context,
      ref,
      audience: widget.audience,
      settingsHint: customer ? 'Perfil → Conta' : 'Perfil → Configurações',
    );
  }

  Future<void> _open(String userId, FirstStepsStore store) async {
    final status = await _status();
    if (!mounted) return;
    if (status != null) {
      /// Marca antes de abrir: "só aparece uma vez" vale mesmo se o app for
      /// fechado no meio do assistente.
      await store.markShown(userId);
      if (!mounted) return;
      await ref.read(biometricLoginProvider).clearPasswordLogin();
      if (!mounted) return;
      await showFirstSteps(
        context,
        status: status,
        onlyPending: true,
        audience: widget.audience,
      );
      return;
    }
    if (!mounted) return;
    await maybeOfferBiometric(
      context,
      ref,
      audience: widget.audience,
      settingsHint: widget.audience == BiometricAudience.customer
          ? 'Perfil → Conta'
          : 'Perfil → Configurações',
    );
  }

  /// `null` quando não deu para conferir — sem rede, por exemplo. Aí o
  /// assistente fica para o próximo acesso, em vez de pedir o que talvez já
  /// esteja feito.
  Future<FirstStepsStatus?> _status() async {
    try {
      if (widget.audience == BiometricAudience.customer) {
        ref.invalidate(customerFirstStepsStatusProvider);
        return await ref.read(customerFirstStepsStatusProvider.future);
      }
      return await readFreshFirstStepsStatus(ref);
    } on Object {
      return null;
    }
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
