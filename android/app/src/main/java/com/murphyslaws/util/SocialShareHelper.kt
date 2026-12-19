package com.murphyslaws.util

import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.net.toUri
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

enum class SocialPlatform(val contentDescription: String) {
    X("Share on X"),
    FACEBOOK("Share on Facebook"),
    LINKEDIN("Share on LinkedIn"),
    REDDIT("Share on Reddit"),
    WHATSAPP("Share on WhatsApp"),
    EMAIL("Share via Email")
}

object SocialShareHelper {

    private const val TAG = "SocialShareHelper"
    private const val WHATSAPP_PACKAGE = "com.whatsapp"

    /**
     * Build the share URL for a given platform (testable pure function)
     */
    fun buildShareUrl(
        platform: SocialPlatform,
        url: String,
        title: String,
        description: String = ""
    ): String {
        val encodedUrl = URLEncoder.encode(url, StandardCharsets.UTF_8.toString())
        val encodedTitle = URLEncoder.encode(title, StandardCharsets.UTF_8.toString())
        val encodedDescription = URLEncoder.encode(description, StandardCharsets.UTF_8.toString())

        return when (platform) {
            SocialPlatform.X -> {
                "https://twitter.com/intent/tweet?url=$encodedUrl&text=$encodedTitle"
            }
            SocialPlatform.FACEBOOK -> {
                "https://www.facebook.com/sharer/sharer.php?u=$encodedUrl"
            }
            SocialPlatform.LINKEDIN -> {
                "https://www.linkedin.com/shareArticle?mini=true&url=$encodedUrl&title=$encodedTitle&summary=$encodedDescription"
            }
            SocialPlatform.REDDIT -> {
                "https://www.reddit.com/submit?url=$encodedUrl&title=$encodedTitle"
            }
            SocialPlatform.WHATSAPP -> {
                "https://wa.me/?text=${encodeForWhatsApp(whatsAppText(url, title))}"
            }
            SocialPlatform.EMAIL -> {
                val subject = "Check out this Murphy's Law"
                val body = "I found this and thought you'd like it:\n\n$title\n\n$url"
                "mailto:?subject=${URLEncoder.encode(subject, StandardCharsets.UTF_8.toString())}&body=${URLEncoder.encode(body, StandardCharsets.UTF_8.toString())}"
            }
        }
    }

    /** Message WhatsApp pre-fills: the law's title followed by its address (the web app does the same). */
    fun whatsAppText(url: String, title: String): String = "$title $url"

    // wa.me reads `+` literally, so spaces must be %20 rather than URLEncoder's `+`.
    private fun encodeForWhatsApp(text: String): String =
        URLEncoder.encode(text, StandardCharsets.UTF_8.toString()).replace("+", "%20")

    /** Plain-text share that any installed app (including WhatsApp, if present) can take. */
    fun buildFallbackShareIntent(url: String, title: String): Intent =
        Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, whatsAppText(url, title))
        }

    fun shareToSocial(
        context: Context,
        platform: SocialPlatform,
        url: String,
        title: String,
        description: String = ""
    ) {
        when (platform) {
            SocialPlatform.EMAIL -> {
                val emailUrl = buildShareUrl(platform, url, title, description)
                val intent = Intent(Intent.ACTION_SENDTO, emailUrl.toUri())
                try {
                    context.startActivity(intent)
                } catch (e: Exception) {
                    // Fallback or ignore if no email app
                }
            }
            SocialPlatform.WHATSAPP -> shareToWhatsApp(context, url, title, description)
            else -> {
                val shareUrl = buildShareUrl(platform, url, title, description)
                openUrl(context, shareUrl)
            }
        }
    }

    private fun shareToWhatsApp(context: Context, url: String, title: String, description: String) {
        val link = buildShareUrl(SocialPlatform.WHATSAPP, url, title, description)
        // Pinning the package keeps the link out of the browser: it only resolves when WhatsApp is installed.
        val direct = Intent(Intent.ACTION_VIEW, link.toUri()).setPackage(WHATSAPP_PACKAGE)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(direct)
        } catch (_: Exception) {
            // WhatsApp is missing or cannot take the link: hand the same text to the system share sheet so the button still works.
            val chooser = Intent.createChooser(buildFallbackShareIntent(url, title), null)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            try {
                context.startActivity(chooser)
            } catch (e: Exception) {
                Log.w(TAG, "No app could take the WhatsApp share", e)
            }
        }
    }

    private fun openUrl(context: Context, url: String) {
        val intent = Intent(Intent.ACTION_VIEW, url.toUri())
        try {
            context.startActivity(intent)
        } catch (e: Exception) {
            // Handle case where no browser is available
        }
    }
}
