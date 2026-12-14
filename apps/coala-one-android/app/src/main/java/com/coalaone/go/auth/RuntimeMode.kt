package com.coalaone.go.auth

import javax.inject.Inject
import javax.inject.Singleton

@Singleton class RuntimeMode @Inject constructor(private val auth: AuthGateway) {
    var simulation = false
        private set
    fun simulate() { check(com.coalaone.go.BuildConfig.DEBUG); simulation = true }
    fun reset() { simulation = false }
    fun identity() = if (simulation) Identity("simulation-admin", "administrativo@coalashakes.com") else auth.current ?: error("Entre novamente.")
    val identities get() = auth.identities
    fun owns(uid: String) = if (simulation) uid == "simulation-admin" else auth.current?.uid == uid
}
