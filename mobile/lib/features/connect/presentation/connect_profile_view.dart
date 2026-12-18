/// Perfil público de uma empresa no Connect — o que o visitante vê, e o que a
/// empresa vê na pré-visualização antes de publicar.
///
/// Sem ação simulada: não há "pedir orçamento", "conversar" nem contato.
/// A única ação é "Solicitar serviço" (CN-03), quando o servidor liga as
/// solicitações e a empresa está aceitando pedidos.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/contracts/connect_directory_contracts.dart';
import '../../../core/theme/orbit_theme.dart';
import '../application/connect_availability.dart';
import '../application/connect_directory.dart';
import 'connect_shell.dart' show ConnectThemeScope;
import 'requests/connect_request_wizard.dart';
import 'requests/connect_requests_screen.dart' show openConnectRequest;

/// Abre o perfil público em tela cheia.
Future<void> openConnectProfile(BuildContext context, String slug) =>
    Navigator.of(context, rootNavigator: true).push<void>(
      MaterialPageRoute(
        builder: (_) =>
            ConnectThemeScope(child: ConnectProfileScreen(slug: slug)),
      ),
    );

class ConnectProfileScreen extends ConsumerWidget {
  const ConnectProfileScreen({super.key, required this.slug});
  final String slug;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final profile = ref.watch(connectPublicProfileProvider(slug));
    final palette = context.orbit;
    final availability = ref.watch(connectAvailabilityProvider);
    final requestsOn =
        availability is ConnectEnabled && availability.config.requests;
    final loaded = profile.valueOrNull;
    return Scaffold(
      backgroundColor: palette.background,
      appBar: AppBar(title: const Text('Perfil da empresa')),
      bottomNavigationBar: requestsOn && loaded != null
          ? _RequestBar(profile: loaded)
          : null,
      body: profile.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, _) => ConnectProfileNotice(
          icon: Icons.cloud_off_outlined,
          title: 'Não foi possível abrir o perfil',
          text: 'Verifique a conexão e tente de novo.',
          actionLabel: 'Tentar novamente',
          onAction: () => ref.invalidate(connectPublicProfileProvider(slug)),
        ),
        data: (value) => value == null
            ? const ConnectProfileNotice(
                icon: Icons.storefront_outlined,
                title: 'Perfil indisponível',
                text:
                    'Esta empresa não está visível no Orbit Connect neste '
                    'momento.',
              )
            : ConnectProfileView(profile: value),
      ),
    );
  }
}

/// Ação do perfil: solicitar serviço, ou o motivo de não poder.
class _RequestBar extends StatelessWidget {
  const _RequestBar({required this.profile});
  final ConnectPublicProfile profile;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final available = profile.acceptingRequests && profile.services.isNotEmpty;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: palette.surface,
        border: Border(top: BorderSide(color: palette.border)),
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.all(OrbitSpacing.md),
          child: available
              ? FilledButton.icon(
                  icon: const Icon(Icons.send_outlined),
                  label: const Text('Solicitar serviço'),
                  onPressed: () async {
                    final sent = await openConnectRequestWizard(
                      context,
                      profile,
                    );
                    if (sent != null && context.mounted) {
                      await openConnectRequest(context, sent.id);
                    }
                  },
                )
              : Text(
                  'Esta empresa não está recebendo novas solicitações no '
                  'momento.',
                  textAlign: TextAlign.center,
                  style: OrbitType.body.copyWith(color: palette.inkSubtle),
                ),
        ),
      ),
    );
  }
}

class ConnectProfileNotice extends StatelessWidget {
  const ConnectProfileNotice({
    super.key,
    required this.icon,
    required this.title,
    required this.text,
    this.actionLabel,
    this.onAction,
  });

  final IconData icon;
  final String title;
  final String text;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(OrbitSpacing.xl),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 64,
              height: 64,
              decoration: BoxDecoration(
                color: palette.accentSoft,
                shape: BoxShape.circle,
              ),
              child: Icon(icon, color: palette.accent, size: 28),
            ),
            const SizedBox(height: OrbitSpacing.ms),
            Text(
              title,
              textAlign: TextAlign.center,
              style: OrbitType.itemTitle.copyWith(color: palette.ink),
            ),
            const SizedBox(height: OrbitSpacing.xs),
            Text(
              text,
              textAlign: TextAlign.center,
              style: OrbitType.body.copyWith(color: palette.inkSubtle),
            ),
            if (actionLabel != null) ...[
              const SizedBox(height: OrbitSpacing.md),
              OutlinedButton(onPressed: onAction, child: Text(actionLabel!)),
            ],
          ],
        ),
      ),
    );
  }
}

/// O corpo do perfil, reutilizado pela pré-visualização da empresa.
class ConnectProfileView extends StatelessWidget {
  const ConnectProfileView({
    super.key,
    required this.profile,
    this.header,
    this.shrinkWrap = false,
  });

  final ConnectPublicProfile profile;

  /// Aviso acima do perfil (a pré-visualização usa para dizer o que é).
  final Widget? header;
  final bool shrinkWrap;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final p = profile;
    final hasStorefront = p.storefronts.isNotEmpty;
    return ListView(
      shrinkWrap: shrinkWrap,
      physics: shrinkWrap ? const NeverScrollableScrollPhysics() : null,
      padding: const EdgeInsets.fromLTRB(
        OrbitSpacing.md,
        OrbitSpacing.md,
        OrbitSpacing.md,
        OrbitSpacing.xl,
      ),
      children: [
        ?header,
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ConnectBrandMark(
              name: p.displayName,
              logoUrl: p.logoUrl,
              brandColor: p.brandColor,
              size: 64,
            ),
            const SizedBox(width: OrbitSpacing.ms),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    p.displayName,
                    style: OrbitType.screenTitle.copyWith(color: palette.ink),
                  ),
                  if (p.headline != null) ...[
                    const SizedBox(height: 2),
                    Text(
                      p.headline!,
                      style: OrbitType.body.copyWith(color: palette.inkMuted),
                    ),
                  ],
                  const SizedBox(height: OrbitSpacing.sm),
                  Wrap(
                    spacing: OrbitSpacing.xs,
                    runSpacing: OrbitSpacing.xs,
                    children: [
                      ConnectPill(
                        icon: hasStorefront
                            ? Icons.storefront_outlined
                            : Icons.home_repair_service_outlined,
                        label: connectServiceModeLabel(p.serviceMode),
                      ),
                      ConnectPill(
                        icon: p.acceptingRequests
                            ? Icons.event_available_outlined
                            : Icons.event_busy_outlined,
                        label: p.acceptingRequests
                            ? 'Disponível para novos atendimentos'
                            : 'Sem novos atendimentos no momento',
                        positive: p.acceptingRequests,
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
        if (p.description != null) ...[
          const SizedBox(height: OrbitSpacing.md),
          Text(
            p.description!,
            style: OrbitType.body.copyWith(color: palette.inkMuted),
          ),
        ],
        if (p.specialties.isNotEmpty || p.segments.isNotEmpty)
          _Section(
            title: 'Especialidades',
            child: Wrap(
              spacing: OrbitSpacing.xs,
              runSpacing: OrbitSpacing.xs,
              children: [
                for (final item in p.specialties)
                  ConnectPill(label: item.label, positive: true),
                for (final item in p.segments) ConnectPill(label: item.label),
              ],
            ),
          ),
        if (p.services.isNotEmpty)
          _Section(
            title: 'Serviços',
            child: Column(
              children: [
                for (final service in p.services) _ServiceCard(service),
              ],
            ),
          ),
        if (p.areas.isNotEmpty || hasStorefront)
          _Section(
            title: 'Onde atende',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final store in p.storefronts)
                  _Line(
                    icon: Icons.storefront_outlined,
                    text: store.address == null
                        ? store.label
                        : '${store.label} · ${store.address}',
                  ),
                for (final area in p.areas)
                  _Line(
                    icon: Icons.radar_outlined,
                    text: connectAreaLabel(area),
                  ),
              ],
            ),
          ),
        _Section(title: 'Horários', child: _Hours(p.hours)),
        if (p.certifications.isNotEmpty)
          _Section(
            title: 'Certificações',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final item in p.certifications)
                  _Line(
                    icon: item.verified
                        ? Icons.verified_outlined
                        : Icons.workspace_premium_outlined,
                    text: [
                      item.title,
                      if (item.issuer != null) item.issuer!,
                    ].join(' · '),
                    caption: item.verified
                        ? 'Verificada pelo Orbit'
                        : 'Declarada pela empresa — não verificada pelo Orbit',
                  ),
              ],
            ),
          ),
        const SizedBox(height: OrbitSpacing.lg),
        Text(
          'As informações deste perfil são publicadas pela própria empresa.',
          textAlign: TextAlign.center,
          style: OrbitType.caption.copyWith(color: palette.inkSubtle),
        ),
      ],
    );
  }
}

class _Section extends StatelessWidget {
  const _Section({required this.title, required this.child});
  final String title;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Padding(
      padding: const EdgeInsets.only(top: OrbitSpacing.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: OrbitType.sectionTitle.copyWith(color: palette.ink),
          ),
          const SizedBox(height: OrbitSpacing.sm),
          child,
        ],
      ),
    );
  }
}

class _ServiceCard extends StatelessWidget {
  const _ServiceCard(this.service);
  final ConnectPublicService service;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final s = service;
    final price = s.priceFromCents == null
        ? s.commercialMode.label
        : '${s.commercialMode.label} · ${connectMoney(s.priceFromCents!)}';
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: OrbitSpacing.sm),
      padding: const EdgeInsets.all(OrbitSpacing.ms),
      decoration: BoxDecoration(
        color: palette.surface,
        borderRadius: OrbitRadius.card,
        border: Border.all(color: palette.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(s.label, style: OrbitType.label.copyWith(color: palette.ink)),
          const SizedBox(height: 2),
          Text(price, style: OrbitType.caption.copyWith(color: palette.accent)),
          if (s.description != null) ...[
            const SizedBox(height: OrbitSpacing.xs),
            Text(
              s.description!,
              style: OrbitType.body.copyWith(color: palette.inkMuted),
            ),
          ],
          if (s.equipmentTypes.isNotEmpty) ...[
            const SizedBox(height: OrbitSpacing.xs),
            Text(
              s.equipmentTypes.map((item) => item.label).join(' · '),
              style: OrbitType.caption.copyWith(color: palette.inkSubtle),
            ),
          ],
          if (s.conditions != null) ...[
            const SizedBox(height: OrbitSpacing.xs),
            Text(
              'Condições: ${s.conditions!}',
              style: OrbitType.caption.copyWith(color: palette.inkSubtle),
            ),
          ],
        ],
      ),
    );
  }
}

class _Hours extends StatelessWidget {
  const _Hours(this.hours);
  final ConnectHours hours;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    if (hours.weekly.isEmpty && !hours.emergency24h) {
      return Text(
        'Horários não informados.',
        style: OrbitType.body.copyWith(color: palette.inkSubtle),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final entry in hours.weekly)
          Padding(
            padding: const EdgeInsets.only(bottom: 2),
            child: Row(
              children: [
                SizedBox(
                  width: 96,
                  child: Text(
                    connectWeekdayLabels[entry.day] ?? entry.day,
                    style: OrbitType.body.copyWith(color: palette.inkMuted),
                  ),
                ),
                Text(
                  '${entry.opens} – ${entry.closes}',
                  style: OrbitType.body.copyWith(color: palette.ink),
                ),
              ],
            ),
          ),
        if (hours.emergency24h)
          const _Line(
            icon: Icons.emergency_outlined,
            text: 'Atende emergências 24 horas',
          ),
        if (hours.note != null)
          Text(
            hours.note!,
            style: OrbitType.caption.copyWith(color: palette.inkSubtle),
          ),
      ],
    );
  }
}

class _Line extends StatelessWidget {
  const _Line({required this.icon, required this.text, this.caption});
  final IconData icon;
  final String text;
  final String? caption;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Padding(
      padding: const EdgeInsets.only(bottom: OrbitSpacing.sm),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 18, color: palette.accent),
          const SizedBox(width: OrbitSpacing.sm),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(text, style: OrbitType.body.copyWith(color: palette.ink)),
                if (caption != null)
                  Text(
                    caption!,
                    style: OrbitType.caption.copyWith(color: palette.inkSubtle),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class ConnectPill extends StatelessWidget {
  const ConnectPill({
    super.key,
    required this.label,
    this.icon,
    this.positive = false,
  });

  final String label;
  final IconData? icon;
  final bool positive;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final ink = positive ? palette.accentStrong : palette.inkMuted;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: positive ? palette.accentSoft : palette.surfaceMuted,
        borderRadius: OrbitRadius.pill,
        border: Border.all(color: palette.border),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: 14, color: ink),
            const SizedBox(width: 4),
          ],
          Flexible(
            child: Text(
              label,
              overflow: TextOverflow.ellipsis,
              style: OrbitType.caption.copyWith(color: ink),
            ),
          ),
        ],
      ),
    );
  }
}

/// Logo da empresa, ou as iniciais na cor da marca quando não há logo.
class ConnectBrandMark extends StatelessWidget {
  const ConnectBrandMark({
    super.key,
    required this.name,
    required this.logoUrl,
    required this.brandColor,
    this.size = 48,
  });

  final String name;
  final String? logoUrl;
  final String? brandColor;
  final double size;

  static Color? parseColor(String? hex) {
    if (hex == null || !RegExp(r'^#[0-9A-Fa-f]{6}$').hasMatch(hex)) {
      return null;
    }
    return Color(int.parse('FF${hex.substring(1)}', radix: 16));
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final color = parseColor(brandColor) ?? palette.accent;
    final initials = name
        .split(RegExp(r'\s+'))
        .where((part) => part.isNotEmpty)
        .take(2)
        .map((part) => part[0].toUpperCase())
        .join();
    final fallback = Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(size / 4),
      ),
      child: Text(
        initials.isEmpty ? '•' : initials,
        style: OrbitType.label.copyWith(
          color: Colors.white,
          fontSize: size / 2.8,
        ),
      ),
    );
    final url = logoUrl;
    if (url == null) return fallback;
    return ClipRRect(
      borderRadius: BorderRadius.circular(size / 4),
      child: Container(
        width: size,
        height: size,
        color: palette.surface,
        child: Image.network(
          url,
          fit: BoxFit.contain,
          errorBuilder: (_, _, _) => fallback,
        ),
      ),
    );
  }
}
