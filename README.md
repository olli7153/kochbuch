# Mein Kochbuch

Unser Kochbuch als App für iPhone und Android. Alle freigegebenen Handys sehen in Echtzeit dieselben Rezepte, auch ohne Internet lässt sich weiterlesen und bearbeiten.

App öffnen: https://olli7153.github.io/kochbuch/

## Wer hat Zugriff?
Der Programmcode hier ist öffentlich, die Rezepte sind es nicht. Sie liegen in einer Firebase-Datenbank. Die Regeln in `firestore.rules` lassen nur das Haupthandy und die von ihm freigegebenen Handys hinein.

## Einmalig einrichten
1. Auf https://console.firebase.google.com ein Projekt anlegen (kostenloser Spark-Tarif, Google Analytics aus).
2. **Authentication** → Anmeldemethode **E-Mail/Passwort** aktivieren. Danach unter **Users** einen Nutzer anlegen: `kochbuch@example.com` mit einem langen, eigenen Passwort. Das ist das Passwort des Haupthandys.
3. **Firestore Database** → Datenbank erstellen, Standard-Edition, Standort in Europa, Produktionsmodus.
4. In Firestore unter **Regeln** den ganzen Inhalt von `firestore.rules` einfügen und veröffentlichen.
5. In der Projektübersicht eine Web-App (`</>`) hinzufügen und die angezeigten Werte von `firebaseConfig` in `config.js` eintragen.
6. In diesem Repository: *Settings → Pages → Deploy from a branch → main, / (root)*.

Schritt 2 muss vor Schritt 4 fertig sein, damit niemand anderes das Hauptkonto anlegen kann.

## Auf dem Handy
- **iPhone:** in Safari öffnen → Teilen → *Zum Home-Bildschirm*. Erst danach in der App den Zugriff anfragen.
- **Android:** in Chrome öffnen → Menü ⋮ → *App installieren*.
- Haupthandy: „Das ist das Haupthandy“ antippen und mit dem Passwort anmelden.
- Weitere Handys: Namen eintragen und Zugriff anfragen. Auf dem Haupthandy unter ⚙ den Code vergleichen und freigeben. Dort lassen sich Handys auch wieder entfernen.

## Rezepte fotografieren
📷 antippen, Rezept aufnehmen, Ergebnis prüfen, speichern. Die Texterkennung läuft auf dem Handy (`foto.js`, `vendor/ocr/`), Fotos werden dafür nicht verschickt. Gedruckter Text klappt, Handschrift meist nicht. Beim ersten Mal lädt die App dafür rund 5 MB nach, danach geht es auch ohne Internet.

## Bilder
- Hintergrund `bg.jpg`: Cass Gilbert, „Old House at Segovia, Spain“, 1920, Smithsonian American Art Museum, CC0. Zum Tauschen einfach die Datei ersetzen und den Nachweis in `index.html` anpassen.
- Essensfotos: CC BY 2.0, Urheber in der App unter ⚙ → Bildnachweise.

## Verwendete Bibliotheken
Firebase JS SDK, PDF.js und Tesseract.js samt deutschen Sprachdaten, alle Apache-Lizenz 2.0 (`vendor/`).
