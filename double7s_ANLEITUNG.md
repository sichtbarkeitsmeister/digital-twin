# Double 7s (Connors) – Anleitung zum Test in TradingView

Datei: `double7s.pine` (Pine Script v6, Strategie, nur Long, Tageschart)

## 1. Einfügen und starten

1. TradingView öffnen, Chart eines liquiden Index-ETFs oder einer Aktie wählen
   (z. B. SPY, QQQ, DAX-ETF). Zeitrahmen auf **1D** stellen.
2. Unten im Chart den **Pine Editor** öffnen → „Öffnen“ → „Neue Strategie“.
3. Den kompletten Inhalt des Editors löschen und den Inhalt von `double7s.pine`
   einfügen. Auf **Speichern** und dann **Zum Chart hinzufügen** klicken.
4. Erscheint ein Kompilierfehler: Zeile notieren und mir melden. Das Skript
   wurde gegen die v6-Dokumentation geprüft, aber nicht kompiliert.
5. Den **Strategie-Tester** (Tab unten) öffnen. Dort stehen Übersicht,
   Performance-Zusammenfassung und die **Liste der Trades**.
6. Oben rechts im Chart liegt die Tabelle des Skripts (Strategie vs. Buy & Hold).
   Ist der Zeitrahmen nicht 1D, erscheint oben in der Mitte ein roter Warnhinweis.

## 2. Einstellungen (Zahnrad am Indikatornamen)

| Gruppe | Input | Standard |
|---|---|---|
| Regeln | SMA-Länge | 200 |
| Regeln | Einstiegsperiode (tiefster Schlusskurs) | 7 |
| Regeln | Ausstiegsperiode (höchster Schlusskurs) | 7 |
| Testzeitraum | Startdatum / Enddatum | 01.01.2010 / 31.12.2030 |
| Positionsgröße | % des Eigenkapitals | 100 |
| Positionsgröße | Nur ganze Stückzahlen | an |
| Positionsgröße | Stop-Loss aktivieren / in % | aus / 5 |
| Anzeige | Schwellen-Linien, Tabelle | an / an |

Das Enddatum liegt per Standard in der Zukunft. Dann bleibt eine Position am
letzten Bar offen und die Tabelle sagt das ausdrücklich. Für einen sauberen
Vergleich ein Enddatum setzen, das innerhalb der Daten liegt: Am ersten Bar
mit Datum ≥ Enddatum wird die Position geschlossen.

## 3. Schlusskurs vs. nächste Eröffnung vergleichen

Im Skript steht `process_orders_on_close = true` (Ausführung zum Schlusskurs
des Signaltags). Die Alternative (Ausführung zur nächsten Eröffnung) lässt sich
auf zwei Wegen testen:

- Im Code `process_orders_on_close = false` setzen, speichern, neu zum Chart hinzufügen.
- Oder im Strategie-Tester: Zahnrad → Reiter **Eigenschaften** → Haken bei
  „Orders bei Bar-Schluss ausführen“ (engl. „Fill orders: On bar close“) entfernen.

Beide Varianten einmal durchlaufen lassen und Nettorendite, Trefferquote und
Drawdown aus der Tabelle nebeneinander notieren. Der Unterschied zeigt, wie viel
der Rendite von der Ausführung zum Schlusskurs abhängt, die in der Praxis
meist nicht exakt erreichbar ist.

## 4. Checkliste: 3 Trades von Hand nachprüfen

Vorbereitung: Im Strategie-Tester die **Liste der Trades** öffnen. Dort stehen
pro Trade Einstiegs- und Ausstiegsdatum, Kurs, Stückzahl und Gewinn. Im Chart
die Linien des Skripts nutzen: Orange = SMA 200, Grün = tiefster Schlusskurs
der 6 Vortage (Einstiegsschwelle), Rot = höchster Schlusskurs der 6 Vortage
(Ausstiegsschwelle). Mit dem Fadenkreuz lassen sich Schlusskurse ablesen; die
Datenfenster-Anzeige (rechts) zeigt die Werte exakt.

Drei Trades auswählen: einen aus dem Anfang, einen aus der Mitte, einen aus dem
Ende des Testzeitraums. Für jeden Trade:

**A. Einstieg (Signaltag)**
- [ ] Der Signaltag trägt ein grünes Dreieck „Long“ unter der Kerze.
- [ ] Schlusskurs des Signaltags liegt **über** der orangen SMA-Linie.
- [ ] Schlusskurs des Signaltags liegt **auf oder unter** der grünen Linie
      (= kein Schlusskurs der 6 Vortage war tiefer). Zur Kontrolle die
      6 vorherigen Schlusskurse einzeln ablesen.
- [ ] Am Tag davor galt die Bedingung nicht oder es war bereits eine Position offen
      (sonst hätte das Skript früher kaufen müssen).
- [ ] Einstiegskurs in der Trade-Liste: bei „Schlusskurs“-Modus = Schlusskurs des
      Signaltags + 2 Ticks; bei „nächste Eröffnung“ = Eröffnung des Folgetags + 2 Ticks.
- [ ] Stückzahl × Einstiegskurs ≤ Eigenkapital vor dem Trade (kein Hebel).

**B. Ausstieg (Signaltag)**
- [ ] Der Signaltag trägt ein rotes Dreieck „Exit“ über der Kerze.
- [ ] Schlusskurs des Signaltags liegt **auf oder über** der roten Linie
      (= kein Schlusskurs der 6 Vortage war höher).
- [ ] Zwischen Einstieg und Ausstieg gab es keinen Tag, an dem der Schlusskurs
      schon ein 7-Tage-Hoch war (sonst Fehler).
- [ ] Der Ausstieg erfolgte **unabhängig** von der SMA-Linie (auch unter dem SMA erlaubt).
- [ ] Ausstiegskurs in der Trade-Liste: Schlusskurs des Signaltags − 2 Ticks
      bzw. Eröffnung des Folgetags − 2 Ticks.

**C. Rechnung**
- [ ] Bruttogewinn = (Ausstiegskurs − Einstiegskurs) × Stückzahl.
- [ ] Gebühren = 0,05 % vom Kaufwert + 0,05 % vom Verkaufswert.
- [ ] Nettogewinn in der Trade-Liste = Brutto − Gebühren (Rundung auf Cent).
- [ ] Während der Haltedauer wurde kein zweiter Kauf gemacht (pyramiding = 0).

**D. Gegenprobe ohne Trade**
- [ ] Einen Tag suchen, an dem der Schlusskurs ein 7-Tage-Tief war, aber **unter**
      dem SMA 200 lag. Dort darf kein grünes Dreieck stehen.
