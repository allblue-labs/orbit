/// Assistente "Solicitar serviço" a partir do perfil de uma empresa (CN-03).
///
/// Bottom sheet em etapas: serviço → informações do serviço (formulário da
/// categoria) → descrição com aviso de privacidade → fotos opcionais → local
/// (pino no mapa ou GPS de até 100 m, mais o bairro digitado) → revisão →
/// confirmação com protocolo.
///
/// Sem conta: a sessão de visitante nasce no primeiro envio. O local exato
/// fica só com o consumidor; a empresa vê o bairro e uma região aproximada.
/// Sem geocodificação, sem serviço externo de endereço.
library;

import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../../../../app/providers.dart';
import '../../../../core/contracts/connect_directory_contracts.dart';
import '../../../../core/contracts/connect_request_contracts.dart';
import '../../../../core/errors/orbit_exception.dart';
import '../../../../core/location/location_service.dart';
import '../../../../core/theme/orbit_theme.dart';
import '../../application/connect_availability.dart';
import '../../data/connect_areas.dart';
import '../../data/connect_request_repository.dart';
import '../connect_map.dart';
import '../connect_shell.dart' show ConnectThemeScope;

/// Abre o assistente. Devolve a solicitação enviada, se houve envio.
Future<ConnectServiceRequest?> openConnectRequestWizard(
  BuildContext context,
  ConnectPublicProfile profile,
) => showModalBottomSheet<ConnectServiceRequest>(
  context: context,
  useRootNavigator: true,
  isScrollControlled: true,
  useSafeArea: true,
  showDragHandle: true,
  backgroundColor: context.orbit.surface,
  builder: (_) => ConnectThemeScope(
    child: FractionallySizedBox(
      heightFactor: 0.94,
      child: ConnectRequestWizard(profile: profile),
    ),
  ),
);

enum _Step { service, details, description, photos, place, review, done }

const _titles = {
  _Step.service: 'Qual serviço?',
  _Step.details: 'Sobre o serviço',
  _Step.description: 'Descreva o que precisa',
  _Step.photos: 'Fotos (opcional)',
  _Step.place: 'Onde será o atendimento',
  _Step.review: 'Revise antes de enviar',
  _Step.done: 'Solicitação enviada',
};

class ConnectRequestWizard extends ConsumerStatefulWidget {
  const ConnectRequestWizard({super.key, required this.profile});
  final ConnectPublicProfile profile;

  @override
  ConsumerState<ConnectRequestWizard> createState() =>
      _ConnectRequestWizardState();
}

class _ConnectRequestWizardState extends ConsumerState<ConnectRequestWizard> {
  _Step step = _Step.service;
  late final ConnectRequestDraft draft = ConnectRequestDraft(
    targetSlug: widget.profile.slug,
    serviceCode: widget.profile.services.length == 1
        ? widget.profile.services.first.code
        : '',
  );
  final List<Uint8List> photos = [];
  final _description = TextEditingController();
  final _locality = TextEditingController();
  bool sending = false;
  String? error;
  bool locating = false;

  /// O que já foi gravado no servidor, para um novo toque não duplicar.
  ConnectServiceRequest? created;
  int photosSent = 0;
  final String createKey = newIdempotencyKey();
  final String submitKey = newIdempotencyKey();

  ConnectPublicService? get service {
    for (final item in widget.profile.services) {
      if (item.code == draft.serviceCode) return item;
    }
    return null;
  }

  @override
  void dispose() {
    _description.dispose();
    _locality.dispose();
    super.dispose();
  }

  List<RequestFormField> _fields(ConnectRequestForms forms) =>
      forms.fieldsFor(service?.category?.code);

  bool _canAdvance(ConnectRequestForms forms) => switch (step) {
    _Step.service => service != null,
    _Step.details => _fields(forms).every(
      (field) =>
          !field.required ||
          (field.kind == 'MULTI'
              ? (draft.details[field.key] as List?)?.isNotEmpty == true
              : draft.details[field.key] != null),
    ),
    _Step.description => _description.text.trim().length >= 20,
    _Step.photos => true,
    _Step.place => draft.site != null && _locality.text.trim().length >= 3,
    _Step.review => !sending,
    _Step.done => true,
  };

  void _next(ConnectRequestForms forms) {
    if (!_canAdvance(forms)) return;
    if (step == _Step.review) {
      _send();
      return;
    }
    setState(() {
      error = null;
      step = _Step.values[step.index + 1];
    });
  }

  void _back() {
    if (step == _Step.service || step == _Step.done) {
      Navigator.of(context).pop(created);
      return;
    }
    setState(() {
      error = null;
      step = _Step.values[step.index - 1];
    });
  }

  /// Cria (uma vez), anexa as fotos que faltam e envia. Repetir depois de
  /// uma falha retoma de onde parou, com as mesmas chaves.
  Future<void> _send() async {
    final repo = ref.read(connectRequestRepositoryProvider);
    draft
      ..description = _description.text
      ..locality = _locality.text;
    setState(() {
      sending = true;
      error = null;
    });
    try {
      var request = created ?? await repo.create(draft, createKey);
      created = request;
      while (photosSent < photos.length) {
        request = await repo.addPhoto(request, photos[photosSent]);
        photosSent += 1;
        created = request;
      }
      request = await repo.submit(request, submitKey);
      created = request;
      ref.invalidate(connectRequestsProvider);
      if (!mounted) return;
      setState(() {
        sending = false;
        step = _Step.done;
      });
    } on OrbitException catch (failure) {
      if (!mounted) return;
      setState(() {
        sending = false;
        error = failure.isOffline
            ? 'Sem conexão. Seus dados continuam aqui; tente de novo quando a internet voltar.'
            : _withWait(failure);
      });
    } on Object {
      if (!mounted) return;
      setState(() {
        sending = false;
        error = 'Não foi possível enviar agora. Tente novamente.';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final forms = ref.watch(connectRequestFormsProvider);
    return forms.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (failure, _) => _Notice(
        icon: Icons.cloud_off_outlined,
        text: failure is OrbitException && failure.isOffline
            ? 'Sem conexão. Conecte-se para solicitar o serviço.'
            : 'Não foi possível abrir o formulário agora.',
        action: 'Tentar novamente',
        onAction: () => ref.invalidate(connectRequestFormsProvider),
      ),
      data: (forms) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(
              OrbitSpacing.md,
              0,
              OrbitSpacing.md,
              OrbitSpacing.sm,
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  widget.profile.displayName,
                  style: OrbitType.caption.copyWith(color: palette.inkSubtle),
                ),
                const SizedBox(height: 2),
                Text(
                  _titles[step]!,
                  style: OrbitType.screenTitle.copyWith(color: palette.ink),
                ),
                if (step != _Step.done) ...[
                  const SizedBox(height: OrbitSpacing.sm),
                  LinearProgressIndicator(
                    value: (step.index + 1) / (_Step.values.length - 1),
                    minHeight: 4,
                    borderRadius: OrbitRadius.pill,
                    backgroundColor: palette.surfaceSunken,
                  ),
                ],
              ],
            ),
          ),
          Expanded(child: _body(forms)),
          if (error != null)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: OrbitSpacing.md),
              child: _Banner(text: error!),
            ),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.all(OrbitSpacing.md),
              child: step == _Step.done
                  ? FilledButton(
                      onPressed: () => Navigator.of(context).pop(created),
                      child: const Text('Concluir'),
                    )
                  : Row(
                      children: [
                        Expanded(
                          child: OutlinedButton(
                            onPressed: sending ? null : _back,
                            child: Text(
                              step == _Step.service ? 'Cancelar' : 'Voltar',
                            ),
                          ),
                        ),
                        const SizedBox(width: OrbitSpacing.sm),
                        Expanded(
                          flex: 2,
                          child: FilledButton(
                            onPressed: _canAdvance(forms) && !sending
                                ? () => _next(forms)
                                : null,
                            child: sending
                                ? const SizedBox.square(
                                    dimension: 18,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                    ),
                                  )
                                : Text(
                                    step == _Step.review
                                        ? 'Enviar solicitação'
                                        : 'Continuar',
                                  ),
                          ),
                        ),
                      ],
                    ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _body(ConnectRequestForms forms) => ListView(
    padding: const EdgeInsets.symmetric(horizontal: OrbitSpacing.md),
    children: switch (step) {
      _Step.service => _serviceStep(),
      _Step.details => _detailsStep(forms),
      _Step.description => _descriptionStep(forms),
      _Step.photos => _photosStep(forms),
      _Step.place => _placeStep(),
      _Step.review => _reviewStep(forms),
      _Step.done => _doneStep(),
    },
  );

  List<Widget> _serviceStep() {
    final palette = context.orbit;
    final chosen = service;
    return [
      for (final item in widget.profile.services)
        Padding(
          padding: const EdgeInsets.only(bottom: OrbitSpacing.sm),
          child: _ChoiceCard(
            selected: item.code == draft.serviceCode,
            title: item.label,
            subtitle: item.category?.label,
            onTap: () => setState(() {
              draft
                ..serviceCode = item.code
                ..equipmentType = item.equipmentTypes.length == 1
                    ? item.equipmentTypes.first.code
                    : null
                ..details.clear();
            }),
          ),
        ),
      if (chosen != null && chosen.equipmentTypes.isNotEmpty) ...[
        const SizedBox(height: OrbitSpacing.sm),
        Text(
          'Equipamento',
          style: OrbitType.itemTitle.copyWith(color: palette.ink),
        ),
        const SizedBox(height: OrbitSpacing.xs),
        Wrap(
          spacing: OrbitSpacing.xs,
          runSpacing: OrbitSpacing.xs,
          children: [
            for (final equipment in chosen.equipmentTypes)
              ChoiceChip(
                label: Text(equipment.label),
                selected: draft.equipmentType == equipment.code,
                onSelected: (_) =>
                    setState(() => draft.equipmentType = equipment.code),
              ),
          ],
        ),
      ],
      if (chosen != null) ...[
        const SizedBox(height: OrbitSpacing.md),
        Row(
          children: [
            Expanded(
              child: Text(
                'Quantidade de equipamentos',
                style: OrbitType.body.copyWith(color: palette.ink),
              ),
            ),
            IconButton(
              tooltip: 'Menos',
              onPressed: draft.equipmentCount > 1
                  ? () => setState(() => draft.equipmentCount -= 1)
                  : null,
              icon: const Icon(Icons.remove_circle_outline),
            ),
            Text(
              '${draft.equipmentCount}',
              style: OrbitType.itemTitle.copyWith(color: palette.ink),
            ),
            IconButton(
              tooltip: 'Mais',
              onPressed: draft.equipmentCount < 50
                  ? () => setState(() => draft.equipmentCount += 1)
                  : null,
              icon: const Icon(Icons.add_circle_outline),
            ),
          ],
        ),
      ],
    ];
  }

  List<Widget> _detailsStep(ConnectRequestForms forms) {
    final palette = context.orbit;
    return [
      for (final field in _fields(forms)) ...[
        Text(
          field.required ? field.label : '${field.label} (opcional)',
          style: OrbitType.itemTitle.copyWith(color: palette.ink),
        ),
        const SizedBox(height: OrbitSpacing.xs),
        if (field.kind == 'BOOLEAN')
          SwitchListTile.adaptive(
            contentPadding: EdgeInsets.zero,
            title: Text(
              'Sim',
              style: OrbitType.body.copyWith(color: palette.ink),
            ),
            value: draft.details[field.key] == true,
            onChanged: (value) =>
                setState(() => draft.details[field.key] = value),
          )
        else
          Wrap(
            spacing: OrbitSpacing.xs,
            runSpacing: OrbitSpacing.xs,
            children: [
              for (final option in field.options)
                field.kind == 'MULTI'
                    ? FilterChip(
                        label: Text(option.label),
                        selected:
                            (draft.details[field.key] as List?)?.contains(
                              option.code,
                            ) ==
                            true,
                        onSelected: (on) => setState(() {
                          final values = [
                            ...((draft.details[field.key] as List?) ??
                                const []),
                          ];
                          on
                              ? values.add(option.code)
                              : values.remove(option.code);
                          if (values.isEmpty) {
                            draft.details.remove(field.key);
                          } else {
                            draft.details[field.key] = values;
                          }
                        }),
                      )
                    : ChoiceChip(
                        label: Text(option.label),
                        selected: draft.details[field.key] == option.code,
                        onSelected: (_) => setState(
                          () => draft.details[field.key] = option.code,
                        ),
                      ),
            ],
          ),
        const SizedBox(height: OrbitSpacing.md),
      ],
    ];
  }

  List<Widget> _descriptionStep(ConnectRequestForms forms) {
    final palette = context.orbit;
    final length = _description.text.trim().length;
    return [
      _Privacy(text: forms.privacyNotice),
      const SizedBox(height: OrbitSpacing.md),
      TextField(
        controller: _description,
        minLines: 5,
        maxLines: 10,
        maxLength: 2000,
        textCapitalization: TextCapitalization.sentences,
        onChanged: (_) => setState(() {}),
        decoration: const InputDecoration(
          hintText:
              'Ex.: o split da sala parou de gelar e faz barulho ao ligar. '
              'Prefiro atendimento pela manhã.',
          border: OutlineInputBorder(),
        ),
      ),
      if (length < 20)
        Text(
          'Escreva pelo menos 20 caracteres.',
          style: OrbitType.caption.copyWith(color: palette.inkSubtle),
        ),
    ];
  }

  List<Widget> _photosStep(ConnectRequestForms forms) {
    final palette = context.orbit;
    final room = forms.maxAttachments - photos.length;
    return [
      Text(
        'Fotos ajudam a empresa a entender o serviço. Mostre só o '
        'equipamento: sem pessoas, documentos ou fachada.',
        style: OrbitType.body.copyWith(color: palette.inkMuted),
      ),
      const SizedBox(height: OrbitSpacing.md),
      Wrap(
        spacing: OrbitSpacing.sm,
        runSpacing: OrbitSpacing.sm,
        children: [
          for (var index = 0; index < photos.length; index++)
            Stack(
              children: [
                ClipRRect(
                  borderRadius: OrbitRadius.card,
                  child: Image.memory(
                    photos[index],
                    width: 96,
                    height: 96,
                    fit: BoxFit.cover,
                  ),
                ),
                if (index >= photosSent)
                  Positioned(
                    right: 0,
                    top: 0,
                    child: IconButton.filledTonal(
                      tooltip: 'Remover foto',
                      iconSize: 16,
                      onPressed: () => setState(() => photos.removeAt(index)),
                      icon: const Icon(Icons.close),
                    ),
                  ),
              ],
            ),
          if (room > 0) ...[
            _PhotoButton(
              icon: Icons.photo_camera_outlined,
              label: 'Câmera',
              onTap: () => _pick(ImageSource.camera),
            ),
            _PhotoButton(
              icon: Icons.photo_library_outlined,
              label: 'Galeria',
              onTap: () => _pick(ImageSource.gallery),
            ),
          ],
        ],
      ),
      const SizedBox(height: OrbitSpacing.sm),
      Text(
        'Até ${forms.maxAttachments} fotos. Removemos a localização e os '
        'dados da câmera antes de guardar.',
        style: OrbitType.caption.copyWith(color: palette.inkSubtle),
      ),
    ];
  }

  Future<void> _pick(ImageSource source) async {
    try {
      final picked = await ImagePicker().pickImage(
        source: source,
        maxWidth: 1600,
        maxHeight: 1600,
        imageQuality: 80,
      );
      if (picked == null || !mounted) return;
      final bytes = await picked.readAsBytes();
      prepareRequestPhoto(bytes);
      if (!mounted) return;
      setState(() => photos.add(bytes));
    } on Object {
      if (!mounted) return;
      setState(() => error = 'Não foi possível usar esta foto.');
    }
  }

  List<Widget> _placeStep() {
    final palette = context.orbit;
    final site = draft.site;
    return [
      Text(
        'Marque o local no mapa ou use a localização do aparelho. A empresa '
        'vê só o bairro e uma região aproximada (~1 km); o ponto exato fica '
        'com você.',
        style: OrbitType.body.copyWith(color: palette.inkMuted),
      ),
      const SizedBox(height: OrbitSpacing.md),
      SizedBox(
        height: 220,
        child: ClipRRect(
          borderRadius: OrbitRadius.card,
          child: _PinMap(
            initial: _initialCenter(),
            site: site,
            onPick: (latitude, longitude) => setState(
              () => draft.site = RequestSite(
                latitude: latitude,
                longitude: longitude,
                source: 'MAP_PIN',
              ),
            ),
          ),
        ),
      ),
      const SizedBox(height: OrbitSpacing.sm),
      OutlinedButton.icon(
        onPressed: locating ? null : _useDevice,
        icon: locating
            ? const SizedBox.square(
                dimension: 16,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            : const Icon(Icons.my_location),
        label: const Text('Usar minha localização'),
      ),
      if (site != null)
        Padding(
          padding: const EdgeInsets.only(top: OrbitSpacing.xs),
          child: Text(
            site.source == 'DEVICE_GPS'
                ? 'Local pelo GPS (±${site.accuracyM?.round()} m).'
                : 'Local marcado no mapa.',
            style: OrbitType.caption.copyWith(color: palette.success),
          ),
        ),
      const SizedBox(height: OrbitSpacing.md),
      TextField(
        controller: _locality,
        maxLength: 120,
        textCapitalization: TextCapitalization.words,
        onChanged: (_) => setState(() {}),
        decoration: const InputDecoration(
          labelText: 'Bairro e cidade',
          hintText: 'Ex.: Boa Viagem, Recife',
          helperText: 'Sem rua ou número.',
          border: OutlineInputBorder(),
        ),
      ),
    ];
  }

  ({double latitude, double longitude, double zoom}) _initialCenter() {
    final site = draft.site;
    if (site != null) {
      return (latitude: site.latitude, longitude: site.longitude, zoom: 14);
    }
    final coverage = widget.profile.coverage;
    final box = coverage == null ? null : _bounds(coverage['coordinates']);
    if (box != null) {
      return (
        latitude: (box.$1 + box.$3) / 2,
        longitude: (box.$2 + box.$4) / 2,
        zoom: 10,
      );
    }
    return (
      latitude: connectDefaultArea.latitude,
      longitude: connectDefaultArea.longitude,
      zoom: 3.4,
    );
  }

  Future<void> _useDevice() async {
    setState(() {
      locating = true;
      error = null;
    });
    final result = await ref.read(locationServiceProvider).currentPosition();
    if (!mounted) return;
    setState(() {
      locating = false;
      switch (result) {
        case LocationAvailable(:final point):
          final accuracy = point.accuracy;
          if (accuracy == null || accuracy > 100) {
            error =
                'A precisão do GPS está baixa${accuracy == null ? '' : ' (${accuracy.round()} m)'}. '
                'Marque o local no mapa.';
          } else {
            draft.site = RequestSite(
              latitude: point.latitude,
              longitude: point.longitude,
              source: 'DEVICE_GPS',
              accuracyM: accuracy,
            );
          }
        case LocationUnavailable():
          error =
              '${result.message.replaceAll(' para ver a distância', '')} '
              'Você pode marcar o local no mapa.';
      }
    });
  }

  List<Widget> _reviewStep(ConnectRequestForms forms) {
    final palette = context.orbit;
    final chosen = service;
    String option(RequestFormField field, Object? value) {
      String label(Object? code) =>
          field.options
              .where((o) => o.code == code)
              .map((o) => o.label)
              .firstOrNull ??
          '$code';
      if (field.kind == 'BOOLEAN') return value == true ? 'Sim' : 'Não';
      if (value is List) return value.map(label).join(', ');
      return label(value);
    }

    return [
      _ReviewLine('Empresa', widget.profile.displayName),
      _ReviewLine('Serviço', chosen?.label ?? ''),
      if (draft.equipmentType != null)
        _ReviewLine(
          'Equipamento',
          '${chosen?.equipmentTypes.where((e) => e.code == draft.equipmentType).map((e) => e.label).firstOrNull ?? draft.equipmentType} · ${draft.equipmentCount} unid.',
        ),
      for (final field in _fields(forms))
        if (draft.details[field.key] != null)
          _ReviewLine(field.label, option(field, draft.details[field.key])),
      _ReviewLine('Descrição', _description.text.trim()),
      _ReviewLine(
        'Fotos',
        photos.isEmpty ? 'Nenhuma' : '${photos.length} foto(s)',
      ),
      _ReviewLine('Local', _locality.text.trim()),
      const SizedBox(height: OrbitSpacing.md),
      Text(
        'Ao enviar, a solicitação vai só para esta empresa. Ela pode '
        'registrar que está analisando ou dizer que não pode atender. '
        'Orçamento e conversa chegam nas próximas versões do app.',
        style: OrbitType.caption.copyWith(color: palette.inkSubtle),
      ),
    ];
  }

  List<Widget> _doneStep() {
    final palette = context.orbit;
    final request = created;
    final delivered = request?.delivery == RequestDelivery.delivered;
    return [
      const SizedBox(height: OrbitSpacing.lg),
      Icon(
        delivered ? Icons.check_circle_outline : Icons.hourglass_empty,
        size: 56,
        color: delivered ? palette.success : palette.warning,
      ),
      const SizedBox(height: OrbitSpacing.md),
      Text(
        delivered
            ? 'Entregue a ${request?.targetName ?? widget.profile.displayName}'
            : 'Solicitação registrada',
        textAlign: TextAlign.center,
        style: OrbitType.itemTitle.copyWith(color: palette.ink),
      ),
      const SizedBox(height: OrbitSpacing.xs),
      SelectableText(
        'Protocolo ${request?.code ?? ''}',
        textAlign: TextAlign.center,
        style: OrbitType.body.copyWith(color: palette.inkMuted),
      ),
      const SizedBox(height: OrbitSpacing.md),
      Text(
        'Acompanhe na aba Pedidos. A empresa tem até 72 horas para '
        'responder; se não responder, a solicitação é encerrada e você pode '
        'procurar outra empresa.',
        textAlign: TextAlign.center,
        style: OrbitType.body.copyWith(color: palette.inkSubtle),
      ),
    ];
  }
}

/// Retângulo envolvente de um GeoJSON (Polygon/MultiPolygon) da cobertura.
(double, double, double, double)? _bounds(Object? coordinates) {
  double? minLat, minLng, maxLat, maxLng;
  void visit(Object? node) {
    if (node is List && node.length >= 2 && node[0] is num && node[1] is num) {
      final lng = (node[0] as num).toDouble();
      final lat = (node[1] as num).toDouble();
      minLat = minLat == null || lat < minLat! ? lat : minLat;
      maxLat = maxLat == null || lat > maxLat! ? lat : maxLat;
      minLng = minLng == null || lng < minLng! ? lng : minLng;
      maxLng = maxLng == null || lng > maxLng! ? lng : maxLng;
    } else if (node is List) {
      node.forEach(visit);
    }
  }

  visit(coordinates);
  if (minLat == null) return null;
  return (minLat!, minLng!, maxLat!, maxLng!);
}

class _PinMap extends ConsumerStatefulWidget {
  const _PinMap({
    required this.initial,
    required this.site,
    required this.onPick,
  });

  final ({double latitude, double longitude, double zoom}) initial;
  final RequestSite? site;
  final void Function(double latitude, double longitude) onPick;

  @override
  ConsumerState<_PinMap> createState() => _PinMapState();
}

class _PinMapState extends ConsumerState<_PinMap> {
  ConnectMapController? controller;

  @override
  void didUpdateWidget(covariant _PinMap old) {
    super.didUpdateWidget(old);
    if (old.site != widget.site) _showPin();
  }

  void _showPin() {
    final site = widget.site;
    final map = controller;
    if (map == null) return;
    map.showAreas(
      const [],
      marks: [
        if (site != null)
          MapPoint(
            id: 'site',
            latitude: site.latitude,
            longitude: site.longitude,
          ),
      ],
    );
    if (site != null && site.source == 'DEVICE_GPS') {
      map.moveTo(site.latitude, site.longitude, zoom: 15);
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    if (!ref.watch(connectMapConfiguredProvider)) {
      return ColoredBox(
        color: palette.surfaceSunken,
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(OrbitSpacing.md),
            child: Text(
              'Mapa indisponível neste aparelho. Use a localização do '
              'aparelho abaixo.',
              textAlign: TextAlign.center,
              style: OrbitType.body.copyWith(color: palette.inkSubtle),
            ),
          ),
        ),
      );
    }
    final dark = Theme.of(context).brightness == Brightness.dark;
    final style = switch (ref.watch(connectAvailabilityProvider)) {
      ConnectEnabled(:final config) =>
        dark ? config.darkStyle : config.lightStyle,
      _ =>
        dark
            ? 'mapbox://styles/mapbox/dark-v11'
            : 'mapbox://styles/mapbox/light-v11',
    };
    return ref.watch(connectMapBuilderProvider)(
      styleUri: style,
      latitude: widget.initial.latitude,
      longitude: widget.initial.longitude,
      zoom: widget.initial.zoom,
      onReady: (map) {
        controller = map;
        _showPin();
      },
      onUnavailable: () {},
      events: ConnectMapEvents(onMapTap: widget.onPick),
    );
  }
}

class _ChoiceCard extends StatelessWidget {
  const _ChoiceCard({
    required this.selected,
    required this.title,
    required this.onTap,
    this.subtitle,
  });

  final bool selected;
  final String title;
  final String? subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Material(
      color: selected ? palette.accentSoft : palette.surface,
      shape: RoundedRectangleBorder(
        borderRadius: OrbitRadius.card,
        side: BorderSide(color: selected ? palette.accent : palette.border),
      ),
      child: InkWell(
        borderRadius: OrbitRadius.card,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(OrbitSpacing.md),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: OrbitType.itemTitle.copyWith(color: palette.ink),
                    ),
                    if (subtitle != null)
                      Text(
                        subtitle!,
                        style: OrbitType.caption.copyWith(
                          color: palette.inkSubtle,
                        ),
                      ),
                  ],
                ),
              ),
              Icon(
                selected ? Icons.radio_button_checked : Icons.radio_button_off,
                color: selected ? palette.accent : palette.inkSubtle,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _PhotoButton extends StatelessWidget {
  const _PhotoButton({
    required this.icon,
    required this.label,
    required this.onTap,
  });
  final IconData icon;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Material(
      color: palette.surfaceSunken,
      shape: RoundedRectangleBorder(
        borderRadius: OrbitRadius.card,
        side: BorderSide(color: palette.border),
      ),
      child: InkWell(
        borderRadius: OrbitRadius.card,
        onTap: onTap,
        child: SizedBox.square(
          dimension: 96,
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(icon, color: palette.accent),
              const SizedBox(height: 4),
              Text(
                label,
                style: OrbitType.caption.copyWith(color: palette.ink),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Privacy extends StatelessWidget {
  const _Privacy({required this.text});
  final String text;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Container(
      padding: const EdgeInsets.all(OrbitSpacing.ms),
      decoration: BoxDecoration(
        color: palette.warningSoft,
        borderRadius: OrbitRadius.card,
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.privacy_tip_outlined, color: palette.warning, size: 20),
          const SizedBox(width: OrbitSpacing.sm),
          Expanded(
            child: Text(
              text,
              style: OrbitType.caption.copyWith(color: palette.ink),
            ),
          ),
        ],
      ),
    );
  }
}

class _Banner extends StatelessWidget {
  const _Banner({required this.text});
  final String text;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Semantics(
      liveRegion: true,
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.all(OrbitSpacing.ms),
        decoration: BoxDecoration(
          color: palette.dangerSoft,
          borderRadius: OrbitRadius.card,
        ),
        child: Text(text, style: OrbitType.body.copyWith(color: palette.ink)),
      ),
    );
  }
}

class _ReviewLine extends StatelessWidget {
  const _ReviewLine(this.label, this.value);
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Padding(
      padding: const EdgeInsets.only(bottom: OrbitSpacing.sm),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: OrbitType.caption.copyWith(color: palette.inkSubtle),
          ),
          Text(value, style: OrbitType.body.copyWith(color: palette.ink)),
        ],
      ),
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice({
    required this.icon,
    required this.text,
    required this.action,
    required this.onAction,
  });
  final IconData icon;
  final String text;
  final String action;
  final VoidCallback onAction;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(OrbitSpacing.xl),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 40, color: palette.inkSubtle),
            const SizedBox(height: OrbitSpacing.sm),
            Text(
              text,
              textAlign: TextAlign.center,
              style: OrbitType.body.copyWith(color: palette.inkMuted),
            ),
            const SizedBox(height: OrbitSpacing.md),
            OutlinedButton(onPressed: onAction, child: Text(action)),
          ],
        ),
      ),
    );
  }
}

/// A mensagem do servidor, com a espera sugerida quando há uma.
String _withWait(OrbitException failure) {
  final wait = failure.retryAfter;
  if (wait == null) return failure.publicMessage;
  final minutes = (wait.inSeconds / 60).ceil();
  final when = minutes >= 60 ? '${(minutes / 60).ceil()} h' : '$minutes min';
  return '${failure.publicMessage} Tente novamente em cerca de $when.';
}
