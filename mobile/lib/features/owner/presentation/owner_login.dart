import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../core/theme/orbit_theme.dart';

const _accentGroups = {
  'a': 'áàãâä',
  'e': 'éèêë',
  'i': 'íìîï',
  'o': 'óòõôö',
  'u': 'úùûü',
  'c': 'ç',
  'n': 'ñ',
  'y': 'ý',
};

String _ascii(String value) {
  var result = value.toLowerCase();
  for (final group in _accentGroups.entries) {
    result = result.replaceAll(RegExp('[${group.value}]'), group.key);
  }
  return result;
}

String? ownerOrganizationDomain(String? slug) {
  final label = _ascii(slug ?? '')
      .replaceAll(RegExp('[^a-z0-9-]+'), '-')
      .replaceAll(RegExp('-+'), '-')
      .replaceAll(RegExp(r'^-|-$'), '');
  final truncated = label.length > 63 ? label.substring(0, 63) : label;
  final clean = truncated.replaceFirst(RegExp(r'-$'), '');
  return clean.isEmpty ? null : '$clean.com';
}

String ownerLoginLocalPart(String value) {
  final clean = _ascii(value.split('@').first.trim())
      .replaceAll(RegExp(r'\s+'), '.')
      .replaceAll(RegExp(r'[^a-z0-9._-]+'), '')
      .replaceAll(RegExp(r'\.+'), '.')
      .replaceAll(RegExp(r'^[._-]+|[._-]+$'), '');
  final truncated = clean.length > 64 ? clean.substring(0, 64) : clean;
  return truncated.replaceFirst(RegExp(r'[._-]+$'), '');
}

String ownerSuggestedLogin(String firstName, String lastName) {
  const particles = {'da', 'de', 'do', 'das', 'dos', 'e'};
  return ownerLoginLocalPart(
    '$firstName $lastName'
        .split(RegExp(r'\s+'))
        .map(ownerLoginLocalPart)
        .where((part) => part.isNotEmpty && !particles.contains(part))
        .join('.'),
  );
}

Future<void> showOwnerTemporaryCredentials(
  BuildContext context, {
  required String email,
  required String password,
  required String instructions,
}) => showDialog<void>(
  context: context,
  builder: (dialog) => AlertDialog(
    title: const Text('Acesso pronto'),
    icon: Icon(Icons.key_rounded, color: dialog.orbit.accent),
    content: SingleChildScrollView(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text('E-mail de acesso'),
          SelectableText(email),
          const SizedBox(height: OrbitSpacing.sm),
          const Text('Senha temporária'),
          SelectableText(password, style: OrbitType.sectionTitle),
          const SizedBox(height: OrbitSpacing.md),
          Text(instructions),
          const SizedBox(height: OrbitSpacing.xs),
          const Text('A senha aparece uma única vez.'),
        ],
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(dialog),
        child: const Text('Fechar'),
      ),
      FilledButton.icon(
        onPressed: () async {
          await Clipboard.setData(
            ClipboardData(
              text:
                  'E-mail de acesso: $email\nSenha temporária: $password\n\n$instructions',
            ),
          );
          if (dialog.mounted) Navigator.pop(dialog);
        },
        icon: const Icon(Icons.copy_outlined),
        label: const Text('Copiar acesso'),
      ),
    ],
  ),
);
