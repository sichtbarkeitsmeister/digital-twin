# Pine Script strategies

`markttechnik-correction-entry.pine` – TradingView-Strategie (Pine v5) für den Korrektur-Einstieg in einer Markttechnik-1-2-3-Struktur mit drei unabhängigen Trendgrößen (GWL blau, SL lila, untergeordnet grau).
in a Markttechnik 1-2-3 structure with three independent trend sizes (large / medium / small).

Modes: **Confirmed Pullback** (subordinate P2 break, then limit entry in the medium pullback),
**Unconfirmed Correction Entry / unscharfer Handel** (limit entry into a pre-defined zone, stop at the
protected large P3), or **Both** (one pending order at a time, configurable priority).

Reference fixtures: TRIP (break ≈ 43.00, entry ≈ 43.13) and SBRA (entry 23.18, stop 23.94, reference low 20.70 ≈ 3.26R).
