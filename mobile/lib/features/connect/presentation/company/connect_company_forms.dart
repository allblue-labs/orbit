/// Editores do perfil comercial no app: perfil e marca, catálogo,
/// certificações e horários. Cada um grava com `expectedVersion` e devolve o
/// perfil atualizado ao hub; conflito de versão manda recarregar.
library;

import 'dart:convert';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../../../../core/contracts/connect_directory_contracts.dart';
import '../../../../core/theme/orbit_theme.dart';
import '../../../owner/data/owner_repository.dart';
import '../../../owner/presentation/owner_controls.dart'
    show ownerError, ownerPadding;
import '../../../owner/presentation/owner_style.dart';
import '../../data/connect_company_repository.dart';
import '../connect_profile_view.dart';

/// Moldura comum: título, botão salvar e erro em snackbar.
class ConnectFormScaffold extends StatelessWidget {
  const ConnectFormScaffold({
    super.key,
    required this.title,
    required this.saving,
    required this.onSave,
    required this.children,
  });

  final String title;
  final bool saving;
  final VoidCallback? onSave;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: context.orbit.background,
      appBar: AppBar(
        title: Text(title),
        actions: [
          Padding(
            padding: const EdgeInsets.only(right: OrbitSpacing.sm),
            child: saving
                ? const Center(
                    child: SizedBox.square(
                      dimension: 20,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    ),
                  )
                : TextButton(onPressed: onSave, child: const Text('Salvar')),
          ),
        ],
      ),
      body: SafeArea(
        top: false,
        child: ListView(padding: ownerPadding, children: children),
      ),
    );
  }
}

/// Executa uma gravação, mostra o erro público e devolve o perfil ao hub.
mixin ConnectSaving<T extends ConsumerStatefulWidget> on ConsumerState<T> {
  bool saving = false;

  ConnectCompanyRepository get repo =>
      ref.read(connectCompanyRepositoryProvider);

  Future<void> save(Future<OwnerRow> Function() write) async {
    setState(() => saving = true);
    try {
      final result = await write();
      if (!mounted) return;
      Navigator.of(context).pop(result);
    } on Object catch (error) {
      if (!mounted) return;
      setState(() => saving = false);
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(ownerError(error))));
    }
  }
}

class _Label extends StatelessWidget {
  const _Label(this.text, {this.hint});
  final String text;
  final String? hint;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Padding(
      padding: const EdgeInsets.only(
        top: OrbitSpacing.lg,
        bottom: OrbitSpacing.sm,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(text, style: OrbitType.label.copyWith(color: palette.ink)),
          if (hint != null)
            Text(
              hint!,
              style: OrbitType.caption.copyWith(color: palette.inkSubtle),
            ),
        ],
      ),
    );
  }
}

/* ------------------------------------------------------------------ */
/* Perfil e marca                                                      */
/* ------------------------------------------------------------------ */

class ConnectProfileForm extends ConsumerStatefulWidget {
  const ConnectProfileForm({super.key, required this.profile});
  final OwnerRow profile;

  @override
  ConsumerState<ConnectProfileForm> createState() => _ConnectProfileFormState();
}

class _ConnectProfileFormState extends ConsumerState<ConnectProfileForm>
    with ConnectSaving {
  late final _name = TextEditingController(
    text: widget.profile['displayName'] as String? ?? '',
  );
  late final _headline = TextEditingController(
    text: widget.profile['headline'] as String? ?? '',
  );
  late final _description = TextEditingController(
    text: widget.profile['description'] as String? ?? '',
  );
  late String _mode = widget.profile['serviceMode'] as String? ?? 'ON_SITE';
  late bool _accepting = widget.profile['acceptingRequests'] == true;
  late final Set<String> _specialties = ownerValues(
    widget.profile['specialties'],
  ).toSet();
  late final Set<String> _segments = ownerValues(
    widget.profile['segments'],
  ).toSet();
  late String? _color = widget.profile['brandColor'] as String?;
  late OwnerRow _current = widget.profile;

  @override
  void dispose() {
    _name.dispose();
    _headline.dispose();
    _description.dispose();
    super.dispose();
  }

  String? _text(TextEditingController controller) {
    final value = controller.text.trim();
    return value.isEmpty ? null : value;
  }

  Future<void> _pickLogo() async {
    final picked = await ImagePicker().pickImage(
      source: ImageSource.gallery,
      maxWidth: 1024,
      maxHeight: 1024,
      imageQuality: 88,
    );
    if (picked == null || !mounted) return;
    final bytes = await picked.readAsBytes();
    final mime = picked.name.toLowerCase().endsWith('.png')
        ? 'image/png'
        : 'image/jpeg';
    setState(() => saving = true);
    try {
      final result = await repo.setLogo(
        _current['version'] as int,
        'data:$mime;base64,${base64Encode(bytes)}',
      );
      if (!mounted) return;
      setState(() {
        _current = result;
        saving = false;
      });
    } on Object catch (error) {
      if (!mounted) return;
      setState(() => saving = false);
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(ownerError(error))));
    }
  }

  void _submit() {
    final name = _name.text.trim();
    if (name.length < 2) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Informe o nome comercial.')),
      );
      return;
    }
    save(
      () => repo.update(_current['version'] as int, {
        'displayName': name,
        'headline': _text(_headline),
        'description': _text(_description),
        'serviceMode': _mode,
        'acceptingRequests': _accepting,
        'specialties': _specialties.toList(),
        'segments': _segments.toList(),
        'brandColor': _color,
      }),
    );
  }

  @override
  Widget build(BuildContext context) {
    final taxonomy = ref.watch(connectTaxonomyProvider);
    final palette = context.orbit;
    final logoChanged = !identical(_current, widget.profile);
    return PopScope(
      canPop: !saving && !logoChanged,
      onPopInvokedWithResult: (didPop, _) {
        // Logo gravado sem salvar o resto: o hub recebe a versão nova, senão
        // a próxima edição daria conflito de versão.
        if (!didPop && !saving && logoChanged) {
          Navigator.of(context).pop(_current);
        }
      },
      child: ConnectFormScaffold(
        title: 'Perfil e marca',
        saving: saving,
        onSave: _submit,
        children: [
          Row(
            children: [
              ConnectBrandMark(
                name: _name.text,
                logoUrl: _current['logoUrl'] as String?,
                brandColor: _color,
                size: 64,
              ),
              const SizedBox(width: OrbitSpacing.md),
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: saving ? null : _pickLogo,
                  icon: const Icon(Icons.image_outlined),
                  label: Text(
                    _current['logoUrl'] == null ? 'Enviar logo' : 'Trocar logo',
                  ),
                ),
              ),
            ],
          ),
          const _Label('Nome comercial'),
          TextField(
            controller: _name,
            maxLength: 120,
            onChanged: (_) => setState(() {}),
          ),
          const _Label('Chamada', hint: 'Uma frase sobre o que a empresa faz'),
          TextField(controller: _headline, maxLength: 160),
          const _Label(
            'Descrição',
            hint: 'Pelo menos 30 caracteres para publicar',
          ),
          TextField(
            controller: _description,
            maxLength: 2000,
            minLines: 4,
            maxLines: 10,
          ),
          const _Label('Como atende'),
          SegmentedButton<String>(
            segments: const [
              ButtonSegment(value: 'ON_SITE', label: Text('No local')),
              ButtonSegment(value: 'STOREFRONT', label: Text('Na loja')),
              ButtonSegment(value: 'BOTH', label: Text('Os dois')),
            ],
            selected: {_mode},
            onSelectionChanged: (value) => setState(() => _mode = value.first),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Disponível para novos atendimentos'),
            subtitle: const Text(
              'Aparece no perfil. Desligue quando a agenda estiver cheia.',
            ),
            value: _accepting,
            onChanged: (value) => setState(() => _accepting = value),
          ),
          ...taxonomy.when(
            loading: () => [const LinearProgressIndicator()],
            error: (error, _) => [OwnerNote(text: ownerError(error))],
            data: (t) => [
              const _Label('Especialidades', hint: 'Até 5'),
              Wrap(
                spacing: OrbitSpacing.xs,
                runSpacing: OrbitSpacing.xs,
                children: [
                  for (final item in t.specialties)
                    FilterChip(
                      label: Text(item.label),
                      selected: _specialties.contains(item.code),
                      onSelected: (on) => setState(() {
                        if (!on) {
                          _specialties.remove(item.code);
                        } else if (_specialties.length < 5) {
                          _specialties.add(item.code);
                        }
                      }),
                    ),
                ],
              ),
              const _Label('Segmentos atendidos', hint: 'Até 10'),
              Wrap(
                spacing: OrbitSpacing.xs,
                runSpacing: OrbitSpacing.xs,
                children: [
                  for (final item in t.segments)
                    FilterChip(
                      label: Text(item.label),
                      selected: _segments.contains(item.code),
                      onSelected: (on) => setState(() {
                        if (!on) {
                          _segments.remove(item.code);
                        } else if (_segments.length < 10) {
                          _segments.add(item.code);
                        }
                      }),
                    ),
                ],
              ),
              const _Label('Cor da marca'),
              Wrap(
                spacing: OrbitSpacing.sm,
                runSpacing: OrbitSpacing.sm,
                children: [
                  for (final hex in t.brandColors)
                    Semantics(
                      button: true,
                      selected: _color == hex,
                      label: 'Cor $hex',
                      child: InkWell(
                        customBorder: const CircleBorder(),
                        onTap: () =>
                            setState(() => _color = _color == hex ? null : hex),
                        child: Container(
                          width: 36,
                          height: 36,
                          decoration: BoxDecoration(
                            color: ConnectBrandMark.parseColor(hex),
                            shape: BoxShape.circle,
                            border: Border.all(
                              color: _color == hex
                                  ? palette.ink
                                  : Colors.transparent,
                              width: 3,
                            ),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ],
          ),
          const SizedBox(height: OrbitSpacing.lg),
          const OwnerNote(
            icon: Icons.lock_outline,
            text:
                'CNPJ, telefone, e-mail e endereço cadastrados no Orbit não '
                'são publicados. O público vê só o que está nesta tela.',
          ),
        ],
      ),
    );
  }
}

/* ------------------------------------------------------------------ */
/* Catálogo                                                            */
/* ------------------------------------------------------------------ */

class _ServiceDraft {
  _ServiceDraft({
    required this.code,
    required this.equipment,
    required this.mode,
    required this.price,
    required this.description,
    required this.conditions,
  });

  factory _ServiceDraft.fromRow(OwnerRow row) => _ServiceDraft(
    code: row['serviceCode'] as String? ?? '',
    equipment: ownerValues(row['equipmentTypes']).toSet(),
    mode: row['commercialMode'] as String? ?? 'ON_QUOTE',
    price: TextEditingController(
      text: row['priceFromCents'] is int
          ? ((row['priceFromCents'] as int) / 100)
                .toStringAsFixed(2)
                .replaceAll('.', ',')
          : '',
    ),
    description: TextEditingController(
      text: row['description'] as String? ?? '',
    ),
    conditions: TextEditingController(text: row['conditions'] as String? ?? ''),
  );

  final String code;
  final Set<String> equipment;
  String mode;
  final TextEditingController price;
  final TextEditingController description;
  final TextEditingController conditions;

  bool get needsPrice => mode == 'VISIT_FEE' || mode == 'STARTING_AT';

  int? get cents {
    final value = double.tryParse(
      price.text.trim().replaceAll('.', '').replaceAll(',', '.'),
    );
    return value == null ? null : (value * 100).round();
  }

  OwnerRow toJson() {
    String? text(TextEditingController c) =>
        c.text.trim().isEmpty ? null : c.text.trim();
    return {
      'serviceCode': code,
      'equipmentTypes': equipment.toList(),
      'commercialMode': mode,
      'priceFromCents': needsPrice ? cents : null,
      'description': text(description),
      'conditions': text(conditions),
    };
  }

  void dispose() {
    price.dispose();
    description.dispose();
    conditions.dispose();
  }
}

class ConnectCatalogForm extends ConsumerStatefulWidget {
  const ConnectCatalogForm({super.key, required this.profile});
  final OwnerRow profile;

  @override
  ConsumerState<ConnectCatalogForm> createState() => _ConnectCatalogFormState();
}

class _ConnectCatalogFormState extends ConsumerState<ConnectCatalogForm>
    with ConnectSaving {
  late final List<_ServiceDraft> _items = ownerRows(
    widget.profile['services'],
  ).map(_ServiceDraft.fromRow).toList();

  @override
  void dispose() {
    for (final item in _items) {
      item.dispose();
    }
    super.dispose();
  }

  Future<void> _add(ConnectTaxonomy taxonomy) async {
    final taken = _items.map((item) => item.code).toSet();
    final choice = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (sheet) => SizedBox(
        height: MediaQuery.sizeOf(sheet).height * 0.7,
        child: ListView(
          children: [
            for (final service in taxonomy.services)
              if (!taken.contains(service.code))
                ListTile(
                  title: Text(service.label),
                  onTap: () => Navigator.of(sheet).pop(service.code),
                ),
          ],
        ),
      ),
    );
    if (choice == null) return;
    setState(
      () => _items.add(
        _ServiceDraft.fromRow({
          'serviceCode': choice,
          'commercialMode': 'ON_QUOTE',
        }),
      ),
    );
  }

  void _submit() {
    for (final item in _items) {
      if (item.needsPrice && item.cents == null) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Informe o valor dos serviços com preço.'),
          ),
        );
        return;
      }
    }
    save(
      () => repo.services(
        widget.profile['version'] as int,
        _items.map((item) => item.toJson()).toList(),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final taxonomy = ref.watch(connectTaxonomyProvider);
    final palette = context.orbit;
    return ConnectFormScaffold(
      title: 'Catálogo de serviços',
      saving: saving,
      onSave: _submit,
      children: taxonomy.when(
        loading: () => [const LinearProgressIndicator()],
        error: (error, _) => [OwnerNote(text: ownerError(error))],
        data: (t) => [
          const OwnerNote(
            text:
                'Escolha serviços da lista padrão do Orbit. O valor é '
                'informativo: orçamento e contratação não acontecem aqui.',
          ),
          for (final (index, item) in _items.indexed)
            Padding(
              padding: const EdgeInsets.only(top: OrbitSpacing.md),
              child: OwnerSurface(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            t.services
                                    .where((s) => s.code == item.code)
                                    .firstOrNull
                                    ?.label ??
                                item.code,
                            style: OrbitType.label.copyWith(color: palette.ink),
                          ),
                        ),
                        IconButton(
                          tooltip: 'Remover',
                          onPressed: () => setState(() {
                            _items.removeAt(index).dispose();
                          }),
                          icon: const Icon(Icons.delete_outline),
                        ),
                      ],
                    ),
                    Wrap(
                      spacing: OrbitSpacing.xs,
                      runSpacing: OrbitSpacing.xs,
                      children: [
                        for (final code
                            in t.services
                                    .where((s) => s.code == item.code)
                                    .firstOrNull
                                    ?.equipmentTypes ??
                                const <String>[])
                          FilterChip(
                            label: Text(t.label('equipmentTypes', code)),
                            selected: item.equipment.contains(code),
                            onSelected: (on) => setState(
                              () => on
                                  ? item.equipment.add(code)
                                  : item.equipment.remove(code),
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: OrbitSpacing.sm),
                    DropdownButtonFormField<String>(
                      initialValue: item.mode,
                      decoration: const InputDecoration(
                        labelText: 'Modalidade comercial',
                      ),
                      items: [
                        for (final mode in t.commercialModes)
                          DropdownMenuItem(
                            value: mode.code,
                            child: Text(mode.label),
                          ),
                      ],
                      onChanged: (value) =>
                          setState(() => item.mode = value ?? item.mode),
                    ),
                    if (item.needsPrice) ...[
                      const SizedBox(height: OrbitSpacing.sm),
                      TextField(
                        controller: item.price,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        decoration: const InputDecoration(
                          labelText: 'Valor (R\$)',
                          hintText: '150,00',
                        ),
                      ),
                    ],
                    const SizedBox(height: OrbitSpacing.sm),
                    TextField(
                      controller: item.description,
                      maxLength: 600,
                      maxLines: 3,
                      minLines: 1,
                      decoration: const InputDecoration(
                        labelText: 'Descrição (opcional)',
                      ),
                    ),
                    TextField(
                      controller: item.conditions,
                      maxLength: 600,
                      maxLines: 3,
                      minLines: 1,
                      decoration: const InputDecoration(
                        labelText: 'Condições (opcional)',
                        hintText: 'Ex.: material à parte',
                      ),
                    ),
                  ],
                ),
              ),
            ),
          const SizedBox(height: OrbitSpacing.md),
          OutlinedButton.icon(
            onPressed: _items.length >= 30 ? null : () => _add(t),
            icon: const Icon(Icons.add),
            label: const Text('Adicionar serviço'),
          ),
        ],
      ),
    );
  }
}

/* ------------------------------------------------------------------ */
/* Certificações                                                       */
/* ------------------------------------------------------------------ */

class _CertificationDraft {
  _CertificationDraft(OwnerRow row)
    : id = row['id'] as String?,
      kind = row['kind'] as String? ?? 'OTHER',
      title = TextEditingController(text: row['title'] as String? ?? ''),
      issuer = TextEditingController(text: row['issuer'] as String? ?? ''),
      identifier = TextEditingController(
        text: row['identifier'] as String? ?? '',
      ),
      validUntil = row['validUntil'] as String?,
      verified = row['verificationStatus'] == 'VERIFIED',
      hasEvidence = row['hasEvidence'] == true;

  final String? id;
  String kind;
  final TextEditingController title;
  final TextEditingController issuer;
  final TextEditingController identifier;
  String? validUntil;
  final bool verified;
  bool hasEvidence;

  OwnerRow toJson() {
    String? text(TextEditingController c) =>
        c.text.trim().isEmpty ? null : c.text.trim();
    return {
      'id': ?id,
      'kind': kind,
      'title': title.text.trim(),
      'issuer': text(issuer),
      'identifier': text(identifier),
      'validUntil': validUntil,
    };
  }

  void dispose() {
    title.dispose();
    issuer.dispose();
    identifier.dispose();
  }
}

class ConnectCertificationsForm extends ConsumerStatefulWidget {
  const ConnectCertificationsForm({super.key, required this.profile});
  final OwnerRow profile;

  @override
  ConsumerState<ConnectCertificationsForm> createState() =>
      _ConnectCertificationsFormState();
}

class _ConnectCertificationsFormState
    extends ConsumerState<ConnectCertificationsForm>
    with ConnectSaving {
  late final List<_CertificationDraft> _items = ownerRows(
    widget.profile['certifications'],
  ).map(_CertificationDraft.new).toList();

  @override
  void dispose() {
    for (final item in _items) {
      item.dispose();
    }
    super.dispose();
  }

  Future<void> _evidence(_CertificationDraft item) async {
    final id = item.id;
    if (id == null) return;
    final picked = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: const ['pdf', 'jpg', 'jpeg', 'png'],
      withData: true,
    );
    final file = picked?.files.singleOrNull;
    final bytes = file?.bytes;
    if (file == null || bytes == null || !mounted) return;
    if (bytes.length > 5 * 1024 * 1024) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('O arquivo deve ter até 5 MB.')),
      );
      return;
    }
    final extension = (file.extension ?? '').toLowerCase();
    final mime = switch (extension) {
      'pdf' => 'application/pdf',
      'png' => 'image/png',
      _ => 'image/jpeg',
    };
    setState(() => saving = true);
    try {
      await repo.evidence(id, 'data:$mime;base64,${base64Encode(bytes)}');
      if (!mounted) return;
      setState(() {
        item.hasEvidence = true;
        saving = false;
      });
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Comprovante anexado.')));
    } on Object catch (error) {
      if (!mounted) return;
      setState(() => saving = false);
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(ownerError(error))));
    }
  }

  Future<void> _pickDate(_CertificationDraft item) async {
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      firstDate: now.subtract(const Duration(days: 1)),
      lastDate: DateTime(now.year + 20),
      initialDate: DateTime.tryParse(item.validUntil ?? '') ?? now,
    );
    if (picked == null) return;
    setState(
      () => item.validUntil =
          '${picked.year}-${picked.month.toString().padLeft(2, '0')}-'
          '${picked.day.toString().padLeft(2, '0')}',
    );
  }

  void _submit() {
    if (_items.any((item) => item.title.text.trim().isEmpty)) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Dê um título a cada certificação.')),
      );
      return;
    }
    save(
      () => repo.certifications(
        widget.profile['version'] as int,
        _items.map((item) => item.toJson()).toList(),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final taxonomy = ref.watch(connectTaxonomyProvider);
    final palette = context.orbit;
    return ConnectFormScaffold(
      title: 'Certificações',
      saving: saving,
      onSave: _submit,
      children: taxonomy.when(
        loading: () => [const LinearProgressIndicator()],
        error: (error, _) => [OwnerNote(text: ownerError(error))],
        data: (t) => [
          const OwnerNote(
            text:
                'Certificações aparecem como "declaradas pela empresa". Só o '
                'Orbit marca uma certificação como verificada.',
          ),
          for (final (index, item) in _items.indexed)
            Padding(
              padding: const EdgeInsets.only(top: OrbitSpacing.md),
              child: OwnerSurface(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            item.verified
                                ? 'Verificada pelo Orbit'
                                : 'Declarada pela empresa',
                            style: OrbitType.caption.copyWith(
                              color: item.verified
                                  ? palette.success
                                  : palette.inkSubtle,
                            ),
                          ),
                        ),
                        IconButton(
                          tooltip: 'Remover',
                          onPressed: () =>
                              setState(() => _items.removeAt(index).dispose()),
                          icon: const Icon(Icons.delete_outline),
                        ),
                      ],
                    ),
                    DropdownButtonFormField<String>(
                      initialValue: item.kind,
                      decoration: const InputDecoration(labelText: 'Tipo'),
                      isExpanded: true,
                      items: [
                        for (final kind in t.certificationKinds)
                          DropdownMenuItem(
                            value: kind.code,
                            child: Text(
                              kind.label,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                      ],
                      onChanged: (value) =>
                          setState(() => item.kind = value ?? item.kind),
                    ),
                    const SizedBox(height: OrbitSpacing.sm),
                    TextField(
                      controller: item.title,
                      maxLength: 160,
                      decoration: const InputDecoration(labelText: 'Título'),
                    ),
                    TextField(
                      controller: item.issuer,
                      maxLength: 160,
                      decoration: const InputDecoration(
                        labelText: 'Emissor (opcional)',
                      ),
                    ),
                    TextField(
                      controller: item.identifier,
                      maxLength: 80,
                      decoration: const InputDecoration(
                        labelText: 'Número do registro (opcional)',
                        helperText: 'Não é exibido no perfil público.',
                      ),
                    ),
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            item.validUntil == null
                                ? 'Sem validade informada'
                                : 'Válida até ${item.validUntil}',
                            style: OrbitType.body.copyWith(
                              color: palette.inkMuted,
                            ),
                          ),
                        ),
                        TextButton(
                          onPressed: () => _pickDate(item),
                          child: const Text('Validade'),
                        ),
                      ],
                    ),
                    if (item.id != null)
                      OutlinedButton.icon(
                        onPressed: saving ? null : () => _evidence(item),
                        icon: Icon(
                          item.hasEvidence
                              ? Icons.task_alt
                              : Icons.attach_file_outlined,
                        ),
                        label: Text(
                          item.hasEvidence
                              ? 'Trocar comprovante'
                              : 'Anexar comprovante (PDF ou foto)',
                        ),
                      )
                    else
                      Text(
                        'Salve para anexar o comprovante.',
                        style: OrbitType.caption.copyWith(
                          color: palette.inkSubtle,
                        ),
                      ),
                  ],
                ),
              ),
            ),
          const SizedBox(height: OrbitSpacing.md),
          OutlinedButton.icon(
            onPressed: _items.length >= 15
                ? null
                : () => setState(
                    () => _items.add(_CertificationDraft({'kind': 'NR10'})),
                  ),
            icon: const Icon(Icons.add),
            label: const Text('Adicionar certificação'),
          ),
        ],
      ),
    );
  }
}

/* ------------------------------------------------------------------ */
/* Horários                                                            */
/* ------------------------------------------------------------------ */

class ConnectHoursForm extends ConsumerStatefulWidget {
  const ConnectHoursForm({super.key, required this.profile});
  final OwnerRow profile;

  @override
  ConsumerState<ConnectHoursForm> createState() => _ConnectHoursFormState();
}

class _ConnectHoursFormState extends ConsumerState<ConnectHoursForm>
    with ConnectSaving {
  late final ConnectHours _initial = ConnectHours.fromJson(
    widget.profile['businessHours'],
  );

  /// Um intervalo por dia no app (o servidor aceita até dois).
  late final Map<String, ({String opens, String closes})?> _days = {
    for (final day in connectWeekdayLabels.keys)
      day: _initial.weekly
          .where((entry) => entry.day == day)
          .map((entry) => (opens: entry.opens, closes: entry.closes))
          .firstOrNull,
  };
  late bool _emergency = _initial.emergency24h;
  late final _note = TextEditingController(text: _initial.note ?? '');

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<String?> _time(String current) async {
    final parts = current.split(':');
    final picked = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(
        hour: int.tryParse(parts.first) ?? 8,
        minute: int.tryParse(parts.last) ?? 0,
      ),
    );
    if (picked == null) return null;
    return '${picked.hour.toString().padLeft(2, '0')}:'
        '${picked.minute.toString().padLeft(2, '0')}';
  }

  void _submit() {
    for (final entry in _days.values.nonNulls) {
      if (entry.opens.compareTo(entry.closes) >= 0) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('O fechamento deve ser depois da abertura.'),
          ),
        );
        return;
      }
    }
    final hours = ConnectHours(
      weekly: [
        for (final MapEntry(:key, :value) in _days.entries)
          if (value != null)
            (day: key, opens: value.opens, closes: value.closes),
      ],
      emergency24h: _emergency,
      note: _note.text.trim(),
    );
    save(
      () => repo.update(widget.profile['version'] as int, {
        'businessHours': hours.toJson(),
      }),
    );
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return ConnectFormScaffold(
      title: 'Horários',
      saving: saving,
      onSave: _submit,
      children: [
        for (final MapEntry(:key, :value) in _days.entries)
          Padding(
            padding: const EdgeInsets.only(bottom: OrbitSpacing.xs),
            child: Row(
              children: [
                Switch(
                  value: value != null,
                  onChanged: (on) => setState(
                    () => _days[key] = on
                        ? (opens: '08:00', closes: '18:00')
                        : null,
                  ),
                ),
                const SizedBox(width: OrbitSpacing.sm),
                SizedBox(
                  width: 72,
                  child: Text(
                    connectWeekdayLabels[key]!,
                    style: OrbitType.body.copyWith(color: palette.ink),
                  ),
                ),
                if (value == null)
                  Text(
                    'Fechado',
                    style: OrbitType.body.copyWith(color: palette.inkSubtle),
                  )
                else ...[
                  TextButton(
                    onPressed: () async {
                      final time = await _time(value.opens);
                      if (time != null) {
                        setState(
                          () =>
                              _days[key] = (opens: time, closes: value.closes),
                        );
                      }
                    },
                    child: Text(value.opens),
                  ),
                  const Text('–'),
                  TextButton(
                    onPressed: () async {
                      final time = await _time(value.closes);
                      if (time != null) {
                        setState(
                          () => _days[key] = (opens: value.opens, closes: time),
                        );
                      }
                    },
                    child: Text(value.closes),
                  ),
                ],
              ],
            ),
          ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: const Text('Atende emergências 24 horas'),
          value: _emergency,
          onChanged: (value) => setState(() => _emergency = value),
        ),
        TextField(
          controller: _note,
          maxLength: 160,
          decoration: const InputDecoration(
            labelText: 'Observação (opcional)',
            hintText: 'Ex.: feriados sob consulta',
          ),
        ),
      ],
    );
  }
}
