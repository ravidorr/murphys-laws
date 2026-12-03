---
locale: de
slug: developers
source_file: developers.md
source_hash: 338fc3f45fefec7f04810ace8fe4e2df9cbacfcb49ab01a882190536d981cab9
source_version: 1.0.0
translated_by: translation service
reviewed_by: babelcraft
reviewed_on: 2026-12-03
native_reviewed_by: Petrus
native_reviewed_on: 2026-12-03
title: Für Entwickler
description: REST API, MCP-Server, TypeScript SDK, CLI und maschinenlesbare Feeds für Murphy's Law Archive.
---

# Für Entwickler

Murphy's Law Archive bietet eine kostenlose REST API, ein TypeScript SDK, eine CLI, einen MCP-Server für KI-Agenten und maschinenlesbare Feeds. Binde {{ARCHIVE_SIZE}} Gesetze ohne API-Schlüssel in deine Apps, Bots und Workflows ein.

## MCP-Server

Über den Server für das [Model Context Protocol](https://modelcontextprotocol.io) (MCP) können KI-Agenten und LLM-gestützte Werkzeuge direkt auf Murphys Gesetze zugreifen. Ein Befehl genügt zur Installation:

```
npx murphys-laws-mcp
```

### Konfiguration für Claude Desktop

Füge Folgendes in die Konfigurationsdatei von Claude Desktop (`claude_desktop_config.json`) ein:

```json
{
  "mcpServers": {
    "murphys-laws": {
      "command": "npx",
      "args": ["-y", "murphys-laws-mcp"]
    }
  }
}
```

Das war's. Kein API-Schlüssel, keine Datenbank, keine Einrichtung.

### Verfügbare Werkzeuge

- `search_laws`: Gesetze nach Stichwort suchen, optional nach Kategorie filtern
- `get_random_law`: Einen zufälligen Eintrag zu Murphys Gesetz abrufen
- `get_law_of_the_day`: Das Gesetz des Tages abrufen (wechselt täglich)
- `get_law`: Ein bestimmtes Gesetz anhand seiner ID abrufen
- `list_categories`: Alle Kategorien mit Slugs und Anzahl der Gesetze auflisten
- `get_laws_by_category`: Gesetze einer bestimmten Kategorie durchstöbern
- `submit_law`: Ein neues Gesetz zur Prüfung einreichen

[Auf npm ansehen](https://www.npmjs.com/package/murphys-laws-mcp) · [Quellcode auf GitHub](https://github.com/ravidorr/murphys-laws/tree/main/mcp)

## CLI

Mit `murphys-laws-cli` greifst du vom Terminal aus auf die REST API zu. So kannst du Gesetze suchen, anzeigen oder einreichen. Praktisch für Skripte, Shell-Aliasse oder als kleiner Muntermacher beim Deployment.

```
npx murphys-laws-cli random
npx murphys-laws-cli search "computer" --limit 3
npx murphys-laws-cli today --json
```

Zu den globalen Optionen gehören `--json` für maschinenlesbare Ausgabe, `--base-url` für einen lokalen oder selbst betriebenen Server und `--user-agent`, um den Standardwert für den User-Agent zu überschreiben.

[Auf npm ansehen](https://www.npmjs.com/package/murphys-laws-cli) · [Quellcode auf GitHub](https://github.com/ravidorr/murphys-laws/tree/main/cli)

## TypeScript SDK

`murphys-laws-sdk` ist ein kleiner typisierter Client für die REST API. Er hat keine Laufzeitabhängigkeiten, nutzt das plattformeigene `fetch` und bringt Typdefinitionen für ESM mit.

```ts
import { MurphysLawsClient } from 'murphys-laws-sdk';

const client = new MurphysLawsClient({ userAgent: 'my-app/1.0' });
const law = await client.getRandomLaw();
console.log(law.text);
```

[Auf npm ansehen](https://www.npmjs.com/package/murphys-laws-sdk) · [Quellcode auf GitHub](https://github.com/ravidorr/murphys-laws/tree/main/sdk)

## REST API

Die REST API ist kostenlos. Leseendpunkte erfordern keine Authentifizierung. JSON-Endpunkte liefern JSON. Feeds und Open-Graph-Bilder verwenden ihre jeweiligen Standardmedientypen. Alle versionierten Endpunkte liegen unter `/api/v1/` und sind stabil.

**Basis-URL:** `https://murphys-laws.com`

| Methode | Ausgewählter Endpunkt | Beschreibung |
|--------|----------|-------------|
| GET | `/api/v1/laws` | Gesetze auflisten und durchsuchen. Parameter: `q`, `category_slug`, `limit`, `offset`, `sort`, `order` |
| GET | `/api/v1/laws/:id` | Ein einzelnes Gesetz mit Quellenangaben und Kategorie abrufen |
| GET | `/api/v1/laws/random` | Ein zufälliges veröffentlichtes Gesetz abrufen |
| GET | `/api/v1/law-of-day` | Gesetz des Tages (täglich nach Beliebtheit ausgewählt) |
| GET | `/api/v1/categories` | Alle Kategorien mit der Anzahl der Gesetze |
| GET | `/api/v1/categories/:id` | Details zu einer einzelnen Kategorie |
| POST | `/api/v1/laws` | Ein neues Gesetz zur Prüfung einreichen |

### Beispiel

```
curl -H 'User-Agent: my-app/1.0' "https://murphys-laws.com/api/v1/laws?q=computer&limit=2"
```

Skriptbasierte Clients sollten einen aussagekräftigen `User-Agent` senden. Bei allgemeinen oder leeren User-Agents kann das Anfragelimit strenger ausfallen.

[OpenAPI-Spezifikation ansehen](/openapi.json) · [Vollständige API-Dokumentation](https://github.com/ravidorr/murphys-laws/blob/main/shared/docs/API.md)

## Feeds

Abonniere neue Gesetze in gängigen Feed-Formaten:

- [RSS 2.0](/api/v1/feed.rss): Neue Gesetze und Gesetz des Tages
- [Atom 1.0](/api/v1/feed.atom): Neue Gesetze und Gesetz des Tages

## Ein Gesetz einbetten

Zeige ein Gesetz per iframe auf deiner eigenen Website an. Im Teilen-Menü jedes Gesetzes gibt es die Schaltfläche „Einbettungscode kopieren“. Du kannst das Codefragment auch selbst erstellen:

```html
<iframe src="https://murphys-laws.com/embed/law/1" title="Murphy's Law" width="100%" height="220"
  frameborder="0" loading="lazy"></iframe>
```

Mit `https://murphys-laws.com/embed/law-of-day` zeigst du das täglich wechselnde Gesetz des Tages an. Die Karte verweist auf das Archiv und wird von Suchmaschinen nicht indexiert.

### oEmbed

Websites und Dienste mit oEmbed-Unterstützung (WordPress, Notion, Slack und andere) können aus der URL eines Gesetzes dieselbe Vorschaukarte erzeugen. Die Seiten der Gesetze geben den Endpunkt an. Du kannst ihn auch direkt aufrufen:

```text
GET https://murphys-laws.com/api/v1/oembed?url=https://murphys-laws.com/law/1
```

Der Endpunkt gibt nur JSON zurück und akzeptiert `maxwidth` und `maxheight`. Er antwortet mit `400`, wenn die URL auf keine Gesetzesseite verweist, mit `404` bei einem unbekannten Gesetz und mit `501` bei `format=xml`.

## Maschinenlesbare Ressourcen

Diese Dateien helfen KI-Crawlern, Suchmaschinen und Entwicklungswerkzeugen, die Website zu verstehen:

- [llms.txt](/llms.txt): Kurzreferenz für KI-Agenten
- [llms-full.txt](/llms-full.txt): Vollständige API-Referenz mit Beispielen und allen Kategorie-Slugs
- [openapi.json](/openapi.json): OpenAPI-3.0.3-Spezifikation
- [robots.txt](/robots.txt): Regeln für Crawler und KI-Bots

## Versionierung und Stabilität

`/api/v1/` ist stabil. Wir benennen bestehende Felder weder um noch entfernen wir sie. Auch die Bedeutung der Antworten bleibt kompatibel. Inkompatible Änderungen erscheinen unter einem neuen Präfix, etwa `/api/v2/`. Auslaufende Funktionen kündigen wir über die Antwortheader `Deprecation` und `Sunset` an. Ergänzungen wie optionale Felder, neue Endpunkte und neue Header können jederzeit innerhalb von `/api/v1/` hinzukommen.

## Anfragelimits

**Lesezugriffe** (GET) sind derzeit nicht begrenzt. Richte dich nach den `X-RateLimit-*`-Antwortheadern und hinterlege die Werte nicht fest im Code.

**Schreibzugriffe** sind zum Schutz vor Missbrauch pro IP-Adresse begrenzt:

- Einsendungen: 3 pro Minute
- Stimmen: 30 pro Minute

Antworten auf Schreibzugriffe enthalten `X-RateLimit-Limit`, `X-RateLimit-Remaining` und `X-RateLimit-Reset`, damit Clients die Anfragerate rechtzeitig senken können. Ist das Limit erreicht, antwortet die API mit `429 Too Many Requests` und dem Header `Retry-After`.
