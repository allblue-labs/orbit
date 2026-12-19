import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// O SDK da Mapbox só pode ser tocado pelo mapa do Connect: o workspace
/// profissional nunca o importa, nunca cria mapa nem entrega token.
void main() {
  test('mapbox_maps_flutter só é importado por connect_map.dart', () {
    final importers = Directory('lib')
        .listSync(recursive: true)
        .whereType<File>()
        .where((file) => file.path.endsWith('.dart'))
        .where(
          (file) =>
              file.readAsStringSync().contains('package:mapbox_maps_flutter/'),
        )
        .map((file) => file.path.replaceAll(r'\', '/'))
        .toList();
    expect(importers, ['lib/features/connect/presentation/connect_map.dart']);
  });

  test('connect_map.dart só é usado pelas telas do Connect', () {
    final users = Directory('lib')
        .listSync(recursive: true)
        .whereType<File>()
        .where((file) => file.path.endsWith('.dart'))
        .where((file) => file.readAsStringSync().contains('connect_map.dart'))
        .map((file) => file.path.replaceAll(r'\', '/'))
        .where((path) => !path.startsWith('lib/features/connect/'))
        .toList();
    expect(users, isEmpty);
  });
}
