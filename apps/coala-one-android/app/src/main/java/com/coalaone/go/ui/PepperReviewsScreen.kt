package com.coalaone.go.ui

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.coalaone.go.data.ApiRepository
import com.coalaone.go.data.PepperAllocation
import com.coalaone.go.data.PepperReview
import com.coalaone.go.data.PepperReviewAnswer
import com.coalaone.go.data.PepperReviewReply
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

@HiltViewModel
class PepperReviewsViewModel @Inject constructor(private val repository: ApiRepository) : FeedbackViewModel() {
    private val reviewsMutable = MutableStateFlow<List<PepperReview>>(emptyList())
    val reviews = reviewsMutable.asStateFlow()
    private val noticeMutable = MutableStateFlow<String?>(null)
    val notice = noticeMutable.asStateFlow()

    fun refresh() = run { reviewsMutable.value = repository.api.pepperReviews().reviews }

    fun answer(review: PepperReview, allocation: List<PepperAllocation>) = run {
        val result = repository.api.answerPepperReview(PepperReviewReply(review.id, PepperReviewAnswer(review.version, allocation)))
        reviewsMutable.value = reviewsMutable.value.filterNot { it.id == review.id }
        noticeMutable.value = if (result.status == "prepared") {
            "Rateio salvo. Solicitação na fila do Financeiro."
        } else {
            "Rateio salvo. A conclusão da cobrança está pendente."
        }
    }
}

internal fun pepperPercentageBasisPoints(value: String): Int? {
    val input = value.trim()
    if (!Regex("^\\d{1,3}([,.]\\d{1,2})?$").matches(input)) return null
    return input.replace(',', '.').toBigDecimal().movePointRight(2).toInt().takeIf { it in 1..10_000 }
}

@Composable
internal fun PepperReviewsScreen(vm: PepperReviewsViewModel, focus: String?, onBack: () -> Unit) {
    val reviews by vm.reviews.collectAsStateWithLifecycle()
    val feedback by vm.feedback.collectAsStateWithLifecycle()
    val notice by vm.notice.collectAsStateWithLifecycle()
    LaunchedEffect(vm) { vm.refresh() }
    Page("Pendências da Caixa", feedback, onBack = onBack, onRefresh = { vm.refresh() }) {
        notice?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
        if (reviews.isEmpty() && !feedback.busy && feedback.error == null) {
            Text("Nenhuma cobrança aguarda sua resposta.", style = MaterialTheme.typography.bodyMedium)
        }
        reviews.sortedBy { it.id != focus }.forEach { review ->
            val fields = remember(review.id, review.version) { mutableStateMapOf<String, String>() }
            val allocation = review.centers.mapNotNull { center ->
                pepperPercentageBasisPoints(fields[center.id].orEmpty())?.let { PepperAllocation(center.id, it) }
            }
            val valid = allocation.size >= 2 && allocation.sumOf { it.percentageBasisPoints } == 10_000
                && fields.values.none { it.isNotBlank() && pepperPercentageBasisPoints(it) == null }
            CardBlock {
                Text(review.description, style = MaterialTheme.typography.titleMedium)
                paymentCompetence(review.competence)?.let { Text(it, color = Tokens.muted, style = MaterialTheme.typography.bodySmall) }
                Text("Quais centros e percentuais compõem o rateio?", style = MaterialTheme.typography.bodyMedium)
                review.centers.forEach { center ->
                    OutlinedTextField(
                        value = fields[center.id].orEmpty(),
                        onValueChange = { fields[center.id] = it.take(6) },
                        label = { Text(center.name) },
                        suffix = { Text("%") },
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true,
                        enabled = !feedback.busy,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    )
                }
                Action("Confirmar rateio", busy = feedback.busy, enabled = valid) { vm.answer(review, allocation) }
            }
        }
    }
}
