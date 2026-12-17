/// Pedidos, Toolkit e Conta — as outras três abas do shell público.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../app/providers.dart';
import '../../../core/contracts/party_contracts.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/routing/orbit_router.dart' show OrbitRoutes;
import '../../../core/theme/orbit_theme.dart';
import '../../authentication/domain/session.dart';
import '../application/connect_availability.dart';
import '../application/party_controller.dart';
import 'connect_shell.dart';

/// Cadastro comercial já existente do Orbit (web), com o teste de 15 dias.
final Uri orbitTrialSignupUri = Uri.https('portal-orbit.com.br', '/cadastro');

class _TabScaffold extends StatelessWidget {
  const _TabScaffold({required this.title, required this.children});
  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Scaffold(
      backgroundColor: palette.background,
      body: SafeArea(
        bottom: false,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(
            OrbitSpacing.md,
            OrbitSpacing.lg,
            OrbitSpacing.md,
            connectNavigationReserve + OrbitSpacing.lg,
          ),
          children: [
            Text(
              title,
              style: OrbitType.screenTitle.copyWith(color: palette.ink),
            ),
            const SizedBox(height: OrbitSpacing.lg),
            ...children,
          ],
        ),
      ),
    );
  }
}

class _Card extends StatelessWidget {
  const _Card({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    // Material (e não DecoratedBox com cor): ListTile e InkWell pintam o
    // toque no Material mais próximo.
    return DecoratedBox(
      decoration: const BoxDecoration(
        borderRadius: OrbitRadius.card,
        boxShadow: OrbitShadow.card,
      ),
      child: Material(
        color: palette.surface,
        shape: RoundedRectangleBorder(
          borderRadius: OrbitRadius.card,
          side: BorderSide(color: palette.border),
        ),
        child: Padding(
          padding: const EdgeInsets.all(OrbitSpacing.md),
          child: child,
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------------

class RequestsScreen extends StatelessWidget {
  const RequestsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return _TabScaffold(
      title: 'Pedidos',
      children: [
        _Card(
          child: Column(
            children: [
              const SizedBox(height: OrbitSpacing.md),
              Container(
                width: 64,
                height: 64,
                decoration: BoxDecoration(
                  color: palette.accentSoft,
                  shape: BoxShape.circle,
                ),
                child: Icon(
                  Icons.receipt_long_outlined,
                  color: palette.accent,
                  size: 28,
                ),
              ),
              const SizedBox(height: OrbitSpacing.md),
              Text(
                'Seus pedidos de orçamento ficam aqui',
                textAlign: TextAlign.center,
                style: OrbitType.itemTitle.copyWith(color: palette.ink),
              ),
              const SizedBox(height: OrbitSpacing.xs),
              Text(
                'Em breve você poderá pedir orçamentos a empresas do mapa e acompanhar as propostas, sem precisar criar conta para começar.',
                textAlign: TextAlign.center,
                style: OrbitType.body.copyWith(color: palette.inkSubtle),
              ),
              const SizedBox(height: OrbitSpacing.lg),
              OutlinedButton.icon(
                onPressed: () => context.go(ConnectRoutes.explore),
                icon: const Icon(Icons.explore_outlined),
                label: const Text('Explorar o mapa'),
              ),
              const SizedBox(height: OrbitSpacing.sm),
            ],
          ),
        ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// Toolkit — vitrine, não funcionalidade.
//
// O Toolkit é exclusivo de profissionais de empresas com teste de 15 dias
// válido ou assinatura que o inclua (inclusive o Essencial). Aqui só se
// apresentam os benefícios e os caminhos comerciais que já existem.
// ---------------------------------------------------------------------------

class ToolkitScreen extends ConsumerWidget {
  const ToolkitScreen({super.key});

  static const _benefits = [
    (
      Icons.menu_book_outlined,
      'Consulta técnica na palma da mão',
      'Referências técnicas revisadas e publicadas para o dia a dia em campo.',
    ),
    (
      Icons.calculate_outlined,
      'Cálculos de campo',
      'Ferramentas de cálculo para o atendimento, sem planilha.',
    ),
    (
      Icons.verified_outlined,
      'Feito para quem já usa o Orbit',
      'Integrado ao seu workspace, com as permissões da sua empresa.',
    ),
  ];

  Future<void> _openTrial(BuildContext context) async {
    try {
      if (await launchUrl(
        orbitTrialSignupUri,
        mode: LaunchMode.externalApplication,
      )) {
        return;
      }
    } on PlatformException {
      // Cai na mensagem abaixo.
    }
    if (!context.mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        content: Text('Abra portal-orbit.com.br/cadastro no navegador.'),
      ),
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final palette = context.orbit;
    final signedIn = ref.watch(authControllerProvider) is AuthAuthenticated;
    return _TabScaffold(
      title: 'Orbit Toolkit',
      children: [
        Container(
          padding: const EdgeInsets.all(OrbitSpacing.lg),
          decoration: BoxDecoration(
            color: palette.ink,
            borderRadius: OrbitRadius.hero,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Icon(Icons.handyman, color: Colors.white, size: 32),
              const SizedBox(height: OrbitSpacing.ms),
              Text(
                'Ferramentas profissionais para quem atende em campo',
                style: OrbitType.heroTitle.copyWith(color: Colors.white),
              ),
              const SizedBox(height: OrbitSpacing.sm),
              Text(
                'Disponível para profissionais de empresas com o Orbit — no teste grátis ou em planos que incluem o Toolkit, a partir do Essencial.',
                style: OrbitType.body.copyWith(color: Colors.white70),
              ),
            ],
          ),
        ),
        const SizedBox(height: OrbitSpacing.lg),
        for (final benefit in _benefits) ...[
          _Card(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(benefit.$1, color: palette.accent),
                const SizedBox(width: OrbitSpacing.ms),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        benefit.$2,
                        style: OrbitType.itemTitle.copyWith(color: palette.ink),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        benefit.$3,
                        style: OrbitType.body.copyWith(
                          color: palette.inkSubtle,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: OrbitSpacing.sm),
        ],
        const SizedBox(height: OrbitSpacing.md),
        FilledButton(
          onPressed: () => _openTrial(context),
          style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52)),
          child: const Text('Experimentar grátis por 15 dias'),
        ),
        const SizedBox(height: OrbitSpacing.sm),
        OutlinedButton(
          onPressed: () =>
              context.go(signedIn ? OrbitRoutes.home : OrbitRoutes.login),
          style: OutlinedButton.styleFrom(
            minimumSize: const Size.fromHeight(52),
          ),
          child: Text(
            signedIn ? 'Abrir meu workspace' : 'Já sou cliente Orbit',
          ),
        ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// Conta
// ---------------------------------------------------------------------------

class AccountScreen extends ConsumerWidget {
  const AccountScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final palette = context.orbit;
    final auth = ref.watch(authControllerProvider);
    final party = ref.watch(partyControllerProvider);
    final availability = ref.watch(connectAvailabilityProvider);
    final config = availability is ConnectEnabled ? availability.config : null;
    final identity = config?.identity ?? false;

    return _TabScaffold(
      title: 'Conta',
      children: [
        _ProfessionalCard(auth: auth),
        const SizedBox(height: OrbitSpacing.lg),
        Text(
          'Orbit Connect',
          style: OrbitType.sectionTitle.copyWith(color: palette.ink),
        ),
        const SizedBox(height: OrbitSpacing.sm),
        if (!identity)
          _Card(
            child: Text(
              'Você pode explorar o mapa sem conta. A criação de conta do Connect será liberada em breve.',
              style: OrbitType.body.copyWith(color: palette.inkSubtle),
            ),
          )
        else
          switch (party) {
            PartyLoading() => const Center(child: CircularProgressIndicator()),
            PartyAnonymous() => _ConnectAnonymousCard(config: config!),
            PartyActive(:final me) => _ConnectActiveCard(
              me: me,
              config: config!,
            ),
          },
        const SizedBox(height: OrbitSpacing.lg),
        _Card(
          child: Column(
            children: [
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.description_outlined),
                title: const Text('Termos de Uso'),
                onTap: () => context.push(OrbitRoutes.terms),
              ),
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.privacy_tip_outlined),
                title: const Text('Política de Privacidade'),
                onTap: () => context.push(OrbitRoutes.privacy),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _ProfessionalCard extends StatelessWidget {
  const _ProfessionalCard({required this.auth});
  final AuthState auth;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final session = auth is AuthAuthenticated
        ? (auth as AuthAuthenticated).session
        : null;
    return _Card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.work_outline, color: palette.accent),
              const SizedBox(width: OrbitSpacing.sm),
              Text(
                'Acesso profissional',
                style: OrbitType.itemTitle.copyWith(color: palette.ink),
              ),
            ],
          ),
          const SizedBox(height: OrbitSpacing.xs),
          Text(
            session == null
                ? 'Equipes e donos de empresa entram no workspace do Orbit por aqui.'
                : 'Conectado como ${session.user.displayName}.',
            style: OrbitType.body.copyWith(color: palette.inkSubtle),
          ),
          const SizedBox(height: OrbitSpacing.md),
          FilledButton.icon(
            onPressed: () => context.go(
              session == null ? OrbitRoutes.login : OrbitRoutes.home,
            ),
            style: FilledButton.styleFrom(
              minimumSize: const Size.fromHeight(48),
            ),
            icon: Icon(
              session == null ? Icons.login : Icons.space_dashboard_outlined,
            ),
            label: Text(
              session == null
                  ? 'Entrar como profissional'
                  : 'Ir para o meu workspace',
            ),
          ),
        ],
      ),
    );
  }
}

class _ConnectAnonymousCard extends ConsumerWidget {
  const _ConnectAnonymousCard({required this.config});
  final ConnectConfig config;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final palette = context.orbit;
    return _Card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Você está navegando como visitante',
            style: OrbitType.itemTitle.copyWith(color: palette.ink),
          ),
          const SizedBox(height: OrbitSpacing.xs),
          Text(
            'Nada é guardado até você escolher. Crie uma conta com seu e-mail para salvar preferências e acompanhar pedidos em qualquer aparelho.',
            style: OrbitType.body.copyWith(color: palette.inkSubtle),
          ),
          const SizedBox(height: OrbitSpacing.md),
          OutlinedButton.icon(
            onPressed: () => showModalBottomSheet<void>(
              context: context,
              useRootNavigator: true,
              isScrollControlled: true,
              showDragHandle: true,
              builder: (_) => _AccountSheet(config: config),
            ),
            icon: const Icon(Icons.mail_outline),
            label: const Text('Criar conta ou entrar com e-mail'),
          ),
        ],
      ),
    );
  }
}

class _ConnectActiveCard extends ConsumerWidget {
  const _ConnectActiveCard({required this.me, required this.config});
  final PartyMe me;
  final ConnectConfig config;

  Future<void> _confirmErase(BuildContext context, WidgetRef ref) async {
    final confirmed = await showDialog<bool>(
      context: context,
      useRootNavigator: true,
      builder: (context) => AlertDialog(
        title: const Text('Excluir meus dados do Connect?'),
        content: const Text(
          'Sua conta, preferências e sessões do Orbit Connect serão apagadas. Isso não afeta nenhum acesso profissional ao Orbit.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancelar'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Excluir'),
          ),
        ],
      ),
    );
    if (confirmed != true || !context.mounted) return;
    try {
      await ref.read(partyControllerProvider.notifier).erase();
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Seus dados do Connect foram excluídos.'),
          ),
        );
      }
    } on OrbitException catch (error) {
      if (context.mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.publicMessage)));
      }
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final palette = context.orbit;
    final account = me.kind == PartyKind.account;
    return _Card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            account
                ? me.email ?? 'Conta do Connect'
                : 'Visitante com preferências salvas',
            style: OrbitType.itemTitle.copyWith(color: palette.ink),
          ),
          const SizedBox(height: OrbitSpacing.md),
          Text(
            'Tema do mapa',
            style: OrbitType.label.copyWith(color: palette.inkMuted),
          ),
          const SizedBox(height: OrbitSpacing.xs),
          SegmentedButton<MapThemePreference>(
            segments: const [
              ButtonSegment(
                value: MapThemePreference.system,
                label: Text('Sistema'),
              ),
              ButtonSegment(
                value: MapThemePreference.light,
                label: Text('Claro'),
              ),
              ButtonSegment(
                value: MapThemePreference.dark,
                label: Text('Escuro'),
              ),
            ],
            selected: {me.mapTheme},
            onSelectionChanged: (value) => ref
                .read(partyControllerProvider.notifier)
                .saveMapTheme(value.first),
          ),
          const SizedBox(height: OrbitSpacing.md),
          if (!account)
            OutlinedButton.icon(
              onPressed: () => showModalBottomSheet<void>(
                context: context,
                useRootNavigator: true,
                isScrollControlled: true,
                showDragHandle: true,
                builder: (_) => _AccountSheet(config: config),
              ),
              icon: const Icon(Icons.mail_outline),
              label: const Text('Criar conta ou entrar com e-mail'),
            ),
          if (account)
            TextButton.icon(
              onPressed: () =>
                  ref.read(partyControllerProvider.notifier).signOut(),
              icon: const Icon(Icons.logout),
              label: const Text('Sair do Connect'),
            ),
          TextButton.icon(
            style: TextButton.styleFrom(foregroundColor: palette.danger),
            onPressed: () => _confirmErase(context, ref),
            icon: const Icon(Icons.delete_outline),
            label: const Text('Excluir meus dados'),
          ),
        ],
      ),
    );
  }
}

/// E-mail → código de 6 dígitos. A mesma tela cria a conta ou entra numa
/// existente; o servidor decide e responde igual nos dois casos.
class _AccountSheet extends ConsumerStatefulWidget {
  const _AccountSheet({required this.config});
  final ConnectConfig config;

  @override
  ConsumerState<_AccountSheet> createState() => _AccountSheetState();
}

class _AccountSheetState extends ConsumerState<_AccountSheet> {
  final _email = TextEditingController();
  final _code = TextEditingController();
  String? _challengeId;
  String? _error;
  bool _busy = false;
  bool _accepted = false;

  @override
  void dispose() {
    _email.dispose();
    _code.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() work) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await work();
    } on OrbitException catch (error) {
      if (mounted) setState(() => _error = error.publicMessage);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final controller = ref.read(partyControllerProvider.notifier);
    final waitingCode = _challengeId != null;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        OrbitSpacing.md,
        0,
        OrbitSpacing.md,
        MediaQuery.viewInsetsOf(context).bottom + OrbitSpacing.lg,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            waitingCode ? 'Digite o código' : 'Sua conta do Orbit Connect',
            style: OrbitType.sectionTitle.copyWith(color: palette.ink),
          ),
          const SizedBox(height: OrbitSpacing.xs),
          Text(
            waitingCode
                ? 'Enviamos um código de 6 dígitos para ${_email.text.trim()}.'
                : 'Sem senha: você recebe um código por e-mail a cada entrada.',
            style: OrbitType.body.copyWith(color: palette.inkSubtle),
          ),
          const SizedBox(height: OrbitSpacing.md),
          if (!waitingCode) ...[
            TextField(
              controller: _email,
              keyboardType: TextInputType.emailAddress,
              autofillHints: const [AutofillHints.email],
              decoration: const InputDecoration(labelText: 'E-mail'),
            ),
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              value: _accepted,
              onChanged: (value) => setState(() => _accepted = value ?? false),
              title: const Text(
                'Li e aceito os Termos de Uso e a Política de Privacidade',
              ),
              controlAffinity: ListTileControlAffinity.leading,
            ),
          ] else
            TextField(
              controller: _code,
              keyboardType: TextInputType.number,
              maxLength: 6,
              autofillHints: const [AutofillHints.oneTimeCode],
              decoration: const InputDecoration(labelText: 'Código'),
            ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(bottom: OrbitSpacing.sm),
              child: Text(
                _error!,
                style: OrbitType.body.copyWith(color: palette.danger),
              ),
            ),
          FilledButton(
            style: FilledButton.styleFrom(
              minimumSize: const Size.fromHeight(48),
            ),
            onPressed: _busy || (!waitingCode && !_accepted)
                ? null
                : () => _run(() async {
                    if (!waitingCode) {
                      final challenge = await controller.requestCode(
                        _email.text.trim(),
                      );
                      if (mounted) {
                        setState(() => _challengeId = challenge.challengeId);
                      }
                      return;
                    }
                    final outcome = await controller.confirmCode(
                      challengeId: _challengeId!,
                      code: _code.text.trim(),
                      config: widget.config,
                    );
                    if (!context.mounted) return;
                    Navigator.of(context).pop();
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(
                        content: Text(
                          outcome == PartyConversionOutcome.attached
                              ? 'Conta criada.'
                              : 'Você entrou na sua conta do Connect.',
                        ),
                      ),
                    );
                  }),
            child: Text(waitingCode ? 'Confirmar' : 'Enviar código'),
          ),
        ],
      ),
    );
  }
}
