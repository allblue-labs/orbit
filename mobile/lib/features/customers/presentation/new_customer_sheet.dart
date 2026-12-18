/// Cadastro de um cliente novo, pelo celular.
///
/// ## O formulário
///
/// Em seções com nome — Identificação, Contato, Endereço, Observações —, na
/// ordem em que a informação costuma chegar: quem é (e o documento, que
/// preenche o resto), como falar com ele, onde fica. Só o nome é obrigatório;
/// o resto pode vir depois.
///
/// O CNPJ completo e válido consulta a Receita e preenche razão social, nome
/// fantasia, contato e endereço — **sem sobrescrever** o que a pessoa já
/// digitou. CPF e CNPJ são validados pelo dígito verificador antes de enviar,
/// com a mesma regra do servidor.
///
/// A folha tem altura fixa: cabeçalho e botões ficam no lugar enquanto o
/// formulário rola, e o endereço abre sem empurrar o "Cadastrar" para fora da
/// tela.
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/design/orbit_primitives.dart';
import '../../../core/design/orbit_sheet.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/presentation/brazilian_document.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../field/application/field_providers.dart';
import '../../walk_in/application/walk_in_providers.dart';
import '../../walk_in/presentation/widgets/walk_in_fields.dart';
import '../application/customer_write_providers.dart';

Future<bool> showNewCustomerSheet(BuildContext context) async {
  final criado = await showOrbitSheet<bool>(
    context: context,
    fullHeight: true,
    backgroundColor: context.orbit.background,
    builder: (_) => const _Folha(),
  );
  return criado ?? false;
}

class _Folha extends ConsumerStatefulWidget {
  const _Folha();

  @override
  ConsumerState<_Folha> createState() => _FolhaState();
}

class _FolhaState extends ConsumerState<_Folha> {
  final _documento = TextEditingController();
  final _razao = TextEditingController();
  final _fantasia = TextEditingController();
  final _email = TextEditingController();
  final _telefone = TextEditingController();
  final _observacoes = TextEditingController();

  final _address = <String, TextEditingController>{
    for (final key in [
      'postalCode',
      'street',
      'number',
      'complement',
      'district',
      'city',
      'stateCode',
    ])
      key: TextEditingController(),
  };
  bool _includeAddress = false;
  bool _lookingUp = false;
  String? _postalError;
  int _lookupVersion = 0;

  Timer? _documentoTimer;
  int _documentoVersion = 0;
  bool _consultandoDocumento = false;
  String? _avisoDocumento;
  bool _preenchidoPelaReceita = false;

  String _tipo = 'COMPANY';
  bool _salvando = false;
  Object? _erro;

  bool get _empresa => _tipo == 'COMPANY';

  @override
  void dispose() {
    _lookupVersion++;
    _documentoVersion++;
    _documentoTimer?.cancel();
    for (final controller in [
      ..._address.values,
      _documento,
      _razao,
      _fantasia,
      _email,
      _telefone,
      _observacoes,
    ]) {
      controller.dispose();
    }
    super.dispose();
  }

  // ── Validação ──────────────────────────────────────────────────────────

  String? get _erroDocumento {
    final digitos = documentDigits(_documento.text);
    if (digitos.isEmpty) return null;
    final completo = _empresa ? 14 : 11;
    if (digitos.length < completo) return null;
    final valido = _empresa ? isValidCnpj(digitos) : isValidCpf(digitos);
    return valido ? null : '${_empresa ? 'CNPJ' : 'CPF'} inválido.';
  }

  bool get _documentoIncompleto {
    final digitos = documentDigits(_documento.text);
    return digitos.isNotEmpty && digitos.length < (_empresa ? 14 : 11);
  }

  String? get _erroEmail {
    final email = _email.text.trim();
    if (email.isEmpty) return null;
    return RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(email)
        ? null
        : 'Confira o e-mail.';
  }

  bool get _valido =>
      _razao.text.trim().length >= 2 &&
      _erroDocumento == null &&
      !_documentoIncompleto &&
      _erroEmail == null;

  // ── Tipo ───────────────────────────────────────────────────────────────

  void _mudarTipo(String tipo) {
    if (tipo == _tipo || _salvando) return;
    _documentoTimer?.cancel();
    _documentoVersion++;
    setState(() {
      _tipo = tipo;
      _documento.clear();
      _consultandoDocumento = false;
      _avisoDocumento = null;
      _preenchidoPelaReceita = false;
    });
  }

  // ── CNPJ ───────────────────────────────────────────────────────────────

  void _documentoMudou(String _) {
    _documentoTimer?.cancel();
    _documentoVersion++;
    setState(() {
      _consultandoDocumento = false;
      _avisoDocumento = null;
      _preenchidoPelaReceita = false;
    });
    final digitos = documentDigits(_documento.text);
    if (_empresa && digitos.length == 14 && isValidCnpj(digitos)) {
      _documentoTimer = Timer(
        const Duration(milliseconds: 450),
        () => unawaited(_consultarCnpj(digitos)),
      );
    }
  }

  /// Preenche só o que está vazio: o que a pessoa digitou vale mais que a
  /// Receita.
  void _preencher(TextEditingController campo, String? valor) {
    if (valor == null || valor.trim().isEmpty) return;
    if (campo.text.trim().isEmpty) campo.text = valor.trim();
  }

  Future<void> _consultarCnpj(String digitos) async {
    final version = ++_documentoVersion;
    bool atual() =>
        mounted &&
        version == _documentoVersion &&
        _empresa &&
        documentDigits(_documento.text) == digitos;
    setState(() => _consultandoDocumento = true);
    try {
      final empresa = await ref.read(walkInRepositoryProvider).company(digitos);
      if (!atual()) return;
      setState(() {
        _preencher(_razao, empresa.legalName);
        _preencher(_fantasia, empresa.tradeName);
        _preencher(_email, empresa.email);
        _preencher(_telefone, empresa.phone);
        final endereco = empresa.address;
        final temEndereco = [
          endereco.postalCode,
          endereco.street,
          endereco.city,
        ].any((v) => v.trim().isNotEmpty);
        final enderecoVazio = _address.values.every(
          (c) => c.text.trim().isEmpty,
        );
        if (temEndereco && enderecoVazio) {
          _includeAddress = true;
          _lookupVersion++;
          _address['postalCode']!.text = documentDigits(endereco.postalCode);
          _address['street']!.text = endereco.street;
          _address['number']!.text = endereco.number ?? '';
          _address['complement']!.text = endereco.complement ?? '';
          _address['district']!.text = endereco.district;
          _address['city']!.text = endereco.city;
          _address['stateCode']!.text = endereco.stateCode;
        }
        _preenchidoPelaReceita = true;
      });
    } on Object catch (error) {
      if (atual()) {
        setState(
          () => _avisoDocumento =
              '${OrbitException.publicCopyForAny(error, prefixo: 'Não foi possível consultar o CNPJ.')} Preencha os dados manualmente.',
        );
      }
    } finally {
      if (atual()) setState(() => _consultandoDocumento = false);
    }
  }

  // ── CEP ────────────────────────────────────────────────────────────────

  Future<void> _lookupPostalCode(String value) async {
    final version = ++_lookupVersion;
    final digits = value.replaceAll(RegExp(r'\D'), '');
    setState(() {
      _postalError = null;
      _lookingUp = digits.length == 8;
    });
    if (digits.length != 8) return;
    try {
      final result = await ref
          .read(walkInRepositoryProvider)
          .postalCode(digits);
      if (!mounted || version != _lookupVersion || !_includeAddress) return;
      setState(() {
        _address['street']!.text = result.street;
        _address['district']!.text = result.district;
        _address['city']!.text = result.city;
        _address['stateCode']!.text = result.stateCode;
      });
    } on Object {
      if (mounted && version == _lookupVersion) {
        setState(
          () => _postalError =
              'Não foi possível consultar o CEP. Preencha o endereço manualmente.',
        );
      }
    } finally {
      if (mounted && version == _lookupVersion) {
        setState(() => _lookingUp = false);
      }
    }
  }

  // ── Envio ──────────────────────────────────────────────────────────────

  Future<void> _salvar() async {
    if (!_valido || _salvando) return;
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() {
      _salvando = true;
      _erro = null;
    });
    try {
      await ref
          .read(customerWriteRepositoryProvider)
          .createCustomer(
            type: _tipo,
            legalName: _razao.text,
            tradeName: _fantasia.text,
            email: _email.text,
            phone: _telefone.text,
            documentNumber: _documento.text,
            notes: _observacoes.text,
            address: _includeAddress
                ? {
                    for (final entry in _address.entries)
                      if (entry.value.text.trim().isNotEmpty)
                        entry.key: entry.key == 'stateCode'
                            ? entry.value.text.trim().toUpperCase()
                            : entry.value.text.trim(),
                  }
                : null,
          );

      /// A carteira é derivada do trabalho da pessoa, então um cliente novo
      /// só aparece nela quando houver atendimento. Invalidar mesmo assim é
      /// barato e evita a dúvida de "sumiu?".
      ref.invalidate(fieldCustomersProvider);
      if (mounted) Navigator.of(context).pop(true);
    } on Object catch (error) {
      if (mounted) {
        setState(() {
          _erro = error;
          _salvando = false;
        });
      }
    }
  }

  // ── Tela ───────────────────────────────────────────────────────────────

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return PopScope(
      canPop: !_salvando,
      child: OrbitSheetScaffold(
        leading: const OrbitIconPlate(icon: Icons.person_add_alt_1_rounded),
        title: 'Novo cliente',
        subtitle: 'Só o nome é obrigatório — o resto pode vir depois.',
        closeEnabled: !_salvando,
        /* Rolagem simples, não lista preguiçosa: o formulário é curto, e
           uma seção fora da tela precisa existir para receber o foco. */
        body: SingleChildScrollView(
          keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
          padding: const EdgeInsets.fromLTRB(
            OrbitSpacing.gutter,
            OrbitSpacing.lg,
            OrbitSpacing.gutter,
            OrbitSpacing.xl,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: _TipoCard(
                      icon: Icons.apartment_rounded,
                      title: 'Empresa',
                      caption: 'Pessoa jurídica · CNPJ',
                      selected: _empresa,
                      onTap: () => _mudarTipo('COMPANY'),
                    ),
                  ),
                  const SizedBox(width: OrbitSpacing.sm),
                  Expanded(
                    child: _TipoCard(
                      icon: Icons.person_rounded,
                      title: 'Pessoa',
                      caption: 'Pessoa física · CPF',
                      selected: !_empresa,
                      onTap: () => _mudarTipo('INDIVIDUAL'),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: OrbitSpacing.lg),

              _Secao(
                icon: Icons.badge_outlined,
                title: 'Identificação',
                caption: _empresa
                    ? 'Informe o CNPJ e preenchemos o resto pela Receita.'
                    : 'Quem é o cliente.',
                children: [
                  TextField(
                    key: const ValueKey('customer.document'),
                    controller: _documento,
                    keyboardType: TextInputType.number,
                    inputFormatters: [
                      DocumentInputFormatter(individual: !_empresa),
                    ],
                    onChanged: _documentoMudou,
                    decoration: InputDecoration(
                      labelText: _empresa
                          ? 'CNPJ (opcional)'
                          : 'CPF (opcional)',
                      hintText: _empresa
                          ? '00.000.000/0000-00'
                          : '000.000.000-00',
                      prefixIcon: const Icon(Icons.numbers_rounded, size: 20),
                      errorText: _erroDocumento,
                      helperText: _preenchidoPelaReceita
                          ? 'Dados preenchidos pela Receita. Confira antes de salvar.'
                          : _avisoDocumento,
                      helperMaxLines: 3,
                      suffixIcon: _consultandoDocumento
                          ? const _Girando()
                          : _preenchidoPelaReceita
                          ? Icon(Icons.verified_rounded, color: palette.success)
                          : null,
                    ),
                  ),
                  TextField(
                    controller: _razao,
                    textCapitalization: TextCapitalization.words,
                    onChanged: (_) => setState(() {}),
                    decoration: InputDecoration(
                      labelText: _empresa ? 'Razão social' : 'Nome completo',
                      prefixIcon: Icon(
                        _empresa
                            ? Icons.business_rounded
                            : Icons.person_outline_rounded,
                        size: 20,
                      ),
                    ),
                  ),
                  TextField(
                    controller: _fantasia,
                    textCapitalization: TextCapitalization.words,
                    decoration: InputDecoration(
                      labelText: _empresa
                          ? 'Nome fantasia (opcional)'
                          : 'Como prefere ser chamado (opcional)',
                      prefixIcon: const Icon(
                        Icons.storefront_outlined,
                        size: 20,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: OrbitSpacing.md),

              _Secao(
                icon: Icons.forum_outlined,
                title: 'Contato',
                caption: 'Para avisos de visita e envio de documentos.',
                children: [
                  TextField(
                    controller: _email,
                    keyboardType: TextInputType.emailAddress,
                    autocorrect: false,
                    onChanged: (_) => setState(() {}),
                    decoration: InputDecoration(
                      labelText: 'E-mail (opcional)',
                      prefixIcon: const Icon(
                        Icons.alternate_email_rounded,
                        size: 20,
                      ),
                      errorText: _erroEmail,
                    ),
                  ),
                  TextField(
                    controller: _telefone,
                    keyboardType: TextInputType.phone,
                    inputFormatters: [LengthLimitingTextInputFormatter(32)],
                    decoration: const InputDecoration(
                      labelText: 'Telefone (opcional)',
                      prefixIcon: Icon(Icons.phone_outlined, size: 20),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: OrbitSpacing.md),

              _Secao(
                icon: Icons.place_outlined,
                title: 'Endereço',
                caption: 'Onde o atendimento acontece.',
                children: [
                  InkWell(
                    borderRadius: OrbitRadius.field,
                    onTap: _salvando
                        ? null
                        : () => _alternarEndereco(!_includeAddress),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        vertical: OrbitSpacing.xs,
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Adicionar endereço',
                                  style: OrbitType.itemTitle.copyWith(
                                    color: palette.ink,
                                  ),
                                ),
                                Text(
                                  'Opcional. Pode ser preenchido depois.',
                                  style: OrbitType.caption.copyWith(
                                    color: palette.inkSubtle,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Switch.adaptive(
                            value: _includeAddress,
                            onChanged: _salvando ? null : _alternarEndereco,
                          ),
                        ],
                      ),
                    ),
                  ),
                  if (_includeAddress) ..._camposDeEndereco(),
                ],
              ),
              const SizedBox(height: OrbitSpacing.md),

              _Secao(
                icon: Icons.sticky_note_2_outlined,
                title: 'Observações',
                caption: 'Horário de acesso, portaria, quem procurar.',
                children: [
                  TextField(
                    controller: _observacoes,
                    minLines: 3,
                    maxLines: 6,
                    textCapitalization: TextCapitalization.sentences,
                    decoration: const InputDecoration(
                      labelText: 'Observações (opcional)',
                      alignLabelWithHint: true,
                    ),
                  ),
                ],
              ),

              if (_erro != null) ...[
                const SizedBox(height: OrbitSpacing.md),
                OrbitCard(
                  tone: OrbitTone.danger,
                  child: Row(
                    children: [
                      Icon(Icons.error_outline_rounded, color: palette.danger),
                      const SizedBox(width: OrbitSpacing.ms),
                      Expanded(
                        child: Text(
                          _erro is OrbitException
                              ? (_erro! as OrbitException).publicMessage
                              : 'Não foi possível cadastrar. Tente novamente.',
                          style: OrbitType.body.copyWith(color: palette.danger),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ],
          ),
        ),
        footer: Row(
          children: [
            Expanded(
              child: OutlinedButton(
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size.fromHeight(52),
                ),
                onPressed: _salvando
                    ? null
                    : () => Navigator.of(context).pop(false),
                child: const Text('Cancelar'),
              ),
            ),
            const SizedBox(width: OrbitSpacing.ms),
            Expanded(
              flex: 2,
              child: FilledButton(
                style: FilledButton.styleFrom(
                  minimumSize: const Size.fromHeight(52),
                ),
                onPressed:
                    _valido &&
                        !_salvando &&
                        !_lookingUp &&
                        !_consultandoDocumento
                    ? _salvar
                    : null,
                child: Text(_salvando ? 'Cadastrando…' : 'Cadastrar'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  void _alternarEndereco(bool value) => setState(() {
    _includeAddress = value;
    _lookupVersion++;
    _lookingUp = false;
    _postalError = null;
  });

  List<Widget> _camposDeEndereco() {
    TextField campo(
      String key,
      String rotulo, {
      TextCapitalization caps = TextCapitalization.words,
      int? max,
    }) => TextField(
      controller: _address[key],
      maxLength: max,
      textCapitalization: caps,
      decoration: InputDecoration(
        labelText: '$rotulo (opcional)',
        counterText: '',
      ),
    );

    return [
      TextField(
        controller: _address['postalCode'],
        keyboardType: TextInputType.number,
        inputFormatters: [
          FilteringTextInputFormatter.digitsOnly,
          LengthLimitingTextInputFormatter(8),
        ],
        onChanged: _lookupPostalCode,
        decoration: InputDecoration(
          labelText: 'CEP (opcional)',
          prefixIcon: const Icon(Icons.local_post_office_outlined, size: 20),
          helperText: 'A busca é automática ao informar os 8 dígitos.',
          errorText: _postalError,
          errorMaxLines: 2,
          suffixIcon: _lookingUp ? const _Girando() : null,
        ),
      ),
      campo('street', 'Logradouro'),
      Row(
        children: [
          Expanded(flex: 2, child: campo('number', 'Número')),
          const SizedBox(width: OrbitSpacing.ms),
          Expanded(flex: 3, child: campo('complement', 'Complemento')),
        ],
      ),
      campo('district', 'Bairro'),
      Row(
        children: [
          Expanded(flex: 3, child: campo('city', 'Cidade')),
          const SizedBox(width: OrbitSpacing.ms),
          Expanded(
            flex: 2,
            child: campo(
              'stateCode',
              'UF',
              caps: TextCapitalization.characters,
              max: 2,
            ),
          ),
        ],
      ),
    ];
  }
}

class _Girando extends StatelessWidget {
  const _Girando();

  @override
  Widget build(BuildContext context) => const Padding(
    padding: EdgeInsets.all(14),
    child: SizedBox(
      width: 20,
      height: 20,
      child: CircularProgressIndicator(strokeWidth: 2),
    ),
  );
}

/// Empresa ou pessoa, em cartões grandes — a primeira decisão do cadastro.
class _TipoCard extends StatelessWidget {
  const _TipoCard({
    required this.icon,
    required this.title,
    required this.caption,
    required this.selected,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String caption;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Semantics(
      button: true,
      selected: selected,
      child: Material(
        color: selected ? palette.accentSoft : palette.surface,
        shape: RoundedRectangleBorder(
          borderRadius: OrbitRadius.card,
          side: BorderSide(
            color: selected ? palette.accent : palette.border,
            width: selected ? 1.5 : 1,
          ),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(OrbitSpacing.ms),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    OrbitIconPlate(
                      icon: icon,
                      size: 36,
                      background: selected
                          ? palette.accent
                          : palette.surfaceMuted,
                      foreground: selected ? Colors.white : palette.inkMuted,
                    ),
                    const Spacer(),
                    AnimatedSwitcher(
                      duration: const Duration(milliseconds: 160),
                      child: Icon(
                        selected
                            ? Icons.check_circle_rounded
                            : Icons.radio_button_unchecked_rounded,
                        key: ValueKey(selected),
                        size: 20,
                        color: selected ? palette.accent : palette.inkDisabled,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: OrbitSpacing.ms),
                Text(
                  title,
                  style: OrbitType.itemTitle.copyWith(
                    color: selected ? palette.accentStrong : palette.ink,
                  ),
                ),
                Text(
                  caption,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: OrbitType.caption.copyWith(
                    color: palette.inkSubtle,
                    fontSize: 12,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Uma seção do formulário: ícone, título, explicação e os campos num cartão.
class _Secao extends StatelessWidget {
  const _Secao({
    required this.icon,
    required this.title,
    required this.caption,
    required this.children,
  });

  final IconData icon;
  final String title;
  final String caption;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Container(
      padding: const EdgeInsets.all(OrbitSpacing.md),
      decoration: BoxDecoration(
        color: palette.surface,
        borderRadius: OrbitRadius.card,
        border: Border.all(color: palette.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(icon, size: 18, color: palette.accentStrong),
              const SizedBox(width: OrbitSpacing.sm),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: OrbitType.sectionTitle.copyWith(
                        color: palette.ink,
                        fontSize: 15,
                      ),
                    ),
                    Text(
                      caption,
                      style: OrbitType.caption.copyWith(
                        color: palette.inkSubtle,
                        fontSize: 12,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          for (final child in children) ...[
            const SizedBox(height: OrbitSpacing.ms),
            child,
          ],
        ],
      ),
    );
  }
}
