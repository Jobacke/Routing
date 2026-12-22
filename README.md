# ApexRoute (`v1.1.0`)

Präzise Routenplanung für **Rennrad**, **Motorrad** und **Auto** mit Live-Baustellen-/Sperrungs-Check, 1-Klick-Umleitungen (No-Go-Zonen), interaktivem Höhenprofil, **Firebase Firestore + Google-Login Cloud-Sync** sowie GPX/TCX/FIT-Export & Wahoo ELEMNT Integration.

## Features

- **3 Spezial-Modi mit exakten Vorgaben:**
  - **Rennrad:** Schnell & Asphalt, Wenig Verkehr, Ultra-Ruhig & Radwege, Bergetappe & Pässe; Vermeidung von Schotter/Kopfsteinpflaster, Trinkwasser-POIs, eigene Ø-Geschwindigkeit.
  - **Motorrad:** Kurvenreich & Genuss, Extra Kurvig & Pässe, Landstraße direkt, Schnelle Anreise; Kurvigkeit-Index (°/km), Tankstellen-POIs, Autobahn-/Maut-/Fähren-Vermeidung.
  - **Auto:** Schnellste Route, Öko & Entspannt, Landschaftlich, Ohne Autobahn.
- **Baustellen, Straßensperrungen & Besonderheiten:**
  - Sofort kostenlos ohne Key: **Autobahn.de Live-API** (DE Baustellen & Vollsperrungen) + **OSM Overpass API** (Baustellen, Sperren, Kopfsteinpflaster/Schotter, Bahnübergänge, Bergpässe, Wasser, Tankstellen).
  - Optional in den Einstellungen: **TomTom Live Traffic API** (weltweite Echtzeit-Sperrungen) & **OpenRouteService API**.
  - **1-Klick-Umleitung:** Jede Baustelle/Sperrung lässt sich mit einem Klick als Sperrzone (No-Go) markieren – BRouter/ORS leitet die Route exakt darum herum.
- **Export & Direkte Geräte-Übergabe:**
  - **GPX 1.1**, **TCX** (mit Abbiegehinweisen), **FIT** (binäres Course-Format für Wahoo ELEMNT & Garmin), **KML**, **GeoJSON**.
  - **Wahoo ELEMNT:** QR-Code Transfer aufs iPhone (1-Tap „In ELEMNT öffnen“) + vorbereiteter direkter Wahoo Cloud API OAuth2-Push.
  - **Direktlinks:** Google Maps, Apple Maps, Kurviger.de.
- **Dauerhafte Speicherung & Cloud-Sync:**
  - Sofort nutzbar per **IndexedDB** (inkl. JSON-Backup/Import).
  - **Firebase Firestore + Google-Login:** Geschützte Synchronisation unter `users/{uid}/routes` zwischen Desktop & iPhone (bequem in den Einstellungen per `firebaseConfig`-Einfügen konfigurierbar; passende Firestore Security Rules direkt kopierbar).

## GitHub Pages & Custom Domain (CNAME)

1. Lege die Datei `public/CNAME` mit deiner Wunschdomain an (z. B. `route.deinedomain.de`).
2. Verbinde das lokale Repo mit GitHub (`git remote add origin <repo-url>`).
3. Push auf `main` löst automatisch `.github/workflows/deploy.yml` für GitHub Pages aus.
4. Setze bei deinem DNS-Provider einen `CNAME`-Eintrag auf `<username>.github.io`.
