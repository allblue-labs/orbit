/// Orbit Connect na Área do proprietário: adesão, estado da publicação e os
/// editores do perfil (CN-02).
///
/// A adesão é voluntária e nada é publicado sem o toque em "Publicar". O app
/// mostra a elegibilidade e a visibilidade que o servidor calcula; não decide
/// nenhuma das duas.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/contracts/connect_directory_contracts.dart';
import '../../../../core/design/orbit_primitives.dart';
import '../../../../core/errors/orbit_exception.dart';
import '../../../../core/network/orbit_interceptors.dart';
import '../../../../core/theme/orbit_theme.dart';
import '../../../owner/data/owner_repository.dart';
import '../../../owner/presentation/owner_controls.dart'
    show ownerError, ownerPadding;
import '../../../owner/presentation/owner_style.dart';
import '../../data/connect_company_repository.dart';
import '../connect_profile_view.dart';
import 'connect_company_opportunities.dart';
import 'connect_company_forms.dart';
import 'connect_company_geo.dart';

Future<void> openConnectCompany(BuildContext context) => Navigator.of(
  context,
).push<void>(MaterialPageRoute(builder: (_) => const ConnectCompanyScreen()));

class ConnectCompanyScreen extends ConsumerStatefulWidget {
  const ConnectCompanyScreen({super.key});

  @override
  ConsumerState<ConnectCompanyScreen> createState() =>
      _ConnectCompanyScreenState();
}

class _ConnectCompanyScreenState extends ConsumerState<ConnectCompanyScreen> {
  OwnerRow? _eligibility;
  OwnerRow? _profile;
  Object? _error;
  bool _loading = true;
  bool _busy = false;

  /// A mesma chave enquanto o mesmo gesto for repetido (ex.: nova tentativa
  /// depois de falha de rede); nova a cada ação diferente.
  ({String action, int version, String key})? _pendingTransition;

  ConnectCompanyRepository get _repo =>
      ref.read(connectCompanyRepositoryProvider);

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final eligibility = await _repo.eligibility();
      final profile = eligibility['profile'] == null
          ? null
          : await _repo.profile();
      if (!mounted) return;
      setState(() {
        _eligibility = eligibility;
        _profile = profile;
        _loading = false;
      });
    } on Object catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error;
        _loading = false;
      });
    }
  }

  Future<void> _run(Future<OwnerRow> Function() action) async {
    setState(() => _busy = true);
    try {
      final result = await action();
      if (!mounted) return;
      setState(() {
        if (result['version'] is int) _profile = result;
        _busy = false;
      });
    } on Object catch (error) {
      if (!mounted) return;
      setState(() => _busy = false);
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(ownerError(error))));
      if (error is OrbitException &&
          (error.code == 'CONNECT_VERSION_CONFLICT' ||
              error.code == 'CONNECT_NOT_ELIGIBLE')) {
        await _load();
      }
    }
  }

  Future<void> _transition(String action) async {
    final profile = _profile;
    if (profile == null) return;
    if (action == 'unpublish' || action == 'pause') {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (dialog) => AlertDialog(
          title: Text(
            action == 'pause' ? 'Pausar o perfil?' : 'Despublicar o perfil?',
          ),
          content: Text(
            action == 'pause'
                ? 'O perfil sai do mapa até você retomar. Nada é apagado.'
                : 'O perfil sai do mapa e a publicação é encerrada. O '
                      'rascunho e o histórico continuam guardados.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialog).pop(false),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: () => Navigator.of(dialog).pop(true),
              child: Text(action == 'pause' ? 'Pausar' : 'Despublicar'),
            ),
          ],
        ),
      );
      if (confirmed != true) return;
    }
    final version = profile['version'] as int;
    final pending = _pendingTransition;
    final key =
        pending != null &&
            pending.action == action &&
            pending.version == version
        ? pending.key
        : RequestContextInterceptor.newRequestId();
    _pendingTransition = (action: action, version: version, key: key);
    await _run(() async {
      final result = await _repo.transition(
        action,
        version,
        idempotencyKey: key,
      );
      _pendingTransition = null;
      return result;
    });
  }

  Future<void> _open(Widget Function(OwnerRow profile) builder) async {
    final profile = _profile;
    if (profile == null) return;
    final updated = await Navigator.of(
      context,
    ).push<OwnerRow>(MaterialPageRoute(builder: (_) => builder(profile)));
    if (updated != null && mounted) setState(() => _profile = updated);
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Scaffold(
      backgroundColor: palette.background,
      appBar: AppBar(
        title: const Text('Orbit Connect'),
        actions: [
          IconButton(
            tooltip: 'Atualizar',
            onPressed: _loading || _busy ? null : _load,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
          ? ConnectProfileNotice(
              icon: Icons.cloud_off_outlined,
              title: 'Não foi possível carregar o Orbit Connect',
              text: ownerError(_error!),
              actionLabel: 'Tentar novamente',
              onAction: _load,
            )
          : _profile == null
          ? _JoinPanel(
              eligibility: _eligibility ?? const {},
              busy: _busy,
              onJoin: () => _run(_repo.join),
            )
          : _ProfileHub(
              profile: _profile!,
              busy: _busy,
              onTransition: _transition,
              onOpen: _open,
            ),
    );
  }
}

class _JoinPanel extends StatelessWidget {
  const _JoinPanel({
    required this.eligibility,
    required this.busy,
    required this.onJoin,
  });

  final OwnerRow eligibility;
  final bool busy;
  final VoidCallback onJoin;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final eligible = eligibility['eligible'] == true;
    return ListView(
      padding: ownerPadding,
      children: [
        OwnerSurface(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const OwnerIconTile(icon: Icons.storefront_outlined, size: 48),
              const SizedBox(height: OrbitSpacing.ms),
              Text(
                'Apareça para quem procura climatização',
                style: OrbitType.sectionTitle.copyWith(color: palette.ink),
              ),
              const SizedBox(height: OrbitSpacing.xs),
              Text(
                'O Orbit Connect mostra empresas no mapa do app. Aderir cria '
                'um rascunho do perfil comercial — nada fica público até você '
                'tocar em Publicar.',
                style: OrbitType.body.copyWith(color: palette.inkMuted),
              ),
              const SizedBox(height: OrbitSpacing.ms),
              const _Bullet('Só aparece o que você preencher no perfil.'),
              const _Bullet(
                'Documento, contatos e endereços dos clientes nunca são '
                'publicados.',
              ),
              const _Bullet(
                'Endereço de base e posição da equipe nunca aparecem no mapa.',
              ),
            ],
          ),
        ),
        const SizedBox(height: OrbitSpacing.md),
        if (!eligible)
          OwnerNote(
            icon: Icons.info_outline,
            tone: OrbitTone.warning,
            text:
                '${ownerValues(eligibility['reasons']).map(connectEligibilityReason).join(' ')} '
                'Você pode preparar o perfil agora; a publicação exige plano '
                'com o Orbit Connect e assinatura ou teste vigente.',
          ),
        const SizedBox(height: OrbitSpacing.md),
        FilledButton.icon(
          onPressed: busy ? null : onJoin,
          icon: busy
              ? const SizedBox.square(
                  dimension: 18,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.add_business_outlined),
          label: const Text('Aderir e criar rascunho'),
        ),
      ],
    );
  }
}

class _Bullet extends StatelessWidget {
  const _Bullet(this.text);
  final String text;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Padding(
      padding: const EdgeInsets.only(bottom: OrbitSpacing.xs),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.check_circle_outline, size: 18, color: palette.success),
          const SizedBox(width: OrbitSpacing.sm),
          Expanded(
            child: Text(
              text,
              style: OrbitType.body.copyWith(color: palette.inkMuted),
            ),
          ),
        ],
      ),
    );
  }
}

class _ProfileHub extends StatelessWidget {
  const _ProfileHub({
    required this.profile,
    required this.busy,
    required this.onTransition,
    required this.onOpen,
  });

  final OwnerRow profile;
  final bool busy;
  final void Function(String action) onTransition;
  final void Function(Widget Function(OwnerRow profile) builder) onOpen;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final status = profile['status'] as String? ?? 'DRAFT';
    final completeness = ownerRow(profile['completeness']);
    final missing = ownerValues(completeness['missing']);
    final eligibility = ownerRow(profile['eligibility']);
    final eligible = eligibility['eligible'] == true;
    final visibility = ownerRow(profile['visibility']);
    final visible = visibility['visible'] == true;
    final changes = profile['hasUnpublishedChanges'] == true;
    final coverage = ownerValues(profile['coverageSummary']);
    final locations = ownerRows(profile['locations']);
    final services = ownerRows(profile['services']);
    final certifications = ownerRows(profile['certifications']);

    final actions = <Widget>[
      if (status != 'PUBLISHED' && status != 'PAUSED')
        FilledButton.icon(
          onPressed: busy || !eligible || missing.isNotEmpty
              ? null
              : () => onTransition('publish'),
          icon: const Icon(Icons.public),
          label: const Text('Publicar'),
        ),
      if (status == 'PUBLISHED' && changes)
        FilledButton.icon(
          onPressed: busy || !eligible || missing.isNotEmpty
              ? null
              : () => onTransition('publish'),
          icon: const Icon(Icons.published_with_changes),
          label: const Text('Publicar alterações'),
        ),
      if (status == 'PAUSED')
        FilledButton.icon(
          onPressed: busy || !eligible ? null : () => onTransition('resume'),
          icon: const Icon(Icons.play_arrow),
          label: const Text('Retomar'),
        ),
      if (status == 'PUBLISHED')
        OutlinedButton.icon(
          onPressed: busy ? null : () => onTransition('pause'),
          icon: const Icon(Icons.pause),
          label: const Text('Pausar'),
        ),
      if (status == 'PUBLISHED' || status == 'PAUSED')
        TextButton(
          onPressed: busy ? null : () => onTransition('unpublish'),
          child: const Text('Despublicar'),
        ),
    ];

    return ListView(
      padding: ownerPadding,
      children: [
        OwnerSurface(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  ConnectBrandMark(
                    name: profile['displayName'] as String? ?? '',
                    logoUrl: profile['logoUrl'] as String?,
                    brandColor: profile['brandColor'] as String?,
                  ),
                  const SizedBox(width: OrbitSpacing.ms),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          profile['displayName'] as String? ?? '',
                          style: OrbitType.sectionTitle.copyWith(
                            color: palette.ink,
                          ),
                        ),
                        Text(
                          visible
                              ? 'Visível no mapa do Orbit Connect'
                              : 'Não aparece no mapa',
                          style: OrbitType.caption.copyWith(
                            color: visible
                                ? palette.success
                                : palette.inkSubtle,
                          ),
                        ),
                      ],
                    ),
                  ),
                  OrbitStatusBadge(
                    label: connectStatusLabel(status),
                    tone: switch (status) {
                      'PUBLISHED' => OrbitTone.success,
                      'PAUSED' => OrbitTone.warning,
                      'UNPUBLISHED' => OrbitTone.danger,
                      _ => OrbitTone.neutral,
                    },
                  ),
                ],
              ),
              if (!eligible) ...[
                const SizedBox(height: OrbitSpacing.ms),
                OwnerNote(
                  icon: Icons.lock_clock_outlined,
                  tone: OrbitTone.warning,
                  text:
                      '${ownerValues(eligibility['reasons']).map(connectEligibilityReason).join(' ')} '
                      'O perfil fica fora do mapa até a elegibilidade voltar; '
                      'nada é apagado.',
                ),
              ],
              if (changes && status == 'PUBLISHED') ...[
                const SizedBox(height: OrbitSpacing.ms),
                const OwnerNote(
                  icon: Icons.edit_note,
                  text:
                      'Há alterações no rascunho que ainda não estão no mapa.',
                ),
              ],
              if (missing.isNotEmpty) ...[
                const SizedBox(height: OrbitSpacing.ms),
                Text(
                  'Para publicar, falta:',
                  style: OrbitType.label.copyWith(color: palette.ink),
                ),
                const SizedBox(height: OrbitSpacing.xs),
                for (final item in missing)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 2),
                    child: Row(
                      children: [
                        Icon(
                          Icons.radio_button_unchecked,
                          size: 16,
                          color: palette.warning,
                        ),
                        const SizedBox(width: OrbitSpacing.sm),
                        Expanded(
                          child: Text(
                            connectMissingLabels[item] ?? item,
                            style: OrbitType.body.copyWith(
                              color: palette.inkMuted,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
              ],
              if (actions.isNotEmpty) ...[
                const SizedBox(height: OrbitSpacing.md),
                Wrap(
                  spacing: OrbitSpacing.sm,
                  runSpacing: OrbitSpacing.sm,
                  children: actions,
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: OrbitSpacing.lg),
        const OwnerGroupLabel('Perfil comercial'),
        OwnerTileGroup(
          children: [
            OwnerTile(
              icon: Icons.badge_outlined,
              label: 'Perfil e marca',
              description: 'Nome, descrição, especialidades e logo',
              onTap: () => onOpen((p) => ConnectProfileForm(profile: p)),
            ),
            OwnerTile(
              icon: Icons.handyman_outlined,
              label: 'Catálogo de serviços',
              description: services.isEmpty
                  ? 'Nenhum serviço ainda'
                  : '${services.length} serviço(s)',
              onTap: () => onOpen((p) => ConnectCatalogForm(profile: p)),
            ),
            OwnerTile(
              icon: Icons.workspace_premium_outlined,
              label: 'Certificações',
              description: certifications.isEmpty
                  ? 'Declare registros e certificados'
                  : '${certifications.length} declarada(s)',
              onTap: () => onOpen((p) => ConnectCertificationsForm(profile: p)),
            ),
            OwnerTile(
              icon: Icons.schedule_outlined,
              label: 'Horários',
              description: 'Dias, horários e emergência 24 h',
              onTap: () => onOpen((p) => ConnectHoursForm(profile: p)),
            ),
          ],
        ),
        const SizedBox(height: OrbitSpacing.lg),
        const OwnerGroupLabel('No mapa'),
        OwnerTileGroup(
          children: [
            OwnerTile(
              icon: Icons.storefront_outlined,
              label: 'Localização comercial',
              description: locations.isEmpty
                  ? 'Loja ou base de atendimento'
                  : '${locations.length} ponto(s)',
              onTap: () => onOpen((p) => ConnectLocationsEditor(profile: p)),
            ),
            OwnerTile(
              icon: Icons.radar_outlined,
              label: 'Áreas de atendimento',
              description: coverage.isEmpty
                  ? 'Raio, região ou área desenhada'
                  : coverage.join(' · '),
              onTap: () => onOpen((p) => ConnectCoverageEditor(profile: p)),
            ),
          ],
        ),
        const SizedBox(height: OrbitSpacing.lg),
        const OwnerGroupLabel('Acompanhar'),
        OwnerTileGroup(
          children: [
            OwnerTile(
              icon: Icons.inbox_outlined,
              label: 'Oportunidades',
              description: 'Solicitações recebidas pelo Connect',
              onTap: () => Navigator.of(context).push<void>(
                MaterialPageRoute(
                  builder: (_) => const ConnectCompanyOpportunitiesScreen(),
                ),
              ),
            ),
            OwnerTile(
              icon: Icons.visibility_outlined,
              label: 'Pré-visualização',
              description: 'Como o perfil aparece para o público',
              onTap: () => Navigator.of(context).push<void>(
                MaterialPageRoute(builder: (_) => const _PreviewScreen()),
              ),
            ),
            OwnerTile(
              icon: Icons.history,
              label: 'Histórico de publicação',
              description: 'Publicações, pausas e retomadas',
              onTap: () => Navigator.of(context).push<void>(
                MaterialPageRoute(builder: (_) => const _HistoryScreen()),
              ),
            ),
          ],
        ),
        const SizedBox(height: OrbitSpacing.lg),
      ],
    );
  }
}

class _PreviewScreen extends ConsumerWidget {
  const _PreviewScreen();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final palette = context.orbit;
    return Scaffold(
      backgroundColor: palette.background,
      appBar: AppBar(title: const Text('Pré-visualização')),
      body: FutureBuilder<OwnerRow>(
        future: ref.read(connectCompanyRepositoryProvider).preview(),
        builder: (context, snapshot) {
          if (snapshot.hasError) {
            return ConnectProfileNotice(
              icon: Icons.cloud_off_outlined,
              title: 'Não foi possível montar a pré-visualização',
              text: ownerError(snapshot.error!),
            );
          }
          final data = snapshot.data;
          if (data == null) {
            return const Center(child: CircularProgressIndicator());
          }
          return ConnectProfileView(
            profile: ConnectPublicProfile.fromJson(data['profile']),
            header: const Padding(
              padding: EdgeInsets.only(bottom: OrbitSpacing.md),
              child: OwnerNote(
                icon: Icons.visibility_outlined,
                text:
                    'Assim o rascunho atual apareceria para o público. Base '
                    'de atendimento e dados internos nunca aparecem.',
              ),
            ),
          );
        },
      ),
    );
  }
}

class _HistoryScreen extends ConsumerWidget {
  const _HistoryScreen();

  static String _label(Object? action) => switch (action) {
    'CREATED' => 'Adesão (rascunho criado)',
    'PUBLISHED' => 'Publicado',
    'REPUBLISHED' => 'Alterações publicadas',
    'PAUSED' => 'Pausado',
    'RESUMED' => 'Retomado',
    'UNPUBLISHED' => 'Despublicado',
    _ => '$action',
  };

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final palette = context.orbit;
    return Scaffold(
      backgroundColor: palette.background,
      appBar: AppBar(title: const Text('Histórico de publicação')),
      body: FutureBuilder<List<OwnerRow>>(
        future: ref.read(connectCompanyRepositoryProvider).history(),
        builder: (context, snapshot) {
          if (snapshot.hasError) {
            return ConnectProfileNotice(
              icon: Icons.cloud_off_outlined,
              title: 'Não foi possível carregar o histórico',
              text: ownerError(snapshot.error!),
            );
          }
          final rows = snapshot.data;
          if (rows == null) {
            return const Center(child: CircularProgressIndicator());
          }
          return ListView(
            padding: ownerPadding,
            children: [
              OwnerTileGroup(
                children: [
                  for (final row in rows)
                    OwnerTile(
                      icon: Icons.history,
                      label: _label(row['action']),
                      description: _when(row['createdAt']),
                    ),
                ],
              ),
            ],
          );
        },
      ),
    );
  }

  static String _when(Object? iso) {
    final date = DateTime.tryParse('$iso')?.toLocal();
    if (date == null) return '';
    String two(int value) => value.toString().padLeft(2, '0');
    return '${two(date.day)}/${two(date.month)}/${date.year} '
        '${two(date.hour)}:${two(date.minute)}';
  }
}
