package com.murphyslaws.util

import com.murphyslaws.domain.model.Law

private const val LAW_URL_BASE = "https://murphys-laws.com/law/"

/**
 * Public address of a law: its slug when it has one, otherwise its numeric id (the site answers a permanent redirect
 * from the id to the slug, so older cached or offline laws without a slug still resolve).
 */
fun lawShareUrl(law: Law): String = LAW_URL_BASE + (law.slug?.takeIf { it.isNotBlank() } ?: law.id.toString())
