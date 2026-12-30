# Adventurer's Kit for D&D Beyond

Userscript mit Spieltisch-Helfern für Charakterbögen auf [D&D Beyond](https://www.dndbeyond.com) (Regeln 2024), wahlweise mit deutscher Übersetzung des ganzen Bogens.

*Inoffizielles Fan-Projekt, nicht mit Wizards of the Coast oder D&D Beyond verbunden.*

## Installieren

Du brauchst zwei Dinge: eine **Erweiterung für Userscripts** im Browser und das **Kit** selbst. Das dauert etwa fünf Minuten und muss nur einmal gemacht werden.

### Welche Fassung?

| Fassung | Für wen | Installations-Link |
|---|---|---|
| **Deutsch** | Bogen auf Deutsch, Meter und Kilogramm, dazu alle Helfer | [adventurers-kit-de.user.js](https://raw.githubusercontent.com/Rhyodon/adventurers-kit/main/adventurers-kit-de.user.js) |
| **Englisch** | Bogen bleibt englisch, nur die Helfer | [adventurers-kit.user.js](https://raw.githubusercontent.com/Rhyodon/adventurers-kit/main/adventurers-kit.user.js) |

Nimm **nur eine** der beiden.

### iPhone und iPad (Safari)

1. Die kostenlose App **[Userscripts](https://apps.apple.com/app/userscripts/id1463298887)** aus dem App Store laden und einmal öffnen.
2. Die Erweiterung einschalten: **Einstellungen → Apps → Safari → Erweiterungen → Userscripts** → einschalten und bei „Alle Websites“ **Erlauben** wählen. (Bei älterem iOS: Einstellungen → Safari → Erweiterungen.)
3. In **Safari** den Link deiner Fassung aus der Tabelle oben öffnen. Es erscheint Programmcode, das ist richtig.
4. In der Adressleiste auf das Symbol links (**AA** oder das Puzzlestück) tippen → **Userscripts** → **Installieren**.
5. Fertig. Weiter mit [Ausprobieren](#ausprobieren).

### Android (Firefox)

1. **[Firefox](https://play.google.com/store/apps/details?id=org.mozilla.firefox)** aus dem Play Store installieren. Chrome auf Android kann keine Erweiterungen.
2. In Firefox **Menü (⋮) → Erweiterungen** öffnen, **Tampermonkey** suchen und **hinzufügen**.
3. In Firefox den Link deiner Fassung aus der Tabelle oben öffnen. Tampermonkey zeigt eine Seite mit dem Kit → **Installieren**.
4. Fertig. Weiter mit [Ausprobieren](#ausprobieren).

### Computer (Chrome, Edge, Firefox)

1. **Tampermonkey** installieren: [Chrome](https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo) · [Edge](https://microsoftedge.microsoft.com/addons/detail/tampermonkey/iikmkjmpaadaobahmlepeloendndfphd) · [Firefox](https://addons.mozilla.org/firefox/addon/tampermonkey/)
2. **Nur Chrome und Edge:** Userscripts einmal erlauben. Rechtsklick auf das Tampermonkey-Symbol → **Erweiterung verwalten** → Schalter **„Allow User Scripts“** einschalten (in deutschem Chrome sinngemäß „Nutzerskripts zulassen“). Bei älteren Versionen stattdessen oben rechts auf der Erweiterungsseite den **Entwicklermodus** einschalten.
3. Den Link deiner Fassung aus der Tabelle oben anklicken. Tampermonkey zeigt eine Seite mit dem Kit → **Installieren**.
4. Fertig. Weiter mit [Ausprobieren](#ausprobieren).

### Ausprobieren

Öffne einen Charakterbogen auf **dndbeyond.com im Browser** (nicht in der D&D-Beyond-App) und lade die Seite einmal neu.

- Am **linken Rand** erscheint ein Knopf mit Symbol (z. B. 🐾, 🔥, 🎒). Er öffnet die Menüs, die zum Charakter passen. Er fehlt nur, wenn der Charakter nichts hat, wofür es ein Menü gibt.
- In der deutschen Fassung gibt es darüber den Knopf **DE** mit den Einstellungen zur Übersetzung.

### Klappt nicht?

- **Kein Knopf zu sehen:** Seite neu laden. Läuft der Bogen im Browser und nicht in der App? Bei Chrome/Edge: Ist „Allow User Scripts“ an (Schritt 2)? Auf iPhone/iPad: Darf Userscripts auf dndbeyond.com laufen (Schritt 2)?
- **Knöpfe doppelt:** Es sind zwei Fassungen oder eine alte Version aktiv. In Tampermonkey bzw. Userscripts alle bis auf eine löschen.
- **Immer noch nicht:** gern ein [Issue](https://github.com/Rhyodon/adventurers-kit/issues) mit Gerät, Browser und Version.

### Updates

- **Tampermonkey** (Android, Computer) holt neue Versionen von selbst.
- **Userscripts** (iPhone, iPad) prüft nicht von selbst. Das Kit zeigt dann im Panel **„Neue Version verfügbar“**. Darauf **„Jetzt installieren“** tippen, oder in Safari wie in Schritt 4 das Userscripts-Menü öffnen und nach Updates suchen. Dafür fragt das Kit höchstens alle 12 Stunden die kleine Versionsdatei hier im Repo ab, sonst nichts.

Aktuelle Version: **2.11.0**.

## Was es kann

Ein Knopf am Rand des Bogens öffnet die Menüs, die zum Charakter passen:

- **Tiergestalt** (Druide): Gestalt wählen, zusammengeführte Werte, temporäre TP, Schaden und Heilung, Konzentrationswurf, Zauber des Mondzirkels
- **Begleiter:** Werte und TP von Begleitern
- **Kampfrausch** (Barbar): Status, Rücksichtsloser Angriff, Raserei, Ursprüngliches Wissen mit fertigen Werten
- **Kleriker:** Göttliche Macht mit fertigen Werten, Zauber nach Heilung, Schaden, Unterstützung mit Werten je Grad (inklusive Jünger des Lebens)
- **Paladin:** Handauflegen als Vorrat, Göttlicher Schlag je Grad (im Kampfrausch gesperrt), Göttliche Macht, Auren
- **Schurke:** Hinterhältiger Angriff mit Prüfliste und Zugzähler, Raffinierter Schlag mit SG und Würfelkosten
- **Merkmale:** Volk und Talente mit fertigen Werten, z. B. Glückspunkte, Adrenalinrausch (trägt die temporären TP ein), Durchhaltevermögen
- **Angriffe:** Waffenmeisterungen aller Klassen mit Wirkung und Schaden
- **Ressourcen:** begrenzte Anwendungen, Zauberplätze, Paktmagie und freie Zauber aus Talenten, kurze und lange Rast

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
