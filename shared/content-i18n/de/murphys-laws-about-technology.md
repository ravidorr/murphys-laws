---
locale: de
slug: murphys-laws-about-technology
source_file: murphys-laws-about-technology.md
source_hash: 9304bb9f71942550b82554567ba0931e118884d78c2f9ba22638e7f7424ac1ad
source_version: 1.0.0
translated_by: translation service
reviewed_by: babelcraft
reviewed_on: 2026-12-03
native_reviewed_by: Petrus
native_reviewed_on: 2026-12-03
title: Murphys Gesetze zur Technik
description: Murphys Gesetze über Technik, Software und Systeme.
---

# Murphys Gesetze zur Technik

Technik bietet Murphys Gesetz mehr Verstecke. Code, Konfiguration, Abhängigkeiten, Hardware, Netzwerke, Berechtigungen oder Dokumentation: Überall kann eine Panne ihren Anfang nehmen.

## Typische Technikpannen

- Die Umgebung, in der alles lokal läuft, ist nicht die Umgebung, in der du es bereitstellst.
- Der Fehler verschwindet, sobald jemand zusieht.
- Die Migration klappt, bis du sie rückgängig machen musst.

## Gesetze, die jeder in der Technik kennenlernt

- **Hofstadters Gesetz.** Es dauert immer länger als erwartet, auch wenn du Hofstadters Gesetz berücksichtigst. Die Standardantwort auf eine optimistische Schätzung.
- **Die Neunzig-neunzig-Regel.** Die ersten 90 Prozent des Codes kosten die ersten 90 Prozent der Zeit. Die letzten 10 Prozent kosten die anderen 90 Prozent. Die Regel wird Tom Cargill von den Bell Labs zugeschrieben.
- **Brooks’ Gesetz.** Mehr Personal in einem verspäteten Softwareprojekt sorgt für noch mehr Verspätung. Neue Leute müssen eingearbeitet werden und erhöhen den Abstimmungsaufwand.
- **Conways Gesetz.** Organisationen entwerfen Systeme, die ihre eigenen Kommunikationsstrukturen widerspiegeln. Melvin Conway beschrieb das 1968.

## Warum Technik so scheitert

Komplexe Systeme versagen an ihren Schnittstellen. Jedes Bauteil kann für sich korrekt funktionieren, während zwei davon im Zusammenspiel versagen. Auseinanderlaufende Konfigurationen, versteckte Abhängigkeiten und ungetestete Wiederherstellungsverfahren lauern an den Übergängen zwischen Teams und Werkzeugen.

Darum fühlt sich der Ausfall auch so persönlich an. Der Teil, den du getestet hast, lief. Kaputt ging der Teil, den du nicht getestet hast oder von dem du gar nichts wusstest.

## Das Unvermeidliche einplanen

Gute technische Systeme rechnen mit Ausfällen. Sie machen Fehler sichtbar und ermöglichen es, sie rückgängig zu machen und den Betrieb wiederherzustellen. Murphys Gesetz ist hier ein Betriebsgrundsatz.

- Teste neben der Datensicherung auch die Wiederherstellung.
- Sorge dafür, dass du Deployments zurücknehmen kannst, und übe das Rollback.
- Richte Alarme auch für Symptome ein, die Nutzer tatsächlich bemerken.
- Halte bei jeder Schätzung die Annahmen fest, damit man sie hinterfragen kann.

Auch für die Planung gilt dasselbe Prinzip. Der [Ratgeber zum Projektmanagement](/murphys-law-project-management) zeigt, wie du das Unerwartete im Budget unterbringst. Mit dem [Rechner für Sods Gesetz](/calculator/sods-law) prüfst du, wie Dringlichkeit, Komplexität und Können die Wahrscheinlichkeit einer Panne beeinflussen.

## Weiterstöbern

- [Beispiele aus der Technik](/examples/tech)
- [Murphys Technikgesetze](/category/murphys-technology-laws)
- [Rechner für Sods Gesetz](/calculator/sods-law)
