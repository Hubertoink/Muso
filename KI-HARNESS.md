# Wie gut passen Musos Bilder zum Album und zum gewählten Stil?

## Visual direction in AI Features

Die Position gilt auf diesem Gerät für neue Bildserien. Die fünf Stufen steuern die Aufgabenverteilung zwischen Albumrecherche und Cover. Es gibt keine feste prozentuale Mischung von Bildpixeln.

| Stufe | Einfluss des Covers |
|---|---|
| Research-led | Ausgangseinstellung. Die Recherche führt, das Cover kann einen kleinen Akzent setzen. |
| Cover accents | Ein erkennbares Merkmal wie ein Farbkontrast verbindet die Szenen. |
| Balanced | Recherche und Gestaltung des Covers bestimmen gemeinsam die Bildsprache. |
| Cover-inspired | Technik, Farbigkeit und Raumwirkung kommen überwiegend vom Cover. |
| Cover style | Die sichtbare Machart des Covers prägt die ganze Serie. Die Recherche liefert neue Motive. |

Bei den beiden höchsten Stufen und vorhandenem Cover wählt Muso standardmäßig die Technik passend zum Artwork. Ein ausdrücklich gesetztes Album-Preset bleibt verbindlich. Bei Pixel Art kann etwa der Gelb-Pink-Kontrast von *Butter* in klar abgegrenzten Farbflächen erscheinen. Ohne Artwork gelten die normale Stilwahl und die verfügbaren Albumdaten. Die gespeicherte Reglerposition bleibt für andere Alben erhalten.

Der Schalter für neue Webrecherche bleibt unabhängig. Auch bei ausgeschalteter Suche stehen vorhandene Recherchen, Artikel, Credits und Trackdaten zur Verfügung. Beim Verstellen des Reglers entstehen keine API-Aufrufe.

## Was sich in der Bildgenerierung geändert hat

Die [Planung und Bildprüfung](src-tauri/src/ai/atmospheres.rs) verwenden die bestehenden Modellaufrufe. Die Hinweise aus dem ImageGen-Skill zu Referenzrollen, beobachtbaren Merkmalen und gezielten Korrekturen sind in die Arbeitsaufträge eingeflossen.

1. **Albumbezug verfolgen.** Der Plan benennt pro Szene einen musikalischen Anlass, eine sichtbare Beziehung und eine emotionale Lesart. Gibt es strukturierte musikalische Belege, muss die Serie mindestens einen davon verwenden. Die Szenenprüfung kontrolliert die Zuordnung zum Stück und zur jeweiligen Remixfassung. Wenn sie ein Motiv ändert, kann sie Detail und Lesart gemeinsam anpassen. Die Bildprüfung bekommt den aufgelösten Beleg sowie die tatsächlich angeforderte Szene und vergleicht beides mit dem Ergebnis. Eine gleichwertige visuelle Lösung ist zulässig.
2. **Stil konkret festlegen.** Der Planer sieht die Eigenschaften der 22 Presets und beschreibt zwei sichtbare Merkmale für die Serie. Das Cover wird bei starker Gewichtung als Bild analysiert. Der Bildgenerator erhält die daraus abgeleiteten Vorgaben als Text. Die Prüfung sieht wieder das Cover und die erzeugte Szene. Bei manueller Wahl bestimmt das Preset Technik und Oberfläche, die Persona den Blickwinkel. So sind Papierkanten in einer Collage erwünscht und ein falsches Raster bei Pixel Art ein möglicher Ablehnungsgrund.
3. **Kompositionen vergleichen.** Die Bildprüfung beschreibt die beobachtete Szene und erhält die Beschreibungen aller bereits angenommenen Szenen dieser Serie. Ein wiederkehrendes Material darf den Zusammenhang stiften. Eine fast identische Inszenierung führt zur Ablehnung. Der Vergleich innerhalb einer Serie beruht auf Beschreibungen und kann feine visuelle Wiederholungen übersehen.
4. **Spärliche Quellen ehrlich nutzen.** Bei schwacher Quellenlage helfen Trackfolge, Credits und bekannte Laufzeiten. Längenunterschiede können Größenverhältnisse anregen. Tempo und Energie lassen sich daraus nicht ableiten. Eine Verwendung im DJ-Set erzwingt keine Tanzfläche. Muso analysiert für diese Planung keine Audiodateien. Die [Genre-Taxonomie](GENRE-TAXONOMIE.md) trennt Stimme, Tempo, Energie und Abstraktion.

Fehlender Musikbezug, deutlich falsche Technik, eine Coverkopie, eine wiederholte Szene oder ein expliziter Regelverstoß verhindern die Freigabe. Handwerk und Stimmung werden getrennt bewertet. Bei aktivierter Korrektur kann Muso eine Szene einmal neu zeichnen lassen. Die Korrektur erhält das wesentliche Detail und die gemeinsame Oberfläche. Die besser bewertete zulässige Fassung gewinnt.

## Test mit vier Alben

Pro Album liefen die Recherche, die Planung, drei Generierungen mit GPT Image 2.6 Flare in 1080p und die Bildprüfung. Gewählt waren **Cover style**, automatische Technik und eine zur Musik passende Persona. Die Testdateien liegen getrennt von der Bibliothek. Es gab keine Repaints.

| Album | Freigaben | Beobachtung |
|---|---:|---|
| Hudson Mohawke · *Butter* | 2/3 | Die Mundfragmente zu „No One Could Ever“ übersetzen die Stimmenschnitte in Maßstabssprünge. Bei „Joy Fantastic“ passte das Flüstern. Die Fotomontage fehlte trotz passender Farben, deshalb wurde das Bild abgelehnt. |
| Holy Other · *With U* | 3/3 | Kühle Blautöne, Streiflicht und geringe Schärfentiefe verbinden die Szenen. Bei „Touch“ bleibt zwischen Hand und Stuhllehne ein schmaler Spalt. |
| Heathered Pearls · *Loyal Reworks* | 3/3 | Papier und abgeriebene Farbschichten bleiben erkennbar. Der Terrence-Dixon-Remix erhält eine regelmäßige Folge dunkler Ausschnitte, der Loscil Drone Mix überlappende Bögen. |
| Four Tet · *There Is Love in You* | 3/3 | Die Kreise werden zu schillernder Folie über hellem Stoff. Die Abstände bei „Angel Echoes“ und der einzelne Kontaktpunkt im Schlussstück geben der Serie einen Verlauf. |

Die elf Freigaben sind Entscheidungen der automatischen Prüfung. Besonders bei abstrakten Bildern wie der milchigen Scheibe zu „ZOo00OOm“ bleibt der Bezug zum konkreten Stück ohne Erklärung schwer zu erkennen. Der Versuch zeigt vier mögliche Ergebnisse bei maximalem Covereinfluss. Er misst weder die Erkennbarkeit im Blindtest noch den Unterschied zu den vier anderen Stufen.

## Was die Tests abdecken

Die [Oberflächentests](tests/library-touch.test.mjs) prüfen unter anderem das Speichern der Richtung, den separaten Rechercheschalter, die manuelle Stilwahl und den Fall ohne Cover. Die [simulierten Abläufe](src-tauri/src/ai/atmospheres/workflow_tests.rs) prüfen die Übergabe an Planung, Rendering und Prüfung einschließlich einer Korrektur. Die Tests im [Bildmodul](src-tauri/src/ai/atmospheres.rs) prüfen die fünf Richtungen, Quellen und Freigaberegeln.

Für einen belastbaren Vergleich wären dieselben Stücke und Stile an beiden Reglerenden nötig. Dabei ließen sich ohne Cover und Titel die Zuordnung zum Stück sowie separat die Stiltreue beurteilen. Auch ein kürzerer Bildprompt mit nur einer Zielszene wäre eine eigene Vergleichsbedingung. Bis zu diesem Vergleich enthält der Prompt die geordnete Serie und eine ausdrücklich markierte Zielszene.

## Beobachtungen aus älteren Serien

Diese Beispiele waren Ausgangspunkt für die Änderungen. Die Belegnummern gelten jeweils nur innerhalb der damaligen Recherche. Die alternativen Szenen sind Gestaltungsideen.

| Serie | Was den Bezug trägt | Was ich verändern würde |
|---|---|---|
| Blu & Exile · *Below the Heavens* · Urban Photography | In Bild 2 steht jemand nach der Arbeit unter einem schmalen Dach im Regen. Die leere Straße und das Warten treffen die in der Recherche beschriebene Situation aus „Dancing in the Rain“ (A6). | Beim Kleben auf der Veranda in Bild 1 erkennt man den Bezug zum gemeinsamen Aufnehmen kaum. Eine zweite, besser belegte Alltagssituation hätte mehr Aussagekraft. |
| Hudson Mohawke · *Butter* · Risograph Layers | Das Flüstern im Treppenhaus greift die Passage vor „Joy Fantastic“ auf (A7). Die Druckfarben verbinden sie mit den beiden Clubszenen. | Die Klaviaturen in Bild 3 wären nach den heutigen Vorgaben ausgeschlossen. Zum Ende von „Black n Red“ (A10) könnten sich klatschende Hände aus einer geordneten Reihe lösen. Der Druckversatz könnte diese Bewegung verstärken. |
| 36 · *Shadow Play* · Ambient Drift | Der Übergang von weichen Wellen über scharfkantige Verdichtung zu einer hellen Öffnung passt zu den drei Rezensionseindrücken (A5–A7). | Die blaugrauen Flächen allein sind austauschbar. Eine einzige schmale Lichtkante könnte anschwellen, in Facetten brechen und wieder auslaufen. Ihre Helligkeit greift den partiellen Glanz der Hülle auf (A9), während die Pigmentoberfläche matt bleibt. |
| Will Long · *A Redeeming Cataclysm* · Postmodern Realism | Der übergroße Filmstreifen um einen Setzling verbindet alternde Technik und Leben in einem glaubwürdig beleuchteten Raum (A3, A4). | Die Reparatur am Tisch könnte in vielen Technikreportagen vorkommen. Eine Leiterbahn, die sich im selben Maßstab wie der Filmstreifen um eine junge Wurzel legt, würde die Bildidee weiterentwickeln. Für einzelne Tracks fehlen hier belastbare Klangbeschreibungen. |
