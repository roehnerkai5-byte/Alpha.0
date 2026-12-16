# $coolZz.HooD Android APK Build-Paket (Scanner, Tablet, Handy, Watch & Portal)

Dieses Paket baut **eigenständige, signierte Android-APKs**, die parallel auf einem oder mehreren Geräten installiert werden können:

1. **`LernOS-Scanner.apk`** (`de.lernos.scanner`) — öffnet direkt im mobilen Arbeitsblatt-Scanner (`/?mode=scanner`) mit Kamera- & Foto-Upload-Zugriff.
2. **`LernOS-Tablet.apk`** (`de.lernos.tablet`) — öffnet direkt in der Tablet-Ansicht (`/?device=tablet`) inklusive Fachbuch-PDF, Collegeblock, Split-Screen, Gmail, Gruppenarbeit-KI, WhatsApp Stumm-Sync, KI-Tutor und Mein Ordner.
3. **`LernOS-Handy.apk`** (`de.lernos.handy`) — öffnet direkt in der Smartphone-Ansicht (`/?device=smartphone`) mit Stundenplan, Gmail, WhatsApp Stumm-Sync, Scanner und Live-Sync.
4. **`LernOS-Watch.apk`** (`de.lernos.watch`) — eigenständige Smartwatch-App (`/?mode=watch`) mit Live-Stundenplan, SVG-Fortschrittsringen, Spicker-Karten, Lern-Timer und NFC Auto-Install.
5. **`netffly.apk`** (`de.netffly.app`) — vollständiges `$coolZz.HooD`-Startportal inklusive aller Geräte-Modi.

## Enthalten in v2.0.0-alpha

- **Watch-APK & Live-Server-URL-Fix:** Direkter Start auf der Smartwatch (`?mode=watch`), reparierte NFC/QR-Links und automatische Verbindung zur Produktions-URL (`https://schoolzzhood.netlify.app`) ohne tote URLs.
- **Supabase v2.0 & Cloud-Sync:** Aktualisiertes `supabase/schema.sql` inklusive Echtzeit-Sync für Arbeitsblätter, Hausaufgaben, Schulkalender, Spicker und WhatsApp.
- **WhatsApp Stumm-Sync & QR-Verknüpfung:** Lautlose Hintergrund-Synchronisierung ausgewählter Chats via QR-Code (Baileys), `WhatsAppNotificationListener` (Android-Bridge) oder `.txt`-Import ohne Benachrichtigungston oder Vibration.
- **Gmail-Postfach & Abgabenversand:** Lehrer-E-Mails direkt verwalten, Arbeitsblätter und Gruppenarbeit-Präsentationen als Anhang senden und Aufgaben/Entwürfe aus Mails anlegen.
- **Gruppenarbeit-KI:** Farbige Folienaufteilung je Gruppenmitglied, Sprechtexte, PPTX-/PDF-Export und Versand über Gmail.
- **KI-Tutor & Smartwatch-Spicker:** Animierte Lernhilfe und Live-Synchronisierung kompakter Spicker-Karten auf die Uhr.
- **NFC Watch Auto-Install & QR-Code:** Erkennt automatisch Browser-iFrames (bietet „In Chrome für NFC öffnen“) und synchronisiert per Sync-Code.
- **`$coolZz.HooD`-Design & Medien:** 10s Intro-GIF ohne Overlays, Graffiti-Studio-Look sowie eigene Feature-Grafiken und Animationen.

## So baust du die APKs kostenlos über GitHub Actions

1. Erstelle ein neues (auch privates) Repository auf **GitHub**.
2. Entpacke dieses ZIP und lade den Inhalt (inklusive `.github/workflows/build-apks.yml`) in dein GitHub-Repository hoch.
3. Öffne auf GitHub den Tab **Actions** → wähle **Build 4 Android APKs (Scanner, Tablet, Handy, Watch)** → klicke auf **Run workflow** (optional eigene Ziel-URL angeben).
4. Nach ca. 1–2 Minuten stehen unter **Artifacts → `LernOS-Android-APKs`** alle fertigen `.apk`-Dateien bereit.
5. Lade die `.apk`-Dateien auf deiner Webseite unter `/admin` oder `/aaa` hoch.

## Lokaler Build mit Android Studio / Gradle (oder Node APK-Rebuilder)

Mit Gradle / Android SDK:

```bash
gradle assembleScannerRelease assembleTabletRelease assembleHandyRelease assembleWatchRelease assembleNetfflyRelease
```

Oder im Web-Projekt direkt per Node-Builder (nutzt frischen `dist/`-Build + APK v2 Signatur):

```bash
npm run build && npm run build:apks
```
