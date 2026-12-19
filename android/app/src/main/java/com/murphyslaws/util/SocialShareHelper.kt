package com.murphyslaws.util

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.util.Log
import android.widget.Toast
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
                "https://wa.me/?text=${encodeForWhatsApp(shareText(url, title))}"
            }
            SocialPlatform.EMAIL -> {
                val subject = "Check out this Murphy's Law"
                val body = "I found this and thought you'd like it:\n\n$title\n\n$url"
                "mailto:?subject=${URLEncoder.encode(subject, StandardCharsets.UTF_8.toString())}&body=${URLEncoder.encode(body, StandardCharsets.UTF_8.toString())}"
            }
        }
    }

    /** The text shared outside a link: the law's title followed by its address, the same text the web app pre-fills. */
    private fun shareText(url: String, title: String): String = "$title $url"

    // wa.me reads `+` literally, so spaces must be %20 rather than URLEncoder's `+`.
    private fun encodeForWhatsApp(text: String): String =
        URLEncoder.encode(text, StandardCharsets.UTF_8.toString()).replace("+", "%20")

    /** Plain-text share that any installed app (including WhatsApp, if present) can take. */
    private fun buildFallbackShareIntent(url: String, title: String): Intent =
        Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, shareText(url, title))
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
            SocialPlatform.WHATSAPP -> shareToWhatsApp(context, url, title)
            else -> {
                val shareUrl = buildShareUrl(platform, url, title, description)
                openUrl(context, shareUrl)
            }
        }
    }

    private fun shareToWhatsApp(context: Context, url: String, title: String) {
        val link = buildShareUrl(SocialPlatform.WHATSAPP, url, title)
        // Pinning the package keeps the link out of the browser: it only resolves when WhatsApp is installed.
        val direct = Intent(Intent.ACTION_VIEW, link.toUri()).setPackage(WHATSAPP_PACKAGE)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(direct)
        } catch (_: ActivityNotFoundException) {
            // WhatsApp is not installed: the expected case, so nothing to log.
            shareWithSystemSheet(context, url, title)
        } catch (e: Exception) {
            // WhatsApp is there but refused the link (for example a SecurityException): say so, then still share.
            Log.w(TAG, "WhatsApp ($WHATSAPP_PACKAGE) could not open the share link", e)
            shareWithSystemSheet(context, url, title)
        }
    }

    // Hands the same text to the system share sheet so the WhatsApp button always ends in something the user sees.
    private fun shareWithSystemSheet(context: Context, url: String, title: String) {
        try {
            val chooser = Intent.createChooser(buildFallbackShareIntent(url, title), null)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(chooser)
        } catch (e: Exception) {
            Log.e(TAG, "The system share sheet could not be opened for the WhatsApp share", e)
            Toast.makeText(context, "Couldn't open a share option", Toast.LENGTH_SHORT).show()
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
