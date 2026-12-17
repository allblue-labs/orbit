/// Explorar — mapa em tela cheia, folha inferior e acesso profissional.
///
/// Estados cobertos: carregando o mapa, mapa indisponível (sem token, sem
/// rede ou erro de estilo), sem resultados na região e localização negada.
/// Em todos eles a navegação manual por cidade continua funcionando.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import 'package:go_router/go_router.dart';

import '../../../app/providers.dart';
import '../../../core/contracts/party_contracts.dart';
import '../../../core/location/location_service.dart';
import '../../../core/routing/orbit_router.dart' show OrbitRoutes;
import '../../../core/theme/orbit_theme.dart';
import '../../authentication/domain/session.dart';
import '../application/connect_availability.dart';
import '../application/party_controller.dart';
import '../data/connect_areas.dart';
import 'connect_map.dart';
import 'connect_shell.dart';

const _areaKey = 'orbit.connect.area';

enum _MapPhase { loading, ready, unavailable }

class ExploreScreen extends ConsumerStatefulWidget {
  const ExploreScreen({super.key});

  @override
  ConsumerState<ExploreScreen> createState() => _ExploreScreenState();
}

class _ExploreScreenState extends ConsumerState<ExploreScreen> {
  final _sheet = DraggableScrollableController();
  ConnectMapController? _map;
  late _MapPhase _phase = ref.read(connectMapConfiguredProvider)
      ? _MapPhase.loading
      : _MapPhase.unavailable;
  LocationUnavailableReason? _locationProblem;
  bool _locating = false;
  int _mapGeneration = 0;
  late ConnectArea _area = _initialArea();

  ConnectArea _initialArea() {
    final party = ref.read(partyControllerProvider);
    final remembered = party is PartyActive
        ? party.me.homeAreaCode
        : ref.read(sharedPreferencesProvider).getString(_areaKey);
    return connectAreaByCode(remembered) ?? connectDefaultArea;
  }

  @override
  void initState() {
    super.initState();
    _sheet.addListener(_syncOrnaments);
  }

  @override
  void dispose() {
    _sheet.removeListener(_syncOrnaments);
    _sheet.dispose();
    super.dispose();
  }

  /// Logo e atribuição da Mapbox ficam sempre acima da folha recolhida.
  void _syncOrnaments() {
    final map = _map;
    if (map == null || !_sheet.isAttached) return;
    final height = MediaQuery.sizeOf(context).height;
    final inset = (_sheet.size.clamp(0.0, 0.5) * height) + 8;
    map.setBottomInset(inset);
  }

  void _onMapReady(ConnectMapController controller) {
    setState(() {
      _map = controller;
      _phase = _MapPhase.ready;
    });
    controller.showPoints(const []);
    _syncOrnaments();
  }

  void _retryMap() => setState(() {
    _phase = ref.read(connectMapConfiguredProvider)
        ? _MapPhase.loading
        : _MapPhase.unavailable;
    _mapGeneration++;
  });

  Future<void> _locate() async {
    setState(() => _locating = true);
    final result = await ref.read(locationServiceProvider).currentPosition();
    if (!mounted) return;
    setState(() {
      _locating = false;
      _locationProblem = switch (result) {
        LocationUnavailable(:final reason) => reason,
        LocationAvailable() => null,
      };
    });
    if (result case LocationAvailable(:final point)) {
      await _map?.showUserLocation(true);
      await _map?.moveTo(point.latitude, point.longitude, zoom: 13);
    }
  }

  Future<void> _chooseArea() async {
    final area = await showModalBottomSheet<ConnectArea>(
      context: context,
      useRootNavigator: true,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => const _AreaPicker(),
    );
    if (area == null || !mounted) return;
    setState(() {
      _area = area;
      _locationProblem = null;
    });
    await ref.read(sharedPreferencesProvider).setString(_areaKey, area.code);
    // Só grava no servidor se já houver sessão: escolher cidade não cria uma.
    if (ref.read(partyControllerProvider) is PartyActive) {
      try {
        await ref
            .read(partyControllerProvider.notifier)
            .saveHomeArea(area.code);
      } on Object {
        // A escolha local já vale; o servidor sincroniza na próxima vez.
      }
    }
    await _map?.moveTo(area.latitude, area.longitude, zoom: 11);
  }

  String _styleUri(ConnectConfig config) {
    final party = ref.watch(partyControllerProvider);
    final preference = party is PartyActive
        ? party.me.mapTheme
        : MapThemePreference.system;
    final dark = switch (preference) {
      MapThemePreference.dark => true,
      MapThemePreference.light => false,
      MapThemePreference.system =>
        MediaQuery.platformBrightnessOf(context) == Brightness.dark,
    };
    return dark ? config.darkStyle : config.lightStyle;
  }

  @override
  Widget build(BuildContext context) {
    final availability = ref.watch(connectAvailabilityProvider);
    final config = availability is ConnectEnabled ? availability.config : null;
    final palette = context.orbit;
    final buildMap = ref.watch(connectMapBuilderProvider);
    final topInset = MediaQuery.paddingOf(context).top;

    return Scaffold(
      backgroundColor: palette.surfaceSunken,
      body: Stack(
        children: [
          Positioned.fill(
            child: switch ((_phase, config)) {
              (_MapPhase.unavailable, _) || (_, null) => const _MapBackdrop(),
              (_, final ConnectConfig config) => KeyedSubtree(
                key: ValueKey(_mapGeneration),
                child: buildMap(
                  styleUri: _styleUri(config),
                  latitude: _area.latitude,
                  longitude: _area.longitude,
                  zoom: identical(_area, connectDefaultArea) ? 3.4 : 11,
                  onReady: _onMapReady,
                  onUnavailable: () {
                    if (mounted) setState(() => _phase = _MapPhase.unavailable);
                  },
                ),
              ),
            },
          ),
          Positioned(
            top: topInset + OrbitSpacing.ms,
            left: OrbitSpacing.md,
            right: OrbitSpacing.md,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: _SearchPill(
                        onTap: () => _sheet.animateTo(
                          0.62,
                          duration: const Duration(milliseconds: 260),
                          curve: Curves.easeOut,
                        ),
                      ),
                    ),
                    const SizedBox(width: OrbitSpacing.sm),
                    const _ProfessionalAccessButton(),
                  ],
                ),
                if (_phase == _MapPhase.loading)
                  const _MapNotice(
                    icon: Icons.map_outlined,
                    title: 'Carregando o mapa…',
                    busy: true,
                  ),
                if (_phase == _MapPhase.unavailable)
                  _MapNotice(
                    icon: Icons.cloud_off_outlined,
                    title: 'Mapa indisponível no momento',
                    description:
                        'Você ainda pode escolher uma cidade e continuar.',
                    actionLabel: 'Tentar novamente',
                    onAction: _retryMap,
                  ),
                if (_locationProblem != null)
                  _MapNotice(
                    icon: Icons.location_disabled_outlined,
                    title:
                        _locationProblem ==
                            LocationUnavailableReason.serviceDisabled
                        ? 'Localização do aparelho desligada'
                        : 'Sem acesso à localização',
                    description: 'Escolha uma cidade para navegar no mapa.',
                    actionLabel:
                        _locationProblem ==
                            LocationUnavailableReason.permissionDeniedForever
                        ? 'Abrir ajustes'
                        : 'Escolher cidade',
                    onAction:
                        _locationProblem ==
                            LocationUnavailableReason.permissionDeniedForever
                        ? Geolocator.openAppSettings
                        : _chooseArea,
                  ),
              ],
            ),
          ),
          LayoutBuilder(
            builder: (context, constraints) {
              // Recolhida, a folha ainda mostra alça, título, cidade e o
              // botão de localização inteiros acima da barra flutuante — a
              // fração depende da altura e da área segura de cada aparelho.
              final collapsed =
                  ((MediaQuery.paddingOf(context).bottom +
                              connectNavigationReserve +
                              exploreSheetPeek) /
                          constraints.maxHeight)
                      .clamp(0.2, 0.28);
              return DraggableScrollableSheet(
                controller: _sheet,
                minChildSize: collapsed,
                initialChildSize: 0.3,
                maxChildSize: 0.86,
                snap: true,
                snapSizes: const [0.3, 0.62],
                builder: (context, scroll) => _ExploreSheet(
                  scrollController: scroll,
                  area: _area,
                  locating: _locating,
                  onLocate: _phase == _MapPhase.ready ? _locate : null,
                  onChooseArea: _chooseArea,
                ),
              );
            },
          ),
        ],
      ),
    );
  }
}

class _SearchPill extends StatelessWidget {
  const _SearchPill({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Material(
      color: palette.surface,
      elevation: 0,
      shape: StadiumBorder(side: BorderSide(color: palette.border)),
      shadowColor: Colors.transparent,
      child: InkWell(
        customBorder: const StadiumBorder(),
        onTap: onTap,
        child: Container(
          height: 52,
          padding: const EdgeInsets.symmetric(horizontal: OrbitSpacing.md),
          decoration: const BoxDecoration(boxShadow: OrbitShadow.raised),
          child: Row(
            children: [
              Icon(Icons.search, color: palette.inkSubtle),
              const SizedBox(width: OrbitSpacing.sm),
              Expanded(
                child: Text(
                  'Buscar serviços perto de você',
                  overflow: TextOverflow.ellipsis,
                  style: OrbitType.body.copyWith(color: palette.inkSubtle),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// O acesso profissional fica à vista, no topo do mapa. Com sessão da equipe,
/// vira atalho direto para o workspace.
class _ProfessionalAccessButton extends ConsumerWidget {
  const _ProfessionalAccessButton();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final palette = context.orbit;
    final signedIn = ref.watch(authControllerProvider) is AuthAuthenticated;
    return Semantics(
      button: true,
      label: signedIn ? 'Abrir meu workspace' : 'Acesso profissional',
      excludeSemantics: true,
      child: Material(
        color: palette.ink,
        shape: const StadiumBorder(),
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: () =>
              context.go(signedIn ? OrbitRoutes.home : OrbitRoutes.login),
          child: SizedBox(
            height: 52,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: OrbitSpacing.md),
              child: Row(
                children: [
                  Icon(
                    signedIn
                        ? Icons.space_dashboard_outlined
                        : Icons.work_outline,
                    color: Colors.white,
                    size: 20,
                  ),
                  const SizedBox(width: OrbitSpacing.sm),
                  Text(
                    signedIn ? 'Workspace' : 'Sou profissional',
                    style: OrbitType.label.copyWith(color: Colors.white),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _MapNotice extends StatelessWidget {
  const _MapNotice({
    required this.icon,
    required this.title,
    this.description,
    this.actionLabel,
    this.onAction,
    this.busy = false,
  });

  final IconData icon;
  final String title;
  final String? description;
  final String? actionLabel;
  final VoidCallback? onAction;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Padding(
      padding: const EdgeInsets.only(top: OrbitSpacing.sm),
      child: Container(
        padding: const EdgeInsets.all(OrbitSpacing.ms),
        decoration: BoxDecoration(
          color: palette.surface,
          borderRadius: OrbitRadius.card,
          border: Border.all(color: palette.border),
          boxShadow: OrbitShadow.card,
        ),
        child: Row(
          children: [
            if (busy)
              const SizedBox.square(
                dimension: 20,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            else
              Icon(icon, color: palette.inkMuted),
            const SizedBox(width: OrbitSpacing.ms),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: OrbitType.label.copyWith(color: palette.ink),
                  ),
                  if (description != null)
                    Text(
                      description!,
                      style: OrbitType.caption.copyWith(
                        color: palette.inkSubtle,
                      ),
                    ),
                ],
              ),
            ),
            if (actionLabel != null)
              TextButton(onPressed: onAction, child: Text(actionLabel!)),
          ],
        ),
      ),
    );
  }
}

/// Fundo quando não há mapa: neutro, com a malha discreta de um mapa.
class _MapBackdrop extends StatelessWidget {
  const _MapBackdrop();

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [palette.accentSoft, palette.surfaceSunken],
        ),
      ),
      child: CustomPaint(painter: _GridPainter(palette.border)),
    );
  }
}

class _GridPainter extends CustomPainter {
  _GridPainter(this.color);
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..strokeWidth = 1;
    for (double x = 0; x < size.width; x += 48) {
      canvas.drawLine(Offset(x, 0), Offset(x, size.height), paint);
    }
    for (double y = 0; y < size.height; y += 48) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), paint);
    }
  }

  @override
  bool shouldRepaint(_GridPainter oldDelegate) => oldDelegate.color != color;
}

/// Altura do conteúdo que a folha recolhida mantém visível: alça, título com
/// o botão de localização e a linha da cidade.
const exploreSheetPeek = 84.0;

class _ExploreSheet extends StatelessWidget {
  const _ExploreSheet({
    required this.scrollController,
    required this.area,
    required this.locating,
    required this.onLocate,
    required this.onChooseArea,
  });

  final ScrollController scrollController;
  final ConnectArea area;
  final bool locating;
  final VoidCallback? onLocate;
  final VoidCallback onChooseArea;

  static const _categories = [
    (Icons.ac_unit, 'Ar-condicionado'),
    (Icons.kitchen_outlined, 'Refrigeração'),
    (Icons.bolt_outlined, 'Elétrica'),
    (Icons.plumbing_outlined, 'Hidráulica'),
    (Icons.build_outlined, 'Manutenção'),
  ];

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: palette.surface,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        boxShadow: const [
          BoxShadow(
            color: Color(0x1F171F30),
            blurRadius: 24,
            offset: Offset(0, -4),
          ),
        ],
      ),
      // O conteúdo termina acima da barra flutuante: a faixa sob ela (e sob a
      // área segura) mostra só a superfície da folha, nunca texto cortado.
      child: Padding(
        padding: EdgeInsets.only(
          bottom:
              MediaQuery.paddingOf(context).bottom + connectNavigationReserve,
        ),
        child: ClipRect(
          child: ListView(
            controller: scrollController,
            padding: const EdgeInsets.fromLTRB(
              OrbitSpacing.md,
              OrbitSpacing.sm,
              OrbitSpacing.md,
              OrbitSpacing.md,
            ),
            children: [
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: palette.borderStrong,
                    borderRadius: OrbitRadius.pill,
                  ),
                ),
              ),
              const SizedBox(height: OrbitSpacing.ms),
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Serviços por perto',
                          style: OrbitType.sectionTitle.copyWith(
                            color: palette.ink,
                          ),
                        ),
                        const SizedBox(height: 2),
                        InkWell(
                          onTap: onChooseArea,
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                Icons.place_outlined,
                                size: 16,
                                color: palette.accent,
                              ),
                              const SizedBox(width: 4),
                              Text(
                                identical(area, connectDefaultArea)
                                    ? 'Escolher cidade'
                                    : area.label,
                                style: OrbitType.label.copyWith(
                                  color: palette.accent,
                                ),
                              ),
                              Icon(
                                Icons.expand_more,
                                size: 18,
                                color: palette.accent,
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                  IconButton.filledTonal(
                    tooltip: 'Usar minha localização',
                    onPressed: locating ? null : onLocate,
                    icon: locating
                        ? const SizedBox.square(
                            dimension: 18,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.my_location),
                  ),
                ],
              ),
              const SizedBox(height: OrbitSpacing.md),
              SizedBox(
                height: 40,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  itemCount: _categories.length,
                  separatorBuilder: (_, _) =>
                      const SizedBox(width: OrbitSpacing.sm),
                  itemBuilder: (_, index) => FilterChip(
                    avatar: Icon(_categories[index].$1, size: 18),
                    label: Text(_categories[index].$2),
                    selected: false,
                    onSelected: null,
                  ),
                ),
              ),
              const SizedBox(height: OrbitSpacing.lg),
              _NoResults(onChooseArea: onChooseArea),
            ],
          ),
        ),
      ),
    );
  }
}

/// Sem perfis publicados na região — é o estado real até o CN-02 abrir a
/// publicação de empresas. Nada aqui é inventado.
class _NoResults extends StatelessWidget {
  const _NoResults({required this.onChooseArea});
  final VoidCallback onChooseArea;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Column(
      children: [
        Container(
          width: 64,
          height: 64,
          decoration: BoxDecoration(
            color: palette.accentSoft,
            shape: BoxShape.circle,
          ),
          child: Icon(
            Icons.storefront_outlined,
            color: palette.accent,
            size: 28,
          ),
        ),
        const SizedBox(height: OrbitSpacing.ms),
        Text(
          'Nenhuma empresa publicada por aqui ainda',
          textAlign: TextAlign.center,
          style: OrbitType.itemTitle.copyWith(color: palette.ink),
        ),
        const SizedBox(height: OrbitSpacing.xs),
        Text(
          'Empresas verificadas do Orbit vão aparecer no mapa em breve. Enquanto isso, explore outras cidades.',
          textAlign: TextAlign.center,
          style: OrbitType.body.copyWith(color: palette.inkSubtle),
        ),
        const SizedBox(height: OrbitSpacing.md),
        OutlinedButton.icon(
          onPressed: onChooseArea,
          icon: const Icon(Icons.travel_explore),
          label: const Text('Explorar outra cidade'),
        ),
      ],
    );
  }
}

class _AreaPicker extends StatefulWidget {
  const _AreaPicker();

  @override
  State<_AreaPicker> createState() => _AreaPickerState();
}

class _AreaPickerState extends State<_AreaPicker> {
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final areas = searchConnectAreas(_query);
    final palette = context.orbit;
    return SizedBox(
      height: MediaQuery.sizeOf(context).height * 0.75,
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: OrbitSpacing.md),
            child: TextField(
              autofocus: false,
              decoration: const InputDecoration(
                prefixIcon: Icon(Icons.search),
                hintText: 'Buscar cidade',
              ),
              onChanged: (value) => setState(() => _query = value),
            ),
          ),
          const SizedBox(height: OrbitSpacing.sm),
          Expanded(
            child: areas.isEmpty
                ? Center(
                    child: Text(
                      'Nenhuma cidade com esse nome na lista.',
                      style: OrbitType.body.copyWith(color: palette.inkSubtle),
                    ),
                  )
                : ListView.builder(
                    itemCount: areas.length,
                    itemBuilder: (context, index) => ListTile(
                      leading: const Icon(Icons.location_city_outlined),
                      title: Text(areas[index].name),
                      subtitle: Text(areas[index].state),
                      onTap: () => Navigator.of(context).pop(areas[index]),
                    ),
                  ),
          ),
        ],
      ),
    );
  }
}
