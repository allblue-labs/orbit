import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/routing/orbit_router.dart';
import '../../../core/theme/orbit_theme.dart';
import '../../../core/widgets/section_states.dart';
import '../application/documents_providers.dart';
import 'document_open_sheet.dart';

class NotifiedDocumentScreen extends ConsumerWidget {
  const NotifiedDocumentScreen({super.key, required this.artifactId});

  final String artifactId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final provider = notifiedDocumentProvider(artifactId);
    final document = ref.watch(provider);

    return Scaffold(
      backgroundColor: context.orbit.background,
      appBar: AppBar(
        title: const Text('Documento'),
        leading: BackButton(
          onPressed: () => context.canPop()
              ? context.pop()
              : context.go(OrbitRoutes.documents),
        ),
      ),
      body: document.when(
        loading: () => const Padding(
          padding: EdgeInsets.all(OrbitSpacing.gutter),
          child: SectionLoading(lines: 4),
        ),
        error: (error, _) => Padding(
          padding: const EdgeInsets.all(OrbitSpacing.gutter),
          child: SectionError(
            error: error,
            onRetry: () => ref.invalidate(provider),
          ),
        ),
        data: (value) => value == null
            ? Center(
                child: TextButton(
                  onPressed: () => context.go(OrbitRoutes.documents),
                  child: const Text('Documento indisponível. Ver documentos'),
                ),
              )
            : Padding(
                padding: const EdgeInsets.only(top: OrbitSpacing.md),
                child: DocumentOpenSheet(
                  key: ValueKey(value.artifactId),
                  document: value,
                ),
              ),
      ),
    );
  }
}
