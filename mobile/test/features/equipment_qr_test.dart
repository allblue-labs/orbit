/// A leitura da etiqueta de equipamento.
///
/// O token é chave de busca, e o que a câmera lê pode ser qualquer coisa. O
/// que estes testes cobram é que só um token de verdade vire requisição.
library;

import 'package:flutter_test/flutter_test.dart';
import 'package:orbit_operator/features/equipment/application/equipment_qr_link.dart';
import 'package:orbit_operator/features/equipment/data/equipment_qr_repository.dart';

/// 43 caracteres base64url — o formato que o servidor aceita.
const token = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde';

void main() {
  test('o token tem o comprimento que o backend exige', () {
    expect(token.length, 43);
  });

  test('a etiqueta carrega uma URL, e o token é o último segmento', () {
    expect(equipmentQrToken('https://app.orbit.local/q/$token'), token);
    expect(equipmentQrToken('http://localhost:3000/q/$token'), token);
  });

  test('o token puro também vale', () {
    expect(equipmentQrToken(token), token);
    expect(equipmentQrToken('  $token  '), token);
  });

  test('parâmetro depois do token não atrapalha', () {
    expect(equipmentQrToken('https://app.orbit.local/q/$token?src=nfc'), token);
  });

  test('QR de outra coisa não vira requisição', () {
    expect(equipmentQrToken('https://exemplo.com/produto/1234'), isNull);
    expect(equipmentQrToken('WIFI:S:rede;T:WPA;P:senha;;'), isNull);
    expect(equipmentQrToken(''), isNull);
  });

  test('um trecho de 43 caracteres recortado do meio não é token', () {
    /// 60 caracteres contínuos contêm 43 caracteres válidos em qualquer
    /// posição. Sem exigir que o casamento seja o segmento inteiro, qualquer
    /// texto longo viraria uma consulta ao servidor.
    final longo = 'a' * 60;
    expect(equipmentQrToken(longo), isNull);
  });

  test('um token curto ou longo demais é recusado', () {
    expect(equipmentQrToken('a' * 42), isNull);
    expect(equipmentQrToken('https://app.orbit.local/q/${'a' * 44}'), isNull);
  });

  test('links do sistema aceitam a etiqueta HTTPS e o botão do navegador', () {
    for (final link in [
      'https://orbit.allblue-labs.com/q/$token',
      'https://orbit.allblue-labs.com/q/$token?src=camera',
      'http://orbit.allblue-labs.com/q/$token',
      'orbit-operator://equipamento/q/$token',
      '/q/$token',
    ]) {
      expect(
        equipmentLinkToken(Uri.parse(link), webHost: 'orbit.allblue-labs.com'),
        token,
      );
    }
  });

  test('links do sistema recusam outros domínios e caminhos', () {
    for (final link in [
      'http://orbit.allblue-labs.com:1234/q/$token',
      'https://outra-empresa.example/q/$token',
      'https://orbit.allblue-labs.com:444/q/$token',
      'https://user@orbit.allblue-labs.com/q/$token',
      'https://orbit.allblue-labs.com/conta/$token',
      'orbit-operator://outro/q/$token',
      '/q/$token/outro',
      '/q/curto',
    ]) {
      expect(
        equipmentLinkToken(Uri.parse(link), webHost: 'orbit.allblue-labs.com'),
        isNull,
        reason: link,
      );
    }
  });

  test('cada build só abre etiquetas do domínio do próprio ambiente', () {
    final producao = 'https://portal-orbit.com.br/q/$token';
    final staging = 'https://orbit.allblue-labs.com/q/$token';
    expect(
      equipmentLinkToken(Uri.parse(producao), webHost: 'portal-orbit.com.br'),
      token,
    );
    expect(
      equipmentLinkToken(Uri.parse(staging), webHost: 'portal-orbit.com.br'),
      isNull,
    );
    expect(
      equipmentLinkToken(
        Uri.parse(producao),
        webHost: 'orbit.allblue-labs.com',
      ),
      isNull,
    );
  });
}
