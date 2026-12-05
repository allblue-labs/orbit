/// O segundo serviço da OS aberta em campo, e a escolha de endereço.
///
/// Uma OS pode carregar dois serviços — "Desinstalação" num endereço e
/// "Instalação" em outro. O secundário é opcional: fechado, é só um botão; e
/// a OS sai com um serviço, como sempre.
library;

import 'package:flutter/material.dart';

import '../../../../core/contracts/walk_in_contracts.dart';
import '../../../../core/theme/orbit_theme.dart';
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

class WalkInSecondaryService extends StatelessWidget {
  const WalkInSecondaryService({
    super.key,
    required this.ativo,
    required this.natureza,
    required this.naturezas,
    required this.enderecos,
    required this.enderecoEscolhido,
    required this.setor,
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
  });

  final bool ativo;
  final String natureza;
  final Map<String, String> naturezas;

  /// Os endereços cadastrados do cliente — vazio no cliente novo.
  final List<WalkInAddressContract> enderecos;

  /// O cadastrado escolhido; nulo é "outro endereço", digitado abaixo.
  final String? enderecoEscolhido;
  final TextEditingController setor;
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

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    if (!ativo) {
      return Padding(
        padding: const EdgeInsets.only(top: OrbitSpacing.xs),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            OutlinedButton.icon(
              onPressed: () => onAtivo(true),
              icon: const Icon(Icons.add, size: 18),
              label: const Text('Adicionar serviço secundário'),
            ),
            const SizedBox(height: 4),
            Text(
              'Opcional — um segundo serviço na mesma OS, com o endereço dele.',
              style: OrbitType.caption.copyWith(color: palette.inkSubtle),
            ),
          ],
        ),
      );
    }

    final novoEndereco = enderecoEscolhido == null;
    return Container(
      margin: const EdgeInsets.only(top: OrbitSpacing.xs),
      padding: const EdgeInsets.fromLTRB(
        OrbitSpacing.ms,
        OrbitSpacing.xs,
        OrbitSpacing.ms,
        OrbitSpacing.ms,
      ),
      decoration: BoxDecoration(
        color: palette.surfaceMuted,
        borderRadius: OrbitRadius.card,
        border: Border.all(color: palette.border, width: 0.75),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  'Serviço secundário',
                  style: OrbitType.label.copyWith(color: palette.ink),
                ),
              ),
              TextButton.icon(
                onPressed: () => onAtivo(false),
                icon: const Icon(Icons.close, size: 18),
                label: const Text('Remover'),
              ),
            ],
          ),
          Text(
            'Tipo',
            style: OrbitType.caption.copyWith(color: palette.inkSubtle),
          ),
          const SizedBox(height: 6),
          Wrap(
            spacing: OrbitSpacing.sm,
            runSpacing: OrbitSpacing.xs,
            children: [
              for (final entrada in naturezas.entries)
                ChoiceChip(
                  label: Text(entrada.value),
                  selected: natureza == entrada.key,
                  onSelected: (_) => onNatureza(entrada.key),
                ),
            ],
          ),
          const SizedBox(height: OrbitSpacing.ms),
          if (enderecos.isNotEmpty)
            WalkInAddressChoice(
              titulo: 'Endereço do serviço secundário',
              enderecos: enderecos,
              escolhido: enderecoEscolhido,
              rotuloPadrao: 'Outro endereço',
              onEscolher: onEndereco,
            )
          else
            Padding(
              padding: const EdgeInsets.only(bottom: OrbitSpacing.sm),
              child: Text(
                'Endereço do serviço secundário',
                style: OrbitType.caption.copyWith(color: palette.inkSubtle),
              ),
            ),
          if (novoEndereco) ...[
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  flex: 3,
                  child: WalkInField(
                    label: 'Rua',
                    controller: rua,
                    maxLength: 255,
                  ),
                ),
                const SizedBox(width: OrbitSpacing.sm),
                Expanded(
                  child: WalkInField(
                    label: 'Número',
                    controller: numero,
                    maxLength: 40,
                  ),
                ),
              ],
            ),
            WalkInField(
              label: 'Complemento',
              controller: complemento,
              maxLength: 180,
            ),
            WalkInField(label: 'Bairro', controller: bairro, maxLength: 180),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  flex: 3,
                  child: WalkInField(
                    label: 'Cidade',
                    controller: cidade,
                    maxLength: 180,
                  ),
                ),
                const SizedBox(width: OrbitSpacing.sm),
                Expanded(
                  child: WalkInField(
                    label: 'UF',
                    controller: uf,
                    maxLength: 2,
                    textCapitalization: TextCapitalization.characters,
                  ),
                ),
              ],
            ),
            WalkInField(
              label: 'Ponto de referência',
              controller: referencia,
              maxLength: 255,
              maxLines: 2,
              helper: 'Rua e cidade bastam para o endereço entrar no cadastro.',
            ),
          ],
          WalkInField(
            label: 'Setor',
            controller: setor,
            maxLength: 120,
            hint: 'Recepção, sala 2, cobertura',
          ),
        ],
      ),
    );
  }
}
