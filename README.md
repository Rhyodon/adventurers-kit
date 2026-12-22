# Adventurer's Kit for D&D Beyond

Userscript mit Spieltisch-Helfern für Charakterbögen auf [D&D Beyond](https://www.dndbeyond.com) (Regeln 2024), wahlweise mit deutscher Übersetzung des ganzen Bogens.

*Inoffizielles Fan-Projekt, nicht mit Wizards of the Coast oder D&D Beyond verbunden.*

## Installieren

1. Eine Userscript-Erweiterung installieren, z. B. [Tampermonkey](https://www.tampermonkey.net/) (Chrome, Firefox, Edge, Safari) oder auf dem iPhone/iPad [Userscripts](https://apps.apple.com/app/userscripts/id1463298887).
2. Eine der beiden Fassungen anklicken, die Erweiterung bietet die Installation an:
   - **Deutsch:** [Adventurer's Kit + German translation](https://raw.githubusercontent.com/Rhyodon/adventurers-kit/main/adventurers-kit-de.user.js) – Helfer und deutsche Übersetzung des Bogens (Meter und Kilogramm umschaltbar)
   - **Englisch:** [Adventurer's Kit](https://raw.githubusercontent.com/Rhyodon/adventurers-kit/main/adventurers-kit.user.js) – nur die Helfer, der Bogen bleibt englisch

Bitte nur eine der beiden Fassungen gleichzeitig aktiv haben.

**Updates:** Tampermonkey holt neue Versionen automatisch (standardmäßig täglich; von Hand: Dashboard → „Nach Updates suchen“). Die App Userscripts auf iPhone/iPad prüft derzeit nicht von selbst; das Kit zeigt deshalb im Panel „Neue Version verfügbar“. Dann in Safari das Userscripts-Symbol antippen und nach Updates suchen oder im Hinweis „Jetzt installieren“ wählen. Dafür fragt das Kit höchstens alle 12 Stunden die kleine Versionsdatei hier im Repo ab, sonst nichts. Aktuelle Version: **2.7.0**.

## Was es kann

Ein Knopf am Rand des Bogens öffnet die Menüs, die zum Charakter passen:

- **Tiergestalt** (Druide): Gestalt wählen, zusammengeführte Werte, temporäre TP, Schaden und Heilung, Konzentrationswurf, Zauber des Mondzirkels
- **Begleiter:** Werte und TP von Begleitern
- **Kampfrausch** (Barbar): Status, Rücksichtsloser Angriff, Raserei, Ursprüngliches Wissen mit fertigen Werten
- **Angriffe:** Waffenmeisterungen aller Klassen mit Wirkung und Schaden
- **Ressourcen:** begrenzte Anwendungen, Zauberplätze und Paktmagie, kurze und lange Rast

In der deutschen Fassung lassen sich im DE-Menü außerdem Übersetzungslücken sammeln und als Datei herunterladen, gern als [Issue](https://github.com/Rhyodon/adventurers-kit/issues) einreichen.

## Mit D&D Beyond synchronisieren (optional)

Standardmäßig liest das Kit deinen Charakter nur, mit deiner eigenen Anmeldung bei D&D Beyond. Es wird nichts woandershin geschickt.

Mit dem Schalter „Mit D&D Beyond synchronisieren“ (⚙) werden Anwendungen, TP, Zauberplätze, aktive Gestalt, Begleiter-TP und Kampfrausch in deinen Charakter zurückgeschrieben. Das nutzt eine **inoffizielle Schnittstelle** von D&D Beyond. Damit eine Änderung dort keine falschen Werte schreibt, prüft das Kit nach jedem Speichern nach und sperrt das Speichern bei unerwarteten Antworten (🔒 in der Titelleiste).

## Probleme melden

Bitte über [Issues](https://github.com/Rhyodon/adventurers-kit/issues), am besten mit Version, Browser und Klasse/Stufe des Charakters.

## Lizenz und Quellen

- Code: GNU General Public License v3.0, siehe [LICENSE](LICENSE).
- Das deutsche Wörterbuch ist eine überarbeitete und erweiterte Fassung der Datei de-de.json aus [D&D Beyond Kit](https://github.com/TaylorHo/dnd-beyond-kit) von Taylor Hoffmann (MIT-Lizenz, der Lizenztext steht im deutschen Skript).
- Zaubertexte aus dem System Reference Document 5.1 und 5.2.1 von Wizards of the Coast, lizenziert unter [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Dieses Repo enthält nur die fertigen Skripte. Sie werden aus einem separaten Quell-Repo gebaut und hier veröffentlicht.
