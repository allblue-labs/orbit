/// Navegação manual do mapa, sem geocodificação.
///
/// Lista própria e estática: o centro aproximado das capitais. Quem nega a
/// localização (ou prefere não usá-la) escolhe uma cidade e o mapa vai até lá.
/// Nada aqui consulta serviço externo, e a coordenada nunca é gravada como
/// endereço de ninguém — é só para onde a câmera aponta.
library;

class ConnectArea {
  const ConnectArea(
    this.code,
    this.name,
    this.state,
    this.latitude,
    this.longitude,
  );
  final String code;
  final String name;
  final String state;
  final double latitude;
  final double longitude;

  String get label => '$name, $state';
}

/// Centro do Brasil, para quando nada foi escolhido ainda.
const connectDefaultArea = ConnectArea(
  'brasil',
  'Brasil',
  'BR',
  -14.235,
  -51.9253,
);

const connectAreas = <ConnectArea>[
  ConnectArea('aracaju-se', 'Aracaju', 'SE', -10.9472, -37.0731),
  ConnectArea('belem-pa', 'Belém', 'PA', -1.4558, -48.4902),
  ConnectArea('belo-horizonte-mg', 'Belo Horizonte', 'MG', -19.9167, -43.9345),
  ConnectArea('boa-vista-rr', 'Boa Vista', 'RR', 2.8235, -60.6758),
  ConnectArea('brasilia-df', 'Brasília', 'DF', -15.7939, -47.8828),
  ConnectArea('campo-grande-ms', 'Campo Grande', 'MS', -20.4697, -54.6201),
  ConnectArea('cuiaba-mt', 'Cuiabá', 'MT', -15.6014, -56.0979),
  ConnectArea('curitiba-pr', 'Curitiba', 'PR', -25.4284, -49.2733),
  ConnectArea('florianopolis-sc', 'Florianópolis', 'SC', -27.5954, -48.548),
  ConnectArea('fortaleza-ce', 'Fortaleza', 'CE', -3.7319, -38.5267),
  ConnectArea('goiania-go', 'Goiânia', 'GO', -16.6869, -49.2648),
  ConnectArea('joao-pessoa-pb', 'João Pessoa', 'PB', -7.1195, -34.845),
  ConnectArea('macapa-ap', 'Macapá', 'AP', 0.0349, -51.0694),
  ConnectArea('maceio-al', 'Maceió', 'AL', -9.6658, -35.7353),
  ConnectArea('manaus-am', 'Manaus', 'AM', -3.119, -60.0217),
  ConnectArea('natal-rn', 'Natal', 'RN', -5.7945, -35.211),
  ConnectArea('palmas-to', 'Palmas', 'TO', -10.184, -48.3336),
  ConnectArea('porto-alegre-rs', 'Porto Alegre', 'RS', -30.0346, -51.2177),
  ConnectArea('porto-velho-ro', 'Porto Velho', 'RO', -8.7612, -63.9004),
  ConnectArea('recife-pe', 'Recife', 'PE', -8.0476, -34.877),
  ConnectArea('rio-branco-ac', 'Rio Branco', 'AC', -9.9747, -67.8243),
  ConnectArea('rio-de-janeiro-rj', 'Rio de Janeiro', 'RJ', -22.9068, -43.1729),
  ConnectArea('salvador-ba', 'Salvador', 'BA', -12.9777, -38.5016),
  ConnectArea('sao-luis-ma', 'São Luís', 'MA', -2.5307, -44.3068),
  ConnectArea('sao-paulo-sp', 'São Paulo', 'SP', -23.5505, -46.6333),
  ConnectArea('teresina-pi', 'Teresina', 'PI', -5.092, -42.8038),
  ConnectArea('vitoria-es', 'Vitória', 'ES', -20.3155, -40.3128),
];

ConnectArea? connectAreaByCode(String? code) {
  if (code == null) return null;
  for (final area in connectAreas) {
    if (area.code == code) return area;
  }
  return null;
}

/// Busca local, sem acento e sem diferenciar maiúsculas.
List<ConnectArea> searchConnectAreas(String query) {
  final term = foldAccents(query.trim().toLowerCase());
  if (term.isEmpty) return connectAreas;
  // Duas letras que são uma UF: a pessoa digitou o estado.
  if (term.length == 2) {
    final byState = connectAreas
        .where((area) => area.state.toLowerCase() == term)
        .toList(growable: false);
    if (byState.isNotEmpty) return byState;
  }
  return connectAreas
      .where(
        (area) =>
            foldAccents(area.name.toLowerCase()).contains(term) ||
            area.state.toLowerCase() == term,
      )
      .toList(growable: false);
}

String foldAccents(String value) {
  const from = 'áàâãäéèêëíìîïóòôõöúùûüç';
  const to = 'aaaaaeeeeiiiiooooouuuuc';
  final buffer = StringBuffer();
  for (final char in value.split('')) {
    final index = from.indexOf(char);
    buffer.write(index < 0 ? char : to[index]);
  }
  return buffer.toString();
}
