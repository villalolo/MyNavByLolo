# SIA AIXM 4.5 and XML-SIA dataset investigation

Investigation date: **2026-09-27**. This is a source-data analysis only. No importer, route/airspace intersection, map integration, production schema, or application behavior was changed.

## Findings and confidence

The counts and example values below are direct observations from the supplied complete files unless marked otherwise. “Interpretation” means a relationship supported by repeated records. “Unresolved” means the export does not give enough evidence to safely decide. The source exports take precedence over naming conventions, external AIXM knowledge, and examples in other AIRAC cycles.

## Dataset files and metadata

| Dataset | Exact file | Bytes | Encoding | Root / namespaces | Effective date and version metadata |
|---|---|---:|---|---|---|
| AIXM | `AIXM4.5_all_FR_OM_2026-09-03.xml` | 43,836,708 | UTF-8 | `AIXM-Snapshot`; no namespace declaration or schema reference observed | `created="2026-08-21T10:36:29.991+02:00"`, `origin="Sia-France"`, `version="4.5"`, `effective="2026-09-03T00:00:00.000+02:00"` |
| XML-SIA | `XML_SIA_2026-09-03.xml` | 27,215,258 | ISO-8859-1 | `SiaExport`; no namespace declaration or schema reference observed | root `Date="2026-08-21T10:15:46.405+02:00"`, `Origine="Sia-France"`, `Version="5"`; child `Situation pubDate="2026-07-23" effDate="2026-09-03"` |

Both exports therefore declare an effective date of **2026-09-03**. XML-SIA is export version 5; AIXM explicitly says version 4.5. The local companion `Lisez_moi.txt` describes the pair as AIRAC exports, says XML-SIA is the fixed-definition SIA export and AIXM is the exchange-format export, and records a BMJ 09/2026 update. Those statements provide context; the actual XML rows remain the evidence for structure and values. No XSD/schema reference was found in either XML file.

The current application architecture, checked against `CODEX.md` and the project files, remains a local static HTML/CSS/browser application served by a small Node.js server. It uses PDF.js and JSON files for routes/profiles. There is no SIA importer, aeronautical database, or airspace-intersection engine.

## Whole-file inventory and method

`test/investigate-sia-xml.ps1` was run over both complete XML exports using .NET `XmlReader` with DTD processing prohibited. It inventories root metadata, record families, element paths, attributes, leaf values (first 400 per element name, with further value occurrences counted), and representative AIXM records mentioning LFMT/LFMU/R191. XML-SIA places its rows inside one `Situation`, so the script separately counts row elements directly under each `*S` collection. The generated JSON is written to the system temp directory, not beside or over the SIA source files.

The run parsed both files without XML errors. First-pass timings were **149.820 s for AIXM** and **40.803 s for XML-SIA**. A later corrected scanner run is recorded in the completion report. Counts below are cross-checked with focused XML queries. All investigations read the original files without modifying them.

### AIXM root-record families

The snapshot contains 62,473 direct records across 48 encoded families. Counts are record counts, not claims that every family is an aeronautical “entity” in the same sense.

| Element | Count | Element | Count | Element | Count |
|---|---:|---|---:|---|---:|
| Abd | 4,452 | Adg | 597 | Agl | 78 |
| Aha | 986 | Ahp | 877 | Aho | 119 |
| Ahs | 2,509 | Ahu | 536 | Apn | 54 |
| Ase | 5,061 | Dme | 186 | Dpn | 4,276 |
| Fqy | 1,743 | Fto | 276 | Gbr | 40 |
| Gsd | 1,630 | Ils | 100 | Mkr | 23 |
| Ndb | 91 | Nsc | 1,595 | Obs | 13,836 |
| Org | 31 | Pfy | 916 | Plb | 2 |
| Plc | 4 | Rcp | 2,084 | Rda | 169 |
| Rdd | 7,100 | Rdn | 1,553 | Rls | 1,614 |
| Rpa | 295 | Rsg | 1,493 | Rsu | 2,341 |
| Rte | 429 | Rwy | 779 | Sae | 823 |
| Sah | 811 | Ser | 903 | Spa | 905 |
| Spd | 19 | Swy | 69 | Tcn | 19 |
| Tla | 234 | Twy | 305 | Uas | 10 |
| Uni | 406 | Vor | 94 |  |  |

### XML-SIA record families

`SiaExport/Situation` contains 25 collection wrappers, including `XtensionS`. The named row families below total **40,254** records across 23 populated families; wrappers without ordinary row records are not counted as rows.

| Row element | Count | Row element | Count | Row element | Count |
|---|---:|---|---:|---|---:|
| Ad | 602 | Bordure | 40 | DmeIls | 86 |
| Espace | 3,946 | Frequence | 1,743 | Gp | 97 |
| Helistation | 275 | Ils | 100 | Mkr | 23 |
| NavFix | 4,498 | Obstacle | 13,716 | Partie | 4,461 |
| Phare | 78 | RadioNav | 215 | Route | 429 |
| Rwy | 779 | RwyLgt | 391 | Segment | 1,493 |
| Service | 825 | Territoire | 27 | TwyDecDist | 283 |
| Volume | 4,556 | VorInsChk | 1,591 |  |  |

The collection wrappers include `AdS`, `BordureS`, `CdrS`, `DmeIlsS`, `EspaceS`, `FrequenceS`, `GpS`, `HelistationS`, `IlsS`, `MkrS`, `NavFixS`, `ObstacleS`, `PartieS`, `PhareS`, `RadioNavS`, `RouteS`, `RwyS`, `RwyLgtS`, `SegmentS`, `ServiceS`, `TerritoireS`, `TwyDecDistS`, `VolumeS`, `VorInsChkS`, and `XtensionS`; some wrappers contain no ordinary row records.

## Structure and identifier model

### Relationship map

```mermaid
flowchart TD
  subgraph AIXM[ AIXM 4.5 ]
    Ahp[Ahp / aerodrome record] --> Uni[Uni / associated unit]
    Uni --> Ser[Ser / service]
    Ser --> Fqy[Fqy / frequency]
    Ase[Ase / airspace identity, limits, class, hours] <-- mid reference --> Abd[Abd / boundary record]
    Abd --> Avx[Avx / ordered geometry vertices]
    Ahp --> Rwy[Rwy / runway]
    Rwy --> Rdn[Rdn / runway direction]
    Rwy --> Rcp[Rcp / runway coordinate point]
    Rdn --> Rdd[Rdd / declared distance]
    Rte[Rte / route] --> Rsg[Rsg / route segment]
  end
  subgraph SIA[ XML-SIA ]
    Ad[Ad / aerodrome] --> Service[Service / service label and code]
    Service --> Frequence[Frequence / frequency and hours]
    Espace[Espace / space identity/type] --> Partie[Partie / named or numbered part with geometry]
    Partie --> Volume[Volume / vertical extent, class, schedule, activity]
    Ad --> RwyS[Rwy / runway and threshold data]
    RouteS[Route] --> Segment[Segment]
    Segment --> NavFix[NavFix origin/end references]
  end
```

The diagram shows observed links, not a proposed production schema. AIXM is serialized as repeated top-level objects with `*Uid/@mid` identifiers and nested references to other `*Uid` values. XML-SIA is serialized as collection rows with `@pk`, display/composite `@lk`, and nested reference elements carrying another row's `pk`/`lk`. In the investigated examples these behave like relational tables serialized as XML.

### AIXM identifiers

- There are 61,972 root objects with a direct `*Uid/@mid`; one `mid`, **18293531**, is assigned to two distinct `Obs` rows. The two obstacle rows have names 16022 and 16045 and different coordinates. This is a genuine same-family duplicate identifier in the supplied file.
- All 156,598 `mid` attributes found in the file resolve to at least one defined UID value. The duplicate above means a `mid` lookup is not always unique, even though no dangling numeric reference was found.
- **Adg** is a notable exception to the simple UID model: it has 597 rows, but 501 have no `AdgUid/@mid`. These rows contain relationships such as `AseUidBase`, repeated `AseUidComponent`, and `codeOpr=UNION`; they are composite association records, not ordinary globally keyed rows.
- Mid values are only demonstrated stable within this one snapshot. Stability across AIRAC versions cannot be established from these files.

### XML-SIA identifiers and reference integrity

- All 40,254 ordinary row records carry table-local `pk` values, with no duplicate `pk` within an individual row family. Across families, however, only 25,810 distinct numeric `pk` strings occur. Numeric `pk` alone is not a global key. For example, `Service pk="5410"` and `Frequence pk="5410"` both exist in different collections.
- `lk` is a human-readable composed path/key (for example `[LF][R 191 A]`); it is useful matching evidence, but the files do not show it as a universal cross-export primary key.
- `Frequence/Service/@pk` has 1,743 frequency rows referring to 899 distinct service IDs. **82 frequency rows refer to 74 IDs absent from the `ServiceS/Service` table.** Only two of those 74 numbers are absent from every row table; the others collide numerically with unrelated table keys. A global numeric lookup would therefore mask unresolved typed references.
- Other reference element names are not always the referenced table's row tag: for example, `NavFixOrigine` and `NavFixExtremite` resolve to `NavFix` rows. A checker needs an explicit relation map, not same-tag or numeric-only matching.
- The 3,946 `Espace` rows include 12 without a referenced `Partie`; all 4,461 `Partie` rows have at least one linked `Volume`. This is not proof those 12 are errors; some records may be non-geometric.

### Cross-file identity and matching

The primary ID spaces are independent. Example: AIXM Montpellier aerodrome `AhpUid mid="1520966"` corresponds to XML-SIA `Ad pk="66" lk="[LF][MT]"`; AIXM LF-R191 A uses `mid="1563389"`, while XML-SIA uses `Espace pk="301251" lk="[LF][R 191 A]"`. Same-looking numbers or names are not a merge key.

Observed matching evidence, from strongest to weakest:

| Entity | Useful evidence | Assessment |
|---|---|---|
| Aerodrome | AIXM ICAO `codeId` vs XML-SIA `Territoire` plus `AdCode`, confirmed name and ARP coordinates | Reliable for these examples when the composite code, name, and coordinates agree; do not rely on local two-letter `AdCode` alone |
| Airspace | AIXM `codeId` / type / name vs XML-SIA `TypeEspace`, `Nom`, `lk`, then compare boundary coordinates, vertical values, class and schedule | Strong when several fields agree; a name-only match is unsafe |
| Service/frequency | Owning aerodrome/unit, service code, operational label/callsign, frequency and schedule | Strong composite match for LFMT; not a shared identifier |
| Routes/fixes | Route designator plus ordered endpoint/fix references and coordinates | Likely; counts align, but ID spaces differ |

## Airspace types, classes and semantics

### All AIXM `Ase/AseUid/codeType` values

| Encoded value | Rows | Encoded value | Rows | Encoded value | Rows |
|---|---:|---|---:|---|---:|
| CTA | 99 | CTR | 133 | D | 132 |
| D-OTHER | 2,204 | FIR | 13 | OCA | 7 |
| P | 115 | R | 629 | RAS | 403 |
| SECTOR | 368 | SECTOR-C | 391 | TMA | 510 |
| TRA | 45 | UIR | 5 | UIR-P | 1 |
| UTA | 6 |  |  |  |  |

### All XML-SIA `Espace/TypeEspace` values

| Value | Count | Value | Count | Value | Count |
|---|---:|---|---:|---|---:|
| ACC | 5 | Aer | 1,175 | AP | 38 |
| Bal | 7 | CBA | 6 | CTA | 30 |
| CTL | 368 | CTR | 96 | D | 123 |
| FBZ | 112 | FIR | 11 | FRA | 8 |
| LTA | 1 | OCA | 3 | other | 91 |
| P | 115 | Pje | 174 | PRN | 143 |
| R | 627 | RMZ | 23 | RMZ-TMZ | 1 |
| SIV | 35 | SUR | 198 | TMA | 54 |
| TMZ | 4 | TRA | 45 | TrPla | 57 |
| TrPVL | 3 | TrVL | 79 | UAC | 5 |
| UIR | 5 | UTA | 4 |  |  |

These are exact case-sensitive source values. The exports actually contain RMZ, TMZ, RMZ-TMZ, SIV, military-looking/custom categories, and many categories outside the usual CTR/TMA/CTA set. Do not narrow a future parser to familiar values.

### Airspace class is a separate field

The AIXM airspace `Ase/codeClass` values are **A (27), C (102), D (540), E (152), and G (51)**; 4,189 of 5,061 Ase rows have no class value. XML-SIA `Volume/Classe` has **A (26), C (102), D (538), E (152), G (50)**. No B or F class was found in either airspace field. XML-SIA stores class on a vertical `Volume`, separately from `Espace/TypeEspace`; AIXM stores class on `Ase`, separately from `AseUid/codeType`. Preserve type/category, class, name/designator, controlling/service references, schedule, and remarks independently.

The `Adg` union records are another warning against treating every named Ase as a standalone polygon: the records explicitly refer to base and component Ase identities and contain `codeOpr=UNION`.

## Vertical limits

### Encoded fields and all observed reference codes

In AIXM airspaces, upper and lower limit records use `codeDistVerUpper/Lower`, `valDistVerUpper/Lower`, and `uomDistVerUpper/Lower`. Observed `codeDistVer` references are:

| Field | Values and counts in Ase |
|---|---|
| `codeDistVerUpper` | absent 511; ALT 1,355; HEI 1,302; STD 1,893 |
| `codeDistVerLower` | absent 511; ALT 776; HEI 2,963; STD 811 |
| `codeDistVerMax` | 720 rows: HEI 715, ALT 5; unit FT on all 720 |
| `codeDistVerMnm` | 86 rows: HEI 86; unit FT on all 86 |
| `uomDistVerUpper` | FL 1,893; FT 2,657; absent 511 |
| `uomDistVerLower` | FL 811; FT 3,739; absent 511 |

The field names are direct evidence that upper, lower, maximum and minimum limits must not be flattened into a single pair. ALT values in these Ase rows use FT; STD values use FL; HEI values use FT. Example: LF-R191 A is lower `HEI / 800 / FT`, upper `ALT / 1500 / FT`. TMA Montpellier 17 uses `STD / 055 / FL` to `STD / 115 / FL`. Some Ase rows have no coded limit fields.

XML-SIA expresses vertical references as text in `PlancherRefUnite` and `PlafondRefUnite`:

| Bound | Actual values and counts in 4,556 `Volume` rows |
|---|---|
| `PlancherRefUnite` | SFC 2,747; FL 819; ft AMSL 773; ft ASFC 217 |
| `PlafondRefUnite` | FL 1,898; ft AMSL 1,355; ft ASFC 1,302; UNL 1 |

Thus the union of actual airspace-reference forms is **ALT, HEI, STD, FL, FT, ft AMSL, ft ASFC, SFC, and UNL**, but these are not all the same kind of value: some are AIXM reference codes, some are units, and some are XML-SIA's combined reference/unit strings. No AGL or GND reference value was found in these airspace limit fields. SFC is explicitly paired with numeric zero in records; zero must not be treated as missing.

### Secondary bounds and conditional qualifiers

XML-SIA has `Plafond2` in 715 rows and `Plancher2` in 86 rows (800 Volume rows have at least one secondary bound, one row has both). There is no separate `PlafondRefUnite2` or `PlancherRefUnite2` element in the inspected structure. Preserve the secondary raw value and the base bound/reference context; do not invent an independent second unit.

Both files also put conditional vertical semantics in remarks. AIXM has `codeDistVerMax`/`Mnm` and examples of “Lower limit: whichever is higher”; XML-SIA includes `Plancher2` and remarks such as “Plancher : le plus haut des deux niveaux.” AIXM `txtRmk` contained 12 matches for “whichever is higher”; XML-SIA had 19 matches for “le plus haut des deux.” These conditions can depend on another area's activity or a stated second altitude. Do not select a single numeric floor from the structured value alone.

An eventual internal model should retain raw numeric value, original unit, original reference/datum code/string, whether the source field is upper/lower/max/min/secondary, qualifier or comparison rule, and original text/remark with provenance. Keep original representations even if a later calculation derives a common unit.

### Terrain and 3-D comparison

An 800 FT HEI / 800 ft ASFC floor is not 800 ft AMSL. The source associates the number with a non-AMSL reference. To compare it with a trajectory at 1,000 ft AMSL, an eventual 3-D engine needs terrain/surface elevation at the route's relevant horizontal position(s), plus a verified conversion/datum treatment. A database record alone does not supply that location-dependent elevation. Similarly, STD/FL remains a different reference from an AMSL value; a future comparison must preserve the pressure-reference semantics instead of relabeling FL as feet AMSL.

## Horizontal geometry

### AIXM geometry structure

`Ase` records do not inline their vertex sequences. In this snapshot, 4,452 `Abd` rows reference 4,452 distinct Ase mids; 609 of the 5,061 Ase rows have no referenced Abd. `Abd` contains ordered `Avx` rows. The 21,715 observed `Avx/codeType` values are:

| Avx instruction | Count |
|---|---:|
| GRC | 19,773 |
| RHL | 888 |
| FNT | 458 |
| CWA | 399 |
| CCA | 197 |

All 596 CWA/CCA vertices have `geoLatArc`, `geoLongArc`, `valRadiusArc`, and `uomRadiusArc`. Radius units observed are NM (570), KM (23), and M (3). AIXM coordinates normally use latitude/longitude text with hemisphere; 74,694 coordinate values are degree/minute/second-like and 153 are decimal degrees with a hemisphere suffix, including up to eight decimal places. `codeDatum` values in the full file are WGE (62,180) and U (2,638); retain them as supplied.

There is no `CIR` value in the AIXM `Abd/Avx/codeType` inventory. This says no separate circle instruction was observed in that boundary structure; it does not prove that every possible circular boundary is absent from all AIXM constructs.

### XML-SIA geometry structure and instructions

Geometry is carried in `Partie/Contour` and `Partie/Geometrie`. `Contour` is a multi-line instruction trace that includes a coordinate, a `Cloture=<number>` token, an instruction call and occasional trailing `oui`/`non` tokens. `Geometrie` is a parallel latitude/longitude coordinate sequence. For example, R191 A's `Geometrie` has additional intermediate coordinates relative to the short `Contour` instruction trace; they must not be assumed to be the full primitive definition.

The complete `Contour` instruction-name inventory is:

| Instruction token | Occurrences | Direct evidence / limits |
|---|---:|---|
| `grc` | 21,991 | Repeatedly appears with a coordinate payload. “Great-circle” is a plausible interpretation of the token, not defined in prose in the supplied XML. |
| `rhl` | 894 | Appears with coordinate payloads; exact path semantics are unresolved from the export alone. |
| `fnt` | 459 | Appears with extra numeric parameters (for example `fnt(50.633333 3.252222:15:190:218:0m:=)`); exact semantics unresolved. |
| `cwa` | 399 | Arc-like payloads include coordinates, radius/unit and another coordinate; AIXM has matching CWA code and explicit center/radius fields. Direction implied by the code is an interpretation pending a SIA legend. |
| `cca` | 197 | Same arc-like evidence as CWA; preserve token and payload. |
| `cir` | 185 | Explicit circle token. Example payload `cir(45.887778 5.2025:300:M:0m:=)` has a coordinate pair and a 300 M value. The token and repeated payload shape support circle/radius interpretation; retain raw form. |

Radius-like payload unit tokens observed in contour calls are `nm`, `km`, and `m`. The command strings also contain `0m:=` and `Cloture`/closure markers whose exact grammar is not explained by this export. The scanner counted 10,906 `oui` and 148 `non` tokens in contours; do not treat either as a polygon-ring classification without a specification.

The coordinate sequences use latitude then longitude in decimal degrees, with signed values where applicable. The parallel `Geometrie` lists have at most six decimal places in the inspected coordinates. The first and last listed coordinates match in 2,334 of 4,461 `Geometrie` values; the rest do not show that exact closure pattern. The `Wgs84` element has actual values `2` (16,703), `oui` (1,568), `x` (2,506), and `non` (23); these are not safely interpretable as one uniform Boolean/datum enum from names alone.

### Parts, composite areas, holes and reconstruction

- 3,934 distinct Espace IDs are referenced by 4,461 Partie rows. 110 Espace objects have multiple parts; the maximum is 33. This is a real multipart/component model. Whether every multiple-part group represents disconnected polygons, named subdivisions, or both cannot be determined from counts alone.
- Every Partie has at least one Volume; 82 Partie rows have multiple volumes, maximum four. One lateral part can therefore have stacked/alternative vertical records.
- AIXM stores geometry separately in Abd and links it by `mid`; XML-SIA embeds contour and coordinate strings on Partie. XML `Cloture=<number>` was not found to identify a row in the 40-record `BordureS` family, so it is not established as a foreign key to that collection.
- No explicit interior-ring/hole field or ring-role marker was found. The exports do not prove that holes are impossible; hole support remains unresolved.
- Arcs and circles occur as explicit source instructions. A future parser can retain them without replacing them with straight chords, but an accurate full reconstruction still requires a verified grammar for GRC/RHL/FNT, arc direction, closure markers and special parameters. Keep raw source instruction strings plus normalized primitives; generate a polygon only as a derived geometry with stated tolerance.

## Services and frequencies

### Relationship and field model

| Dataset | Relationship | Service identity/type | Frequency and operational fields |
|---|---|---|---|
| AIXM | `Ahp → Uni → Ser → Fqy` via nested mids | unit `UniUid`, service `SerUid/codeType` and `noSeq`; `Cdl/txtCallSign` with `codeLang` | `FqyUid/valFreqTrans`, `uomFreq` (MHZ in LFMT), `Ftt/codeWorkHr`, multilingual Cdl callsigns |
| XML-SIA | `Ad → Service → Frequence` via typed pks; Service may also link an `Espace` | `Service` text code, `IndicLieu`, `IndicService`, `Langue` | `Frequence`, `Espacement`, `HorCode`, `HorTxt`, `SecteurSituation`, `Remarque` |

One service can have several frequencies in both. AIXM has 1,743 Fqy rows attached to 899 service IDs; 205 services have multiple frequencies, up to 45. XML-SIA has the same 1,743 frequency rows; 205 service IDs have multiple frequency rows, up to 45, plus the 82-row unresolved Service-reference issue above. AIXM frequency units are explicit; XML-SIA's `Frequence` rows have no separate frequency-unit element, while values look like `118.200` and spacing may be shown as `8.33 kHz`. Do not silently invent an XML-SIA unit field.

Actual service-type values are different by export. AIXM `SerUid/codeType`: ACS 10, AFIS 101, ALRS 1, APP 62, ATIS 80, FIS 35, OTHER 345, PAR 18, TWR 168, UDF 11, VDF 72. XML-SIA `<Service>` text: blank 1, A/A 257, ACS 10, AFIS 99, APP 62, ATIS 80, D-ATIS 5, FIS 35, PAR 18, SRE 13, TWR 166, UDF 10, VDF 68.

Do not display the technical type as the whole pilot-facing label. At LFMT AIXM has two services with `codeType=TWR`: `MONTPELLIER - TOUR / TOWER` and `MONTPELLIER - SOL / GROUND`. XML-SIA separates `Service=TWR` from `IndicService=Tour` or `Sol`; its service language field is `fr`. AIXM supplies French and English `Cdl` callsigns on the frequency rows.

### Published hours versus current activation

Airspace `Ase/Att/codeWorkHr` values are absent 563 times, H24 1,212, HJ 1,204, HN 4, HO 176, HX 1,588, NOTAM 182, OTHER 67, and TIMSH 65. XML-SIA `Volume/HorCode` values are H24 1,209, HJ 1,204, HN 4, HO 176, HX 1,717, NOTAM 182, and TS 64. These are source codes; accompanying `txtRmkWorkHr`/`HorTxt` and `Remarque` often carry weekdays, dates, SUM/WIN seasons, SR/SS/SS+ offsets, holidays, prior notice, dependencies and actual-activity contacts.

The codes and text describe published rules/possible activity. They do not state an airspace's live activation now. Actual NOTAM/AUP or other current activation data are not present as a real-time state in these exports. Geometry/existence, published schedule and actual activation must remain distinct.

## Aerodromes, runways and other useful families

### Aerodromes and runways

The AIXM file has 877 Ahp rows; XML-SIA has 602 Ad plus 275 Helistation rows, also 877. Both have 779 runway rows. This close count correspondence is direct evidence of complementary coverage, not proof that rows share IDs.

AIXM `Ahp` supplies location/name/type and coordinates; `Rwy` links to Ahp and carries designation, dimensions, surface/composition and resistance note; `Rdn` gives individual runway directions with coordinates, true/magnetic bearings and approach/VASIS-related fields; `Rcp` carries coordinate/elevation points; `Rdd` carries TORA/TODA/ASDA/LDA-style coded distances with units. XML-SIA `Ad` includes a local code plus territory, name, ARP coordinates, elevation, traffic flags, operator/contact, published hours and service/operational text. XML-SIA `Rwy` embeds runway designation, length/width, surface, threshold/departure coordinates, elevations, orientation, declared distances and a coordinate list. LFMT confirms thresholds can be represented in both structured end fields and a `Geometrie` sequence.

### Other aeronautical objects discovered

| Family | AIXM count | XML-SIA count | Evidence/use |
|---|---:|---:|---|
| Aerodrome/heliport rows | Ahp 877 | Ad 602 + Helistation 275 | airport identity, ARP and operational information |
| Runways | Rwy 779 | Rwy 779 | dimensions, surface, ends/thresholds, distances |
| Airspaces and components | Ase 5,061; Abd 4,452; Adg 597 | Espace 3,946; Partie 4,461; Volume 4,556 | classification, geometry, vertical and schedule model |
| ATS/radio services | Uni 406; Ser 903; Fqy 1,743 | Service 825; Frequence 1,743 | facility relationships, labels, frequencies and hours |
| Route families | Rte 429; Rsg 1,493 | Route 429; Segment 1,493 | airway/route paths, endpoints and level fields |
| Fixes/points | Dpn 4,276, plus other point families | NavFix 4,498 | route endpoints, named positions and coordinate references |
| Navaid-related families | Vor 94; Dme 186; Ndb 91; Ils 100; Mkr 23 | RadioNav 215; DmeIls 86; Ils 100; Mkr 23; VorInsChk 1,591 | radio/navigation aids and related checks; exact family meanings follow row fields/links |
| Obstacles | Obs 13,836 | Obstacle 13,716 | obstacle identity, position, light, elevation/height and text |

Route counts align exactly by family for Rte/Route (429) and Rsg/Segment (1,493). Navaid families are not one-to-one by count or tag. Obstacle counts differ by 120; the companion readme notes that obstacle 74011 was added to the 2026-09 export version. Never treat the exports as byte-for-byte or row-for-row duplicates.

## Validated examples

### LFMT — Montpellier Méditerranée

| Data | AIXM evidence | XML-SIA evidence |
|---|---|---|
| Aerodrome | Ahp codeId LFMT, mid 1520966, name MONTPELLIER MEDITERRANEE, ARP matching the decimal coordinate below using AIXM angular text, elevation 17 FT | Ad pk 66, lk `[LF][MT]`, same name, ARP 43.583261 / 3.961378, elevation 17 FT |
| CTR | Ase codeId LFMT, type CTR, class D, lower HEI 0 FT, upper ALT 1500 FT, H24; mid 1561599; Abd mid 1568760 | Espace pk 1197 `[LF][CTR MONTPELLIER]`; Partie pk 201; Volume contains SFC 0 to ft AMSL 1500 |
| Montpellier TMA | Separate Ase records, e.g. LFMT1 class D ALT 1500 FT–STD FL115; LFMT3 ALT 2500 FT–STD FL115, plus minimum HEI 1000 FT; LFMT17 STD FL055–FL115; LFMT3.1 ALT 2500–4500 FT | One TMA Espace pk 302756 `[LF][TMA MONTPELLIER]` with 26 Partie rows and Volume rows. Part numbers include 10/20/30... and named Ganges I, Ganges II, Pic St Loup; two parts have two volumes. Matching LFMT1 to part 10 is supported by same class/vertical values; code and numbering should be matched as composite evidence. |
| Service chain | Ahp 1520966 → Uni 1524614 (`LFMT MONTPELLIER`) → services → frequencies | Ad 66 → Service rows → Frequence rows |

The AIXM unit has these service examples: TWR seq 20 (118.200 and 118.775 MHz, Tower callsign); TWR seq 10 (121.955 MHz, Ground callsign); APP seq 10 (120.375, 127.280, 130.855, 131.055 MHz); ATIS (124.130 MHz); FIS (125.900, 134.375, 136.625 MHz). XML-SIA confirms the same main records: Service pk 5410 (TWR/Tour) → frequency rows 118.200 and 118.775; Service pk 5400 (TWR/Sol) → 121.955; Service pk 5390 APP → four values; Service pk 5380 ATIS → 124.130; Service pk 5370 FIS → 125.900, 134.375, 136.625. XML also has VDF/Gonio frequencies attached to the aerodrome. Frequencies can recur under different services; frequency equality alone is not a service identity.

### LFMU — Béziers Vias

The aerodrome matches as AIXM Ahp `codeId=LFMU`, mid 1520856, name BEZIERS VIAS, ARP 43.323428 / 3.353397, elevation 56 FT; XML-SIA Ad pk 14, lk `[LF][MU]`, same name/ARP/elevation. AIXM contains CTR records LFMU1/LFMU2 (both up to 1500 FT ALT; lower values include HEI 0 FT and ALT 800 FT). XML-SIA has a Béziers CTR Espace `[LF][CTR BEZIERS]` pk 1166 and linkable parts/volumes.

Observed AIXM service chain under Uni mid 1524682 includes ATIS 127.530, VDF 120.175, TWR 120.175, and OTHER 120.175 MHz. XML-SIA Ad pk 14 links ATIS Service pk 700, VDF pk 730, TWR pk 720 and A/A pk 300173; their frequencies include the same 127.530/120.175 values. At this field a source-level service-type difference is visible: XML-SIA uses A/A, while the AIXM service is `OTHER`. Do not discard the original type/label when matching.

### LF-R191 A/B/C

XML-SIA identity/relationship rows:

| Area | Espace `pk` / `lk` | Partie `pk` | Volume `pk` | Lower / upper as encoded |
|---|---|---:|---:|---|
| 191 A | 301251 / `[LF][R 191 A]` | 560, HERAULT EST | 306199 | 800 ft ASFC / 1500 ft AMSL |
| 191 B | 301252 / `[LF][R 191 B]` | 561, HERAULT SUD | 306204 | 800 ft ASFC / 2500 ft AMSL |
| 191 C | 301253 / `[LF][R 191 C]` | 562, HERAULT NORD | 306209 | 800 ft ASFC / 2500 ft AMSL |

AIXM matches by type R, codeId LFR191A/B/C, name 191 A/B/C, limits and shape; Ase mids are 1563389, 1563385, 1563381, with linked Abd mids 1569658, 1569654, 1569650. AIXM encodes each floor as HEI 800 FT; ceilings are ALT 1500/2500 FT.

The XML-SIA coordinate sequences in latitude/longitude decimal degrees are:

- **191 A:** (43.305556, 3.698889), (43.305556, 4.744444), (43.252778, 4.663889), (43.252778, 4.158333), (43.252778, 3.652778), closure to (43.305556, 3.698889). Its Contour carries RHL/GRC instructions; preserve them rather than substituting a straight polygon edge.
- **191 B:** (43.162222, 3.141667), (43.202222, 3.456111), (43.305556, 3.563889), (43.305556, 3.698889), (43.252778, 3.652778), (43.144444, 3.490278), (43.083333, 3.4), (43.0375, 3.160833), closure to (43.162222, 3.141667). Contour contains GRC and RHL.
- **191 C:** (43.652778, 3.525), (43.687222, 3.601111), (43.658333, 3.616667), (43.395833, 3.658333), (43.305556, 3.698889), (43.305556, 3.563889), closure to (43.652778, 3.525). Contour contains GRC and RHL.

All three XML-SIA volumes say `HorCode=NOTAM` and give the same detailed weekday/SUM schedule: activation by NOTAM, except holidays; Monday 0830–1100, Tuesday/Thursday 0830–1100 plus SS+30–2400, Wednesday SS+30–2400, Friday 0830–1100, SUM −1 HR. Their activity text describes defence-specific very-low/high-speed training; remarks identify the CDPGE administrator, mandatory avoidance during activation, and actual activity information from Montpellier Information and neighbouring aerodromes. This is published schedule/contact information, not live activation.

Montpellier TMA remarks explicitly describe parts coexisting with or excluded around LF-R191 A/B/C when active. For example AIXM LFMT3 notes interference with R191A/B/C and R193A; the condition lives in remarks and must remain attached to the airspace rule. This investigation did not calculate actual lateral intersections.

## Conceptual LFMU → LFMT route at 1,000 ft AMSL

No intersection was computed. To answer the question later, a future engine would need: the two aerodrome reference coordinates; chosen route path and geodesic/segment model; all candidate Ase/Abd or Espace/Partie geometries; explicit arcs/circles and component/union relations; vertical bounds including ALT/STD/HEI, secondary/max/min limits and qualifiers; and published schedule/dependency remarks for each candidate volume. Horizontal crossing can be determined from route and geometry alone. A true 3-D answer additionally compares 1,000 ft AMSL with each applicable lower/upper reference. Terrain/surface elevation is needed for the R191 HEI/ASFC floor. FL/STD requires preserving its pressure reference. Current activation needs external current NOTAM/AUP/live activity information, which these AIRAC exports do not provide.

## Parser traps and data quality

1. The `Ase` type, class, local type, designator, limits and hours are separate values; XML-SIA separates `Espace`, `Partie` and `Volume` further.
2. Both exports contain multiple explicit arc instructions; XML-SIA also contains circles. A plain `Geometrie` coordinate list alone does not retain command payloads.
3. Multipart areas (110 Espace with 2–33 parts) and stacked Volume rows (82 parts with 2–4 volumes) exist.
4. AIXM has HEI/ALT/STD, explicit max/min fields, and conditional qualifier text. XML-SIA has SFC/ASFC/AMSL/FL/UNL, secondary bounds, and remarks that can change the effective floor.
5. One service may have multiple frequencies, and one frequency number may be assigned to different services. Callsign/label/sequence and facility links matter.
6. `TWR` can mean Tower or Ground operationally; `OTHER` in AIXM and A/A in XML-SIA can represent corresponding records at LFMU.
7. XML-SIA `pk` is table-scoped and reused across table families. The frequency-to-service relation has 82 rows pointing to 74 missing Service IDs; global numeric lookups can conceal 72 of those ID collisions.
8. AIXM has one duplicate obstacle primary `mid` and 501 Adg association rows without their own mid. Preserve the duplicate and report it; do not auto-correct it.
9. Twelve XML-SIA Espace rows have no Partie; 609 AIXM Ase rows have no Abd. Not every identity row has a separate lateral boundary.
10. Text fields mix codes and prose, French/English text separated by `\\`, `#` paragraph markers, and placeholders such as `NIL`, `x`, `oui`, `non`. Do not coerce these into numbers/booleans without field-specific evidence.
11. XML-SIA secondary bounds have no separate “2” reference element; preserve source context and remarks.
12. Dynamic activation, terrain conversions, timezone/date resolution and remark-derived conditions cannot be reduced to a reliable live status from this snapshot alone.

Coordinate pattern checks found AIXM's usual hemisphere-suffixed angular strings plus a smaller decimal-degree-with-hemisphere form; XML-SIA numeric coordinate fields use signed decimal degrees. No out-of-pattern value was found in the scanned AIXM `geoLat`/`geoLong` fields. XML-SIA's `Wgs84` marker values include `x` and `non`; their exact semantics remain unresolved.

## Recommendation for a future importer (not implemented)

Import both exports because their content is complementary. Use AIXM as the structured source for its typed relationships, service/frequency unit and language fields, and `Abd/Avx` geometry fields. Use XML-SIA for its `Contour` plus parallel coordinate lists, per-part/per-volume airspace detail, aerodrome/runway operational fields and extensive bilingual published text. Reconcile only where composite keys and independent values agree; keep source-specific rows where they differ.

Retain raw XML/source row provenance for every imported record and important value: source filename/hash or AIRAC date, root dataset version, source object/row type, source `mid` or typed `pk`/`lk`, original field/value, and parser diagnostics. Do not discard raw geometry, source altitude reference/unit, secondary/qualifier remarks, multilingual text, service callsigns, or unmatched/orphan records. A normalized model should keep airspace category/class/purpose/authority/geometry/vertical limits/schedule as separate concepts. Geometry storage should retain original instructions and normalized primitives; any rendered/intersection polygon should be a derived artifact with an explicit approximation tolerance. Vertical storage should preserve value, unit, reference/datum, qualifier, bound role, original representation and remarks.

Recommended next work after review: agree on a source-to-internal mapping and uncertainty policy, then build a non-production importer specification and fixtures from LFMT/LFMU/R191 plus the discovered edge cases. Only after review should implementation begin. Do not start a live activation service, terrain lookup or route intersection as part of this investigation.

## Explicit answers to the requested questions

1. **Duplicates, complementary, or both?** Complementary exports with overlaps; not duplicates. Example family counts differ, while some counts (runways, frequencies, routes) align.
2. **Which is richer for geometry?** XML-SIA supplies a contour instruction trace, a parallel coordinate sequence, and an explicit circle token; AIXM supplies a structured boundary link and explicit arc fields/units. XML-SIA has the wider primitive set observed; neither should replace the other's raw geometry.
3. **Which is richer for operational/service information?** XML-SIA carries richer aerodrome/airspace narrative and per-volume text; AIXM has a more explicit normalized service/frequency unit/callsign structure. Use both.
4. **Can entities be matched reliably?** Some, with composite identifiers plus name/coordinates/geometry/limits. There is no shared primary ID. Name alone is unsafe.
5. **All AIXM airspace types?** CTA, CTR, D, D-OTHER, FIR, OCA, P, R, RAS, SECTOR, SECTOR-C, TMA, TRA, UIR, UIR-P, UTA (counts above).
6. **All XML-SIA airspace category values?** ACC, Aer, AP, Bal, CBA, CTA, CTL, CTR, D, FBZ, FIR, FRA, LTA, OCA, other, P, Pje, PRN, R, RMZ, RMZ-TMZ, SIV, SUR, TMA, TMZ, TRA, TrPla, TrPVL, TrVL, UAC, UIR, UTA (counts above).
7. **All airspace classes?** A, C, D, E, G. No B/F observed; some records omit class.
8. **All vertical-reference forms?** AIXM ALT/HEI/STD with FT/FL units; XML-SIA FL, ft AMSL, ft ASFC, SFC and UNL. AIXM also has HEI min/max fields; XML-SIA also has secondary bounds and free-text qualifiers.
9. **Geometry instructions?** AIXM CCA/CWA/FNT/GRC/RHL; XML-SIA cca/cwa/cir/fnt/grc/rhl, with counts above.
10. **Are arcs explicit?** Yes: CWA/CCA plus center/radius fields in AIXM and arc calls with radius/coordinate payloads in XML-SIA.
11. **Are circles explicit?** XML-SIA has 185 `cir` calls. No `CIR` Avx code was found in AIXM boundary vertices.
12. **Multipart/disconnected areas?** XML-SIA has 110 Espace rows with multiple Partie records. This proves multiple parts, but not that all are disconnected polygons.
13. **Polygon holes?** No explicit hole/ring role found. Absence cannot be proven from this export alone.
14. **Are boundaries referenced?** AIXM Abd records reference Ase mids. XML-SIA links geometry-bearing Partie to Espace and Volume; no separate Cloture-to-Bordure link was established.
15. **Can geometry be reconstructed without approximating arcs?** Arc source instructions/center/radius are present and must be retained. Full reconstruction still needs verified handling for unresolved FNT/RHL/closure grammar.
16. **How are ALT/STD/HEI encoded?** AIXM `codeDistVer*` plus `valDistVer*` plus `uomDistVer*`; examples ALT/1500/FT, STD/115/FL, HEI/800/FT.
17. **Additional references?** XML-SIA uses ft AMSL, ft ASFC, SFC, FL and UNL; AIXM includes distinct maximum/minimum HEI/ALT fields. AGL/GND airspace limit codes were not observed.
18. **How preserve ASFC/AGL/HEI?** Preserve raw number, unit, exact reference, bound role, secondary/qualifier fields, remark and provenance; do not convert to AMSL without terrain.
19. **What terrain is needed?** Elevation of the applicable surface along the horizontal intersection, with verified vertical datum/conversion.
20. **Exact service chain?** AIXM Ahp→Uni→Ser→Fqy by mids; XML-SIA Ad→Service→Frequence by typed pks, with optional Service→Espace relation.
21. **Can one service have multiple frequencies?** Yes: 205 service IDs in each export have multiple, maximum 45; LFMT TWR and APP are concrete examples.
22. **How choose operational label?** Retain code plus callsign/IndicService/language/facility; do not display codeType alone.
23. **How are schedules represented?** Coded hour fields plus bilingual/free-text schedules, remarks, date/season/day/time rules, NOTAM and dependencies.
24. **Can AIRAC data say active right now?** No. It gives published rules and notes; not current NOTAM/AUP/live state.
25. **Aerodrome/runway information?** Codes, names, ARP coordinates/elevation, traffic/operator/contact/hours/services, runway dimensions/surface, threshold positions/elevations, orientation and declared distances.
26. **Other useful objects?** Route/segments, fixes, VOR/DME/NDB/ILS/markers, reporting/navigation points, obstacles, taxiways/lighting and related aid families; see inventory.
27. **Most dangerous parser assumptions?** One airspace=one polygon/one volume; all limits AMSL; every name/type is a fixed enum; one frequency per service; numeric PKs are global; flattened geometry is authoritative; published schedule equals live state; missing equals zero.
28. **LFMT records required?** Ahp/Ad, linked runway/direction/threshold/distance rows, Uni/Ser/Fqy or Ad/Service/Frequence, CTR and TMA Ase/Abd or Espace/Partie/Volume, plus related SIV/CTA/service/remark records.
29. **LFMU records required?** Ahp/Ad, runways and ends, service/frequency chain, CTR and linked boundary/parts/volumes, plus related operating and remarks.
30. **LF-R191 exact definitions?** A/B/C geometry and verticals are tabulated above; floors 800 FT HEI / 800 ft ASFC; ceilings A 1500 and B/C 2500 FT ALT / ft AMSL; NOTAM schedule and remarks as shown.
31. **Why is 800 FT HEI not 800 FT AMSL?** Different reference surfaces; same number does not define the same absolute elevation.
32. **What is required for LFMU→LFMT at 1,000 ft AMSL?** Route segment, geometry primitives, candidate airspace component/volume links, vertical references/qualifiers, schedule/dependencies, terrain for HEI/ASFC, and current activation data for a real-time answer.
33. **Should both datasets be imported?** Yes, with separate provenance and controlled reconciliation.
34. **Authority by category?** AIXM for structured UID relationships/service units/frequency units and structured arc fields; XML-SIA for contour commands, per-part/volume schedule/activity and detailed aerodrome text. Keep raw source from both when they overlap.
35. **What exact work should follow?** Review this analysis together, approve an explicit mapping/uncertainty policy, then implement a source-faithful importer with diagnostics and fixtures. This investigation does not start that implementation.

## Investigation files

- `docs/SIA_XML_DATABASE_ANALYSIS.md` — this technical reference.
- `test/investigate-sia-xml.ps1` — repeatable whole-file development diagnostic; writes generated inventory JSON to the OS temp directory by default.
- `CODEX.md` — investigation-only CODEX-027 note; no SIA feature is described as implemented.

## Verification and completion

Final corrected full-file inventory run completed with exit code 0. It parsed **62,473 AIXM records** in **155.449 s** and **40,254 XML-SIA records** in **46.776 s**, wrote the inventory to the OS temp directory, and reported no XML parse errors. The original dataset files were not modified.

The existing `npm.cmd test` suite passed: **188 tests, 0 failures**, across the existing test files. `git diff --check` completed without whitespace errors. No new tests were added.

Changed files for CODEX-027: **new** `docs/SIA_XML_DATABASE_ANALYSIS.md`, **new** `test/investigate-sia-xml.ps1`, and `CODEX.md` (this investigation note only). No application code, dependencies, production schemas, routes, or source data changed.
