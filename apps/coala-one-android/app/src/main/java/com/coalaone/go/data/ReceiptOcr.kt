package com.coalaone.go.data

import android.graphics.BitmapFactory
import android.graphics.Matrix
import androidx.exifinterface.media.ExifInterface
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream
import javax.inject.Inject

data class OcrReading(val text: String?, val complete: Boolean)

/** Only receipt images are scanned. A PDF or unreadable image leaves visual analysis to the server. */
open class ReceiptOcr @Inject constructor() {
    open suspend fun read(documents: List<Document>): OcrReading = withContext(Dispatchers.Default) {
        if (documents.isEmpty() || documents.any { !it.mimeType.startsWith("image/") }) return@withContext OcrReading(null, false)
        val recognizer = try { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }
            catch (_: LinkageError) { return@withContext OcrReading(null, false) }
            catch (_: RuntimeException) { return@withContext OcrReading(null, false) }
        try {
            val lines = documents.map { document ->
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(document.bytes, 0, document.bytes.size, bounds)
                require(bounds.outWidth > 0 && bounds.outHeight > 0)
                val sample = BitmapFactory.Options().apply {
                    inSampleSize = generateSequence(1) { it * 2 }.first { maxOf(bounds.outWidth / it, bounds.outHeight / it) <= 2400 }
                }
                val bitmap = BitmapFactory.decodeByteArray(document.bytes, 0, document.bytes.size, sample) ?: error("Imagem inválida")
                try {
                    val orientation = ExifInterface(ByteArrayInputStream(document.bytes)).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
                    val matrix = Matrix().apply {
                        when (orientation) {
                            ExifInterface.ORIENTATION_ROTATE_90 -> postRotate(90f)
                            ExifInterface.ORIENTATION_ROTATE_180 -> postRotate(180f)
                            ExifInterface.ORIENTATION_ROTATE_270 -> postRotate(270f)
                            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> postScale(-1f, 1f)
                            ExifInterface.ORIENTATION_FLIP_VERTICAL -> postScale(1f, -1f)
                            ExifInterface.ORIENTATION_TRANSPOSE -> { postRotate(90f); postScale(-1f, 1f) }
                            ExifInterface.ORIENTATION_TRANSVERSE -> { postRotate(270f); postScale(-1f, 1f) }
                        }
                    }
                    val upright = android.graphics.Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
                    try { recognizer.process(InputImage.fromBitmap(upright, 0)).await().text }
                    finally { if (upright !== bitmap) upright.recycle() }
                } finally { bitmap.recycle() }
            }
            val text = lines.joinToString("\n").trim()
            if (text.isEmpty() || text.length > 16_000) OcrReading(null, false) else OcrReading(text, true)
        } catch (cancel: CancellationException) { throw cancel }
        catch (_: Exception) { OcrReading(null, false) }
        finally { recognizer.close() }
    }
}
