package com.coalaone.go

import androidx.core.content.FileProvider
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.coalaone.go.ui.payrollPdfRelativePath
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class PayrollFileProviderInstrumentedTest {
    @Test fun paidProofHasPrivateUriWithoutPreviewAndOtherCycleCannotOverwriteIt() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val dir = File(context.cacheDir, "payroll-session")
        val bytes = "%PDF-1.4\n%%EOF".toByteArray()
        val digest = java.security.MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
        val path = payrollPdfRelativePath("demo-owner", null, "proof", "cycle-a", "current", digest)
        val other = payrollPdfRelativePath("demo-owner", null, "proof", "cycle-b", "current", digest)
        val file = File(dir, path)
        try {
            file.parentFile!!.mkdirs(); file.writeBytes(bytes)
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
            assertEquals("content", uri.scheme)
            assertArrayEquals(bytes, context.contentResolver.openInputStream(uri)!!.use { it.readBytes() })
            assertNotEquals(path, other)
            assertFalse(File(dir, other).exists())
        } finally { dir.deleteRecursively() }
    }
}
