package com.coalaone.go

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.text.TextLayoutResult
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.*
import org.junit.Assert.*
import org.junit.runner.RunWith
import androidx.test.espresso.intent.Intents
import androidx.test.espresso.intent.matcher.IntentMatchers
import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.graphics.Bitmap
import android.view.WindowManager
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.core.content.FileProvider
import java.io.File

@RunWith(AndroidJUnit4::class)
class ComposeFlowsTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    @Test fun brandingAndSloganUseRealTextWithoutClipping() {
        for (text in listOf("Coala Go", "Acredite em você, humano")) {
            val layouts = mutableListOf<TextLayoutResult>()
            compose.onNodeWithText(text).assertIsDisplayed().performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
            assertTrue(layouts.isNotEmpty()); assertFalse(layouts.first().didOverflowWidth); assertFalse(layouts.first().didOverflowHeight)
        }
        compose.onNodeWithText("Senha").performTextInput("senha-local")
        fun renderedPassword(): String {
            val layouts = mutableListOf<TextLayoutResult>()
            compose.onNodeWithText("Senha").performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
            return layouts.first().layoutInput.text.text
        }
        assertNotEquals("senha-local", renderedPassword())
        compose.onNodeWithContentDescription("Mostrar senha").performClick()
        assertEquals("senha-local", renderedPassword())
        compose.onNodeWithContentDescription("Ocultar senha").performClick()
        assertNotEquals("senha-local", renderedPassword())
    }
    @Test fun confirmedBoletoContinuesToBankCheckAndExplicitFinalSend() {
        compose.onNodeWithText("Explorar simulação").performScrollTo().performClick()
        compose.openFromMenu("Pendências da Caixa")
        compose.onNodeWithText("Confirmar este boleto").performScrollTo().performClick()
        compose.onAllNodesWithText("Administradora de simulação").onFirst().assertExists()
        compose.onNodeWithText("Nenhuma cobrança aguarda sua resposta.").assertDoesNotExist()
        compose.onNodeWithText("Consultar no Inter").assertDoesNotExist()
        compose.onNodeWithText("Autorizar", substring = false).assertDoesNotExist()
        compose.onNodeWithText("Confirmar envio ao Inter").assertDoesNotExist()
        compose.onNodeWithText("Enviar boleto").performClick()
        compose.onNodeWithText("Confirmar envio ao Inter").assertIsDisplayed().performClick()
        compose.onNodeWithText("Autorizado e enviado ao banco. Confira a situação.").assertExists()
        compose.onNodeWithText("Acompanhamento do pagamento").assertExists()
    }

    @Test fun simulatedStockCountCompletesAndCancellationRequiresConfirmation() {
        compose.onNodeWithText("Explorar simulação").performScrollTo().performClick()
        compose.openFromMenu("Contagem de estoque")
        compose.onNodeWithText("Unidade de simulação").performScrollTo().performClick()
        compose.onAllNodesWithContentDescription("Saída do turno").onFirst().performScrollTo().performTextInput("1")
        compose.onNodeWithText("Próximo").performClick()
        compose.onNodeWithText("Concluir contagem").performClick()
        compose.onNode(hasText("Concluir a contagem de", substring = true)).assertIsDisplayed()
        compose.onNodeWithText("Concluir").performClick()
        compose.onNodeWithText("Contagem concluída.").assertIsDisplayed()
        compose.onNodeWithText("Unidade de simulação").performScrollTo().performClick()
        compose.onNodeWithText("Cancelar contagem").performClick()
        compose.onNodeWithText("Cancelar esta contagem? Os ajustes ainda não chegaram ao estoque.").assertIsDisplayed()
        compose.onNodeWithText("Cancelar contagem").performClick()
        compose.onNodeWithText("Contagem cancelada. O estoque não foi alterado.").assertIsDisplayed()
    }
    @Test fun receiptDivergenceIsBlockedThenExplainedAndConfirmed() {
        compose.onNodeWithText("Explorar simulação").performScrollTo().performClick()
        compose.openFromMenu("Recebimento")
        compose.onNodeWithText("Unidade de simulação").performScrollTo().performClick()
        compose.onAllNodesWithContentDescription("Recebido").onFirst().performScrollTo().performTextReplacement("0")
        compose.onNodeWithText("Confirmar recebimento").performClick()
        compose.onNodeWithText("Confirmar recebimento").performClick()
        compose.onNodeWithText("Explique a divergência no lote SIM-001.").assertExists()
        compose.onNodeWithContentDescription("Explique a divergência (obrigatório)").performScrollTo().performTextInput("Não chegou")
        compose.onNodeWithText("Confirmar recebimento").performClick()
        compose.onNodeWithText("Confirmar recebimento").performClick()
        compose.onNodeWithText("Recebimento registrado. A entrada de estoque será efetivada no Coala One.").assertExists()
    }
    @Test fun simulatedWithdrawalReceivesThePhotoWithoutPurchaseReview() {
        compose.activityRule.scenario.onActivity { it.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
        val file = File(compose.activity.cacheDir, "capture/withdrawal-note.jpg").apply { parentFile!!.mkdirs(); writeBytes(byteArrayOf(0xff.toByte(), 0xd8.toByte(), 0xff.toByte(), 1)) }
        val uri = FileProvider.getUriForFile(compose.activity, "${compose.activity.packageName}.files", file)
        Intents.init()
        try {
            Intents.intending(IntentMatchers.hasAction(Intent.ACTION_OPEN_DOCUMENT)).respondWith(Instrumentation.ActivityResult(Activity.RESULT_OK, Intent().setData(uri)))
            compose.onNodeWithText("Explorar simulação").performScrollTo().performClick()
            compose.openFromMenu("Compra local")
            compose.onNode(hasText("Unidade de simulação") and hasText("aguardando nota", substring = true)).performScrollTo().performClick()
            compose.onNodeWithText("Motivo: Compra de gelo").performScrollTo().performClick()
            compose.onNodeWithText("Arquivo").performScrollTo().performClick()
            compose.waitUntil(10_000) { compose.onAllNodes(hasText("1 DE 1")).fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithText("Enviar nota").performClick()
            compose.onNodeWithText("Foto recebida").assertIsDisplayed()
            compose.onNodeWithText("Aguardando tratamento pelo financeiro.").assertDoesNotExist()
            compose.onNodeWithText("A auditoria automática ainda não está configurada.").assertExists()
            compose.onNodeWithText("Confirmar compra").assertDoesNotExist()
            compose.onNodeWithText("Revisão obrigatória").assertDoesNotExist()
            val screenshot = File(compose.activity.getExternalFilesDir(null), "cash-evidence-received.png")
            screenshot.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
            compose.onNodeWithText("Voltar às sangrias").performClick()
            compose.onNodeWithText("Sangrias aguardando nota").assertDoesNotExist()
            compose.onNodeWithText("Motivo: Compra de gelo").assertExists()
        } finally { Intents.release(); file.delete() }
    }
    @Test fun historicalWithdrawalLoadsPastEmptyCursorPageAndKeepsDecemberFifth() {
        compose.onNodeWithText("Explorar simulação").performScrollTo().performClick()
        compose.openFromMenu("Compra local")
        compose.onAllNodesWithText("Unidade de simulação").onFirst().performScrollTo().performClick()
        compose.onNodeWithText("Data da sangria (DD/MM/AAAA)").performScrollTo().performTextInput("05/12/2026")
        compose.onNodeWithText("Buscar nessa data").performScrollTo().performClick()
        compose.onNodeWithText("Nenhuma sangria livre nesta página. Continue se houver mais resultados.").assertExists()
        compose.onNodeWithText("Carregar mais sangrias").performScrollTo().performClick()
        compose.onNodeWithText("Motivo: Compra em 05/12").performScrollTo().performClick()
        compose.onNodeWithText("05/12/2026", substring = true).assertExists()
        compose.onNodeWithText("Confirmar compra").assertDoesNotExist()
    }
    @Test fun simulatedPurchaseSelectsDocumentReviewsDataAndConfirms() {
        val file = File(compose.activity.cacheDir, "capture/instrumented-note.jpg").apply { parentFile!!.mkdirs(); writeBytes(byteArrayOf(0xff.toByte(), 0xd8.toByte(), 0xff.toByte(), 1)) }
        val uri = FileProvider.getUriForFile(compose.activity, "${compose.activity.packageName}.files", file)
        Intents.init()
        try {
            Intents.intending(IntentMatchers.hasAction(Intent.ACTION_OPEN_DOCUMENT)).respondWith(Instrumentation.ActivityResult(Activity.RESULT_OK, Intent().setData(uri)))
            compose.onNodeWithText("Explorar simulação").performScrollTo().performClick()
            compose.openFromMenu("Compra local")
            compose.onNodeWithText("Recurso da empresa").performScrollTo().performClick()
            compose.onAllNodesWithText("Arquivo").onFirst().performScrollTo().performClick()
            compose.waitUntil(10_000) { compose.onAllNodes(hasText("1 DE 2")).fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithText("Analisar e continuar").performClick()
            // Several units in the simulation: a purchase without a withdrawal has its unit chosen here.
            compose.onNodeWithText("Unidade").performScrollTo().performClick()
            compose.onNodeWithText("Unidade de simulação").performClick()
            compose.onNodeWithText("Total (R$)").performScrollTo().apply { performTextReplacement(""); performTextInput("12,50"); assertTextContains("12,50", substring = true) }
            compose.onNodeWithText("Pagamento").performScrollTo().performClick()
            compose.onNodeWithText("Insumos").performScrollTo().performClick()
            compose.onNodeWithText("Unidade de simulação").performScrollTo().performClick()
            compose.onNodeWithText("Método de pagamento").performScrollTo().performClick()
            compose.onNodeWithText("PIX").performClick()
            compose.onNodeWithText("Itens").performScrollTo().performClick()
            compose.onNodeWithText("Descrição").assertExists()
            compose.onNodeWithText("Total do item (R$)").performScrollTo().apply { performTextReplacement(""); performTextInput("12,50"); assertTextContains("12,50", substring = true) }
            compose.onNodeWithText("Confirmar compra").performClick()
            compose.onNodeWithText("Confirmar esta compra e os dados revisados?").assertIsDisplayed()
            compose.onNodeWithText("Confirmar compra").performClick()
            compose.onNodeWithText("Compra confirmada.").assertExists()
        } finally { Intents.release(); file.delete() }
    }
}
