# Calira für iOS vorbereiten

Calira verwendet dieselbe React-Oberfläche für die Web-App und die iOS-App. Der native Container wird mit Capacitor erstellt.

## Voraussetzungen

- Node.js 24 oder neuer
- Xcode 27 oder neuer
- iOS 16 oder neuer als Mindestziel

## Erstes Einrichten

```sh
npm install
npm run cap:add:ios
npm run cap:open:ios
```

In Xcode das App-Ziel `App` öffnen, unter **Signing & Capabilities** ein persönliches Team wählen und ein iPhone als Zielgerät auswählen. Die iOS-App verwendet die Kennung `de.querbox.calira`; vor einer Veröffentlichung im App Store muss sie durch eine eigene, dauerhaft reservierte Bundle-ID ersetzt werden.

## Web-Code in das iOS-Projekt übernehmen

Nach Änderungen an der Oberfläche:

```sh
npm run cap:sync:ios
npm run cap:open:ios
```

`npm run build` bleibt für GitHub Pages zuständig. `npm run build:capacitor` erzeugt einen separaten Build mit relativen Asset-Pfaden für die iOS-WebView.

## Daten und Plattformverhalten

- Im Browser bleibt Caliras Datenspeicherung lokal wie bisher.
- In der iOS-App werden die Tagebuchdaten über Capacitor Preferences gespeichert und beim Start vor dem Anzeigen der Oberfläche geladen.
- Die iOS-App enthält keine Web-App-Installationshinweise und registriert keinen PWA-Service-Worker.
- iOS-Erinnerungen nutzen lokale Systembenachrichtigungen. Check-in-Erinnerungen werden für die nächsten 20 Tage auf dem Gerät geplant und funktionieren auch bei geschlossener App.
- Wetter-, Risiko- und Schub-Hinweise werden nur neu berechnet, während Calira geöffnet ist. Ohne Server kann iOS solche dynamischen Hinweise nicht zuverlässig im Hintergrund berechnen.
- Die Standortfreigabe wird beim ersten Wetterabruf einmal über iOS angefragt. Calira fragt danach den Berechtigungsstatus ab und fordert die Erlaubnis nicht erneut an; wenn du sie ablehnst, bleibt Wetter ohne Standort verfügbar.
- Zum Übertragen vorhandener Daten aus Safari den JSON-Export der Web-App verwenden und ihn in der iOS-App importieren.
- App-Symbole und Startbildschirmgrafiken liegen in `assets/`; nach Änderungen dort `npm run assets:ios` und anschließend `npm run cap:sync:ios` ausführen.

## IPA für Sideloadly

Xcode muss eine iOS-App-Datei (`.ipa`) bauen bzw. exportieren. Diese Datei kann anschließend in Sideloadly geladen und auf dem iPhone installiert werden. Eine kostenlose Apple-ID muss die Sideloadly-Installation regelmäßig neu signieren.
