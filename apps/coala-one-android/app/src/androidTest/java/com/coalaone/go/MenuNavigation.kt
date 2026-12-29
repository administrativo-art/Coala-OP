package com.coalaone.go

import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick

/** Modules other than Ponto, Escala and Metas are reached through the floating Menu. */
fun ComposeTestRule.openFromMenu(title: String) {
    onNodeWithText("Menu").performClick()
    waitForIdle()
    onNodeWithText(title).performClick()
}
