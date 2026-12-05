/// O segundo serviço da OS aberta em campo, e a escolha de endereço.
///
/// Uma OS pode carregar dois serviços — "Desinstalação" num endereço e
/// "Instalação" em outro. O secundário é opcional: fechado, é só um botão; e
/// a OS sai com um serviço, como sempre.
///
/// O caso comum é os dois serviços no mesmo lugar: por isso "Considerar o
/// endereço do primeiro serviço" vem ligado e o formulário de endereço fica
/// escondido. Desligado, aparece a escolha entre os endereços do cliente ou
/// um novo, com a busca por CEP igual à do cadastro.
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/contracts/walk_in_contracts.dart';
import '../../../../core/errors/orbit_exception.dart';
import '../../../../core/theme/orbit_theme.dart';
import '../../application/walk_in_providers.dart';
import 'walk_in_fields.dart';

/// Escolher um dos endereços cadastrados do cliente.
///
/// [escolhido] nulo é a opção [rotuloPadrao]: "Principal do cadastro" para o
/// serviço primário, "Outro endereço" para o secundário.
class WalkInAddressChoice extends StatelessWidget {
  const WalkInAddressChoice({
    super.key,
    required this.titulo,
    required this.enderecos,
    required this.escolhido,
    required this.rotuloPadrao,
    required this.onEscolher,
  });

  final String titulo;
  final List<WalkInAddressContract> enderecos;
  final String? escolhido;
  final String rotuloPadrao;
  final ValueChanged<String?> onEscolher;

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    final atual = enderecos.where((e) => e.id == escolhido).firstOrNull;
    return Padding(
      padding: const EdgeInsets.only(bottom: OrbitSpacing.ms),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            titulo,
            style: OrbitType.caption.copyWith(color: palette.inkSubtle),
          ),
          const SizedBox(height: 6),
          Wrap(
            spacing: OrbitSpacing.sm,
            runSpacing: OrbitSpacing.xs,
            children: [
              ChoiceChip(
                label: Text(rotuloPadrao),
                selected: escolhido == null,
                onSelected: (_) => onEscolher(null),
              ),
              for (final endereco in enderecos)
                ChoiceChip(
                  label: Text(
                    endereco.label.trim().isEmpty
                        ? endereco.street
                        : endereco.label,
                  ),
                  selected: escolhido == endereco.id,
                  onSelected: (_) => onEscolher(endereco.id),
                ),
            ],
          ),
          if (atual != null)
            Padding(
              padding: const EdgeInsets.only(top: OrbitSpacing.xs),
              child: Text(
                atual.oneLine,
                style: OrbitType.caption.copyWith(color: palette.inkMuted),
              ),
            ),
        ],
      ),
    );
  }
}

class WalkInSecondaryService extends ConsumerStatefulWidget {
  const WalkInSecondaryService({
    super.key,
    required this.ativo,
    required this.natureza,
    required this.naturezas,
    required this.enderecos,
    required this.enderecoEscolhido,
    required this.mesmoEndereco,
    required this.resumoDoPrimario,
    required this.setor,
    required this.cep,
    required this.rua,
    required this.numero,
    required this.complemento,
    required this.bairro,
    required this.cidade,
    required this.uf,
    required this.referencia,
    required this.onAtivo,
    required this.onNatureza,
    required this.onEndereco,
    required this.onMesmoEndereco,
    required this.onMudou,
  });

  final bool ativo;
  final String natureza;
  final Map<String, String> naturezas;

  /// Os endereços cadastrados do cliente — vazio no cliente novo.
  final List<WalkInAddressContract> enderecos;

  /// O cadastrado escolhido; nulo é "outro endereço", digitado abaixo.
  final String? enderecoEscolhido;

  /// O secundário é feito no endereço do primário (o padrão).
  final bool mesmoEndereco;

  /// O endereço do primário numa linha, quando se sabe.
  final String? resumoDoPrimario;
  final TextEditingController setor;
  final TextEditingController cep;
  final TextEditingController rua;
  final TextEditingController numero;
  final TextEditingController complemento;
  final TextEditingController bairro;
  final TextEditingController cidade;
  final TextEditingController uf;
  final TextEditingController referencia;
  final ValueChanged<bool> onAtivo;
  final ValueChanged<String> onNatureza;
  final ValueChanged<String?> onEndereco;
  final ValueChanged<bool> onMesmoEndereco;

  /// Algo digitado mudou: quem guarda o rascunho recalcula se dá para abrir.
  final VoidCallback onMudou;

  @override
  ConsumerState<WalkInSecondaryService> createState() =>
      _WalkInSecondaryServiceState();
}

class _WalkInSecondaryServiceState
    extends ConsumerState<WalkInSecondaryService> {
  Timer? _cepTimer;
  int _cepRequest = 0;
  bool _consultando = false;
  String? _aviso;

  @override
  void dispose() {
    _cepTimer?.cancel();
    super.dispose();
  }

  String _digits(String value) => value.replaceAll(RegExp(r'\D'), '');

  void _cepMudou(String _) {
    _cepTimer?.cancel();
    _cepRequest++;
    setState(() {
      _consultando = false;
      _aviso = null;
    });
    widget.onMudou();
    if (_digits(widget.cep.text).length == 8) {
      _cepTimer = Timer(const Duration(milliseconds: 450), () {
        unawaited(_consultarCep());
      });
    }
  }

  Future<void> _consultarCep() async {
    final digitos = _digits(widget.cep.text);
    if (digitos.length != 8 || _consultando) return;
    _cepTimer?.cancel();
    final request = ++_cepRequest;
    bool atual() =>
        mounted &&
        request == _cepRequest &&
        _digits(widget.cep.text) == digitos;
    final campos = {
      widget.rua: (PostalAddressContract e) => e.street,
      widget.bairro: (PostalAddressContract e) => e.district,
      widget.cidade: (PostalAddressContract e) => e.city,
      widget.uf: (PostalAddressContract e) => e.stateCode,
    };
    final antes = {for (final c in campos.keys) c: c.text};
    setState(() {
      _consultando = true;
      _aviso = null;
    });
    try {
      final endereco = await ref
          .read(walkInRepositoryProvider)
          .postalCode(digitos);
      if (!atual()) return;
      setState(() {
        for (final entry in campos.entries) {
          final valor = entry.value(endereco).trim();
          /* Não sobrescreve o que a pessoa editou durante a consulta. */
          if (valor.isNotEmpty && entry.key.text == antes[entry.key]) {
            entry.key.text = valor;
          }
        }
      });
      widget.onMudou();
    } on Object catch (error) {
      if (atual()) {
        setState(
          () => _aviso =
              '${OrbitException.publicCopyForAny(error, prefixo: 'Não foi possível consultar o CEP.')} Você pode preencher o endereço manualmente.',
        );
      }
    } finally {
      if (atual()) setState(() => _consultando = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    if (!widget.ativo) {
      return Padding(
        padding: const EdgeInsets.only(top: OrbitSpacing.xs),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            OutlinedButton.icon(
              onPressed: () => widget.onAtivo(true),
              icon: const Icon(Icons.add, size: 18),
              label: const Text('Adicionar serviço secundário'),
            ),
            const SizedBox(height: 4),
            Text(
              'Opcional — um segundo serviço na mesma OS, como Desinstalação + Instalação.',
              style: OrbitType.caption.copyWith(color: palette.inkSubtle),
            ),
          ],
        ),
      );
    }

    final outroEndereco = !widget.mesmoEndereco;
    final digitado = outroEndereco && widget.enderecoEscolhido == null;
    return Container(
      margin: const EdgeInsets.only(top: OrbitSpacing.xs),
      decoration: BoxDecoration(
        color: palette.surfaceMuted,
        borderRadius: OrbitRadius.card,
        border: Border.all(color: palette.border, width: 0.75),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          /* Cabeçalho: o que é e como tirar. */
          Padding(
            padding: const EdgeInsets.fromLTRB(
              OrbitSpacing.ms,
              OrbitSpacing.xs,
              OrbitSpacing.xs,
              0,
            ),
            child: Row(
              children: [
                Icon(Icons.layers_outlined, size: 18, color: palette.inkMuted),
                const SizedBox(width: OrbitSpacing.sm),
                Expanded(
                  child: Text(
                    'Serviço secundário',
                    style: OrbitType.label.copyWith(color: palette.ink),
                  ),
                ),
                TextButton.icon(
                  onPressed: () => widget.onAtivo(false),
                  icon: const Icon(Icons.close, size: 18),
                  label: const Text('Remover'),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(
              OrbitSpacing.ms,
              0,
              OrbitSpacing.ms,
              OrbitSpacing.ms,
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _Rotulo('Tipo de serviço'),
                Wrap(
                  spacing: OrbitSpacing.sm,
                  runSpacing: OrbitSpacing.xs,
                  children: [
                    for (final entrada in widget.naturezas.entries)
                      ChoiceChip(
                        label: Text(entrada.value),
                        selected: widget.natureza == entrada.key,
                        onSelected: (_) => widget.onNatureza(entrada.key),
                      ),
                  ],
                ),
                const SizedBox(height: OrbitSpacing.ms),
                WalkInField(
                  label: 'Setor (opcional)',
                  controller: widget.setor,
                  maxLength: 120,
                  hint: 'Recepção, sala 2, cobertura',
                ),
              ],
            ),
          ),
          Divider(height: 1, thickness: 0.75, color: palette.border),

          /* Endereço: o do primeiro serviço, por padrão. */
          SwitchListTile.adaptive(
            value: widget.mesmoEndereco,
            onChanged: widget.onMesmoEndereco,
            contentPadding: const EdgeInsets.symmetric(
              horizontal: OrbitSpacing.ms,
            ),
            title: const Text(
              'Considerar o endereço do primeiro serviço',
              style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
            ),
            subtitle: Text(
              widget.mesmoEndereco
                  ? (widget.resumoDoPrimario?.trim().isNotEmpty ?? false)
                        ? widget.resumoDoPrimario!
                        : 'O serviço secundário é feito no mesmo endereço.'
                  : 'Informe onde o serviço secundário é feito.',
              style: OrbitType.caption.copyWith(color: palette.inkMuted),
            ),
          ),
          if (outroEndereco)
            Padding(
              padding: const EdgeInsets.fromLTRB(
                OrbitSpacing.ms,
                OrbitSpacing.xs,
                OrbitSpacing.ms,
                OrbitSpacing.ms,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (widget.enderecos.isNotEmpty)
                    WalkInAddressChoice(
                      titulo: 'Endereço do serviço secundário',
                      enderecos: widget.enderecos,
                      escolhido: widget.enderecoEscolhido,
                      rotuloPadrao: 'Outro endereço',
                      onEscolher: widget.onEndereco,
                    ),
                  if (digitado) ..._campos(palette),
                ],
              ),
            ),
        ],
      ),
    );
  }

  List<Widget> _campos(OrbitPalette palette) => [
    if (widget.enderecos.isEmpty) _Rotulo('Endereço do serviço secundário'),
    WalkInField(
      label: 'CEP',
      controller: widget.cep,
      hint: '00000-000',
      keyboardType: TextInputType.number,
      inputFormatters: const [PostalCodeInputFormatter()],
      onChanged: _cepMudou,
      helper: 'Ao completar o CEP, o endereço é preenchido automaticamente.',
      suffix: _consultando
          ? const Padding(
              padding: EdgeInsets.all(12),
              child: SizedBox(
                width: 18,
                height: 18,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
            )
          : IconButton(
              tooltip: 'Buscar endereço do CEP',
              icon: const Icon(Icons.travel_explore, size: 20),
              onPressed: _consultarCep,
            ),
    ),
    if (_aviso != null)
      Padding(
        padding: const EdgeInsets.only(bottom: OrbitSpacing.sm),
        child: Text(
          _aviso!,
          style: OrbitType.caption.copyWith(color: palette.warning),
        ),
      ),
    Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          flex: 3,
          child: WalkInField(
            label: 'Rua',
            controller: widget.rua,
            maxLength: 255,
            onChanged: (_) => widget.onMudou(),
          ),
        ),
        const SizedBox(width: OrbitSpacing.sm),
        Expanded(
          child: WalkInField(
            label: 'Número',
            controller: widget.numero,
            maxLength: 40,
          ),
        ),
      ],
    ),
    WalkInField(
      label: 'Complemento',
      controller: widget.complemento,
      maxLength: 180,
    ),
    WalkInField(label: 'Bairro', controller: widget.bairro, maxLength: 180),
    Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          flex: 3,
          child: WalkInField(
            label: 'Cidade',
            controller: widget.cidade,
            maxLength: 180,
            onChanged: (_) => widget.onMudou(),
          ),
        ),
        const SizedBox(width: OrbitSpacing.sm),
        Expanded(
          child: WalkInField(
            label: 'UF',
            controller: widget.uf,
            maxLength: 2,
            textCapitalization: TextCapitalization.characters,
          ),
        ),
      ],
    ),
    WalkInField(
      label: 'Ponto de referência',
      controller: widget.referencia,
      maxLength: 255,
      maxLines: 2,
      hint: 'Portão azul ao lado da padaria',
    ),
  ];
}

class _Rotulo extends StatelessWidget {
  const _Rotulo(this.texto);

  final String texto;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 6),
    child: Text(
      texto,
      style: OrbitType.caption.copyWith(color: context.orbit.inkSubtle),
    ),
  );
}
