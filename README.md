# Multiplayer Arena

Ein kleiner Browser-Multiplayer-Prototyp mit Raumcode, Einladungslink, Arena, Treffern und Rangliste.

## Lokal starten

```powershell
npm start
```

Danach im Browser öffnen:

```text
http://localhost:3030
```

## Online stellen mit Render

1. Lege ein neues GitHub-Repository an und lade diesen Ordner hoch.
2. Öffne Render und erstelle einen neuen Blueprint aus dem Repository.
3. Render erkennt `render.yaml` und startet den Web Service automatisch.
4. Nach dem Deploy bekommst du eine öffentliche URL. Diese URL ist der Einladungslink für Freunde.

## Steuerung

- Bewegen: `WASD` oder Pfeiltasten
- Zielen: Maus bewegen
- Schießen: linke Maustaste oder Leertaste

## Hinweis

Der aktuelle Spielzustand liegt im Arbeitsspeicher des Servers. Wenn der Online-Server neu startet, verschwinden aktive Räume und Scores. Für ein dauerhaftes Leaderboard wäre als nächster Schritt eine kleine Datenbank sinnvoll.
