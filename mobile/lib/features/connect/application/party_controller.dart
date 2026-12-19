/// Estado do Party no aparelho: anônimo (só navega), visitante ou conta.
///
/// Independente de `SessionRuntime` e do portal: entrar ou sair do workspace
/// profissional não toca nesta sessão, e vice-versa.
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers.dart';
import '../../../core/contracts/party_contracts.dart';
import '../../../core/network/party_client.dart';
import 'party_push.dart';

final partyClientProvider = Provider<PartyClient>(
  (ref) => PartyClient.create(ref.watch(environmentProvider)),
);

sealed class PartyState {
  const PartyState();
}

final class PartyLoading extends PartyState {
  const PartyLoading();
}

/// Navegando sem sessão — o estado normal de quem só olha o mapa.
final class PartyAnonymous extends PartyState {
  const PartyAnonymous();
}

final class PartyActive extends PartyState {
  const PartyActive(this.me);
  final PartyMe me;
}

class PartyController extends StateNotifier<PartyState> {
  PartyController(this._client, {Future<void> Function()? beforeSignOut})
    : _beforeSignOut = beforeSignOut,
      super(const PartyLoading()) {
    restore();
  }

  final PartyClient _client;

  /// Desfaz o que depende da sessão (o aparelho para de receber avisos).
  final Future<void> Function()? _beforeSignOut;

  Future<void> restore() async {
    try {
      final me = await _client.meIfAny();
      if (!mounted) return;
      state = me == null ? const PartyAnonymous() : PartyActive(me);
    } on Object {
      if (mounted) state = const PartyAnonymous();
    }
  }

  /// Guardar uma escolha é o que justifica abrir a sessão de visitante.
  Future<void> saveMapTheme(MapThemePreference theme) async {
    final current = state;
    final me = await _client.savePreferences(
      mapTheme: theme,
      homeAreaCode: current is PartyActive ? current.me.homeAreaCode : null,
    );
    if (mounted) state = PartyActive(me);
  }

  Future<void> saveHomeArea(String? code) async {
    final current = state;
    final me = await _client.savePreferences(
      mapTheme: current is PartyActive
          ? current.me.mapTheme
          : MapThemePreference.system,
      homeAreaCode: code,
    );
    if (mounted) state = PartyActive(me);
  }

  Future<PartyAccountChallenge> requestCode(String email) =>
      _client.requestAccountCode(email);

  Future<PartyConversionOutcome> confirmCode({
    required String challengeId,
    required String code,
    required ConnectConfig config,
  }) async {
    final result = await _client.completeAccount(
      challengeId: challengeId,
      code: code,
      config: config,
    );
    await restore();
    return result.outcome;
  }

  Future<void> erase() async {
    await _client.erase();
    if (mounted) state = const PartyAnonymous();
  }

  Future<void> signOut() async {
    await _beforeSignOut?.call();
    await _client.signOut();
    if (mounted) state = const PartyAnonymous();
  }
}

final partyControllerProvider =
    StateNotifierProvider<PartyController, PartyState>(
      (ref) => PartyController(
        ref.watch(partyClientProvider),
        beforeSignOut: () => ref.read(connectPartyPushProvider).unregister(),
      ),
    );
