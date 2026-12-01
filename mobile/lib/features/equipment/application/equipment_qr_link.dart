/// Domínio web do ambiente deste build: o mesmo da API configurada em
/// `ORBIT_API_URL` (produção: portal-orbit.com.br; staging local:
/// orbit.allblue-labs.com). O backend imprime as etiquetas com o mesmo
/// domínio (`FRONTEND_ORIGIN`), então cada app só abre etiquetas do próprio
/// ambiente — o app da loja nunca consulta o staging e vice-versa.
final String orbitWebHost = Uri.parse(
  const String.fromEnvironment(
    'ORBIT_API_URL',
    defaultValue: 'http://10.0.2.2:6001/api/v1',
  ),
).host.toLowerCase();

/// O caminho HTTPS impresso nas etiquetas é a associação oficial do Orbit.
/// O esquema alternativo só é usado pelo botão explícito do navegador.
String? equipmentLinkToken(Uri uri, {String? webHost}) {
  final host = (webHost ?? orbitWebHost).toLowerCase();
  if (uri.hasAuthority || uri.hasScheme) {
    // Android declara HTTP e HTTPS para verificar o domínio. A URI recebida
    // só fornece o token. A leitura usa o cliente de API já configurado.
    final web =
        host.isNotEmpty &&
        uri.host == host &&
        ((uri.scheme == 'https' && uri.port == 443) ||
            (uri.scheme == 'http' && uri.port == 80));
    final app =
        uri.scheme == 'orbit-operator' &&
        uri.host == 'equipamento' &&
        !uri.hasPort;
    if ((!web && !app) || uri.userInfo.isNotEmpty) return null;
  }
  return RegExp(r'^/q/([A-Za-z0-9_-]{43})$').firstMatch(uri.path)?.group(1);
}
