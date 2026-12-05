/// Feedback para o time do Orbit, direto do aplicativo.
///
/// O mesmo canal da página de feedback do painel web (`POST /feedback`): o
/// envio fica registrado na organização e chega por e-mail ao time do Orbit.
/// Em campo é onde mais aparece "não consegui concluir" — e é ali que a
/// pessoa está com o problema na mão.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:package_info_plus/package_info_plus.dart';

import '../../../app/providers.dart';
import '../../../core/errors/orbit_exception.dart';
import '../../../core/theme/orbit_theme.dart';

Future<void> showFeedbackSheet(BuildContext context) =>
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      backgroundColor: context.orbit.surface,
      builder: (_) => const FeedbackSheet(),
    );

const _categorias = <(String, String, IconData)>[
  ('PROBLEM', 'Problema', Icons.bug_report_outlined),
  ('SUGGESTION', 'Sugestão', Icons.lightbulb_outline),
  ('QUESTION', 'Dúvida', Icons.help_outline),
  ('PRAISE', 'Elogio', Icons.favorite_outline),
];

const _areas = <(String, String)>[
  ('MOBILE_APP', 'Aplicativo mobile'),
  ('OPERATIONS', 'Operações e atendimentos'),
  ('SCHEDULING', 'Agenda'),
  ('CUSTOMERS', 'Clientes e equipamentos'),
  ('QUOTES', 'Orçamentos e vendas'),
  ('FINANCIAL', 'Financeiro'),
  ('DOCUMENTS', 'Documentos e relatórios'),
  ('PMOC', 'PMOC'),
  ('ACCOUNT', 'Conta, equipe e plano'),
  ('OTHER', 'Outro'),
];

const _gravidades = <(String, String)>[
  ('LOW', 'Baixa — dá para contornar'),
  ('MEDIUM', 'Média — atrapalha o trabalho'),
  ('HIGH', 'Alta — impede parte do trabalho'),
  ('BLOCKING', 'Bloqueante — a operação parou'),
];

class FeedbackSheet extends ConsumerStatefulWidget {
  const FeedbackSheet({super.key});

  @override
  ConsumerState<FeedbackSheet> createState() => _FeedbackSheetState();
}

class _FeedbackSheetState extends ConsumerState<FeedbackSheet> {
  final _formulario = GlobalKey<FormState>();
  final _titulo = TextEditingController();
  final _detalhes = TextEditingController();
  String _categoria = 'PROBLEM';
  String _area = 'MOBILE_APP';
  String? _gravidade;
  bool _podeResponder = true;
  bool _enviando = false;
  String? _erro;

  @override
  void dispose() {
    _titulo.dispose();
    _detalhes.dispose();
    super.dispose();
  }

  Future<void> _enviar() async {
    if (!(_formulario.currentState?.validate() ?? false)) return;
    setState(() {
      _enviando = true;
      _erro = null;
    });
    final navegador = Navigator.of(context);
    final mensageiro = ScaffoldMessenger.maybeOf(context);
    try {
      String? versao;
      try {
        final info = await PackageInfo.fromPlatform();
        versao = '${info.version}+${info.buildNumber}';
      } catch (_) {
        versao = null;
      }
      await ref
          .read(apiClientProvider)
          .post<Map<String, dynamic>>(
            '/feedback',
            body: {
              'category': _categoria,
              'area': _area,
              if (_categoria == 'PROBLEM' && _gravidade != null)
                'severity': _gravidade,
              'title': _titulo.text.trim(),
              'description': _detalhes.text.trim(),
              'client': 'MOBILE',
              if (versao != null) 'appVersion': versao,
              'allowContact': _podeResponder,
            },
          );
      navegador.pop();
      mensageiro?.showSnackBar(
        const SnackBar(
          content: Text('Feedback enviado ao time do Orbit. Obrigado!'),
        ),
      );
    } catch (error) {
      if (!mounted) return;
      setState(
        () => _erro = OrbitException.publicCopyForAny(
          error,
          prefixo: 'Não foi possível enviar o feedback.',
        ),
      );
    } finally {
      if (mounted) setState(() => _enviando = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = context.orbit;
    return Padding(
      padding: EdgeInsets.only(
        left: 20,
        right: 20,
        bottom: MediaQuery.viewInsetsOf(context).bottom + 20,
      ),
      child: Form(
        key: _formulario,
        child: ListView(
          shrinkWrap: true,
          children: [
            Text(
              'Enviar feedback',
              style: Theme.of(context).textTheme.titleLarge,
            ),
            const SizedBox(height: 4),
            Text(
              'Conte o que travou, o que pode melhorar, o que ficou confuso '
              'ou o que funcionou bem. Chega direto ao time do Orbit.',
              style: TextStyle(color: palette.inkMuted),
            ),
            const SizedBox(height: 16),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final (valor, rotulo, icone) in _categorias)
                  ChoiceChip(
                    key: Key('feedback.category.$valor'),
                    avatar: Icon(icone, size: 18),
                    label: Text(rotulo),
                    selected: _categoria == valor,
                    onSelected: (_) => setState(() => _categoria = valor),
                  ),
              ],
            ),
            const SizedBox(height: 16),
            DropdownButtonFormField<String>(
              initialValue: _area,
              decoration: const InputDecoration(labelText: 'Área do Orbit'),
              items: [
                for (final (valor, rotulo) in _areas)
                  DropdownMenuItem(value: valor, child: Text(rotulo)),
              ],
              onChanged: (valor) => setState(() => _area = valor ?? _area),
            ),
            if (_categoria == 'PROBLEM') ...[
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                key: const Key('feedback.severity'),
                initialValue: _gravidade,
                decoration: const InputDecoration(
                  labelText: 'Quanto atrapalha',
                ),
                items: [
                  for (final (valor, rotulo) in _gravidades)
                    DropdownMenuItem(value: valor, child: Text(rotulo)),
                ],
                validator: (valor) => valor == null
                    ? 'Diga o quanto o problema atrapalha.'
                    : null,
                onChanged: (valor) => setState(() => _gravidade = valor),
              ),
            ],
            const SizedBox(height: 12),
            TextFormField(
              key: const Key('feedback.title'),
              controller: _titulo,
              maxLength: 160,
              textCapitalization: TextCapitalization.sentences,
              decoration: const InputDecoration(
                labelText: 'Título',
                hintText: 'Ex.: Não consigo concluir a OS',
              ),
              validator: (valor) => (valor ?? '').trim().length < 3
                  ? 'Dê um título curto (pelo menos 3 letras).'
                  : null,
            ),
            const SizedBox(height: 4),
            TextFormField(
              key: const Key('feedback.description'),
              controller: _detalhes,
              maxLength: 5000,
              minLines: 4,
              maxLines: 8,
              textCapitalization: TextCapitalization.sentences,
              decoration: const InputDecoration(
                labelText: 'Detalhes',
                hintText:
                    'O que você estava fazendo e o que aconteceu. '
                    'Se apareceu uma mensagem de erro, escreva aqui.',
                alignLabelWithHint: true,
              ),
              validator: (valor) => (valor ?? '').trim().length < 10
                  ? 'Descreva com um pouco mais de detalhe.'
                  : null,
            ),
            SwitchListTile.adaptive(
              contentPadding: EdgeInsets.zero,
              value: _podeResponder,
              onChanged: (valor) => setState(() => _podeResponder = valor),
              title: const Text('O time do Orbit pode me responder por e-mail'),
            ),
            if (_erro != null) ...[
              const SizedBox(height: 8),
              Text(_erro!, style: TextStyle(color: palette.danger)),
            ],
            const SizedBox(height: 12),
            FilledButton.icon(
              key: const Key('feedback.submit'),
              onPressed: _enviando ? null : _enviar,
              icon: _enviando
                  ? const SizedBox.square(
                      dimension: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.send_rounded),
              label: const Text('Enviar feedback'),
            ),
          ],
        ),
      ),
    );
  }
}
