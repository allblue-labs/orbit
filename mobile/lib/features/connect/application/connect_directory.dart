/// O diretório público do Connect, visto pelo app.
///
/// Nada aqui é guardado em cache local: um perfil despublicado, pausado ou
/// inelegível some na próxima leitura, e o aparelho nunca decide sozinho que
/// uma empresa está visível.
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers.dart';
import '../../../core/contracts/connect_directory_contracts.dart';
import '../../../core/network/connect_directory_source.dart';

final connectDirectoryProvider = Provider<ConnectDirectorySource>(
  (ref) => HttpConnectDirectorySource.create(
    ref.watch(environmentProvider).apiBaseUrl,
  ),
);

/// Perfil público por `slug`. `null` = não está visível agora.
final connectPublicProfileProvider = FutureProvider.autoDispose
    .family<ConnectPublicProfile?, String>(
      (ref, slug) => ref.watch(connectDirectoryProvider).profile(slug),
    );

/// Filtros rápidos do mapa: serviços da taxonomia HVAC-R vigente.
const connectQuickServices = [
  ('AC_INSTALLATION', 'Instalação'),
  ('AC_CLEANING', 'Higienização'),
  ('AC_CORRECTIVE_MAINTENANCE', 'Conserto'),
  ('PMOC_PROGRAM', 'PMOC'),
  ('COMMERCIAL_REFRIGERATION_MAINTENANCE', 'Refrigeração'),
];
