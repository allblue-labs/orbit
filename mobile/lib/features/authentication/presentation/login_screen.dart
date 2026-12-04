/// Autenticação.
///
/// Envia `client: MOBILE` para o backend, que registra a sessão com essa
/// origem. O MFA aparece apenas quando o servidor sinaliza que é necessário —
/// o app não decide isso.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../app/providers.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../../core/widgets/orbit_brand.dart';
import '../../customer_portal/application/portal_session.dart';
import '../../legal/presentation/legal_document_screen.dart';
import '../application/biometric_login.dart';
import '../domain/session.dart';

/// Quem está entrando. A equipe e o cliente usam a mesma tela e o mesmo
/// formato de e-mail — por isso a escolha é explícita, e não um palpite.
enum LoginAudience { team, customer }

/// A última escolha deste aparelho: o celular do cliente abre já no modo
/// cliente, sem ele precisar entender que existe outro.
const loginAudienceKey = 'orbit.login.audience';

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _mfaCode = TextEditingController();

  bool _obscure = true;
  bool _submitting = false;
  bool _usingBiometrics = false;
  bool _requiresMfa = false;
  String? _error;
  late LoginAudience _audience = _lembrado();

  /// A escolha guardada; sem preferências legíveis, equipe — o caso comum.
  LoginAudience _lembrado() {
    try {
      return ref.read(sharedPreferencesProvider).getString(loginAudienceKey) ==
              LoginAudience.customer.name
          ? LoginAudience.customer
          : LoginAudience.team;
    } on Object {
      return LoginAudience.team;
    }
  }

  bool get _customer => _audience == LoginAudience.customer;

  Future<void> _openOrbitWebsite() async {
    try {
      final opened = await launchUrl(
        Uri.https('portal-orbit.com.br'),
        mode: LaunchMode.externalApplication,
      );
      if (opened) return;
    } on PlatformException {
      // O endereço continua disponível para abrir manualmente.
    }
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Abra portal-orbit.com.br no navegador.')),
    );
  }

  BiometricAudience get _biometricAudience =>
      _customer ? BiometricAudience.customer : BiometricAudience.team;

  /// Entra com a biometria guardada para o público escolhido.
  Future<void> _entrarComBiometria() async {
    FocusScope.of(context).unfocus();
    setState(() {
      _submitting = true;
      _usingBiometrics = true;
      _error = null;
    });
    try {
      final audience = _biometricAudience;
      final enabled = await ref.refresh(
        biometricEnabledProvider(audience).future,
      );
      if (!mounted) return;
      if (!enabled) {
        final supported = await ref.refresh(biometricAvailableProvider.future);
        if (!mounted) return;
        final message = supported
            ? 'Entre com sua senha para ativar a biometria neste aparelho.'
            : 'A biometria está indisponível. Entre com sua senha.';
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(message)));
        return;
      }
      await ref.read(biometricLoginProvider).signIn(audience);
      // Cancelou: fica onde está. Entrou: a navegação reage à sessão.
    } on OrbitException catch (error) {
      if (mounted) setState(() => _error = error.publicMessage);
    } finally {
      if (mounted) {
        setState(() {
          _submitting = false;
          _usingBiometrics = false;
        });
      }
    }
  }

  void _setAudience(LoginAudience audience) {
    setState(() {
      _audience = audience;
      _error = null;
      _requiresMfa = false;
    });
    try {
      ref
          .read(sharedPreferencesProvider)
          .setString(loginAudienceKey, audience.name);
    } on Object {
      // Lembrar é conveniência; não lembrar não impede entrar.
    }
  }

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    _mfaCode.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    setState(() {
      _submitting = true;
      _error = null;
    });
    final biometric = ref.read(biometricLoginProvider);
    // Marcado antes: depois do login esta tela já não existe. O shell lê a
    // marca e convida a ativar a biometria.
    await biometric.markPasswordLogin(_biometricAudience);

    try {
      if (_customer) {
        await ref
            .read(portalSessionProvider.notifier)
            .login(email: _email.text, password: _password.text);
        return;
      }
      await ref
          .read(authControllerProvider.notifier)
          .login(
            email: _email.text,
            password: _password.text,
            mfaCode: _mfaCode.text.isEmpty ? null : _mfaCode.text,
          );
      // A navegação reage à mudança de sessão; nada a fazer aqui.
    } on OrbitException catch (error) {
      await biometric.clearPasswordLogin();
      final needsMfa = !_customer && error.code == 'MFA_REQUIRED';
      if (!mounted) return;
      if (_customer && error.isUnauthorized) {
        setState(
          () => _error =
              'E-mail ou senha incorretos. Confira o acesso que a empresa passou para você.',
        );
        return;
      }
      setState(() {
        _requiresMfa = _requiresMfa || needsMfa;
        _error = needsMfa
            ? 'Informe o código do seu autenticador.'
            : error.publicMessage;
      });
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  /// Pede o link de redefinição para o e-mail digitado.
  ///
  /// A confirmação é a mesma exista a conta ou não — o servidor responde 202
  /// nos dois casos, e a tela não pode contar o que ele esconde. Falha de rede
  /// também não vira "não existe": ela vira uma mensagem de rede.
  Future<void> _pedirRecuperacao() async {
    /* O acesso do cliente é dado pela empresa que o atende, com senha
       temporária — e é ela quem gera uma nova. Não há e-mail para onde
       mandar um link: o endereço é um login, não uma caixa de correio. */
    if (_customer) {
      await showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Esqueceu a senha?'),
          content: const Text(
            'Peça uma nova senha à empresa que cuida dos seus equipamentos. '
            'Ela gera uma senha temporária, e você cria a sua no primeiro acesso.',
          ),
          actions: [
            FilledButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('Entendi'),
            ),
          ],
        ),
      );
      return;
    }
    final email = _email.text.trim();
    if (!email.contains('@')) {
      setState(() => _error = 'Escreva seu e-mail acima para receber o link.');
      return;
    }
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      await ref
          .read(authControllerProvider.notifier)
          .requestPasswordReset(email);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Se houver conta com esse e-mail, o link de redefinição foi '
            'enviado.',
          ),
        ),
      );
    } on OrbitException catch (error) {
      if (!mounted) return;
      setState(() => _error = error.publicMessage);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authControllerProvider);
    final portal = ref.watch(portalSessionProvider);
    final motivo = _customer
        ? (portal is PortalSignedOut ? portal.reason : null)
        : (auth is AuthUnauthenticated ? auth.reason : null);
    return Scaffold(
      body: OrbitBackground(
        child: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(OrbitSpacing.lg),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 420),
                child: Form(
                  key: _formKey,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const OrbitWordmark(symbolSize: 64),
                      const SizedBox(height: OrbitSpacing.lg),
                      const Text(
                        'Entrar',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 22,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      const SizedBox(height: OrbitSpacing.xs),
                      Text(
                        _customer
                            ? 'Use o acesso que a empresa que atende você criou.'
                            : 'Use as credenciais da sua organização.',
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                          fontSize: 13,
                          color: OrbitColors.textSecondary,
                        ),
                      ),
                      const SizedBox(height: OrbitSpacing.lg),
                      SegmentedButton<LoginAudience>(
                        key: const Key('login.audience'),
                        segments: const [
                          ButtonSegment(
                            value: LoginAudience.team,
                            icon: Icon(Icons.engineering_outlined),
                            label: Text('Sou da equipe'),
                          ),
                          ButtonSegment(
                            value: LoginAudience.customer,
                            icon: Icon(Icons.storefront_outlined),
                            label: Text('Sou cliente'),
                          ),
                        ],
                        selected: {_audience},
                        showSelectedIcon: false,
                        onSelectionChanged: _submitting
                            ? null
                            : (escolha) => _setAudience(escolha.first),
                      ),
                      const SizedBox(height: OrbitSpacing.lg),

                      TextFormField(
                        key: const Key('login.email'),
                        controller: _email,
                        keyboardType: TextInputType.emailAddress,
                        autocorrect: false,
                        textInputAction: TextInputAction.next,
                        decoration: const InputDecoration(
                          labelText: 'E-mail',
                          prefixIcon: Icon(Icons.mail_outline),
                        ),
                        validator: (value) =>
                            (value == null || !value.contains('@'))
                            ? 'Informe um e-mail válido'
                            : null,
                      ),
                      const SizedBox(height: OrbitSpacing.md),

                      TextFormField(
                        key: const Key('login.password'),
                        controller: _password,
                        obscureText: _obscure,
                        textInputAction: _requiresMfa
                            ? TextInputAction.next
                            : TextInputAction.done,
                        decoration: InputDecoration(
                          labelText: 'Senha',
                          prefixIcon: const Icon(Icons.lock_outline),
                          suffixIcon: IconButton(
                            onPressed: () =>
                                setState(() => _obscure = !_obscure),
                            icon: Icon(
                              _obscure
                                  ? Icons.visibility_outlined
                                  : Icons.visibility_off_outlined,
                            ),
                            tooltip: _obscure
                                ? 'Mostrar senha'
                                : 'Ocultar senha',
                          ),
                        ),
                        validator: (value) =>
                            (value == null || value.length < 8)
                            ? 'A senha tem no mínimo 8 caracteres'
                            : null,
                      ),

                      if (_requiresMfa) ...[
                        const SizedBox(height: OrbitSpacing.md),
                        TextFormField(
                          key: const Key('login.mfa'),
                          controller: _mfaCode,
                          keyboardType: TextInputType.visiblePassword,
                          autocorrect: false,
                          enableSuggestions: false,
                          maxLength: 16,
                          textInputAction: TextInputAction.done,
                          decoration: const InputDecoration(
                            labelText: 'Código de verificação',
                            prefixIcon: Icon(Icons.shield_outlined),
                            counterText: '',
                            helperText:
                                'Use o autenticador ou um código de recuperação.',
                            helperMaxLines: 2,
                          ),
                        ),
                      ],

                      // O motivo de ter caído aqui — sessão expirada, servidor
                      // inalcançável — só aparece enquanto ninguém digitou nada.
                      // Depois de uma tentativa, quem manda é o erro dela.
                      if (_error == null && motivo != null) ...[
                        const SizedBox(height: OrbitSpacing.md),
                        _ErrorBanner(message: motivo),
                      ],
                      if (_error != null) ...[
                        const SizedBox(height: OrbitSpacing.md),
                        _ErrorBanner(message: _error!),
                      ],

                      const SizedBox(height: OrbitSpacing.lg),
                      FilledButton(
                        key: const Key('login.submit'),
                        onPressed: _submitting ? null : _submit,
                        child: _submitting && !_usingBiometrics
                            ? const SizedBox(
                                width: 22,
                                height: 22,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2.2,
                                  color: Colors.white,
                                ),
                              )
                            : const Text('Entrar'),
                      ),
                      const SizedBox(height: OrbitSpacing.sm),
                      OutlinedButton.icon(
                        key: const Key('login.biometric'),
                        onPressed: _submitting ? null : _entrarComBiometria,
                        icon: _usingBiometrics
                            ? const SizedBox.square(
                                dimension: 18,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              )
                            : const Icon(Icons.fingerprint_rounded),
                        label: Text(
                          _usingBiometrics
                              ? 'Verificando biometria…'
                              : 'Entrar com biometria',
                        ),
                      ),
                      Row(
                        children: [
                          Expanded(
                            child: TextButton(
                              key: const Key('login.forgot'),
                              onPressed: _submitting ? null : _pedirRecuperacao,
                              style: TextButton.styleFrom(
                                alignment: AlignmentDirectional.centerStart,
                                padding: const EdgeInsets.symmetric(
                                  horizontal: OrbitSpacing.xs,
                                ),
                              ),
                              child: const Text('Esqueci minha senha'),
                            ),
                          ),
                          const SizedBox(width: OrbitSpacing.sm),
                          Expanded(
                            child: TextButton.icon(
                              onPressed: _openOrbitWebsite,
                              style: TextButton.styleFrom(
                                alignment: AlignmentDirectional.centerEnd,
                                padding: const EdgeInsets.symmetric(
                                  horizontal: OrbitSpacing.xs,
                                ),
                              ),
                              icon: const Icon(
                                Icons.open_in_new_rounded,
                                size: 18,
                              ),
                              iconAlignment: IconAlignment.end,
                              label: const Text(
                                'Conheça o Orbit',
                                textAlign: TextAlign.end,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const Divider(),
                      const SizedBox(height: OrbitSpacing.xs),
                      const Text(
                        'Ao entrar, você concorda com os Termos de Uso e a '
                        'Política de Privacidade do Orbit.',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 12,
                          color: OrbitColors.textSecondary,
                        ),
                      ),
                      const LegalLinks(),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _ErrorBanner extends StatelessWidget {
  const _ErrorBanner({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(OrbitSpacing.gutter),
      decoration: BoxDecoration(
        color: OrbitColors.danger.withValues(alpha: 0.12),
        borderRadius: OrbitRadius.field,
        border: Border.all(color: OrbitColors.danger.withValues(alpha: 0.4)),
      ),
      child: Row(
        children: [
          const Icon(Icons.error_outline, color: OrbitColors.danger, size: 20),
          const SizedBox(width: OrbitSpacing.sm),
          Expanded(
            child: Text(
              message,
              style: const TextStyle(fontSize: 13, color: OrbitColors.danger),
            ),
          ),
        ],
      ),
    );
  }
}
