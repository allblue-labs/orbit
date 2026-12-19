/// Contratos do Orbit Connect público (CN-01).
///
/// Espelham `backend/src/modules/party/party.read-models.ts` e
/// `backend/src/modules/connect/connect-config.controller.ts`. O Party é a
/// identidade pública do Connect: não tem organização, papel nem permissão, e
/// nunca compartilha armazenamento ou cliente HTTP com a sessão profissional.
library;

enum PartyKind { guest, account }

enum PartyAssurance { low, attested }

enum MapThemePreference { system, light, dark }

PartyKind _kind(Object? value) =>
    value == 'ACCOUNT' ? PartyKind.account : PartyKind.guest;

PartyAssurance _assurance(Object? value) =>
    value == 'ATTESTED' ? PartyAssurance.attested : PartyAssurance.low;

MapThemePreference mapThemeFromWire(Object? value) => switch (value) {
  'LIGHT' => MapThemePreference.light,
  'DARK' => MapThemePreference.dark,
  _ => MapThemePreference.system,
};

String mapThemeToWire(MapThemePreference value) => value.name.toUpperCase();

class ConnectConfig {
  const ConnectConfig({
    required this.lightStyle,
    required this.darkStyle,
    required this.identity,
    required this.discovery,
    required this.requests,
    this.conversations = false,
    this.proposals = false,
    required this.termsVersion,
    required this.privacyVersion,
  });

  factory ConnectConfig.fromJson(Map<String, dynamic> json) {
    final map = (json['map'] as Map?)?.cast<String, dynamic>() ?? const {};
    final styles = (map['styles'] as Map?)?.cast<String, dynamic>() ?? const {};
    final features =
        (json['features'] as Map?)?.cast<String, dynamic>() ?? const {};
    final legal = (json['legal'] as Map?)?.cast<String, dynamic>() ?? const {};
    return ConnectConfig(
      lightStyle: _styleUri(
        styles['light'],
        'mapbox://styles/mapbox/light-v11',
      ),
      darkStyle: _styleUri(styles['dark'], 'mapbox://styles/mapbox/dark-v11'),
      identity: features['identity'] == true,
      discovery: features['discovery'] == true,
      requests: features['requests'] == true,
      conversations: features['conversations'] == true,
      proposals: features['proposals'] == true,
      termsVersion: legal['termsVersion'] as String? ?? '',
      privacyVersion: legal['privacyVersion'] as String? ?? '',
    );
  }

  /// Só estilos da Mapbox: nenhuma URL arbitrária vira fonte de tiles.
  static String _styleUri(Object? value, String fallback) =>
      value is String &&
          RegExp(
            r'^mapbox://styles/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+$',
          ).hasMatch(value)
      ? value
      : fallback;

  final String lightStyle;
  final String darkStyle;
  final bool identity;
  final bool discovery;
  final bool requests;

  /// Conversas com as empresas (CN-04). Desligado: a tela não aparece.
  final bool conversations;

  /// Propostas, negociação e contratação (CN-05). Desligado: nada aparece.
  final bool proposals;
  final String termsVersion;
  final String privacyVersion;

  Map<String, dynamic> toJson() => {
    'map': {
      'provider': 'mapbox',
      'styles': {'light': lightStyle, 'dark': darkStyle},
    },
    'features': {
      'identity': identity,
      'discovery': discovery,
      'requests': requests,
      'conversations': conversations,
      'proposals': proposals,
    },
    'legal': {'termsVersion': termsVersion, 'privacyVersion': privacyVersion},
  };
}

class PartySessionTokens {
  const PartySessionTokens({
    required this.accessToken,
    required this.refreshToken,
    required this.partyId,
    required this.kind,
    required this.assurance,
  });

  factory PartySessionTokens.fromJson(Map<String, dynamic> json) {
    final party = (json['party'] as Map).cast<String, dynamic>();
    return PartySessionTokens(
      accessToken: json['accessToken'] as String,
      refreshToken: json['refreshToken'] as String,
      partyId: party['id'] as String,
      kind: _kind(party['kind']),
      assurance: _assurance(json['assurance']),
    );
  }

  final String accessToken;
  final String refreshToken;
  final String partyId;
  final PartyKind kind;
  final PartyAssurance assurance;
}

class PartyMe {
  const PartyMe({
    required this.id,
    required this.kind,
    required this.email,
    required this.assurance,
    required this.mapTheme,
    required this.homeAreaCode,
  });

  factory PartyMe.fromJson(Map<String, dynamic> json) {
    final party = (json['party'] as Map).cast<String, dynamic>();
    final session = (json['session'] as Map).cast<String, dynamic>();
    final preferences = (json['preferences'] as Map).cast<String, dynamic>();
    return PartyMe(
      id: party['id'] as String,
      kind: _kind(party['kind']),
      email: party['email'] as String?,
      assurance: _assurance(session['assurance']),
      mapTheme: mapThemeFromWire(preferences['mapTheme']),
      homeAreaCode: preferences['homeAreaCode'] as String?,
    );
  }

  final String id;
  final PartyKind kind;
  final String? email;
  final PartyAssurance assurance;
  final MapThemePreference mapTheme;
  final String? homeAreaCode;
}

class PartyAccountChallenge {
  const PartyAccountChallenge({required this.challengeId});

  factory PartyAccountChallenge.fromJson(Map<String, dynamic> json) =>
      PartyAccountChallenge(challengeId: json['challengeId'] as String);

  final String challengeId;
}

enum PartyConversionOutcome { attached, merged, signedIn }

class PartyAccountCompletion {
  const PartyAccountCompletion({
    required this.outcome,
    required this.partyId,
    required this.accessToken,
  });

  factory PartyAccountCompletion.fromJson(Map<String, dynamic> json) =>
      PartyAccountCompletion(
        outcome: switch (json['outcome']) {
          'MERGED' => PartyConversionOutcome.merged,
          'SIGNED_IN' => PartyConversionOutcome.signedIn,
          _ => PartyConversionOutcome.attached,
        },
        partyId: json['partyId'] as String,
        accessToken: json['accessToken'] as String,
      );

  final PartyConversionOutcome outcome;
  final String partyId;
  final String accessToken;
}
