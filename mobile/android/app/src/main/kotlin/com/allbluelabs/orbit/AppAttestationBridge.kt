package com.allbluelabs.orbit

import android.content.Context
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.IntegrityServiceException
import com.google.android.play.core.integrity.IntegrityTokenRequest
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel

/**
 * Play Integrity (requisição clássica) para a sessão de visitante do Connect.
 *
 * O nonce vem do servidor (desafio de uso único) e volta dentro do token
 * assinado pelo Google. Nada é avaliado aqui: só o backend decodifica o token
 * e decide. Qualquer falha devolve erro e a sessão segue sem atestação.
 */
internal class AppAttestationBridge(context: Context, messenger: BinaryMessenger) {
    private val appContext = context.applicationContext
    private val noncePattern = Regex("[A-Za-z0-9_-]{43}")

    init {
        MethodChannel(messenger, "orbit/app_attestation").setMethodCallHandler { call, result ->
            if (call.method != "playIntegrity") {
                result.notImplemented()
                return@setMethodCallHandler
            }
            val nonce = call.argument<String>("nonce")
            if (nonce == null || !noncePattern.matches(nonce)) {
                result.error("INVALID", null, null)
                return@setMethodCallHandler
            }
            try {
                val builder = IntegrityTokenRequest.builder().setNonce(nonce)
                call.argument<String>("cloudProjectNumber")?.toLongOrNull()?.let {
                    builder.setCloudProjectNumber(it)
                }
                IntegrityManagerFactory.create(appContext)
                    .requestIntegrityToken(builder.build())
                    .addOnSuccessListener { response -> result.success(response.token()) }
                    // Só o código numérico do Google (diagnóstico), nunca o token.
                    .addOnFailureListener { error ->
                        result.error(
                            "UNAVAILABLE",
                            (error as? IntegrityServiceException)?.errorCode?.toString(),
                            null,
                        )
                    }
            } catch (_: Exception) {
                result.error("UNAVAILABLE", null, null)
            }
        }
    }
}
