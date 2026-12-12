/// Pedir ao cliente que assine o contrato do PMOC, pelo app ou por link.
///
/// Os dois caminhos chegam ao mesmo envio: o contrato aparece em "Contratos"
/// no app do cliente e também abre pelo link. Pedir no app não troca o link:
/// se já há um envio no prazo, ele continua valendo. Gerar um link novo, sim,
/// invalida o anterior (o token só existe na resposta).
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../core/presentation/orbit_format.dart';
import '../../../core/theme/orbit_theme.dart';
import '../data/owner_repository.dart';
import 'owner_controls.dart';
import 'owner_style.dart';

/// Pode pedir assinatura deste plano? Igual à web: precisa de equipamento
/// coberto, e plano cancelado não recebe pedido.
bool ownerPmocCanRequestSignature(OwnerRow plan) =>
    plan['status'] != 'CANCELLED' &&
    ((plan['coveredEquipment'] as num?) ?? 0) > 0;

/// As duas formas de pedir a assinatura, numa folha.
Future<bool> ownerPmocSignature(
  BuildContext context,
  OwnerRepository repo,
  OwnerRow plan,
) {
  final id = Uri.encodeComponent('${plan['id']}');
  return ownerActions(
    context,
    'Assinatura do cliente',
    [
      OwnerAction(
        'Solicitar no app',
        Icons.phone_iphone_outlined,
        description: 'O contrato aparece em «Contratos» no app do cliente.',
        () => ownerPmocRequestInApp(context, repo, id),
      ),
      OwnerAction(
        'Gerar link de assinatura',
        Icons.link,
        description: 'Para enviar por WhatsApp ou outro aplicativo.',
        () async {
          final link = await repo.create('/pmoc/plans/$id/signature-link', {});
          if (!context.mounted) return true;
          await _showLink(context, repo, id, link);
          return true;
        },
      ),
    ],
    icon: Icons.draw_outlined,
    eyebrow: 'Contrato do PMOC',
    subtitle: [
      ownerText(plan, ['code']),
      ownerText(ownerRow(plan['customer'])),
    ].where((part) => part.isNotEmpty).join(' · '),
  );
}

/// Pede no app e diz o que aconteceu. Sem acesso ao app, o pedido fica
/// guardado, mas o dono precisa saber que ninguém vai vê-lo ainda.
Future<bool> ownerPmocRequestInApp(
  BuildContext context,
  OwnerRepository repo,
  String encodedPlanId,
) async {
  final result = await repo.create(
    '/pmoc/plans/$encodedPlanId/signature-request',
    {},
  );
  if (context.mounted) {
    ScaffoldMessenger.maybeOf(context)?.showSnackBar(
      SnackBar(
        content: Text(
          result['customerAppAccess'] == true
              ? 'Pedido enviado. O cliente assina em «Contratos» no app.'
              : 'Pedido registrado, mas o cliente ainda não tem acesso ao app. '
                    'Crie o acesso em Clientes ou envie o link.',
        ),
      ),
    );
  }
  return true;
}

Future<void> _showLink(
  BuildContext context,
  OwnerRepository repo,
  String encodedPlanId,
  OwnerRow link,
) {
  final url = ownerString(link, 'url');
  final code = ownerString(link, 'planCode') ?? '';
  final expires = DateTime.tryParse(ownerString(link, 'expiresAt') ?? '');
  final message =
      'Olá! Segue o contrato do plano de manutenção $code para sua '
      'conferência e assinatura: $url';
  return showModalBottomSheet<void>(
    context: context,
    useSafeArea: true,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (sheet) {
      final palette = sheet.orbit;
      return SafeArea(
        top: false,
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(
            OrbitSpacing.gutter,
            0,
            OrbitSpacing.gutter,
            OrbitSpacing.lg,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              OwnerSheetHeader(
                icon: Icons.link,
                eyebrow: 'Link de assinatura',
                title: code.isEmpty ? 'Contrato do PMOC' : 'Plano $code',
                subtitle: expires == null
                    ? null
                    : 'Vale até ${OrbitFormat.dateHourOf(expires)}',
              ),
              const SizedBox(height: OrbitSpacing.lg),
              if (url == null)
                const OwnerNote(
                  icon: Icons.error_outline,
                  text:
                      'O servidor não informou o endereço público do link. '
                      'Gere o link pela versão web ou peça a assinatura no '
                      'app.',
                )
              else ...[
                Container(
                  padding: const EdgeInsets.all(OrbitSpacing.md),
                  decoration: BoxDecoration(
                    color: palette.surfaceMuted,
                    borderRadius: OrbitRadius.card,
                  ),
                  child: SelectableText(
                    url,
                    key: const Key('pmoc-signature-link'),
                    style: OrbitType.caption.copyWith(color: palette.ink),
                  ),
                ),
                const SizedBox(height: OrbitSpacing.md),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () async {
                          await Clipboard.setData(ClipboardData(text: url));
                          if (sheet.mounted) {
                            ScaffoldMessenger.maybeOf(sheet)?.showSnackBar(
                              const SnackBar(content: Text('Link copiado.')),
                            );
                          }
                        },
                        icon: const Icon(Icons.copy),
                        label: const Text('Copiar'),
                      ),
                    ),
                    const SizedBox(width: OrbitSpacing.sm),
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () => launchUrl(
                          Uri.https('wa.me', '/', {'text': message}),
                          mode: LaunchMode.externalApplication,
                        ),
                        icon: const Icon(Icons.chat_outlined),
                        label: const Text('WhatsApp'),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: OrbitSpacing.sm),
                FilledButton.icon(
                  onPressed: () => SharePlus.instance.share(
                    ShareParams(
                      text: message,
                      subject: 'Contrato para assinatura',
                    ),
                  ),
                  icon: const Icon(Icons.ios_share),
                  label: const Text('Compartilhar'),
                ),
              ],
              const SizedBox(height: OrbitSpacing.sm),
              OutlinedButton.icon(
                key: const Key('pmoc-signature-in-app'),
                onPressed: () async {
                  try {
                    await ownerPmocRequestInApp(sheet, repo, encodedPlanId);
                  } catch (error) {
                    if (sheet.mounted) {
                      ScaffoldMessenger.maybeOf(sheet)?.showSnackBar(
                        SnackBar(content: Text(ownerError(error))),
                      );
                    }
                  }
                },
                icon: const Icon(Icons.phone_iphone_outlined),
                label: const Text('Solicitar também no app'),
              ),
              const SizedBox(height: OrbitSpacing.md),
              Text(
                'Copie agora: o link não pode ser consultado depois. Gerar '
                'outro para este contrato invalida este na mesma hora.',
                style: OrbitType.caption.copyWith(color: palette.inkMuted),
              ),
            ],
          ),
        ),
      );
    },
  );
}
