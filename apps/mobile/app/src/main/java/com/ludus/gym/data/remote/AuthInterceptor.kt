package com.ludus.gym.data.remote

import com.ludus.gym.data.local.TokenProvider
import okhttp3.Interceptor
import okhttp3.Response

/** Marca las peticiones como móvil y añade el Bearer cuando existe sesión. */
class AuthInterceptor(private val tokens: TokenProvider) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val token = tokens.currentAccessToken()
        val builder = chain.request().newBuilder().header("x-platform", "mobile")
        if (!token.isNullOrBlank()) builder.header("Authorization", "Bearer $token")
        return chain.proceed(builder.build())
    }
}
