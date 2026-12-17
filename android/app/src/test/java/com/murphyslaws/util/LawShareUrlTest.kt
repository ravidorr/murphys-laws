package com.murphyslaws.util

import com.murphyslaws.domain.model.Law
import org.junit.Assert.assertEquals
import org.junit.Test

class LawShareUrlTest {

    private fun law(slug: String?) = Law(2375, "text", "title", 1, 0, null, slug = slug)

    @Test
    fun `uses the slug when present`() {
        assertEquals("https://murphys-laws.com/law/greys-law", lawShareUrl(law("greys-law")))
    }

    @Test
    fun `falls back to the id when the slug is null`() {
        assertEquals("https://murphys-laws.com/law/2375", lawShareUrl(law(null)))
    }

    @Test
    fun `falls back to the id when the slug is empty`() {
        assertEquals("https://murphys-laws.com/law/2375", lawShareUrl(law("")))
    }

    @Test
    fun `falls back to the id when the slug is blank`() {
        assertEquals("https://murphys-laws.com/law/2375", lawShareUrl(law("  ")))
    }
}
