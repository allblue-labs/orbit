/// Abrir os primeiros passos pelo perfil, com todas as etapas.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/errors/orbit_exception.dart';
import '../application/first_steps.dart';
import 'first_steps_screen.dart';

Future<void> openFirstStepsFromProfile(
  BuildContext context,
  WidgetRef ref,
) async {
  final FirstStepsStatus status;
  try {
    status = await readFreshFirstStepsStatus(ref);
  } on Object catch (error) {
    if (!context.mounted) return;
    ScaffoldMessenger.maybeOf(context)?.showSnackBar(
      SnackBar(
        content: Text(
          OrbitException.publicCopyForAny(
            error,
            prefixo: 'Não foi possível abrir o assistente.',
          ),
        ),
      ),
    );
    return;
  }
  if (!context.mounted) return;
  await showFirstSteps(context, status: status, onlyPending: false);
}
