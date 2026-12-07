/// A biometria na tela: o interruptor das configurações, o convite depois do
/// primeiro login com senha e o botão do login.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/design/orbit_settings_list.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/security/security_confirmation.dart';
import '../../../core/theme/orbit_theme.dart';
import '../application/biometric_login.dart';

/// Ativa ou desativa, com a mensagem certa para cada desfecho.
Future<void> toggleBiometric(
  BuildContext context,
  WidgetRef ref,
  BiometricAudience audience, {
  required bool enable,
}) async {
  final messenger = ScaffoldMessenger.maybeOf(context);
  final service = ref.read(biometricLoginProvider);
  final credentials = await showDialog<SecurityCredentials>(
    context: context,
    builder: (_) => _ConfirmBiometricChange(audience: audience, enable: enable),
  );
  if (credentials == null || !context.mounted) return;
  try {
    if (!enable) {
      await service.disable(audience, credentials);
      messenger?.showSnackBar(
        const SnackBar(content: Text('Biometria desativada neste aparelho.')),
      );
      return;
    }
    final result = await service.enable(audience, credentials);
    if (result == BiometricEnableResult.enabled) {
      messenger?.showSnackBar(
        const SnackBar(
          content: Text('Biometria ativada. No próximo acesso, é só tocar.'),
        ),
      );
    }
  } on Object catch (error) {
    messenger?.showSnackBar(
      SnackBar(
        content: Text(
          OrbitException.publicCopyForAny(
            error,
            prefixo: 'Não foi possível alterar a biometria.',
          ),
        ),
      ),
    );
  }
}

class _ConfirmBiometricChange extends StatefulWidget {
  const _ConfirmBiometricChange({required this.audience, required this.enable});

  final BiometricAudience audience;
  final bool enable;

  @override
  State<_ConfirmBiometricChange> createState() =>
      _ConfirmBiometricChangeState();
}

class _ConfirmBiometricChangeState extends State<_ConfirmBiometricChange> {
  final _key = GlobalKey<FormState>();
  final _password = TextEditingController();
  final _code = TextEditingController();

  @override
  void dispose() {
    _password.dispose();
    _code.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text(widget.enable ? 'Ativar biometria' : 'Desativar biometria'),
    content: SingleChildScrollView(
      child: Form(
        key: _key,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text('Confirme sua identidade para continuar.'),
            TextFormField(
              key: const Key('biometric.confirm.password'),
              controller: _password,
              obscureText: true,
              decoration: const InputDecoration(labelText: 'Senha atual'),
              validator: (value) => value == null || value.isEmpty
                  ? 'Informe a senha atual.'
                  : null,
            ),
            if (widget.audience == BiometricAudience.team)
              TextFormField(
                controller: _code,
                decoration: const InputDecoration(
                  labelText: 'Código do autenticador, se configurado',
                ),
              ),
          ],
        ),
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: const Text('Cancelar'),
      ),
      FilledButton(
        key: const Key('biometric.confirm.submit'),
        onPressed: () {
          if (!_key.currentState!.validate()) return;
          final code = _code.text.trim();
          Navigator.pop(context, (
            password: _password.text,
            mfaCode: code.isEmpty ? null : code,
          ));
        },
        child: const Text('Confirmar'),
      ),
    ],
  );
}

/// "Entrar com biometria" — a linha de Configurações (equipe) e do perfil
/// (cliente). Some quando o aparelho não tem biometria.
class BiometricSettingsRow extends ConsumerStatefulWidget {
  const BiometricSettingsRow({super.key, required this.audience});

  final BiometricAudience audience;

  @override
  ConsumerState<BiometricSettingsRow> createState() =>
      _BiometricSettingsRowState();
}

class _BiometricSettingsRowState extends ConsumerState<BiometricSettingsRow> {
  bool _busy = false;

  @override
  Widget build(BuildContext context) {
    final available = ref.watch(biometricAvailableProvider).valueOrNull;
    final enabled =
        ref.watch(biometricEnabledProvider(widget.audience)).valueOrNull ??
        false;
    final unsupported = available == false;
    return OrbitSettingsRow(
      key: const Key('biometric.settings'),
      icon: Icons.fingerprint_rounded,
      label: 'Entrar com biometria',
      description: unsupported
          ? 'Este aparelho não tem digital ou reconhecimento facial cadastrado.'
          : 'Digital ou rosto no lugar da senha, neste aparelho.',
      trailing: Switch.adaptive(
        value: enabled,
        onChanged: _busy || available != true
            ? null
            : (value) async {
                setState(() => _busy = true);
                await toggleBiometric(
                  context,
                  ref,
                  widget.audience,
                  enable: value,
                );
                if (mounted) setState(() => _busy = false);
              },
      ),
    );
  }
}

/// O convite, uma vez, logo depois de entrar com senha.
///
/// Mora no shell de cada público: aparece quando a pessoa chega à tela
/// inicial, e não no meio do login — e espera a troca de senha obrigatória,
/// que acontece antes do shell existir.
class BiometricOfferGate extends ConsumerStatefulWidget {
  const BiometricOfferGate({
    super.key,
    required this.audience,
    required this.settingsHint,
    required this.child,
  });

  final BiometricAudience audience;

  /// Onde ativar depois, dito no convite.
  final String settingsHint;
  final Widget child;

  @override
  ConsumerState<BiometricOfferGate> createState() => _BiometricOfferGateState();
}

class _BiometricOfferGateState extends ConsumerState<BiometricOfferGate> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _maybeOffer());
  }

  Future<void> _maybeOffer() => maybeOfferBiometric(
    context,
    ref,
    audience: widget.audience,
    settingsHint: widget.settingsHint,
  );

  @override
  Widget build(BuildContext context) => widget.child;
}

/// O convite em si, para quem já decidiu que é a hora de oferecê-lo.
///
/// Consome a marca do login com senha: aparece no máximo uma vez por login.
Future<void> maybeOfferBiometric(
  BuildContext context,
  WidgetRef ref, {
  required BiometricAudience audience,
  required String settingsHint,
}) async {
  final service = ref.read(biometricLoginProvider);
  if (!await service.takeOffer(audience) || !context.mounted) return;
  final accepted = await showBiometricOffer(
    context,
    settingsHint: settingsHint,
  );
  if (!context.mounted) return;
  if (accepted == true) {
    await toggleBiometric(context, ref, audience, enable: true);
  } else {
    await service.dismissOffer(audience);
  }
}

/// O diálogo do convite. `true` = ativar; `false`/`null` = agora não.
Future<bool?> showBiometricOffer(
  BuildContext context, {
  required String settingsHint,
}) => showDialog<bool>(
  context: context,
  barrierDismissible: false,
  builder: (context) {
    final palette = context.orbit;
    return AlertDialog(
      key: const Key('biometric.offer'),
      icon: Icon(Icons.fingerprint_rounded, size: 40, color: palette.accent),
      title: const Text('Entrar com biometria?'),
      content: Text(
        'Da próxima vez, entre com a digital ou o rosto, sem digitar a senha. '
        'A biometria fica no aparelho — o Orbit nunca a recebe.\n\n'
        'Se preferir, ative depois em $settingsHint.',
      ),
      actionsAlignment: MainAxisAlignment.center,
      actionsOverflowDirection: VerticalDirection.up,
      actions: [
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            FilledButton(
              key: const Key('biometric.offer.accept'),
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Ativar biometria'),
            ),
            const SizedBox(height: OrbitSpacing.xs),
            TextButton(
              key: const Key('biometric.offer.skip'),
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Agora não'),
            ),
          ],
        ),
      ],
    );
  },
);
