## Imprimer maps: Carte SIA, satellite IGN, sans aéro (2026-11-22, Claude)

The Imprimer checklist offers three printable maps, independent of the toolbar **Fond** selector and of the live PDF filter controls: **Carte SIA** (key `map`, renamed from "Carte SIA + navigation"; prints the SIA PDF with the saved `carte-SIA.json` profile, or the unfiltered state if that file is absent), **Carte satellite IGN**, and one map per other saved profile (e.g. `carte-sans-aero.json`). `carte-SIA.json` is hidden from the generated profile list so SIA is not offered twice; the file itself is kept. Each map keeps its own Marques de temps / POI / Cm options. `buildComposedPdfMap` now always builds a private filter state and no longer reads `getCurrentPdfOperationsFilter()`.

Also: the toolbar **Fond** selector gained "Carte sans aéro" (screen only; applies the `carte-sans-aero.json` profile to the live filters, "Carte aviation PDF" re-applies `carte-SIA.json`). `arome-view.mjs` preserves options marked `data-global-background` when it rebuilds the shared selector. Removed a duplicate `const route` in `buildComposedSatelliteMap` that threw a temporal-dead-zone error for every satellite print. Not verified in a browser.

## CODEX-107 — Two-row top toolbar (2026-11-28)

The top toolbar was one crowded 48 px row. It now has two rows, each a `.toolbarRow` inside `#toolbar`:
- **Row 1, map controls (`#toolbarRowMap`).** In order:
  - LoloNavLog, then the Fond selector, the − + 100 % buttons and `#zoomIndicator`, and « Centrer sur la route »;
  - the contextual controls `#ignRefreshVisible`, `#ignCacheStatus`, `#ignOfflinePanel`, `#weatherRefresh` and `#notamRefresh`;
  - `#quitApp`, pushed to the far right with `margin-left: auto`.
  - `.toolbar-separator` divides the logo, Fond, zoom and centre/contextual groups.
- **Row 2, flight information (`#toolbarRowInfo`).** `#windIndicator`, `#fuelPlanDisplay`, `#passengerWeightDisplay`, then `#status`.
  - `#status` takes the remaining width on one line and is truncated with `text-overflow: ellipsis`, so it never pushes other controls.
  - A `--border-subtle` line separates row 2 from row 1.

`#pdfDisplayFilters` and `#calibrateBtn` stay in row 1's markup, because the CODEX-036 startup code moves them into CARTE by id. It was checked in the browser that they end up in CARTE.

No ids, behaviour or JavaScript changed. Only `index.html` (`#toolbar`) and `css/style.css` changed.

**Height.**
- `--toolbar-row-height: 42px` and `--toolbar-height: 85px` (two rows plus the 1 px line). The toolbar has `min-height: var(--toolbar-height)`.
- On screen, `body` is a flex column (except while the NavLog preview is active), `#toolbar` is `flex: none`, and `#workspace` is `flex: 1 1 0; min-height: 0`. The map, the sidebar and every central view therefore fill exactly the remaining height, even when row 1 wraps.
- `#workspace` keeps `height: calc(100% - var(--toolbar-height))` as a fallback; the hard-coded `48px` is gone.
- The `.domainButton` `min-height: 48px` is unrelated and unchanged.
- **No JavaScript assumes a toolbar height.** A grep for 48 found only `fitSatelliteView`/`fitPdfRoutePrintPlan` padding and AROME constants.
- The `.ignOfflineControls` max-height now uses `var(--toolbar-height)`.

**Spacing.**
- Gaps between controls are 10 px.
- Every toolbar child except `#status` has `flex-shrink: 0` and `white-space: nowrap`.
- `#toolbar [hidden]` is `display: none`, so hidden contextual controls leave no gap.
- `#ignCacheStatus` lost its 230 px `max-width`: with `nowrap`, its text overflowed into the offline panel's summary.
- Row 1 may wrap. At 1100 px with the IGN controls shown, it takes two lines and the toolbar grows to 121 px, with no overflow and no page scroll.

**Unchanged.** Print rules hide every body child except `#navLogPreview`, so print output is unchanged. The `#ignOfflinePanel` dropdown still opens over the map, on top of it.

**Tests.** `test/toolbar-layout.test.js` checks the HTTP-served page:
- the two rows, which controls are in which row and in what order;
- `#quitApp` last in row 1 and `#status` last in row 2;
- each id appears once, and there are three separators;
- the height variable, the flex fill, the single-line `#status` and the unchanged print hiding.

Existing toolbar tests (satellite-served, routes, app-shutdown) pass unchanged.
- Sequential suite (`node --test --test-concurrency=1`): 794 tests, 789 pass, 0 fail, 5 skipped.
- With `npm.cmd test`, `meteo-france-api-key.test.js` is reported failing on a runner IPC « Unable to deserialize cloned data » error. Its 25 tests pass when run alone and sequentially.

**Visual check** in the preview pane, on the branch server, with the lfng-lfme route loaded read-only:
- ROUTE at 1600×900: wind, fuel and weight are in row 2. The toolbar is 85 px; the workspace runs from 85 to 900 px with no page scroll.
- IGN: the contextual buttons and the cache status are in row 1, and the offline panel opens on top of the map.
- MÉTÉO: « Actualiser » is in row 1 (`/api/weather` was stubbed in the page).
- IMPRIMER: the view runs from 85 to 900 px.
- Narrow window (1100 px): row 1 wraps cleanly.
- The Quitter dialog opens and cancels.
- No console errors.

## CODEX-106 — « Imprimer l'aller et le retour » in IMPRIMER (2026-11-28)

**What it does.** A new IMPRIMER checkbox, « Imprimer l'aller et le retour » (`data-print-item="returnTrip"`), sits at the top of the selection list.
- It is unchecked by default, kept for the session only, and never saved.
- It is independent of « Prévoir le retour » (fuel plan) and of « Route inverse ».
- When checked, the NavLog and every selected map print twice: outbound, then return.
  - Outbound is always the stored order and return the reversed order, whatever « Route inverse » shows.
  - Météo, Données appareil, NOTAM and Calculs print once.
- Unchecked, printing is exactly as before, and still follows « Route inverse ».
- With fewer than 2 waypoints the box is disabled and the hint « Au moins deux waypoints sont nécessaires pour imprimer le retour. » is shown. A box ticked earlier then adds nothing.

**Order.** Each return copy follows its outbound copy, keeping the existing document order: NavLog, NavLog retour, (Météo, NOTAM, Appareil), Carte SIA, Carte SIA retour, Carte satellite IGN, IGN retour, each profile map and its retour, then Calculs. The preview label of a return copy ends with « — retour ».

**Return NavLog.** It is the app's own « Route inverse » computation, unchanged:
- reversed order;
- RV/CV/CM/VS, ETE, passage and fuel recomputed by `calculateNavigation()`;
- ATIS/METAR endpoints swapped, and endpoint radio taken from the new departure and arrival;
- the « ROUTE RETOUR » banner.

The fuel plan and the « Navigation : ALLER SIMPLE / ALLER-RETOUR » header do not depend on the direction.

**Return maps.**
- They keep the same framing:
  - the captured PDF view for Carte SIA and profile maps;
  - the route-fitted plan, whose bounding box is the same in both directions;
  - the same IGN route-fitted view.
- The route, the timing marks, the Cm labels and the title (« — ROUTE RETOUR ») are drawn in the return direction.
- Timing marks use the return VS. The start follows the CODEX-015-FIX1 rule: a start at the outbound departure becomes the return departure; any other start keeps its UUID.
- Each map's Marques de temps / POI / Cm options apply to both of its copies.

**How (`js/app.js`).**
- `withPrintDirection(reverse, build)` sets `reverseRoute.checked` and the timer start, runs `calculateNavigation()` and `build()`, then restores the checkbox and timer and recalculates. The restore runs even if `build()` throws.
- `build()` is synchronous, so the page is never painted in the other direction. A test checks that no `await` sits inside a switch.
- While `printDirectionDepth > 0`, `calculateNavigation()` skips everything outside the print document:
  - NOTAM stale marking;
  - AROME `routeChanged`;
  - weather loading;
  - the CALCULS render;
  - `printComposer.invalidate()`.
- No change event is fired and nothing is saved. `currentRouteDocument()`, and therefore the quit-dialog dirty check (CODEX-091), is unchanged.
- The NavLog builder re-prepares the shared sheet in the live direction afterwards, for the in-app NavLog preview and native print.
- The PDF and IGN builders wrap only the overlay, annotations and title in the switch. The asynchronous background render runs afterwards in the live direction.
- `timerStartForDirection()` is shared with the « Route inverse » change handler.

**How (`js/print-composer.mjs`).**
- `orderedPrintDocuments(selection, profiles, { returnTrip, liveReverse })` pairs `navlog`, `map`, `satelliteMap` and `profile:*`. Each copy carries `baseKey`, `direction` and `reverse`.
- Document keys are `navlog:return`, `map:return`, `satelliteMap:return` and `profile:<file>:return`.
- Cache keys follow the actual direction. A copy built in the live direction keeps the plain key, so:
  - with « Route inverse » off, ticking builds only the four return copies, and unticking rebuilds nothing;
  - with it on, ticking builds only the stored-order copies (`:outbound`), and the return copies reuse the documents already built.
- `isViewportMapDocument()` covers both copies, so a new map view (CODEX-102/105) rebuilds both copies of Carte SIA and profile maps only.
- An annotation change rebuilds both copies of its map.
- A deleted profile is removed once, with both copies.
- `installPrintComposer({ getReturnTrip })` is given `{ available: waypoints.length >= 2, liveReverse }` by app.js.

**Tests.**
- `test/print-return-trip.test.js` (9 tests):
  - unchecked order identical to today;
  - exact paired order;
  - only the return copies built on toggle, nothing rebuilt on untoggle;
  - « Route inverse » live forces stored-order outbound and reuses the live documents;
  - fewer than 2 waypoints;
  - map-key and annotation rebuilds of both copies;
  - deleted profile;
  - HTML label, default and hint;
  - app wiring, with no `await` inside a direction switch.
- `test/routes.test.js` (4 tests, real navigation harness):
  - the return NavLog sheet (rows, banner, totals, timing marks) equals the one produced by ticking « Route inverse », for a departure and an intermediate timer start, with swapped endpoints;
  - no NOTAM, composer or AROME side effect;
  - direction, timer, route document, waypoints, marks and totals restored;
  - outbound with « Route inverse » live;
  - restore after a throwing build.
- `test/print-renderer-wiring.test.js` (1 test): a return Carte SIA gets the return timing marks and Cm and the ROUTE RETOUR title, and its PDF render runs in the live direction.

**Direction rule (confirmed by the user).** « Aller » is always the route as drawn, printed first, then the return. To print the return only, tick « Route inverse » in ROUTE and leave the box unticked: the print then shows a single return NavLog and maps, with ROUTE RETOUR, as before. Three tests cover this case: the composer builds one copy per document in the live direction; the real NavLog builder prints the return sheet only; Carte SIA prints one ROUTE RETOUR map with the return marks and Cm.

Full suite: 809 tests, 804 pass, 0 fail, 5 skipped.

**Preview pane** (port 3001):
- No route: the box is disabled with the hint.
- lfng-lfme, NavLog + Carte SIA + Carte sans aéro + IGN with Cm, 1-minute timing marks:
  - 8 documents in pairs.
  - The return NavLog shows ROUTE RETOUR, LFME → LFNG, CM/RV 207°/208° … 232°/230°, total 21.2 NM 13:51 (outbound 18:42), and LFME's aerodrome radio on the first row.
  - The return maps show Cm 207°/220°/232°/232° with the same framing. Timing t=5 is near Aubord and t=10 past Vidourle, counted from LFME; outbound t=5/10/15 is counted from LFNG.
  - Unticking gave the 4 single documents in 0.6 s (cached).
  - Back in ROUTE: Route inverse unticked, timer start LFNG, same cards, totals and zoom.
- Bezier-Candi with « Route inverse » ticked: the outbound NavLog is LFMU → LFNG with no banner (31:14) and the return is LFNG → LFMU with the banner (27:23). The live view stayed reversed.
- No failed request and no console error during the runs. The tab console still held 30 older 503s from earlier sessions.
- The ATIS/METAR cells were empty in both directions because no weather snapshot was loaded (offline sandbox).

## CODEX-105 — +, − and 100 % zoom the printed map in IMPRIMER (2026-11-28)

This supersedes the « +, − and 100 % in IMPRIMER (not changed) » note of CODEX-102.

**Before.** In IMPRIMER the buttons zoomed the hidden PDF map around the composer's scroll, and the preview did not change. On returning to ROUTE, the old scroll was restored at the new zoom: one + from 168 % to 210 % left lfng-lfme off screen.

**Now** (`js/app.js`). Each button handler hands over to `zoomPrintMap("in" | "out" | "reset")` when the IMPRIMER domain is selected. Outside IMPRIMER nothing changes.

**PDF interactive background:**
- + and − use the existing `ZOOM_FACTOR` 1.25; 100 % sets zoom 1. The 50–500 % limits are unchanged.
- The zoom is anchored on the centre of the captured print view (`printMapContext.plan`), at that plan's width and height, through the existing `zoomCenterPosition()`. The same PDF point stays at the centre; the scroll is clamped to the page.
- It reuses the CODEX-102 path: `sizeMapForCurrentZoom()`, which also updates `#zoomIndicator`, and `drawOverlay()`.
- `printMapContext` gets the new plan (same size, new left/top/zoom). `preservedMapScroll` gets the new scroll, so returning to ROUTE shows exactly the printed view. `#viewer` is never scrolled.
- Bursts apply at once. A single `printComposer.refresh()` runs `PRINT_ZOOM_REFRESH_MS` (300 ms) after the last click.
- Only Carte SIA and the saved-profile maps rebuild, through the CODEX-102 `printMapKey`. The map-key and version guards discard older builds, and the print button refreshes first if the key changed.

**IGN interactive background:**
- The printed maps are route-fitted, so they do not change and there is no refresh.
- The buttons move the hidden satellite view like the screen buttons: ±0.5 level per click, and 100 % → level 13. `printMapContext.view` is updated, and the indicator shows « Zoom satellite : … ».
- The status shows « En mode satellite, les cartes imprimées restent cadrées sur la route. ».
- On returning to ROUTE, the CODEX-102 `update()` lays the view out at its real size.

**Unchanged.** « Centrer sur la route » in IMPRIMER (CODEX-102) still works, and the buttons then act from the centred view. Calibration, navigation maths and print rendering are unchanged.

**Tests.** `test/print-zoom.test.js` (5 tests) runs the real `zoomPrintMap` and `printMapKey` source:
- PDF +: ×1.25, the centre PDF point kept within 1 unit, plan equal to `createMapPrintPlan` of the new scroll, `preservedMapScroll` equal to the plan origin, the composer not scrolled, one overlay redraw, and a 300 ms deferred refresh.
- − and 100 %, the 500 % and 50 % limits (no change past the limit), and a clamp at the top-left page corner.
- A burst of 3 clicks gives one refresh at 1.25³ × the zoom, and `PrintCompositionState` rebuilds only `map` and `profile:carte-sans-aero.json`.
- IGN: `setView` 11.5 → 12 → 11.5 → 13, the PDF zoom untouched, no timer or refresh, map key unchanged, and the status and indicator text.
- Wiring of the three handlers.

Full suite: 792 tests, 787 pass, 0 fail, 5 skipped.

**Preview pane** (port 3001, lfng-lfme, Carte SIA and Carte sans aéro selected):
- Centrer gave 168 %. Two + clicks gave 263 %, with both previews zoomed in around CTR Garon, the centre. Three − clicks gave 134 %, zoomed out around the same centre. 100 % gave 100 %.
- Back in ROUTE the map is at 100 %, with LFNG at 0.254/0.732 and LFME at 0.750/0.268 of the view, the same framing as the last preview.
- IGN: in IMPRIMER, two + clicks gave the route-fitted status and an unchanged printed image. Back in ROUTE the satellite view was zoomed in by one level around the same centre.
- No failed requests on the tested page.

## CODEX-104 — PDF → IGN switch accepts a viewport centre beyond the page (2026-11-28)

This is the PDF → IGN counterpart of CODEX-103 and removes the last `pdf-page-boundary` refusal.

**Problem.** `readPdfGeographicViewport()` refused the switch with `pdf-page-boundary` when the PDF viewport centre lay beyond the page. This happens when the map is smaller than the viewer at low zoom: at 50 % (the minimum), when the viewer is wider than 2863 px or taller than 1871 px.

**Fix** (`js/route-map-viewport.mjs`):
- The actual viewport centre is used, wherever it lies. Following CODEX-098, it is converted like any position and flagged `centerExtrapolated`, so `app.js` shows the existing « Centre et échelle conservés · position approximative (vue extrapolée hors zone calibrée). ».
- The switch is refused only when there is no position: no transform, non-finite values, or beyond the transform's 10° validity (`outside-calibration`).
- In `fitPdfViewportToGeographicView()` (CODEX-103), `adjusted` now means the visible PDF centre ends up more than a quarter of the viewport away from the requested one.
- Returning from such a view (centre beyond the page, scroll 0/0) therefore restores the same PDF view without « Vue ajustée au bord de la carte PDF. ». A view truly off the chart still gets that message.

**Tests** (`test/route-map-viewport.test.js`):
- A 3000×2000 viewer at 50 % (centre 3000/2000, beyond the page) switches with `centerExtrapolated`. It comes back at 50 % and scroll 0/0, not adjusted.
- Without a transform, with a centre beyond 10°, or with non-finite values, the switch is still refused.
- No `pdf-page-boundary` remains in the module.

Full suite: 787 tests, 782 pass, 0 fail, 5 skipped.

**Preview pane** (port 3001, window emulated at 3600×2400):
- At 50 % the 1431×935 map sits in a 3189×2352 viewer, with its centre beyond the page.
- PDF → IGN was accepted with the approximate-position message, and IGN → PDF came back at 50 % and scroll 0/0 with the same message.
- The console showed 26 × 503 `IGN_RETRY_DELAY` for IGN tiles at zoom 9 far north of the local cache. IGN is unreachable from this sandbox, and the very large window requested uncached areas. This is the existing cache-miss behaviour, not this change.

## CODEX-103 — IGN → PDF switch clamps to the page edge instead of refusing (2026-11-28)

This supersedes the `pdf-page-boundary` refusal of the IGN → PDF switch in CODEX-087/098.

**Problem.** Right after startup, with no route and the PDF view at the top-left corner, Fond IGN → PDF was refused with « Vue satellite conservée : son centre dépasse les limites de la page PDF. ». A user who panned IGN off the chart was trapped on IGN in the same way.

**Root cause** (measured in the pane at 1024×768):
- In PDF mode `#viewer` has scrollbars (598×705). In IGN mode it has `overflow:hidden` and is 613×720.
- `fitPdfViewportToGeographicView()` computed the scroll target with the IGN-mode size: 299 − 613/2 = −7.5. It clamped that to 0, and the visible centre moved by 7.5 PDF units.
- A strict 1e-5 check on that clamped centre then refused the switch.
- With the PDF-mode size the same view round-trips exactly. The satellite view itself, from `ensureRouteSatelliteMap(view)`, was correct.

**Fix** (`js/route-map-viewport.mjs`, `js/app.js`):
- `validPdfCenter()` is replaced by `pagePdfCenter()`. It maps the geographic centre to the PDF page, checks the round trip, and clamps the point to the page. `adjusted` says the centre itself was off the page.
- The 1e-5 check on the scroll-clamped centre is removed. The scroll is clamped like any PDF view, and `renderMap({ centerPdf })` re-clamps with the real PDF-mode viewer, so the startup view comes back exactly at scroll 0/0.
- The equivalent zoom is kept (the existing 50–500 % limits still apply).
- When `adjusted` is true, the status is « Vue ajustée au bord de la carte PDF. ».
- The switch is refused only with `outside-calibration`: no transform, beyond the transform's 10° validity, or a failed round trip. The message is « Vue satellite conservée : son centre ne peut pas être converti en position PDF. ».

**Not changed.**
- The PDF → IGN direction (`readPdfGeographicViewport()`) keeps its own `pdf-page-boundary` refusal, used when the PDF viewport centre lies beyond the page (a map smaller than the viewer).
- Calibration, navigation maths and the other CODEX-087 rules are unchanged.

**Tests** (`test/route-map-viewport.test.js`):
- The startup case (598×705 PDF viewer, 613×720 IGN viewer) is accepted, not adjusted, and comes back at centre 299/352.5, zoom 1, scroll 0/0.
- Three centres far off the page are accepted, adjusted and clamped onto an edge, at the equivalent zoom. North of the page clamps to the top edge.
- No transform, or a centre beyond the 10° validity, is still refused.
- App wiring: the adjusted status is present and the old message is gone.
- The CODEX-098 assertion for an off-page centre now expects acceptance with `adjusted`.

Full suite: 785 tests, 780 pass, 0 fail, 5 skipped.

**Preview pane** (port 3001):
- Startup, then IGN, then PDF went back to the PDF view at scroll 0/0 and 100 %.
- IGN zoomed out and panned far south-west, off the chart (Pyrenees), then PDF: the switch is accepted at 70 %. The view is clamped to the bottom-left of the page with « Vue ajustée au bord de la carte PDF. ».
- No failed requests on the tested page. The console still held three 503s from an earlier AROME catalogue call.

## CODEX-102 — « Centrer sur la route » in IMPRIMER re-frames the printed map (2026-11-28)

**Problem.** In IMPRIMER, « Centrer sur la route » did not change the print preview. Root cause:
- Entering IMPRIMER captures `printMapContext` (the visible map plan) and `preservedMapScroll` once, then hides `#mapContainer`.
- The button then ran the normal `centerRouteViewport()` against the hidden map. With IGN, the hidden satellite element sent it into the PDF branch.
- That path scrolled `#viewer`, which in IMPRIMER scrolls the print composer, not the map.
- `printMapContext` was never refreshed, so the printed Carte SIA and saved-profile maps kept the old view.
- On leaving IMPRIMER, `preservedMapScroll` restored the old position anyway.

**Fix.** In IMPRIMER, `centerRouteViewport()` hands over to `centerPrintRouteViewport()`.

**PDF interactive background:**
- It applies `routeViewportFit` (10 % margins) at the size the map had when visible, which is the captured plan's width and height, not the composer's.
- `sizeMapForCurrentZoom()` (extracted unchanged from `renderMap()`) resizes the hidden map and its overlay, and the live overlay is redrawn at the new zoom.
- `preservedMapScroll` becomes the fitted scroll, so returning to ROUTE/CARTE shows the centred map.
- `printMapContext` becomes the fitted plan, and the preview refreshes once.
- `#viewer` is not scrolled.

**IGN interactive background:**
- The satellite view gets the CODEX-100 `fitSatelliteRouteView` fit, and `printMapContext.view` is updated.
- Every printed map is already route-fitted in this mode, so the preview is not rebuilt.
- `updateSatelliteVisibility()` now calls `routeSatelliteMap.update()` when it shows the satellite map. A view set while the map was hidden was laid out at 0×0, which offset the map when it reappeared.

**Selective rebuild.**
- The captured view moved out of the global print key `printContextKey()` into its own `printMapKey()`, passed as `installPrintComposer({ getMapKey })`.
- The key is the PDF plan for a PDF view; for IGN it is only the kind, because no printed map uses the satellite view.
- `PrintCompositionState.syncMapKey()` drops only the documents for which `isViewportMapDocument()` is true (`map` and `profile:*`). NavLog, weather, NOTAM, aircraft, calculations and Carte satellite IGN stay cached.
- Re-entering IMPRIMER with a different map view now rebuilds only those map documents, instead of every document.
- The print button refreshes first if the map key changed.

**Unchanged.**
- Without the button, the print still shows the view the user left.
- An empty route or a missing PDF page does nothing.
- The normal (non-IMPRIMER) centring, calibration, navigation maths and the CODEX-087 transfer are unchanged.

**+, − and 100 % in IMPRIMER (not changed).** They zoom the hidden PDF map, or the PDF branch when IGN is the interactive background. The preview does not change. On returning to ROUTE, the old scroll is restored at the new zoom. Measured: + from 168 % to 210 % left lfng-lfme off screen, with waypoints at 0.93–1.97 of the view width.

**Tests.** `test/print-center-route.test.js` (5 tests) runs the real app.js centring source:
- PDF: a panned 240 % view becomes the independently computed route fit at the captured 900×600 size. The plan, zoom and `preservedMapScroll` match, the composer is not scrolled, every waypoint is inside the crop, there is one overlay redraw and one refresh, and the map key changes.
- IGN: `setView` gets `fitSatelliteRouteView`, the PDF zoom is untouched, there is no refresh, and the map key is unchanged.
- Empty route: no change.
- `PrintCompositionState`: a new map key rebuilds only `map` and `profile:carte-sans-aero.json`, out of seven documents.
- Wiring checks.

Full suite: 782 tests, 777 pass, 0 fail, 5 skipped.

**Preview pane** (port 3001, lfng-lfme):
- PDF: after zooming to 263 % and panning, the IMPRIMER preview of Carte SIA and Carte sans aéro showed part of the route. After « Centrer sur la route », both showed the whole route with margins. Back in ROUTE the map was centred at 168 %, with waypoints at 0.084–0.918 horizontally and tiles rendered.
- IGN: after panning and zooming away, then IMPRIMER and centring, the printed map image was unchanged (route-fitted). Back in ROUTE the satellite map was centred, with waypoints at 0.083–0.917.
- No failed requests on the tested page. The console still held three 503s from an earlier AROME catalogue call.

## CODEX-101 — Startup background is always Carte aviation PDF (2026-11-28)

This supersedes the startup restoration of `lolonavlog.map-background.v1` described in CODEX-070 and CODEX-079.

**Problem.** After a session that ended on Satellite — IGN, the next startup could show « Satellite — IGN » in the Fond dropdown while the PDF chart was displayed.

**Root cause.**
- `js/app.js` initialised `satelliteBackground` from the stored key, so the dropdown was set to `ign-satellite` at startup.
- `updateSatelliteVisibility()`, which actually shows the IGN map, only runs on a domain switch or a Fond change. It never ran at startup, so the PDF stayed visible under an IGN dropdown.
- Separately, `js/arome-view.mjs` forced the shared dropdown to `ign-satellite` from the same key each time AROME rebuilt it, whatever the app was displaying.
- The app also restored a stored « Carte sans aéro » profile at startup.

**Fix.**
- Every startup begins on « Carte aviation PDF » (`/maps/marseille-2026.pdf`): `let satelliteBackground = false`, and no stored profile is restored.
- The key is no longer read or written anywhere. The user's old stored value is left untouched.
- `#aromeMapSelect` has `autocomplete="off"`, so the browser cannot restore a stale dropdown value.
- A `pageshow` listener puts the dropdown back on the displayed background after a back/forward-cache restore.
- `installAromeView()` takes a `getBackgroundValue` option. `app.js` passes `backgroundSelectValue()`, and the AROME catalogue rebuild selects that value. The dropdown therefore keeps showing the displayed background: PDF, Carte sans aéro or IGN.
- The CODEX-092 startup JPEG uses the plain `pdf` background (`GET /api/map-preview?background=pdf`). Nothing else used the key.

**Unchanged.** In-session choices work as before: IGN, Carte sans aéro and back to PDF, the AROME domain, and the CODEX-087 viewport transfer.

**Tests.** `test/startup-background.test.js` (6 tests):
- Through the real `app.js` startup block, a stored `ign-satellite` or `pdf-profile:carte-sans-aero.json` gives the PDF dropdown, no satellite and no profile applied, and the key is never read.
- In-session IGN → PDF → sans aéro works, nothing is written, and `pageshow` resynchronises a stale value.
- The HTML has `autocomplete="off"` and no code references the key.
- Through the real `installAromeView()` with the key stored as IGN, the selector rebuild keeps PDF (no satellite) and keeps Carte sans aéro.

`test/satellite-served.test.js`, `test/satellite-map.test.js` and `test/print-renderer-wiring.test.js` now assert the new markup and the absence of the key.

Full suite: 777 tests, 772 pass, 0 fail, 5 skipped.

**Preview pane** (port 3001):
- With the key stored as `ign-satellite`, real page reloads (`performance.now()` reset each time) showed « Carte aviation PDF », the PDF map and a hidden satellite every time. The same held with the key stored as `pdf-profile:carte-sans-aero.json`.
- There were no `/api/ign/` requests at startup, and the only preview request was `map-preview?background=pdf`.
- Opening AROME and returning to ROUTE kept the PDF dropdown.
- An in-session switch to IGN, then AROME, then back to ROUTE stayed on IGN in both.
- No console errors apart from the AROME public-catalogue refresh returning 503 (offline sandbox, unrelated).

**Pre-existing, not changed here.** On `main` as well, switching IGN → PDF straight after startup, with no route loaded and the PDF view at its top-left corner, is refused with « Vue satellite conservée : son centre dépasse les limites de la page PDF. ». The dropdown stays consistent: it shows IGN and IGN is displayed.

## CODEX-100 — « Centrer sur la route » on the IGN satellite background (2026-11-28)

**Problem.** With Fond = Satellite — IGN, « Centrer sur la route » only called `routeSatelliteMap.setView(routeGeographicCenter(), currentZoom)`:
- it kept the current zoom, so the route was never fitted (cut off, or a tiny dot);
- `routeGeographicCenter()` is the mean of the waypoints, which is off-centre on loops and uneven routes (tour-de-CTR, Bezier-Candi).

**Fix.** `fitSatelliteRouteView(points, width, height, { margin, minZoom, maxZoom, singlePointZoom })` in `js/route-map-viewport.mjs` applies the PDF `routeViewportFit()` rule in Web Mercator:
- the route bounding box plus 10 % of its span on each side;
- centred on the bounding-box centre;
- fractional zoom clamped to the IGN range 6–19;
- longitudes unwrapped around the first point (antimeridian).

`centerSatelliteRouteViewport()` in `js/app.js` feeds it `calibratedRoutePoints()`, which includes extrapolated points (CODEX-098), and the live `#routeSatelliteMap` size, then calls `setView(center, zoom)`.
- A single point or coincident points keep the current satellite zoom.
- An empty route does nothing.
- A route too wide even at zoom 6 uses zoom 6 and shows the PDF « Zoom minimal atteint… » status.

Both the button and the saved-route auto-centring (`centerRouteViewport({ waitForMap: true })`) go through this path when IGN is the visible background.

The print `fitSatelliteView()` is not reused here: it throws below zoom 6, uses a fixed pixel padding, and print stays unchanged.

`routeGeographicCenter()` is unchanged. It still seeds the initial satellite view in `ensureRouteSatelliteMap()` and is no longer used by centring. The PDF branch, calibration, navigation maths, print and the CODEX-087 viewport transfer are unchanged.

**Tests:** `test/satellite-center-route.test.js` (9 tests).
- lfng-lfme, tour-de-CTR and Bezier-Candi (extrapolated) in three viewport shapes: every waypoint inside the margins, the centre at the bounding-box centre, and the limiting axis filled.
- The fit centre differs from the mean on tour-de-CTR.
- Single and coincident points, empty and invalid input, zoom clamping, the over-wide case, and the antimeridian.
- The real `centerRouteViewport()` source: button and route-load path, empty route, single point keeps the zoom, status at zoom 6.

Full suite: 771 tests, 766 pass, 0 fail, 5 skipped.

**Preview pane** (port 3001, IGN active, 1024×768; `requestAnimationFrame` replaced in the hidden test page).
- Loading lfng-lfme, tour-de-CTR and Bezier-Candi framed each route with waypoints at 0.083 / 0.917 of the limiting axis (the 10 % margins) and centred on the other axis.
- After a mouse pan and wheel zoom away, « Centrer sur la route » gave the same framing.
- IGN → PDF → IGN on Bezier-Candi kept the view: waypoint positions were identical after the round trip, and close in PDF (projection difference).
- No console errors and no failed requests.

## CODEX-098 — Extrapolated geographic positions are valid everywhere (2026-11-28)

**User decision:** outside the calibrated area the position must be extrapolated, and there should be no place on the map without valid coordinates. An `extrapolated` result from `pdfToGeographic()` / `geographicToMap()` is therefore **valid everywhere**: it is approximate, not unavailable. A position is still unavailable when there is no transform, when it lies beyond the transform's existing 10° validity, or when its values are non-finite or out of range. The whole chart page is far inside 10°, so every point on the PDF page has coordinates.

This **supersedes the extrapolation refusals** in CODEX-070, 071, 077, 081, 084, 087 and 095.

**Unchanged:**
- calibration maths, the affine transform and its 10° limit;
- waypoint storage in scale-1 PDF coordinates;
- the « Hors zone de contrôle — extrapolation » label on waypoint cards and the NavLog/CALCULS notes, which stay as information;
- the CODEX-095 corridor message « distances approximatives ».

**Sites changed (refusal → acceptance):**
- `js/map-context-geo.mjs`, `js/map-interaction.mjs` (CODEX-097): context-menu GPS, Google Maps and POI accept extrapolated positions and show « ≈ position extrapolée (hors zone calibrée) ». The satellite waypoint point must be on the PDF page.
- `js/poi-projection.mjs`: PDF POI markers keep the 1e-5 round-trip check but accept extrapolated positions. A POI created outside the calibration is now drawn on the PDF map, and on PDF print maps through `poiMarkersForPrint`.
- `js/app.js`:
  - PDF POI drag (`toGeographic`);
  - `calibratedRoutePoints()` keeps the `extrapolated` flag. The whole route is therefore drawn on IGN satellite (ROUTE and print) and contributes to `routeGeographicCenter()`;
  - « Centrer sur la carte » for a POI keeps its 0.01° round trip; the message is now « Ce repère ne peut pas être placé sur la carte ROUTE »;
  - satellite initial view from the PDF centre;
  - IGN offline corridor input; the message now covers truly unavailable positions only;
  - satellite print timer marks;
  - satellite print no longer requires a route « entièrement couverte par la calibration ».
- `js/arome-view.mjs`: AROME POI drag, POI projection (0.01° round trip kept), satellite route segments, PDF→satellite view, satellite→PDF restore, `centerOnGeographic`, and the satellite context menu (`pageSize`).
- `js/route-map-viewport.mjs` (CODEX-087):
  - `readPdfGeographicViewport()` and `fitPdfViewportToGeographicView()` accept an extrapolated centre and report `centerExtrapolated`;
  - `coverageCalibrated` (are all four corners inside the controls) stays as information;
  - a satellite centre that maps outside the PDF page now gives `pdf-page-boundary`, and `outside-calibration` only means no PDF position at all;
  - `js/app.js` no longer refuses the PDF↔IGN switch for an extrapolated view. It shows « Centre et échelle conservés · position approximative (vue extrapolée hors zone calibrée). »

A `grep extrapolated` over `js/` now finds only these informational uses: the flags, the corridor message, the waypoint/worksheet/NavLog notes, and `viewportCoverageIsCalibrated()`.

**Tests:** these tests now assert the new policy:
- `test/poi-corridor.test.js`: PDF marker for an extrapolated position; invalid ones still refused;
- `test/print-poi-pdf.test.js`: extrapolated POI drawn on the PDF print;
- `test/route-map-viewport.test.js`: extrapolated centre round trip PDF→IGN→PDF; off-page centre → `pdf-page-boundary`; no transform → `outside-calibration`;
- `test/poi-integration.test.js` and `test/satellite-map.test.js`: source wiring;
- `test/map-context-geo.test.js` (CODEX-097).

Tests for null, NaN and out-of-range points are kept. The full suite gives 757 pass, 0 fail.

**Preview pane** (port 3001, this branch, main 320c16d + CODEX-097; `requestAnimationFrame` replaced in the hidden test page). Route Bezier-Candi, whose 4 waypoints are labelled extrapolation:
- **Context menu.** A right-click west of Béziers enables Copier GPS, Google Maps (`https://www.google.com/maps/search/?api=1&query=43.347036%2C3.279609`) and « Ajouter un POI ici », with the hint.
- **POI outside the calibration.** A POI created there through the menu is drawn on the PDF map.
- **IGN satellite.** The PDF→IGN switch keeps the view, with the approximate status, and draws all 6 route points; « Centrer sur la route » fits LFMU→LFNG. IGN→PDF also keeps the view: LFMU stays at relative position 0.059/0.684 in IGN and 0.054/0.693 in PDF.
- **Print.** IMPRIMER with « Carte satellite IGN » builds one `ign-satellite` document showing the whole route, with no error.
- No console errors and no failed requests. The test POI was deleted afterwards (it lived in this checkout's own `nav/poi`).
- AROME was covered by unit and source tests only, not visually.

## CODEX-097 — Open the right-clicked position in Google Maps (2026-11-28)

The map context menu has **Ouvrir dans Google Maps** (`#mapOpenGoogleMaps`, `role="menuitem"`), directly under **Copier GPS**. It opens a new tab at the point under the right-click, for example to read road names.

- **Same point as Copier GPS (CODEX-081).** `installMapInteraction()` captures the WGS84 point when the menu opens, and the new item uses that captured `contextCoordinates`. Panning or zooming before the click does not move it.
- **Viewers.** It works wherever Copier GPS works: ROUTE/CARTE PDF, ROUTE satellite, AROME PDF and AROME satellite.
- **Availability.** It is enabled and disabled together with Copier GPS. It starts disabled in the HTML, with the same tooltip « Position géographique indisponible ».
- **URL.** `googleMapsUrl(point)` (exported from `js/map-interaction.mjs`) returns Google's documented pin URL: `https://www.google.com/maps/search/?api=1&query=<lat>%2C<lon>`.
  - Values have 6 decimals, a dot separator and no space; the comma is URL-encoded.
  - It reuses the `formatGpsCoordinates()` validation and returns `null` for missing, non-finite or out-of-range values.
- **Click.** The click closes the menu, then calls `openMaps(url)`, which defaults to `window.open(url, "_blank", "noopener,noreferrer")`.
- **What is sent.** Only the coordinates go to Google; the route, waypoints, POIs and measurement are not touched. This is a user-initiated link and does not conflict with the « no Google tile layer » decision.

**Extrapolated positions (user decision, applied with CODEX-098).** A right-click outside the calibrated quadrilateral is no longer refused.
- `resolvePdfMapContext()` returns the extrapolated position with `extrapolated: true`. `installMapInteraction()` accepts it for Copier GPS, Google Maps and « Ajouter un POI ici ».
- The menu status line then shows « ≈ position extrapolée (hors zone calibrée) » (`EXTRAPOLATED_POSITION_HINT`), and the actions stay enabled.
- They are disabled only when there is no transform or the value is non-finite or out of range.
- On the satellite viewers, the click position is exact WGS84. Its PDF point, used for « Créer un waypoint », now accepts an extrapolated round trip (still within 0.01°) but must fall on the PDF page (`pageSize`). Otherwise that single action is disabled with « Waypoint indisponible hors de la carte PDF ».

**Tests:**
- `test/map-google-maps.test.js` (7 tests):
  - exact URLs, matching the Copier GPS numbers;
  - `null` for invalid values;
  - exactly one tab at the captured point after the map moves, then the menu closes and the route is unchanged;
  - extrapolated → enabled with the hint;
  - disabled and nothing opened for invalid points;
  - an injected opener;
  - HTML placement and `app.js` wiring.
- `test/map-context-geo.test.js`: extrapolated PDF positions are valid and flagged; the satellite waypoint point is accepted on the page and refused off the page.

The full suite gives 752 pass, 0 fail.

**Preview pane** (port 3001, this branch; `window.open` and the clipboard were stubbed in the page):
- Right-click at LFNG: the item sits under Copier GPS. Copier GPS gave `43.600270, 4.079143` and Google Maps opened `https://www.google.com/maps/search/?api=1&query=43.600270%2C4.079143` for the same point.
- Right-click west of Béziers, outside the calibration: all actions were enabled, with the hint, and the URL was `...query=43.323119%2C3.236668`.
- No console errors and no failed requests.
- Because extrapolation covers the whole page, no point on the PDF page has unavailable coordinates. The disabled state is covered by the unit tests.

## CODEX-093 — Zoom and pan during startup; the startup JPEG retires (2026-11-28)

**Problem.** CODEX-092 made the chart visible at once, which exposed dead controls. `changeZoom()` and the +, − and 100% handlers returned early while `rendering` was true. Wheel zoom queued its target behind `waitForRenderIdle()`. During the first detailed render (about 9–14 s) every zoom request was therefore dropped or delayed. Also, the JPEG stayed under the tiles for the whole session.

**Zoom and pan respond at once.** `renderMap()` applies zoom and scroll synchronously:
- It sizes `#mapContainer` from `mapBaseSize()`: the PDF page at scale 1, or the startup JPEG's natural size before the page exists.
- It updates `#zoomIndicator` immediately and applies the existing anchoring: view center for the buttons (`zoomCenterPosition`), and the CODEX-023 cursor formula for the wheel.
- Only after that does it wait for the PDF analysis and request tiles. The existing `renderVersion` guard lets only the latest call request tiles, so a burst of clicks or wheel steps produces one tile render, at the final zoom.
- Before the PDF page exists, `renderMap()` stops after sizing. The JPEG scales through CSS, and no overlay, PDF or tile work runs. When the page arrives, `loadMap()` renders at the current zoom and scroll; it does not reset to 100%.

`changeZoom()`, the +, − and 100% handlers and `zoomMapWheel()` no longer check `rendering`. The wheel queue (`pendingWheelZoom`, `wheelZoomRunning`) is removed: each wheel step applies immediately. The 50–500% limits are unchanged. A wheel step is still ignored during a waypoint drag. Pan already worked; it is scroll-based. The satellite branch of `changeZoom()`, calibration, navigation maths, scale-1 waypoint coordinates, CODEX-087 viewport transfer and print are unchanged.

**JPEG lifecycle.**
- Once the latest render's visible tiles have finished (`waitForVisible()` with the version still current), `renderMap()` calls `startupPreview.retire()`.
- `retire()` adds `mapStartupPreviewRetiring` (300 ms opacity transition), then removes the image and revokes its object URL.
- Retirement depends on tile completion, not on a timer, so no blank area can appear. From then on the map behaves as it did before CODEX-092: there is no JPEG backdrop during later zoom or pan.
- The stored filter signature is kept after retirement. `matches()` therefore still recognizes an up-to-date stored JPEG, so it is not regenerated on every startup.
- A JPEG saved after retirement is persisted (PUT) but never shown in that session.
- A filter mismatch or satellite mode still hides the JPEG immediately.

**Deferred generation.** `maintainStartupPreview()` loops on `waitForQuietIdle()` (`js/map-startup-preview.mjs`): it waits until the tile renderer is idle AND `MAP_PREVIEW_QUIET_MS` (2 s) have passed since the last map interaction.
- `noteMapInteraction()` records the time and cancels the running generation render (`previewGenerationTask.cancel()`). It is called from zoom changes, wheel steps, and `scroll` and `pointerdown` events on `#viewer`.
- A cancelled render (`RenderingCancelledException`) waits for the next quiet period, then retries.
- Any other error ends the attempt with a console warning, as before.

**Measurements** (warm start; browser pane hidden, so `requestAnimationFrame` was replaced with a 4 ms timer in the test page only):
- JPEG visible at 0.45 s.
- First click on + at 0.76 s: map resized and indicator at 125% 3 ms later. Three clicks by 1.75 s gave 195% (width 5591 px), while the PDF was still loading.
- Tiles were rendered only at 195%, with no intermediate zoom. First sharp tile at 12.5 s; fade started at 14.5 s; JPEG removed at 14.8 s.
- Four wheel notches during startup gave 244%. The scale-1 point under the cursor moved by 0.45 PDF unit (integer scroll rounding).
- Pan by drag during startup moved the view by exactly 200/150 px.
- After retirement, panning rendered tiles as before, with no JPEG.
- Cold start: no JPEG PUT during 10 s of continuous panning after the map was ready. The PUT came 12.2 s after the panning stopped (2 s quiet period plus the render). No failed requests.

Tests: `test/startup-zoom.test.js` (10 tests).
- Through the real `app.js` code (`renderMap`, `changeZoom`, the button handlers, `zoomMapWheel`): +, − and 100% during an in-progress render; a wheel burst keeping the cursor anchor; exactly one tile request at the final zoom; zoom limits; sizing from the JPEG before the PDF, then no reset when the PDF arrives; retirement after the visible tiles.
- Through the module: fade and removal with URL release; persist-without-show after retirement; quiet-period deferral and postponement by interactions; the cancellation wiring.
- Full suite after rebasing on AG1's Task E/F commits (which fixed the 12 drifting tests): 737 pass, 0 fail, every test file run sequentially.

## CODEX-092 — Startup JPEG preview of the PDF chart (2026-11-28)

**Problem.** The startup chart was slow because every 512 px PDF.js tile replays the whole page-3 display list (about 161,000 operations, 5,840 images), after a first full probe render that seeds the operator analysis. The chart stayed blank until the first visible tiles finished.

**Mechanism.** A disposable JPEG of page 3 at scale 1 (2863×1871, quality 0.85, about 2.4 MB) is shown immediately as an `<img id="mapStartupPreview">`, the first child of `#pdfCanvas`. It sits beneath the tile canvases, so finished tiles cover it. It fills the full logical map rectangle (`width/height: 100%` of `#mapContainer`), so it scales with zoom and never uses tile origins. It also backs areas that have not been rendered yet after a zoom or pan. It has `pointer-events: none` and is not draggable, so pan, waypoint drag and the context menu are unchanged. Map printing renders its own canvas and clones only `#waypointOverlay`, so the preview never prints. In IGN satellite mode it is hidden with `#mapContainer`.

`js/map-startup-preview.mjs` owns loading, showing and storing. `loadMap()` requests the preview for the startup background in parallel with the PDF. If the PDF page is not loaded yet, it sizes `#mapContainer` from the image (zoom 1 at startup). `updatePdfTiles()` passes the live `detailedPdfFilterSignature()` to the preview. The image is hidden whenever that signature differs from the one it was rendered with (for example, any FILTRE PDF change). It reappears when the filters match again. Before the PDF analysis exists, the stored preview for the startup background is trusted.

When the preview is missing or its signature no longer matches, `maintainStartupPreview()` runs after the first detailed render, once the tile renderer is idle. It renders the full page once at scale 1 with the current operations filter, then saves the result with `canvas.toBlob("image/jpeg")`. It saves only if the filters and background have not changed meanwhile. The saved image becomes the backdrop at once.

**Storage/API.** `GET|PUT /api/map-preview?background=<pdf|pdf-profile:<file>.json>`:
- The background is the startup PDF background: plain PDF, or a saved filter profile chosen in Fond.
- Files are `runtime/map-preview/<sha256(background)[0:24]>.jpg` plus a `.json` metadata file. The folder is Git-ignored. Filenames are derived server-side, never taken from the client.
- The metadata records the background, page 3, scale 1, the filter signature, the chart PDF's size and `mtimeMs`, and the image byte count and SHA-256.

GET returns the JPEG with `X-Map-Preview-Filter` and `Cache-Control: no-store`. It returns **204** (a normal cold start, not a console error) in any of these cases:
- the preview is absent;
- the chart PDF changed (for example, a new AIRAC chart under the same filename);
- the page or scale differ;
- the metadata is unreadable;
- the image no longer matches its recorded hash.

PUT requires `Content-Type: image/jpeg`, JPEG start and end markers, a body of at most 8 MiB (its own limit; the 1 MiB `MAX_BODY` is unchanged) and a filter signature header matching `[A-Za-z0-9|:]`. It writes the image, then the metadata, each atomically (exclusive temp file, fsync, rename). The existing Host/Origin/fetch-site guards apply.

No calibration, coordinates, navigation, filters or tile-cache behavior changed. `server.js` also accepts an optional `MYNAV_PORT` (default 3000, still bound to 127.0.0.1); the Host guard already uses the socket port. This allows testing a second checkout while the normal app runs on 3000.

**Measurements** (built-in browser pane, hidden, so `requestAnimationFrame` was replaced with a 4 ms timer in the test page only, because PDF.js display renders wait on rAF):

| Start | Chart visible | First tile | Detail complete |
| --- | ---: | ---: | ---: |
| Cold (no JPEG) | 8.9 s | 8.9 s | 13.4 s |
| Warm (with JPEG) | **0.6 s** | 8.8 s | 14.3 s |

In the cold run, the JPEG was generated in the background at about 36 s. A pixel comparison of the first 513×513 tile against the preview at zoom 1 gives a mean absolute RGB difference of 7.97 (JPEG compression); with a 2 px shift it is 26.4, so the two are aligned. Visual checks covered startup with the preview, zoom to 125% with pan (scaled preview fills the area during rendering), a text-filter change hiding it and restoring it, and IGN satellite hiding it.

Tests: `test/map-startup-preview.test.js` (8 tests) covers:
- the silent 204, the round trip and metadata, and atomic writes with no temporary files left;
- per-background isolation;
- invalidation when the PDF size or mtime changes;
- hash, page and scale mismatches and broken metadata;
- content-type, JPEG, size, identifier and origin guards, with nothing stored on rejection;
- the client hide/show logic, network tolerance, and store/replace with object-URL release.

The full suite gives 719 pass and 12 fail. The 12 failing tests are identical to `main` (routes ×10, sidebar-domains ×1, notam-cache ×1).

## CODEX-099 — Cm print labels: value only, centred on the leg (2026-11-28)

This supersedes the label text (CODEX-088) and the perpendicular offset (CODEX-096) of the printed magnetic-course labels.

- **Text.** The label shows the value only, with the degree sign: `99°`, `245°`, `5°`. There is no « Cm » prefix and no leading zero.
  - `formatPrintedMagneticCourse()` in `js/map-print.mjs` does the formatting. Rounding is still `Math.round(course) % 360`.
  - To print `099°`, change that one helper to `padStart(3, "0")`.
- **Position.** `appendMagneticCourseAnnotations()` places the label exactly on the projected leg midpoint, with `text-anchor`/`dominant-baseline` set to `middle`.
  - `offsetPrintPx` is removed from `CM_LABEL_BASE`.
  - The ×3 font (`CM_LABEL_SCALE`) and the white halo are kept; the halo masks the route line under the text.
  - Print-scale compensation (`/ plan.scale`) is unchanged.
- **Unchanged.**
  - It applies to Carte SIA, every saved-profile map and Carte satellite IGN, because all three call the same function with their own projection.
  - The IMPRIMER checkbox label stays « Cm — Cap magnétique ».
  - Invalid courses and zero-length legs get no label.
- **Limit.** On a very short leg, the centred label can cover part of a nearby waypoint label. In the lfng-lfme check, « 25° » partly covers the R8 label.

Tests (`test/map-print.test.js`):
- the text is exactly `245°`/`99°`, with no « Cm » and no padding;
- the label sits on the leg midpoint under a PDF-style projection and an offset, non-uniform IGN-style projection;
- the font and halo are ×3 at several print scales;
- the formatter's rounding, including 359.6 → `0°`.

Full suite: 753 tests, 748 pass, 0 fail, 5 skipped.

Visual check: Playwright with system Chrome, on the branch server with a scratch copy of the IGN cache. The real lfng-lfme route and POIs were served read-only and writes were blocked.
- In the IMPRIMER preview of Carte SIA, Carte sans aéro and Carte satellite IGN with Cm on, the four labels (43°, 43°, 34°, 25°) sit centred on their legs, with halos, and are readable.
- No console errors.

## CODEX-096 — Print POIs on PDF maps, Cm labels ×3 (2026-11-28)

**POIs on PDF print maps.** In IMPRIMER, « POI » printed markers only on Carte satellite IGN. Carte SIA and every saved-profile map (for example Carte sans aéro) printed none.

Root cause, confirmed:
- The PDF print overlay works in **full-map coordinates**. The route and waypoints are drawn at `PDF × zoom`, and `printOverlayCopy()` sets the SVG `viewBox` origin to the plan's crop origin (`plan.left`, `plan.top`).
- `poiMarkersForPrint("pdf", plan)` projects POIs into that same frame with `createPdfPoiProjection({ zoom: plan.zoom })`.
- It then culled them with `visiblePoiMarkers({ width: plan.width, height: plan.height })`, which means 0..width × 0..height.
- With a route-fitted or panned plan, the crop origin lies far beyond the crop size, so every in-crop POI was culled.
- The IGN print uses screen coordinates of its own print-sized renderer (origin 0), which is why it worked.

The fix:
- `visiblePoiMarkers()` accepts an optional crop origin (`left`, `top`, default 0). Screen overlays and the IGN print are unchanged.
- `poiMarkersForPrint()` passes `plan.left`/`plan.top` for PDF plans.
- POIs outside the printed crop are still omitted. Positions are the same full-map coordinates as the printed route, so they align exactly.
- The marker projection rules are unchanged, so extrapolated positions stay refused.
- This applies to the SIA map and every saved-profile map, and to the live-viewport plan as well as the route-fitted plan.
- Preview and final print share the same document.

**Cm labels ×3.** `appendMagneticCourseAnnotations()` (`js/map-print.mjs`) prints the « Cm 245° » labels 3× larger on every map (PDF and IGN). The factor is the exported `CM_LABEL_SCALE = 3`. The previous values are kept in `CM_LABEL_BASE`: an 8 pt font (8 × 300/72 print px), an 8 px halo and a 42 px perpendicular offset. The halo and the offset from the leg scale by the same factor, so the label stays readable and clear of the route line. The existing print-scale compensation (`/ plan.scale`) is kept.

**Tests:**
- `test/print-poi-pdf.test.js` runs the real `poiMarkersForPrint()` source from app.js with the real calibration and a route-fitted plan from the saved lfng-lfme route, which has a non-zero crop origin. It checks:
  - POIs on the waypoints are printed at exactly the printed waypoint positions;
  - a calibrated POI outside the crop is omitted;
  - the old 0-origin culling dropped them all (the regression);
  - extrapolated positions are still refused;
  - the screen default is unchanged.
- `test/map-print.test.js` asserts the font, halo and offset are 3× the previous values, perpendicular to the leg, at any print scale.

**Visual check** (Playwright with system Chrome; the hidden preview pane stalls before print readiness). The user's real 14 POIs and lfng-lfme route were served read-only, with the POI corridor off. The IGN tiles came from a scratch copy of the user's MBTiles cache.
- In the composed preview, Carte SIA and Carte sans aéro now show the POIs at the same places as Carte satellite IGN. Cm labels are clearly larger on all three maps.
- No console errors.

## CODEX-095 — POI corridor tolerant of extrapolated route points, 5 km default (2026-11-28)

The reported symptom, « POI proches de la navigation » showing all POIs or none, had two causes. Both were reproduced read-only on the user's real routes and POIs.

- **None:**
  - The corridor rejected the whole route as soon as one effective waypoint's `pdfToGeographic()` result was `extrapolated`.
  - The calibration quadrilateral is small (43.5–44°N, 3.5–4.5°E), so Bezier-Candi, Candi-Ales, Candi-Avigon-OL and Narbonne-Marseille always fell back to « Couloir indisponible » and 0 POIs.
  - With no route loaded, the corridor also returns 0. This is intended, because there is no navigation to be close to.
  - Routes fully inside the calibration (lfng-lfme, tour-de-CTR, Nimes-Candi, Candi-Mat-Aero) filtered correctly even before the fix. There is no second bug in the eligible→marker path.
- **All:** every POI is within about 25 km of LFNG, so the former 20 km default kept nearly all of them.

The fix is in `js/poi-corridor.mjs`:
- `corridorRoute(positions)` builds the corridor polyline from one `pdfToGeographic()` result per effective waypoint. It **accepts extrapolated positions** and sets `extrapolated: true`.
- It returns `null` only when a position is truly unavailable: no transform, beyond the calibration's 10° validity, or invalid.
- `selectCorridorPois(pois, filter, route)` returns `{ pois, message, countText }`:
  - corridor off: every POI, no message;
  - no route: `[]` and « Couloir indisponible : … »;
  - extrapolated route: the filtered POIs and « Couloir : distances approximatives hors zone calibrée. ».
- `countText` is « N POI affichés sur M ». N is the number of corridor-eligible POIs; global, category and per-record visibility still apply when markers are drawn.

How it is wired:
- `poisForCurrentRoute()` in `js/app.js` uses these helpers. It feeds the ROUTE PDF overlay, the satellite overlay and print POIs, so all three get the same eligible set.
- The AROME overlay (`js/arome-view.mjs`) uses the same helpers instead of its own copy of the old rejection rule.
- Only eligibility changed. `createPdfPoiProjection`, the satellite/AROME projections and `calibratedRoutePoints()` still refuse extrapolated marker positions. Calibration and navigation maths are unchanged.

POI panel (`js/poi-view.mjs`, `css/poi.css`):
- The default corridor width is now **5 km** (`DEFAULT_POI_CORRIDOR_KM`), in the default and `catch` preferences and in app.js's initial `poiCorridorFilter`. A width already saved in localStorage is kept, with no migration.
- A `data-role="corridor-count"` line under the corridor controls shows « N POI affichés sur M » while the corridor is on. It updates whenever the overlays re-render: route, width or catalogue changes.
- The corridor status line (`data-role="map-status"`) now uses the warning colour. Its former dark grey `#34495e` was barely legible on the dark panel, which hid « Couloir indisponible » from the user.
- Messages and count appear once the map is ready, because POI overlays wait for `poiMapReadiness`.

Measured with the real data (14 POIs), corridor on at 20 / 5 km, markers on the PDF map:

| Route | 20 km | 5 km |
| --- | --- | --- |
| lfng-lfme | 11 | 5 |
| tour-de-CTR | 14 | 13 |
| Nimes-Candi | 11 | 5 |
| Candi-Mat-Aero | 13 | 5 |
| Bezier-Candi (approximate) | 14 | 7 |
| Candi-Ales (approximate) | 11 | 4 |
| Candi-Avigon-OL (approximate) | 11 | 5 |
| Narbonne-Marseille (approximate) | 8 | 0 |
| no route | 0, with « Couloir indisponible » | — |

With the corridor off, all 14 POIs show.

Tests:
- `test/poi-corridor.test.js` uses the real calibration and saved Bezier-Candi route. It covers: approximate filtering and message, the calibrated route without a message, null/invalid/out-of-validity positions as unavailable, corridor off, the 5 km default and count text, and that marker projection still rejects extrapolated positions.
- `test/poi-integration.test.js` now asserts that ROUTE and AROME both use `selectCorridorPois`.

## CODEX-094 — Quick wins: weather trend wording, engine-failure POI, Fb/Fv in CALCULS (2026-11-28)

**F1 — TAF/METAR trend wording (`js/weather.mjs`).**
- TAF change-group labels are « Temporairement » (TEMPO) and « Devenant » (BECMG).
- `PROB30` alone stays « Probabilité 30 % ». When TEMPO directly follows, they form one label: « Probabilité 30 % — Temporairement ».
- FM groups keep « À partir du jour … UTC ».
- `decodeMetar()` now ends the observation at the first `NOSIG`/`TEMPO`/`BECMG` found before `RMK`. The trend is decoded separately:
  - `NOSIG` → « Tendance : Pas de changement significatif »;
  - `TEMPO`/`BECMG` → « Tendance — Temporairement / Devenant », with `FMhhmm`/`TLhhmm`/`AThhmm` times and the usual condition decoding.
- Before this change, trend groups were decoded as if they were observed conditions. Remarks keep their previous handling.
- Raw messages are never modified.
- `navLogMetarFields()` still stops at trends, so the NavLog prefill never uses forecast values.
- The weather print uses the same `renderRouteWeather()` → `decodeMetar`/`decodeTaf` path.

**F2 — POI « Terrain panne moteur » (`js/poi-model.mjs`, `css/poi.css`).**
- New catalogue entry: id `engine-failure-field`, its own group « Sécurité », label « Terrain panne moteur ».
- Glyph `⚠` with U+FE0E (text presentation), unique in the catalogue.
- The map marker gets a red glyph disc (`.poiMapMarker[data-category="engine-failure-field"]`).
- It sits before « Repère personnalisé ». Existing ids, labels, symbols and records are unchanged.
- The filters, visibility toggles, create form, server allowlist (`POI_CATEGORY_IDS`), both map overlays (`visiblePoiMarkers`) and print markers (`appendPoiPrintMarkers`) all read the catalogue.
- Saved visibility preferences default unknown categories to visible.

**F3 — Fb and Fv per leg in CALCULS (`js/calculation-worksheet.mjs`).**
- Each leg adds:
  - **Fb = 60 / TAS**, from the displayed TAS: min/NM for kt, min/km for km/h, the same rule as AIRCRAFT;
  - **Fv = leg ETE in minutes / leg distance** in the selected distance unit.
- TOTAL NAVIGATION adds **Fv moyen**, reusing `sheet.averageWindFactor`, the printed NavLog value.
- Only existing full-precision leg values are read; there is no new navigation maths.
- A missing ETE, a zero or missing distance, or a missing TAS gives « — ».
- The worksheet print and the print composer clone the same DOM, so both include the rows.

**Tests:**
- `test/weather.test.js`: labels, PROB+TEMPO, METAR trends separated from the observation, remarks unchanged.
- `test/poi.test.js`: catalogue, validation, filters, visibility, overlay and print glyph.
- `test/calculation-worksheet.test.js`: values in both units, km/h Fb, calm Fv = Fb, unavailable « — », rendered rows and Fv moyen.
- The full suite passes with 0 failures.

**Visual check:**
- Preview pane: CALCULS rows; POI form, filter and toggles; create → red ⚠ marker on the PDF map → delete.
- METEO in Playwright with system Chrome, with `/api/weather` answered from a fixture TAF/METAR containing TEMPO/BECMG/PROB30. While the pane was hidden, the PDF map and SIA load progressed only when screenshots forced frames.
- The IGN overlay was not checked visually; it shares the same marker code.

## CODEX-091 — Quit dialog with unsaved-route warning (2026-11-28)

This supersedes the CODEX-090 `confirm()` step. **Quitter** now opens the native `<dialog id="quitDialog">`. It is styled with the CODEX-010 tokens and sits before `#navLogPreview` in `index.html`.

The dialog has two variants:
- **Dirty:**
  - title "Quitter LoloNavLog";
  - "Attention : votre session n'est pas sauvegardée.";
  - "Route : <name>", or "Route sans nom" when the name is empty;
  - buttons **Sauver et quitter** (violet `--accent`), **Quitter sans sauver** (restrained `--danger`) and **Annuler**.
- **Clean:** "Quitter LoloNavLog ? Le serveur sera arrêté.", with **Quitter** (danger) and **Annuler**.

Annuler, Escape, or any other way of closing the dialog cancels, and nothing happens. Focus starts on Annuler.

**Session and dirty rule.** The session is the current route document described in CODEX-016: waypoints, aircraft reference, TAS and consumption, units, wind, magnetic declination, timer, reverse direction and planned return. `currentRouteDocument()` in `js/app.js` builds that document. It was extracted unchanged from the former save handler and is the object both saving and dirty detection use.

`lastPersistedRouteJson` holds `JSON.stringify(currentRouteDocument())`. It is set after every successful save, and after every successful route load once navigation and centering are restored. The session is dirty when `waypoints.length > 0` and the current document differs from that snapshot. A route that has never been saved therefore counts as dirty. With no waypoints there is nothing to save, so the session is never dirty. There is no per-handler dirty flag.

**Sauver et quitter** runs `saveCurrentRoute()` inside `routeAction()`. This is the same code as the **Sauver la route** button: the name, waypoint and consumption validations, and `persistRoute()` with its overwrite `confirm`.
- A validation or server error is shown the usual way (route panel plus `#status`). The ROUTE domain is selected, `#routeName` gets focus, and the app does not quit.
- A declined overwrite returns `null`, and the app does not quit.
- Only after a successful save does the CODEX-090 shutdown flow continue: the 409 active-jobs confirm is unchanged, then the 202 stopped page and `window.close()`.

**Quitter sans sauver** goes straight to that shutdown flow.

`js/app-quit.mjs` takes injected callbacks: `chooseQuitAction()` returns `"save" | "discard" | "cancel"`, and `saveSession()` returns `true` only when the route was saved. `openQuitDialog({ dialog, dirty, routeName })` drives the dialog variants. When no dialog is supplied, a `confirm()` fallback means "discard".

**Limits.** The dirty rule covers only the route document. These are not detected and are lost on quit without a warning:
- an unsaved calibration;
- unsaved aircraft-profile edits;
- PDF-filter profile edits;
- POI form drafts;
- weather, NOTAM or print selections, and temporary measurements.

A loaded route whose aircraft profile overrides the file's TAS or consumption is compared with the state right after loading, not with the file text.

Tests:
- `test/app-shutdown.test.js` (18 tests): save then shutdown, failed save, declined overwrite, discard without saving, cancel, unexpected values, save followed by the 409 confirm, and both dialog variants including Escape.
- `test/routes.test.js`, through the existing source-slice harness: a saved or loaded route is clean, and re-reading it stays clean. Editing the wind, moving a waypoint or renaming makes it dirty; an empty route is clean.

## CODEX-090 — Quitter button (2026-11-28)

The toolbar ends with a **Quitter** button (`#quitApp`), placed after `#status` at the far right. It uses the existing restrained danger style (`--danger`, `--danger-soft`), with no new colors. The client logic is in `js/app-quit.mjs`, imported by `js/app.js`, which calls `installQuitButton({ window, document })` once at the end of startup. The module is in the server's static allowlist.

Click flow:
- A `confirm()` asks "Quitter LoloNavLog ? Le serveur sera arrêté. Les modifications non enregistrées seront perdues." Cancel does nothing.
- On OK, the client sends `POST /api/shutdown` with JSON `{}`.
- On 202, the page body is replaced with a centered message, "LoloNavLog est arrêté. Vous pouvez fermer cet onglet.", and then `window.close()` is called.
- On 409, a second confirm lists the active jobs and, if accepted, resends `{"force":true}`.
- On any other status or a network error, the message goes to `#status` and the app stays as it is.

Browser behaviour of `window.close()`: Chrome and Edge allow it for a tab whose history has a single entry, as when the `.bat` opens the tab directly. A tab with history, or Firefox, keeps the stopped message instead. A page refresh never stops the server: there is no beforeunload, heartbeat or auto-stop when a tab closes.

`POST /api/shutdown` in `server.js`:
- It goes through the same Host, Origin and `Sec-Fetch-Site` checks as every API, and needs `Content-Type: application/json`.
- The body may contain only an optional Boolean `force`; anything else returns 422.
- Any method other than POST returns 405, a foreign Origin returns 403, and a wrong Content-Type returns 415.

409 job guard: without `force:true`, the server answers 409 `{error, activeJobs}` while either kind of long job is active:
- an IGN offline corridor download in state `running` ("Téléchargement satellite IGN hors connexion"); paused, partial, cancelled and complete jobs do not block;
- an AROME GRIB update job that is not `ready` or `error` ("Mise à jour GRIB AROME", with the current file name when known). Wind extraction jobs only read local data and do not block.

Otherwise the server answers 202 `{"shuttingDown":true}`. A later shutdown request while stopping also gets 202 and does not start a second shutdown.

Once the 202 response has finished, the server shuts down:
- `server.close()` and `server.closeAllConnections()`;
- cancels the IGN offline job (successful tiles are kept);
- clears the AROME hourly cleanup interval with the new `arome.close()`;
- closes the IGN MBTiles database;
- closes the Météo-France persistent Chromium context with the new `meteoFranceAuthenticator.close()`, if one was opened.

SOFIA launches and closes its own browser for each request, so the server owns no SOFIA browser. Then it logs `LoloNavLog arrêté depuis l'application.` and calls `onShutdown`. A hard timer (5 s by default, `shutdownTimeoutMs`) calls `onShutdown` anyway if a resource hangs. `onShutdown` is called at most once.

`createServer()` accepts `onShutdown` (default no-op) and `shutdownTimeoutMs`. Only the `require.main === module` block passes `() => process.exit(0)`, so tests never exit their process.

`Start-MyNavByLolo.bat` now starts the server with `cmd /c "node server.js"` instead of `cmd /k`. The minimized server window therefore closes when node exits.

`test/app-shutdown.test.js` covers the endpoint and the client flow:
- Endpoint: 405, 403 (Origin and cross-site), 415 and 422; 202 with a single `onShutdown` call and the server no longer listening; concurrent requests; the hard fallback.
- 409 job guard: real IGN offline and AROME update jobs held pending by mocked fetches; a paused IGN job does not block; `force:true`.
- Client, with DOM stubs: cancel, 202 message and `window.close()`, 409 confirm and force, declined warning, and HTTP or network errors shown in `#status`.

# LoloNavLog technical context and working instructions

## CODEX-089 - Restore the SIA PDF print callback and await map readiness (2026-11-22)

The intermittent `renderVisibleMap is not defined` error was a missing named import in `js/app.js`. `renderVisibleMap()` remains exported by `js/map-print.mjs` and the PDF print builder called it, but the import list had been refactored for satellite printing and CODEX-088 annotations without retaining that binding. Satellite output used a different renderer, which explains why the failure depended on selected background and cached preview state. The PDF callback is now explicitly imported from the shared map-print module.

Both PDF and satellite print builders now pass through `ensurePrintMapReady()`: they await the application `mapLoadPromise`, require the SIA `pdfPage`, await PDF operator-analysis initialization and active PDF tile renders, then verify the analysis before dispatch/rendering. This makes an early PRINT selection wait for the default PDF setup instead of racing startup or competing with an in-flight PDF.js tile render. A rejected operator-analysis initialization clears its cached promise and derived state, allowing a later render/preview attempt to retry; errors continue to surface through the print composer's visible document-error UI. The static HTML still selects **Carte aviation PDF**, and an absent saved background preference still resolves to PDF. PRINT selects the SIA map explicitly as PDF regardless of the interactive map background; the separate IGN and named PDF-profile items retain their explicit renderer choices. CODEX-088 per-map time, POI and magnetic-course annotation selections remain keyed to their owning map and are passed through unchanged.

`test/print-renderer-wiring.test.js` runs the extracted application map builders through the real `PrintCompositionState` and background dispatcher. It covers fresh PDF output before any satellite initialization, delayed startup readiness, SIA/IGN/SIA rendering, failed-preview retry, and CODEX-088 annotation selection. `test/map-print.test.js` still exercises the PDF renderer itself. Browser preview verification was attempted with the local Chromium harness but could not launch (`spawn EPERM`); visual confirmation still requires a browser-capable environment.

## CODEX-088 - Independent annotations for every printed map (2026-11-22)

Each map choice in PRINT now owns three independent child selections: **Marques de temps**, **POI**, and **Cm — Cap magnétique**. This includes the active main map, each saved SIA/PDF filter profile, and the separate IGN satellite map. Unchecking a map disables its children without clearing their selections. PDF filter-profile items always use the aviation PDF renderer, and the satellite item always uses IGN; each item passes its own annotation key to the existing shared map builder.

Timing marks default on to preserve the prior route overlay behavior. POIs default off, as did the former combined PRINT POI checkbox. Cm defaults off. PRINT selections were session-only and there was no saved global POI print preference to migrate; the composer still converts a legacy in-memory `pois` selection into per-map POI keys when encountered. No application POI records or visibility preferences are changed. The POI renderer continues to use the shared eligibility path, including global visibility, category and per-record filters, route corridor filtering, and the owning renderer's PDF calibration or IGN geographic projection.

Timing marks reuse `routeTimeMarkers()` outputs and the established `timerTickGeometry()` for PDF. Satellite marks project the timer's canonical PDF map point through the existing geographic calibration and active Web Mercator renderer, rather than interpolating a screen-space approximation. Cm labels use each leg origin's already-calculated `magneticHeading`, the same value shown as CM in the navigation UI, rounded and formatted as `Cm 245°`; invalid values are omitted. Labels are placed near the projected leg midpoint and their font, halo, and offset compensate for print scale.

The composition order is background, navigation route and waypoints, selected timing marks, selected eligible POIs, selected Cm labels, then required IGN attribution. Optional annotations never remove route or waypoint geometry. Preview and final print share the same generated document. Tests in `test/print-composer.test.js`, `test/map-print.test.js`, `test/satellite-print.test.js`, and `test/print-renderer-wiring.test.js` cover defaults, migration, owner-specific selection/cache invalidation, projected timing marks, reused Cm values, invalid Cm omission, and renderer wiring. Chromium visual acceptance could not be completed: the manual harness could not find its expected `DevToolsActivePort` file (`ENOENT`) after starting the browser process.

## CODEX-087 - Preserve the geographic viewport across PDF/IGN changes (2026-11-22)

The route background lifecycle hid the PDF map and changed `#viewer` from scrolling overflow to `overflow:hidden` for satellite. The PDF restore callback then called `renderMap()` without a center, although the browser could already have clamped its scroll position; no geographic viewport was restored. In the other direction, `ensureRouteSatelliteMap()` only read the PDF viewport when creating the satellite renderer. Later PDF pan/zoom changes were not transferred if that renderer already existed, so switching back to IGN could show a stale view.

The invariant is: **switching map backgrounds must preserve the current geographic viewport; it must never implicitly reset the map position or force recentering on the navigation.** Before a ROUTE/CARTE switch to IGN, the current PDF viewport center is converted through the calibrated `pdfToGeographic()` transform, and PDF ground scale is converted to the local Web Mercator zoom at that latitude. This view replaces the satellite renderer's center/zoom even when the renderer already exists. Before switching back, the current satellite center/zoom is inverted through `geographicToMap()`, converted to an equivalent PDF zoom using the local affine scale, and supplied to `renderMap({ centerPdf })`. PDF zoom and map/page limits are applied explicitly; if they cannot preserve the calibrated center, the transition is rejected with a visible status and the previous background remains selected.

Only the viewport center must be inside reliable calibration to transfer. The four PDF viewport corners are also checked; if some visible area falls outside the calibrated quadrilateral, the center and best available scale are retained and a visible status identifies that coverage limitation. Zero-sized/hidden viewport dimensions are rejected rather than replaced with defaults. This uses the current view in both directions, so route loading remains the only automatic route fit; manual pan and zoom take precedence afterward. It does not alter route coordinates, PDF filters, POI state, tile cache, or print rendering. The PDF renderer's existing `renderVersion` guard continues to discard stale asynchronous work.

`js/route-map-viewport.mjs` contains the calibrated center/scale conversion and is explicitly served by `server.js`. `test/route-map-viewport.test.js` checks real SIA calibration center/scale transfer, different viewport dimensions, repeated transitions, manual views, calibration/page boundaries, zero-size viewports, render ordering and non-mutation. `test/route-map-background.test.js` retains lifecycle and waypoint-drag checks. Browser visual verification was attempted but local Chromium launch failed with `spawn EPERM`; manual pan/zoom, marker alignment and repeated switching still need visual confirmation in a browser.

## CODEX-086 - Select the requested background per print map section (2026-11-22)

The confirmed background-selection defect was in `buildComposedMap()`: its early satellite-mode branch dispatched every map item to `buildComposedSatelliteMap()`, including the two saved PDF filter-profile items. Consequently, selecting all three PRINT options while the interactive map used IGN imagery produced three satellite documents. `orderedPrintDocuments()` now gives the independent satellite item an `ign-satellite` identity and the SIA and saved PDF filter-profile items an `aviation-pdf` identity; `resolvePrintMapConfiguration()` resolves that identity before `renderPrintMapSection()` dispatches to the corresponding existing renderer. PRINT background choices are independent of the interactive map choice.

IGN output continues through the existing temporary geographic renderer, cache-backed tiles, tile readiness/coverage checks, and geographic route/POI overlay. Both profile cards always use the existing PDF.js page and filter pipeline, independent of the active interactive background. Each profile builds a private filter state from the current PDF operator analysis; it does not change the active controls or persisted profile. If satellite mode is active, the PDF card receives a route-fitted PDF page plan and a fresh PDF-coordinate navigation overlay, rather than satellite screen geometry. PDF POIs use the existing geographic transform projected through that same plan. Route legs have explicit no-fill geometry. Generated map documents carry `data-map-background`, and PDF profile documents also carry `data-pdf-filter-profile`, making output-source checks possible.

`test/print-composer.test.js` exercises all seven combinations of IGN, SIA and sans-aero with both interactive backgrounds and checks source dispatch and the two profile identities. `test/map-print.test.js` checks route fitting and the unfilled, zoom-aligned PDF overlay plus the generated document's renderer-source metadata. `test/satellite-print.test.js` checks renderer dispatch and source identity alongside the tile-readiness and composed-output cases. Preview and final print use the same composed document result. Browser visual verification was attempted with `test/manual-satellite-browser.cjs` but Chromium launch failed with `spawn EPERM`, so the actual preview appearance still requires browser verification; unit and source-specific checks do not establish visual acceptance.

## CODEX-084 - Correct satellite print composition and tile readiness (2026-11-22)

**Map backgrounds are interchangeable rendering layers. Navigation legs, waypoints, POIs and other geographic annotations must remain independent of the selected background and must never be baked into cached satellite tiles.** Satellite print renders the IGN tile layer into its own background canvas first, then composes route legs, waypoint markers and labels, eligible POIs, and IGN attribution in a separate SVG overlay. All route and POI points use the same temporary Web Mercator renderer, fitted to the calibrated route. POIs are appended above route content only when **Afficher les POI** is selected and continue to use `poisForCurrentRoute()` plus shared `visiblePoiMarkers()` category, global and record eligibility.

The black route polygon was caused by drawing satellite print paths into a detached SVG without an explicit `fill`. The normal attached map CSS supplied `fill:none`, but the detached path had SVG's default black fill; the print clone then retained that fill. `appendSatelliteRouteGeometry()` now emits explicit `fill="none"`, route strokes, line widths and rounded joins. Closed routes remain open SVG paths composed of connected line segments. Satellite print cloning preserves those stroke/fill colors instead of applying the monochrome PDF overlay treatment. Background canvases are separate and drawn before the SVG overlay.

The missing-image failure path was also confirmed: switching from an active satellite map to PRINT captured the tile DOM synchronously, without waiting for fetch completion or image decode; the capture silently skipped incomplete images. The main map's satellite print now goes through the route-fitted satellite builder rather than capturing the interactive viewport. Its temporary renderer waits for every tile covering the print viewport to finish loading and decode, detects tile rows outside advertised IGN coverage and failed/undrawable images, and refuses to produce a map document if any required tile is unavailable. The print composer shows the resulting builder error. Existing imagery is requested through the same cache-first `/api/ign/tiles` path; no second cache or explicit refresh is introduced. Extremely broad routes that cannot fit at supported zoom 6 are rejected rather than cropped. The independent unchecked **Carte satellite IGN** checkbox and **Afficher les POI** selection behavior remain intact.

`test/satellite-print.test.js` now checks closed-loop SVG line geometry and print-clone fill/stroke behavior, background-before-overlay compositing, attribution, eligible POIs, route fitting and antimeridian handling, refusal to crop overbroad routes, and tile-readiness failure. The specific white gaps in a user's output cannot be visually reproduced without browser launch and the corresponding live/cache tile responses; the confirmed code path that silently omitted pending or failed tile images is fixed by the readiness gate. Browser verification remains subject to the local Chromium `DevToolsActivePort` launch failure. Run relevant satellite-print, print-composer, served-HTML and map-print tests plus `git diff --check` after future changes.

## CODEX-082 - Include eligible POIs in IGN satellite printing (2026-11-22; checkbox and extent correction)

PRINT exposes an independent, unchecked **Carte satellite IGN** document alongside the explicitly selected **Carte SIA + navigation** and saved PDF filter-profile maps. It is registered as `satelliteMap` in the print composer and is selected independently of the SIA map and interactive PDF/satellite background. The selected item creates its own satellite section using the same composed-document path for preview and final print.

The independent satellite print creates a temporary offscreen geographic renderer and fits all calibrated navigation route points into a print-sized view. The rendering/readiness correction in CODEX-084 routes both the independent satellite item and the main-map item (when satellite is the active background) through this renderer. It waits for decoded tile coverage and reports missing imagery rather than capturing only the current viewport. The renderer is destroyed after the composed raster is built, leaving the user's active map, pan/zoom, background preference, route and POI settings unchanged. A route without complete valid geographic calibration produces a visible print-composition error instead of a fabricated map.

As of CODEX-088, each map document has its own POI annotation checkbox; the former combined **Afficher les POI** print option was removed. Printed POIs use the shared `visiblePoiMarkers()` eligibility/projection path used by `createPoiOverlay()`; the active route-corridor selection still comes from `poisForCurrentRoute()`. Global display, category and per-record visibility and the owning map's geographic projection drive marker positions. Symbols and names share the route/waypoint SVG so alignment is retained.

Focused regression coverage in `test/satellite-print.test.js` and `test/print-composer.test.js` verifies independent satellite selection without the main map, route fitting including antimeridian routes, POI eligibility and visibility, projected marker position/symbol/name, and composition. `test/satellite-served.test.js` checks the actual HTTP-served checkbox ordering and unchecked default, plus the served composer module. The local server serves `/` and `/index.html` from the workspace `index.html`; restart an already-running server before checking its in-memory response. Browser automation remains subject to the documented Chromium launch limitation (`spawn EPERM`).

## CODEX-081 - Copy GPS from the map context menu (2026-11-22)

The shared map context menu includes **Copier GPS** alongside waypoint, POI and measurement actions. The menu controller captures the validated WGS84 latitude/longitude at the original right-click, and the copy click uses that captured value even if the map is panned afterward. PDF views use the existing calibrated PDF-to-geographic resolver; ROUTE and AROME satellite views use the active geographic renderer's screen-to-geographic projection. Unavailable or invalid coordinates disable the action.

`formatGpsCoordinates()` validates geographic bounds and formats latitude first as decimal degrees with six places and a dot separator. `copyGpsCoordinates()` writes only `latitude, longitude` through `navigator.clipboard.writeText()` and falls back to a temporary selected textarea with `document.execCommand('copy')`. The menu shows success only after a copy succeeds; copy failures remain visible as errors. This action does not alter route, waypoint, POI or measurement state.

Focused coverage is in `test/map-context-gps.test.js`, `test/map-interaction.test.js`, `test/map-context-geo.test.js`, and `test/poi-integration.test.js`; the manual map-measurement harness now identifies unavailable actions by ID so extra menu entries do not change its assertion. Browser clipboard acceptance depends on browser clipboard permissions; the local unit coverage injects clipboard and fallback outcomes.

## CODEX-079 — Keep the IGN map selection available without a PDF catalogue (2026-11-21)

The shared **Fond** selector is part of the top toolbar, so it is available from CARTE, ROUTE and AROME. It was placed after several toolbar controls in a fixed-height, single-row header while the page hides overflow, which could put it outside a narrow application's visible area in every domain. It now appears immediately after the application name and does not shrink.

The confirmed value reset was in `selectMap()`: the AROME view registered its listener on the shared selector but handled events even while AROME was inactive. On a Satellite change, it had no map context or catalogue, `setSatelliteMode(true)` failed, and the fallback assigned `''`. The later app-level listener then persisted PDF because it read the emptied selector. The AROME handler now ignores changes while inactive and retains Satellite changes made during AROME's asynchronous initialization until the calibrated map context is ready. The PDF option is explicitly selected in the static HTML, and AROME's rebuilt selector remains enabled if its PDF catalogue is empty.

Satellite/PDF selection continues through the existing shared preference and renderers, including IGN cache, route/waypoint and POI overlays, AROME wind display, refresh button, and offline preparation panel. No second renderer or cache was added. `test/arome.test.js` reproduces the reset before AROME activation and during delayed initialization, then checks actual select value, satellite renderer activation, PDF restoration, retained route/wind overlays, and no extra GRIB requests. `test/satellite-served.test.js` checks the actual HTTP-served HTML and assets. Browser automation remains unavailable here because Chromium launch fails with `spawn EPERM`.

`test/satellite-served.test.js` starts the actual local HTTP server and checks its served toolbar, map catalogue, selector wiring, AROME asset and offline controls. Browser automation could not launch bundled Chromium in this environment (`spawn EPERM`); a running user server was not available for stale-instance inspection.

## CODEX-078 — Separate navigation calculations and fuel estimate in PRINT (2026-11-21)

The existing **IMPRIMER** composer now offers independent **Calculs de navigation** and **Devis carburant** checkboxes. Navigation controls include the existing navigation-calculation section: current inputs, each route branch's distance, RV/CV/CM, wind solution, ETE, navigation fuel, total navigation and its audit. Devis carburant controls the existing fuel-plan and takeoff-mass sections. The navigation worksheet's per-leg and total consumed-fuel values remain part of navigation calculations; the separate planned fuel estimate and mass summary are controlled by Devis carburant.

The two values are transient selections in the existing print-composer session; no print preference storage existed. Both default unchecked, matching the former combined worksheet checkbox. There is no persisted combined preference to migrate. The existing selected worksheets remain one portrait calculation document, with the selected sections kept in their original order and normal page flow. Preview, the composer iframe's final native print, and the native PRINT path all consume the same selected composed document. Excluded sections are removed before composition, so their content cannot leave spacing or force an empty page. Other document options and all navigation/fuel formulas, data, units, values, and route behavior are unchanged.

Focused checks cover all four navigation/fuel combinations, independent selection, section removal and shared-document composition. `node test/print-composer.test.js` and `node test/calculation-worksheet.test.js` pass when run directly. The worksheet sidebar assertion accommodates the concurrent POI domain between CARTE and CALCULS. The Node worker test runner remains unavailable in this sandbox (`spawn EPERM`).

## CODEX-077 — Create a POI from the map context menu (2026-11-21)

The existing empty-map right-click menu keeps **Créer un waypoint** and adds **Ajouter un POI ici**. One context-menu controller serves ROUTE/CARTE PDF, ROUTE satellite, AROME PDF, and AROME satellite. It resolves and copies WGS84 coordinates when the right-click opens the menu; changing the map before choosing the action cannot change the captured position. If coordinates are unavailable or invalid, the POI action is disabled and the menu explains why.

PDF clicks use canonical scale-1 map coordinates from the current rendered map rectangle and zoom, then the existing `pdfToGeographic()` calibrated transform. Extrapolated or invalid results are rejected. Satellite clicks use that active geographic renderer's `screenToGeo()` result; when the click also lies within the calibrated chart, its PDF point is round-trip checked for the preserved waypoint action. Satellite POIs retain the renderer's exact WGS84 coordinate even when a calibrated PDF waypoint point is unavailable.

Choosing the POI action selects the existing POI domain and calls `openCreateForm()` on the mounted POI view. Its existing form receives latitude/longitude while retaining name, category, description, visibility, validation and API submission. Saving continues through `/api/pois`; the normal refresh updates the POI list and existing `onPOIsChange` overlay synchronization displays the marker immediately. Cancel hides the form without an API write. The action does not change waypoints or navigation calculations, request GRIB data, or explicitly reload satellite tiles. `js/map-context-geo.mjs` is included in the Node server's static allowlist.

Focused checks: `test/map-interaction.test.js` covers waypoint-action preservation, right-click capture on the regular PDF path, deferred action after map movement, route immutability and invalid-coordinate disabling; `test/map-context-geo.test.js` covers calibrated PDF positions across zoom/pan, satellite `screenToGeo()` conversion, calibration round-trip and invalid geography. `test/poi-integration.test.js` checks all viewer integrations, POI form reuse, cancel/no-write wiring, list refresh and map-overlay synchronization. `test/poi.test.js` covers validated creation and persistence, POI marker projection/display, and the existing API. A follow-up connected the ROUTE/CARTE PDF menu target to the geographic resolver; without that binding the PDF target supplied only waypoint PDF coordinates, leaving POI coordinates empty. The real-browser map interaction harness was attempted, but bundled Chrome did not create its temporary `DevToolsActivePort` file, so browser acceptance across the five supported viewer cases remains unverified here.

## CODEX-073 — POI menu and map overlay integration (2026-11-21)

The **POI** domain mounts a local WGS84 landmark catalogue backed by `/api/pois` and ignored `nav/poi/pois.json`. Records have stable IDs and category/name/coordinates/description/visibility/timestamps; writes validate the collection, use a lock, fsync a temporary file, then atomically replace the catalogue. The panel provides CRUD, search, category filters, independent global/category/per-record visibility, selection, JSON import/export, and map centering. Browser display preferences remain in their own localStorage key.

POI markers overlay ROUTE PDF, ROUTE satellite, AROME PDF, and AROME satellite. PDF projections use the existing geographic transform and round-trip through `pdfToGeographic()` to reject extrapolated or mismatched calibration. Satellite overlays use each map instance's `geoToScreen()` projection. The optional route corridor defaults to 20 km per side and filters display through great-circle route-segment distance; it does not change stored routes or POIs. POI catalogue, filter, and visibility changes update marker layers without requesting GRIB data or refreshing satellite imagery. Data can be transferred as validated `mynavai-pois` version 1 JSON. `node test/poi.test.js` covers model, store, API, corridor, and marker behavior with temporary storage fixtures.

## CODEX-070 — IGN BD ORTHO satellite background and persistent cache (2026-11-21)

The existing global **Fond** selector now offers **Satellite — IGN** alongside the aviation PDF. Its preference is `lolonavlog.map-background.v1` in browser `localStorage`; the AROME PDF-filter profile remains in its own existing key and selecting satellite does not rewrite that profile or any route. The original PDF.js renderer, `js/pdf-tile-renderer.mjs`, and saved route representation remain the PDF-mode path. Satellite mode is an additive geographic renderer in `js/geographic-map.mjs` with a small local Web Mercator adapter in `js/satellite-map.mjs`; it uses the same fixed-size tile grid in ROUTE and AROME and does not use PDF.js to paint imagery.

The live IGN WMTS GetCapabilities response was read from `https://data.geopf.fr/wmts?SERVICE=WMTS&VERSION=1.0.0&REQUEST=GetCapabilities`. The selected layer is `HR.ORTHOIMAGERY.ORTHOPHOTOS`, titled “Ortho 20 cm”; the layer abstract identifies BD ORTHO V3, and its linked matrix set is `PM_6_19`, `EPSG:3857`, tile size 256×256, JPEG, matrix identifiers 6 through 19. The server validates the layer-advertised row limits at each zoom and applies WMTS KVP parameters (`TILEMATRIXSET=PM_6_19`, `TILEMATRIX=z`, `TILEROW=y`, `TILECOL=x`); it is not assumed to be a generic XYZ endpoint. A real HEAD request for the Montpellier-area z=13 tile (column 4184, row 2991) returned HTTP 200, `image/jpeg`, 23,856 bytes, and `Access-Control-Allow-Origin: *`. GetCapabilities and this tile request required no API key. The app fetches only this fixed IGN origin from its localhost Node server, so browser CORS is not needed for tile delivery.

The exact BD ORTHO dataset is listed under Licence Ouverte / Open Licence 2.0. This permits reuse and local retention subject to the licence’s source attribution requirements. The persistent store is `runtime/ign-satellite/bd-ortho.mbtiles` (SQLite/MBTiles, ignored by Git), keyed by zoom, column, TMS row and fixed dataset/matrix metadata. Browser XYZ rows are inverted only at the MBTiles boundary. New visible tiles are requested cache-first through the local server; four upstream requests may run concurrently, identical in-flight requests are shared, failed requests receive a one-minute retry delay, and validated JPEG tiles are committed transactionally. Existing tiles remain on refresh failure. `MYNAV_IGN_CACHE_LIMIT_BYTES` configures the default 5 GiB storage ceiling. No time-based refresh or eviction runs. The visible-map refresh button posts only the current viewport tile list; it does not request weather or other areas. Cache size and tile count are shown while satellite mode is active. A cache miss during an outage appears as a clearly marked blank tile, while cached images remain available.

Route points are converted from their existing PDF coordinates through `pdfToGeographic()` and projected to Web Mercator for display. Points outside the calibrated quadrilateral are omitted rather than extrapolated. Satellite waypoint editing is disabled; routes are still stored as PDF coordinates. PDF-to-satellite center and approximate scale are derived from the current local affine calibration. In AROME, the same geographic renderer is used while the existing route and wind SVGs are drawn in screen coordinates. Wind samples remain spaced at 52 CSS pixels and read the already loaded geographic wind grid. Switching backgrounds only rerenders the map; it does not call the GRIB catalogue, download, cleanup, authentication or extraction paths.

The service layer advertises a broad WGS84 bounding box and the product covers France and overseas territories with restricted/confidential zones and possible missing imagery; a tile response does not provide the aerial acquisition date. The UI therefore identifies the imagery as aerial and not real time, retains IGN attribution offline, and does not label local download time as photo date. Exact acquisition/edition display would need a geographic join to IGN’s date-of-aerial-imagery data. The local affine calibration is intended for its existing chart region; route points beyond its control quadrilateral remain undisplayed. This tile cache can later back a tablet package/import flow because MBTiles and tile identity do not depend on a Windows path. CODEX-071 adds route-corridor estimation and preparation using 20 km per side by default; the separate full corridor behavior and limits are documented below.

Focused tests cover the verified fixed source and addressing, Web Mercator projection, MBTiles TMS row identity, cache persistence/restart, hit reuse, request deduplication, manual refresh failure preservation, response validation, localhost API restrictions and storage limits. The browser acceptance harness is `test/manual-satellite-browser.cjs`; this execution environment returned `EPERM` when Playwright tried to launch the bundled Chrome, so actual visual browser acceptance was not completed here.

## CODEX-071 — Route-corridor offline satellite preparation (2026-11-21)

The IGN satellite menu now includes **Préparer la carte hors connexion**. It uses the current effective navigation order, converts every PDF waypoint through the existing `pdfToGeographic()` local affine calibration, and rejects the complete request if a point is missing, invalid, or outside the calibrated quadrilateral. No route file or schema is changed. A single valid waypoint is supported as a circular point buffer. The default corridor is 20 km on each side; presets are 5, 10, 20, and 30 km, and custom widths from 1 to 100 km are accepted and saved in browser local storage.

The server constructs a route-local equirectangular metric plane using the mean Earth radius and `cos(mean latitude)` for east-west scaling. Longitudes are unwrapped across ±180°. Rounded endpoint caps are part of the distance-to-segment buffer; turns and overlapping legs are covered by the union of those buffers. This local calculation is intended for regional routes and has less than approximately 0.4% projection distortion within the existing calibration's 10° validity. Extremely broad selections are rejected. Candidate tiles are found from the buffer envelope, then each WMTS tile footprint is edge-densified to at most 2 km per sample and tested against the actual route segments and corridor radius. Only intersecting cells are retained, de-duplicated by z/x/y, and checked against the IGN `PM_6_19` row limits. Columns wrap at the antimeridian. This is not a rectangle fill.

The UI defaults to zooms 10–12 and lets users choose a contiguous zoom range from 6 to 19. Estimation is local and does not request imagery: it counts valid cached tiles using the existing JPEG validator, counts missing tiles, estimates transfer from cached per-zoom image averages (or the 23,856-byte validated Montpellier tile sample recorded for CODEX-070), and compares estimated image data against remaining capacity. Tile sizes vary, so the displayed amount remains an estimate. Database/WAL/file overhead is not included in that image-byte estimate. The 5 GiB default limit remains enforced on actual tile data during each save. Existing valid tiles are reused and never refreshed by corridor preparation; the independent visible-map refresh remains explicit.

After the user confirms the download, one in-memory job schedules up to three corridor requests through the existing cache queue (whose shared upstream limit is four). It reports cached, newly downloaded, failed, remaining and transferred-byte counts. Pause stops scheduling; in-flight requests finish safely. Resume retries failed tiles and continues queued tiles. Cancel stops additional scheduling and keeps successful tiles. After application restart, a new estimate/start recomputes the deterministic tile list and reuses saved imagery. Failed tiles can be retried by starting again. Storage exhaustion pauses scheduling and preserves completed data; after space is available the user can resume. Whole-route coverage reports **Pas téléchargé**, **Partiellement disponible**, or **Disponible hors connexion** from exact cached tile validation for the specified width and zooms. Missing rendered tiles keep the existing placeholder behavior, while route overlays and AROME wind data follow their existing local paths.

The store remains the same portable MBTiles file with IGN layer, matrix, zoom, bounds, and attribution metadata. A future tablet transfer can export/copy this MBTiles package and import it with a compatible reader; this Windows app does not currently implement export, transfer, cloud sync, or a tablet reader. Attribution remains visible in satellite mode. Calibration accuracy and coverage still depend on the saved chart controls; this task does not extrapolate beyond them.

Focused tests use temporary MBTiles databases and mocked JPEG responses. They cover corridor/endpoint geometry, metric longitude scaling, width/zoom validation, WMTS limits, deterministic/deduplicated tile identity, antimeridian wrapping, estimate/cache reuse, download progress, pause/resume/cancel, and localhost estimate/start/coverage endpoints. No real MBTiles cache is used by these tests.

## CODEX-068 — Saved CARTE PDF profiles in AROME (2026-10-11)

## CODEX-068 — Saved CARTE PDF profiles in AROME (2026-10-11)

AROME now exposes a **Profil de carte** selector backed by the same `GET /api/pdf-filter-profiles` catalogue and per-profile GET endpoint used by CARTE. It displays saved profile names and loads each profile through the server's existing validated profile reader. AROME owns its selected profile independently and persists only its filename in `localStorage` under `lolonavlog.arome.pdf-filter-profile.v1`; CARTE controls and ROUTE rendering state are not changed. On first use it chooses the valid saved `carte SIA` profile when available, otherwise a complete/default PDF state. Missing profiles reconcile to that preferred profile or the complete default; malformed selections are rejected while the prior valid AROME state remains applied. A temporarily unavailable catalogue leaves the last in-memory filter intact.

The app's `getMapContext` builds AROME's `operationsFilter` with the same `createDetailedPdfOperationsFilter()` and shared PDF operator analysis used by CARTE, and supplies `detailedPdfFilterSignature()` as tile identity. This removes the former raster-only filter and keeps image, vector, text, fill, stroke, aviation annotation and airspace visibility governed by the selected saved state. Selecting a profile rerenders only the AROME base tiles; it retains zoom/pan and does not re-request or redraw wind data or navigation overlays. The existing public AROME workflow, forecast/pressure controls, and GRIB code remain unchanged.

The shared tile renderer now checks whether each cached resource is mounted in the host for its requested view. It reparents the same cached canvas when ROUTE and AROME exchange ownership, updates the entry's active spec, and mounts an asynchronously completed render into the latest requested host. Tile keys continue to include document, page, zoom, tile position, size and effective filter signature, so incompatible PDF appearances do not share tiles. Cache budget, eviction and task cancellation remain in place; identical PDF tiles can be reused without another canvas render.

Focused browser-DOM tests cover catalogue names, immediate independent profile selection, persistence across controller recreation, malformed-profile fallback, unchanged route/wind nodes and no weather request on profile change. Filter tests exercise the shared operation-filter semantics; tile tests cover different profile identities and ROUTE→AROME→ROUTE remounting with one render. The focused suites passed: `test/arome.test.js` (25), `test/pdf-tile-renderer.test.js` (13), `test/pdf-detailed-filter.test.js` (7), `test/pdf-filter-profiles.test.js` (2), and `test/sidebar-domains.test.js` (8). The updated real-PDF/PDF.js browser harness passed with bundled Chrome: it loaded six ROUTE tiles, mounted six AROME tiles, switched between both saved profiles, verified their rendered tile pixels differ, retained route and 304 wind-barb SVG nodes, issued no wind request during profile changes, and restored ROUTE tiles after switching back. At the same 871,563 CSS-pixel viewport area, three zoom steps (0.8×, 1.25×, 1.25×) produced 304, 323 and 320 barbs (densities 0.000349, 0.000371 and 0.000367 barb/CSS px²; within 6.3%). ROUTE was ready in 34.2 s; AROME's mocked wind response was ready in 0.85 s and the initial PDF tiles completed in 19.5 s. Browser console errors were absent. The visual test uses the actual local PDF and PDF.js renderer but synthetic wind samples; it does not verify live GRIB winds or perform a pixel-by-pixel CARTE-versus-AROME screenshot comparison. No production GRIB download or update request is made by profile selection; the harness intercepts local cleanup.

## CODEX-066 — Shared ROUTE map rendering in AROME (2026-10-11)

Source inspection found one ROUTE chart (`/maps/marseille-2026.pdf`, page 3), loaded once at startup. ROUTE had no map catalogue, selector or persisted map choice. ROUTE and AROME already called the same `createTileRenderer()` module, but each created an independent renderer and cache: ROUTE used the default 150 MiB budget, while AROME used 48 MiB. ROUTE scroll only updates the visible tile plan; AROME synchronously ran a full viewport render on each scroll, rebuilding the route SVG and all screen-grid wind-barb SVG nodes. AROME zoom also rendered twice around its scroll adjustment. On entry, it rendered once before route fitting, then rendered both fit iterations and the final centered viewport, so obsolete zoom contexts could queue/cancel PDF work. The visible-region GRIB request is debounced and runs only when a pan/zoom leaves cached geographic coverage; it is not the per-scroll bottleneck.

AROME now sends tile requests through ROUTE's existing renderer instance and cache. Tile canvases mount into the active view's layer, and document/page/zoom/filter keys keep ROUTE's full chart distinct from AROME's raster-only base. Both views use the same PDF.js page and tile lifecycle, with the shared 150 MiB budget. AROME scroll updates are coalesced to one animation frame and skipped when the painted scroll position has not changed. Route fitting now lays out and remeasures without rendering intermediate zooms; only the final centered viewport asks for PDF tiles. Zoom resizes/anchors first and requests tiles once. Forecast-hour and pressure updates continue to repaint only the weather SVG. No GRIB extraction, decoding, download, cache or cleanup code was changed.

`GET /api/maps` lists local PDF assets from the ROUTE static allowlist, with page and calibration status from each matching `<map>.calibration.json`. The AROME selector uses that response rather than a second hardcoded filename list. At this revision, the app's existing ROUTE loader still supports only its one fixed chart; map selection is therefore that single shared chart. ROUTE had no map selection persistence to reuse. Additional maps need a ROUTE document/page loader before they can become selectable. Missing/invalid geographic calibration does not prevent the PDF display, but AROME suppresses route/wind positioning and explains that calibration is required.

AROME route waypoints arrive with the existing map's geographic coordinates and are projected into the selected map with that map's `geographicToMap()` calibration before SVG drawing. Wind requests remain geographic and use the existing map transform for screen-space sampling, 52 CSS-pixel barb spacing, clipping and validity checks. Geographic viewport bounds are still checked after pan/zoom; only uncovered valid regions request additional local extraction. Changing forecast hour or pressure level does not update the base-map tile renderer.

`test/manual-arome-shared-renderer.cjs` is a browser harness for the real local PDF and actual PDF.js tile/SVG pipeline. It mocks weather responses and intercepts `POST /api/arome/cleanup`, so it does not access the GRIB cache or public download/authentication routes. It checks tile-layer reuse, SVG route/barbs, zoom density, pan coverage, forecast/pressure refresh, browser errors and ROUTE viewport/overlay restoration. In the final run, ROUTE mounted 6 tiles, AROME mounted 9 before interaction and 16 after, and AROME drew 304 barbs initially. Three zoom steps (0.8×, 1.25×, 1.25×) produced 304, 323 and 320 barbs over the same 871,563 CSS-pixel viewport area: measured densities were 0.000349, 0.000371 and 0.000367 barbs/CSS px² (within 6.3%). ROUTE became ready in 34.0 s; AROME reached its mocked wind-ready state in 0.63 s and all initial visible PDF tiles in 22.6 s. AROME used the already loaded PDF page, while ROUTE timing includes cold PDF setup, so these are not an apples-to-apples latency comparison; individual pan/zoom latency was not timed. The browser test did confirm cached tile-layer handoff, a newly requested crop after panning outside coverage, and no download/auth routes. The source and browser checks support the cache/redraw diagnosis, but do not establish real-GRIB processing time. Actual visible wind values in that browser harness are synthetic, not GRIB-derived.

## CODEX-065 — Expire AROME cache groups and show forecast availability (2026-10-11)

The previous AROME cache retained every published IP1 package indefinitely, and the period selector treated each remote catalogue item as a fresh transfer even when a validated package for that same run/group was already available. Local slider hours also included forecasts whose UTC validity had passed. Cleanup now runs only on AROME entry (`POST /api/arome/cleanup`) and on an unreferenced hourly server timer. It is serialized with wind extraction and transactional updates by the provider's existing queue. The expiry instant is the run time plus the group's final forecast hour plus three hours; the final hour comes from the official IP1 group metadata, while legacy files additionally require a matching download receipt and wgrib2 inventory. Staging directories, unknown folders/files, fallback data, symlinks, malformed/unverifiable legacy files, and busy files are retained. Expired active-manifest entries are atomically removed before their files, so a failed manifest switch leaves the old dataset intact and a failed unlink leaves only an unreferenced file for a later retry.

The local slider catalogue now exposes only forecast hours at or after the current UTC hour. While the panel is open, one browser timer runs at the next UTC hour boundary and trims past slider values locally; it makes no periodic HTTP requests. Download options label each current-run group as downloaded, not downloaded, expired, or invalid after checking local managed packages; expired groups cannot be selected. Update reuses complete validated local groups, rejects expired requests, and reports transfer totals from missing groups only. Opening AROME runs the local cleanup before refreshing the slider and extracting wind; this endpoint performs no remote catalogue or GRIB request. AROME update remains the explicit public-download action. Cleanup tests build disposable managed and unmanaged files under OS temporary roots; they never point to or delete the application's runtime cache. The tests verify exact expiry, active-manifest reconciliation, legacy metadata/inventory matching, preservation of unknown and staging files, availability labels, and current/future slider hours. No actual production cache file was cleaned as part of this change.

## CODEX-064 — Restore missing AROME wind barbs (2026-10-11)

The disappearance was a client rendering exception, not missing GRIB fields, invalid coordinates, stale requests or overlay clipping. The current local active-run manifest identified the validated 2026-10-11 12Z public run and its 00H06H package (H+0–H+6); the view selects its catalog-derived forecast hour and pressure, then posts `{sourceId, runTime, forecastHour, pressureHpa, route}` to `POST /api/arome/wind`. A ready `/api/arome/jobs/:jobId` response supplies paired native U/V points and crop bounds. The request, job polling, response shape, extraction source and values were not changed for this fix.

The client converts visible CSS viewport positions to scale-1 map coordinates using scroll offsets and zoom, calls `pdfToGeographic()`, then bilinearly samples the valid native U/V grid and applies the existing `windFromUV()` conversion. The SVG overlays have the map's zoomed page dimensions and share its top-left origin; tile canvas backing pixels and device-pixel ratio are not part of this path. The first valid interpolated wind sample reached barb orientation, where CODEX-063 had removed the old `position` local but left `position.x/y` in the angle expression. This raised `ReferenceError: position is not defined` before any group was appended. The initial load caught it and displayed the error status; later redraws could surface the same exception from the viewport event handler. Thus valid samples were present but never drawn. Geographic bounds, transform direction, interpolation validity and overlay CSS were not the cause.

Barb orientation now measures the projected wind-bearing point from the current screen-grid map position (`x/y`). This is the same position at which the glyph is translated, and retains the existing SVG geometry, colors, meteorological wind conversion, 52 CSS-pixel sampling, interpolation and full-coverage request behavior. The independent route SVG is untouched. No GRIB download, cache, extraction, or meteorological source/data code was modified.

`test/arome.test.js` now installs the AROME view with DOM stubs and a synthetic native U/V crop, then exercises the actual client request → ready job → viewport transform → interpolation → SVG append path. It asserts nonzero rendered groups and the expected fixture wind label, verifies pan triggers a coverage request, forecast and pressure changes request their new selections, and the route SVG persists without a download/update request. Existing helper tests cover 50/100/200/400% constant screen spacing, pan/scale conversion, bounds, missing-grid rejection and stale responses; provider/public tests cover local/cache selection and update-failure preservation.

The focused test proves the view emits SVG barb elements but is not a visual acceptance test and uses synthetic values. A real-browser launch and the manual real-GRIB acceptance were attempted but Windows denied spawning Chrome and bundled wgrib2 with `EPERM`, respectively. Visual rendering with the live cached field remains to be confirmed in the normal application environment.

## CODEX-063 — Full-map AROME wind coverage and constant screen density (2026-10-11)

The previous incomplete overlay had three causes. First, its initial crop came from the navigation route; only after a 450 ms idle check did it request a crop for the visible viewport. Second, each crop was reduced to a globally aligned geographic stride capped near 10,000 native points, and the renderer accepted only those points that landed inside its 52 px chart cells. Zooming or sparse extraction could therefore leave visible cells empty even when the crop contained valid wind data. Third, `drawBarbs()` deliberately skipped samples within 22 px horizontally and 30 px vertically of the viewport edge. These are data/rendering omissions (A/B), distinct from areas where the GRIB has no native grid nodes (C); missing model values must stay blank.

AROME now samples the visible map using a 52 CSS-pixel grid, preserving the existing approximate working spacing. Grid locations are anchored to rendered map pixels, clipped to the PDF.js page dimensions, and derived from `scrollLeft` / `scrollTop`, `clientWidth` / `clientHeight`, and the current map zoom. Dividing rendered positions by the current zoom gives scale-1 PDF.js viewport coordinates; the existing `pdfToGeographic()` calibration maps them to latitude/longitude. The browser does not apply `devicePixelRatio`: viewport, SVG and scroll coordinates are CSS pixels, independent of canvas backing pixels.

For each sample, the browser bilinearly interpolates U and V from the existing 0.025° native latitude/longitude grid, then calls the existing `windFromUV()` calculation. It requires every native node with a nonzero interpolation weight and rejects points outside the extracted coordinates, across missing grid cells, or beyond their supported coordinate range. It does not extrapolate. The existing geographic bearing projection and SVG barb geometry remain in use, preserving color, line width, size, orientation and feather notation. The route remains on its separate, unchanged overlay layer.

The server still crops the selected local/cache GRIB with wgrib2 `-small_grib` to the requested route or viewport bounds and still validates the U/V pair, run, time, level and grid. CSV decoding now retains all valid paired native nodes in that crop instead of discarding them by a fixed 10,000-point stride. On screen, the number of barb samples therefore depends on visible CSS area (about one candidate per 52×52 px cell), not GRIB coverage size or zoom. The crop is requested from the active local/cache source only; opening AROME and viewport movement do not initiate a remote download.

The initial AROME load, route changes, and forecast/pressure changes request the current visible rectangle from the outset (with the existing `routeBounds()` margin), rather than using only the route corridor. If the calibration cannot map all visible corners, the established route-bounds request remains the fallback. Scroll/pan, zoom, and `ResizeObserver` size changes rebuild the screen grid. A 450 ms idle check requests another crop only when the visible geography is outside the cached extraction regions. Same-selection crops merge native nodes and track their individual coverage bounds, so a gap between separated requests is not mistaken for cached coverage. Existing data remains visible while a crop extends. Selection and viewport revisions reject stale async results; if the viewport moved during extraction, the latest viewport is checked and requested instead. Forecast-hour and pressure changes keep their existing selection path and invalidate older results.

Focused tests cover all visible corners, PDF scale and pan offsets, map-edge clipping, partial data domains, no extrapolation over missing nodes, 50/100/200/400% zoom spacing, CSS-area sample counts, device-pixel-ratio independence, coverage merging, stale revisions, field interpolation, full native CSV retention, resize/selection hooks, existing route/barb styling, and the no-automatic-download path. `node test/arome.test.js`, `node test/arome-public.test.js`, and related AROME tests pass. `test/manual-arome.cjs` could not run here because the sandbox denied spawning bundled wgrib2 with `EPERM`; the live Chrome visual acceptance was not exercised. Runtime and memory grow with the native resolution of each requested geographic crop, while SVG node count remains tied to visible screen area. No route, navigation, public catalogue, forecast selection, cache activation, pressure-level or wind conversion behavior was changed.

## CODEX-061 — Individual public AROME IP1 forecast periods (2026-10-11)

The download UI explicitly loads the latest available AROME 0.025° IP1 groups from the public data.gouv.fr catalogue. Opening AROME weather remains local: it reads the active manifest/cache and does not fetch catalogue options. Catalogue discovery downloads no GRIB and uses neither OAuth, Chromium nor the manually stored API Key. Only available official group identifiers are shown. Their UTC intervals and H+ offsets are calculated from the catalogue model-run timestamp; all formatting uses UTC, including midnight, month and year changes.

On first catalogue load, one group is checked: the earliest available group with at least one forecast validity strictly after the current UTC time. If all groups have expired, nothing is selected and the UI says so. Users may check any combination, including nonconsecutive groups. An explicit refresh recalculates the default for a newer run only while the user has not edited the selection; edited group choices are retained where still available, and removed choices are reported. The selection summary shows the checked file count and estimated total bytes before download. Group selection does not change active weather data or the forecast-time control.

`POST /api/arome/update` accepts only `{runTime, groups}`. The server requires an ISO-parseable run timestamp and a nonempty, unique list of at most nine exact IP1 group identifiers, refreshes the trusted catalogue, rejects stale run timestamps or unavailable groups, and resolves the resources itself. Browser-supplied URLs and paths are never accepted. Only selected public object URLs from the verified same-run catalogue are fetched, with the existing trusted-host, HTTPS and redirect protections.

Every selected package is either reused from a prior version after GRIB framing and full run/group/U/V/24-pressure-level validation, or streamed to a unique staging file and validated the same way. Cached selected files are copied into the new staging set; all packages belong to the same run. One active-manifest rename switches the complete selected dataset after every file is ready. Failed downloads, validation, copy or activation remove only that update's staging/new publication and retain the prior manifest, files, slider range and weather map. Unselected cached groups and old versioned runs are not deleted; no broad cleanup occurs. The manifest's available forecast hours are the sorted union of selected groups, so gaps remain real gaps and the existing range control indexes only those available hours. If the previous hour disappears, selection moves to the nearest future available hour or the nearest available hour when no future value remains. Pressure selection is retained when the active level set still contains it.

Progress counts and byte totals cover only the checked groups. Catalogue/response sizes are used when known; each selected file without a known size uses the marked approximate 600 MB estimate. Reused groups show a cache-reuse state and are not fetched again. Public-source or catalogue errors affect only the download-options/status panel; local active AROME data remains available. No authentication is involved.

## CODEX-060 — Configurable public AROME forecast horizon (2026-10-11)

This fixed prefix-horizon selector is superseded by CODEX-061's independent group checkboxes. The transactional versioned cache, atomic active-manifest switch, selected-file progress and no-deletion safety remain in force.

The earlier AROME download selector defaulted to H+6 and selected a leading prefix of official IP1 groups. AROME opens from the local active dataset; it does not download until the user clicks **Mettre à jour le GRIB**. The requested download selection is separate from the forecast slider, which reflects only the active validated dataset.

At that implementation stage, the server accepted the nine horizon values, selected the newest run containing the entire requested prefix, and downloaded only those prefix groups. Progress counts and totals reflected that set and actual resource/response sizes; a single file with no known size used a marked approximate 600 MB estimate. The staged files passed GRIB framing plus wgrib2 run, group-hour, field, and pressure-level validation before one `active-public-run.json` switch. CODEX-061 retains that transactional cache design for individual group selections.

Failed downloads, validation, or manifest activation remove only files created for that failed update and leave the prior active manifest, published cache runs, forecast slider, and offline fallback intact. Successful shorter updates do not delete earlier longer-horizon cache directories or combine groups from different runs; the active manifest points to one coherent run and advertises only its available hours. No broad cache cleanup is performed. Public catalogue/object requests remain unauthenticated and do not use OAuth, Chromium, or the manually stored API Key. Public-source failure is reported while the existing active or offline data remains available.

## CODEX-059 — Public Météo-France AROME GRIB source (2026-10-11)

Normal AROME GRIB updates use the Météo-France dataset published by data.gouv.fr (`https://www.data.gouv.fr/api/1/datasets/65bd12d7bfd26e26804204cb/`) and its public object storage (`https://meteofrance-pnt.s3.rbx.io.cloud.ovh.net/`). The server filters catalogue resources by the verified AROME / 0.025° / IP1 filename and GRIB2 metadata, validates the official storage origin and exact run/resource path, and downloads only catalogue-provided HTTPS URLs with redirects rejected. As detailed in CODEX-061, the user selects any available groups from one catalogue run, including nonconsecutive periods.

Selected IP1 groups remain separate GRIB2 files. Each is streamed to a unique temporary file, checked for complete GRIB framing and validated with the existing wgrib2 inventory for its run, group hours, all 24 pressure levels, and U/V wind fields. A matching validated cached group may be copied into the new staging set. The update stages the entire requested selection under `runtime/arome/cache/public-runs/`, then atomically replaces `runtime/arome/active-public-run.json` only after every selected group passes. Failed or interrupted updates remove their staging data and leave the previous active manifest, published cache runs, legacy cache, and offline fallback unchanged. Active local discovery verifies the manifest and exposes the sorted union of selected forecast hours; wind extraction selects the group containing the requested forecast hour. Legacy cached GRIBs and `runtime/arome/arome-ip1-00H06H.grib2` remain available offline, and no cache data is automatically deleted.

Download progress reports the current selected group, its bytes and known size, plus totals for only the selected groups. The combined total is shown only when every selected group has a known size; an unknown single-file size uses the approximate estimate described in CODEX-060. Public catalogue and object requests carry no API key or OAuth authorization. AROME updates do not invoke Chromium, portal login, token renewal, or credential exchange. The separately stored three-year API Key and its manual validity panel are retained, but the key is not needed for public GRIB downloads.

Verification on 2026-10-11: the unauthenticated dataset API returned HTTP 200 and identified Météo-France as publisher. The catalogue exposed all nine groups for run `2026-10-11T03:00:00Z`; all were marked available, with sizes totaling about 3.69 GB. A catalogue-provided 00H06H object returned HTTP 200 to HEAD with Content-Length 515,251,298. One complete 515,251,298-byte public 00H06H file was downloaded to temporary storage, decoded by the installed wgrib2, and deleted. Its 840 inventory records identify run `2026101103`, H+0 through H+6 and 24 U/V pressure levels. The published IP1 specification and this live package confirm GRIB2, EURW1S40 at 0.025°, 24 pressure levels, and U/V fields; the public specification provides hourly forecasts through H+51. Automated mocked tests cover public discovery, streaming, all groups, validation, progress, failure preservation, and activation. The other eight groups were not downloaded, so complete-run transfer performance and the application-driven large multi-file download remain unverified.

## CODEX-054 — Production API-key subscription claim shape (2026-10-11)

The supplied production key reproduced `422 API_KEY_INVALID` through the local `POST /api/arome/api-key` path. Its three sections parsed successfully, including padded Base64, and its type, production keytype, application UUID, numeric future expiry, and three-year lifetime passed inspection. The browser-style trim and JSON request preserved all key bytes. The exact failing check was the `PaquetAROME` subscription: the portal represents each `subscribedAPIs` entry as an object with a `name` property, while CODEX-053's validator only matched string entries.

Validation now accepts the existing string form or a subscription object whose `name` is exactly `PaquetAROME`. A sanitized object-shaped fixture covers validator acceptance and the HTTP atomic-save test. The real key then passed the validator and local HTTP save; `runtime/meteo-france/api-key.json` was atomically created and its status endpoint returned `valid` through 2029-10-10. The diagnostic key file was removed. The production key is not present in source, tests, or this document; frontend secrecy and GRIB behavior are unchanged.

## CODEX-053 — Validate production Météo-France API-key tokens (2026-10-11)

The manual paste/save flow accepts exactly three-section JWT-shaped Météo-France API keys. Header and payload sections are decoded as strict UTF-8 JSON after safe Base64 normalization; both Base64URL and standard Base64 alphabets and optional valid `=` padding are accepted. The validator requires `token_type: "apiKey"`, `keytype: "PRODUCTION"`, a numeric future `exp`, the configured `DefaultApplication` UUID, and `PaquetAROME` in `subscribedAPIs`. It does not verify the signature because the application has no configured Météo-France public-key infrastructure. Existing issue/expiry metadata, manual save response, and same-directory flushed/read-back atomic replacement remain in use; surrounding pasted whitespace is trimmed and the token itself is retained.

Focused tests use dummy tokens to cover padded standard Base64, Base64URL, required claims, expiration, malformed payloads, pasted whitespace, and atomic storage. The user's live key is not stored in source or tests. This validation applies only to local API-key acceptance and does not alter GRIB behavior.

## CODEX-052 — Météo-France manual portal window (2026-10-11)

**Ouvrir le portail Météo-France** calls the local server to reuse or launch the dedicated persistent Chromium profile at `runtime/meteo-france/chromium-profile/`. This action always requests a visible browser, regardless of `METEOFRANCE_HEADFUL`; SOFIA uses a separate browser context. If the existing profile is active in a headless session, the application closes that owned context while holding the shared browser lock, then reopens the same profile visibly. It does not kill unrelated Chrome processes.

On `/web/en/` or `/web/fr/`, a short bounded state check uses the current portal-home identity, account-control and authenticated-session signals. A logged-out page gets exactly one account-control click; the normal portal-generated OAuth/PKCE redirect is allowed to reach `/authenticationendpoint/login.do`, and automation stops once the login form is visible. The user enters credentials and submits the form manually. If the profile is already authenticated, Chromium navigates directly to the known AROME API-key configuration page and stops there.

This manual portal action never reads `credentials.json`, fills or submits credentials, waits for OAuth completion, selects API Key, enters the validity period, clicks Generate Token, or captures an API-key response. The user performs those portal actions, then pastes and saves the key through CODEX-051. The `94608000` validity value and copy control remain in the panel. This does not start a GRIB update or alter its existing auth/session workflow. The automatic login and key-generation implementation described in the historical CODEX-050 sections is not part of this workflow.

## CODEX-051 — Manual Météo-France API-key renewal (2026-10-11)

Météo-France API-key renewal in AROME is manual. The panel displays **Validité 3 ans : 94608000 secondes** and copies exactly `94608000` to the clipboard. The portal button follows the dedicated visible-browser flow in CODEX-052. The user signs in, chooses **API Key**, enters `94608000`, clicks **Generate Token**, and copies the generated key. The key is pasted into the empty **Clé API générée** field and saved with **Enregistrer la clé**. The application does not fill credentials, submit portal forms, wait for OAuth completion, select API Key, generate a portal key, or capture portal responses as part of this workflow.

The local Node server validates the explicitly pasted JWT/API key, trims surrounding whitespace and saves a record to Git-ignored `runtime/meteo-france/api-key.json`. It reuses the API-key claim parsing and validation, derives issue/expiry timestamps from the token when present, rejects expired or incompatible keys, and keeps the existing same-directory temporary write, flush, read-back and atomic replacement. A failed or expired key leaves the previous stored key in place. The paste field clears only after a successful save. The save response and `GET /api/arome/api-key` expose validity metadata only; the full key is never returned to the browser or logged. The key file does not contain credentials.

API-key validity and expiry are calculated locally whenever AROME opens and immediately after a successful manual save. The browser-to-server key transfer occurs only on the explicit save request. Opening the portal and saving a key do not download GRIB data, discover a run, invoke wgrib2 or alter displayed weather. **Mettre à jour le GRIB** remains separate and retains its existing server-side application-token/session behavior. The automatic API-key-renewal HTTP job endpoint and AROME button are retired; the dedicated Chromium profile remains available for the existing GRIB authentication path.

## CODEX-050 portal-home state detection update (2026-10-11)

This supersedes the earlier CODEX-050 statement that an unknown portal state returns `PORTAL_LAYOUT_CHANGED`.

After opening `/web/en/` or `/web/fr/`, renewal logs **Portal home loaded**, waits 400 ms for the localized shell, then classifies within a separate maximum 1.5-second state window. Authenticated API evidence, a sign-out control, or a named user greeting identifies an authenticated session. On the portal host and localized homepage, the generic accessible **account of current user** control with no authenticated identity identifies a logged-out session immediately, even while unrelated authenticated API requests remain pending. This state is logged before the single account-control click; **Opening login flow** is logged after the click, then the existing OAuth and BasicAuthenticator flow continues. Ambiguous or unrecognized portal states return `PORTAL_STATE_UNKNOWN` without clicking or submitting credentials. OAuth completion, API-key generation, storage and existing safety gates are unchanged.

## CODEX-050 — Météo-France login and 3-year API Key renewal (2026-10-10)

The automatic API-key-renewal workflow documented here is historical and is superseded by CODEX-051. The existing session/token behavior still applies to AROME GRIB updates.

When a token request reports an expired session, the persistent Chromium profile may be at the public portal home (`portail-api.meteofrance.fr/web/en/` or `/web/fr/`) instead of the credential form. This is a recognized logged-out state when the portal hostname and localized landing path match, an accessible account/user control is present, and no sign-out control indicates an authenticated session. Other authenticated `/web/` pages, including the AROME configuration page, are not treated as the public homepage. The observed account button's accessible name is `account of current user`; selectors use account/user/profile/compte semantics rather than its generated MUI classes.

The automation clicks that control once, waits for the OAuth authorize URL, then waits for `/authenticationendpoint/login.do`. OAuth query values (`client_id`, PKCE values, `state`, `sessionDataKey`, redirect URL and others) remain dynamic and are never hardcoded. The login page must identify `BasicAuthenticator:LOCAL` and contain a visible form with a username-like input, password input and semantic submit control. Input detection uses autocomplete, name/id and input type, not French placeholder text. The observed form posts to `/commonauth`; Chrome password-manager/autofill behavior is not used.

The known authenticated pages are the [AROME API page](https://portail-api.meteofrance.fr/web/en/api/AROME) and the [AROME token/configuration page](https://portail-api.meteofrance.fr/web/en/api/test/68b02250-382e-46b7-916d-87743b1c08cc/16e2ec13-49bf-4427-8862-d95a40ab8ac3). After successful login, the dedicated persistent profile goes directly to the configuration URL for token generation; it does not navigate through the API page. The flow does not crawl the catalogue, click API cards, or search the portal visually. Before continuing, it waits for the configuration URL and visible **CONFIGURE API AROME MODEL**, **OAuth2**, **API Key**, and **Generate Token** controls. The URL's application UUID identifies **DefaultApplication**; the live configuration page does not necessarily display that application name. Normal GRIB updates continue to use the existing OAuth2 application-token endpoint and payload.

The dedicated AROME control **Renouveler la clé 3 ans** explicitly generates a new Météo-France **API Key**, even if the currently stored key is still valid. It selects the API Key radio control, fills the visible validity-period input with exactly **94608000 seconds**, and clicks **Generate Token**. The browser stays on the known configuration URL and uses the persistent `runtime/meteo-france/chromium-profile/`; `METEOFRANCE_HEADFUL=1` remains available. A logged-out renewal reuses the existing account-icon → OAuth authorize → BasicAuthenticator login flow and submits credentials at most once for that explicit renewal. MFA/OTP and unexpected portal states stop without retry loops.

Before storage, the generated value must be nonempty and structurally valid. JWT expiry/type claims are checked when present; otherwise the selected API Key type and requested lifetime provide the expiry metadata. The key is saved to Git-ignored `runtime/meteo-france/api-key.json` with type, application UUID, requested validity, issue time and expiry. A same-directory temporary file is flushed and read back before atomic replacement, so a failed generation or validation leaves the previous key in place. The key file contains no username or password.

API-key renewal registers a listener for the exact generation `POST` before clicking **Generate Token**, requires a 2xx response, parses its JSON, and captures the top-level `apikey` string. It does not rely on the token field in the page, which may be masked. A missing, unreadable or invalid response key fails safely and preserves the previous key. After storage, the AROME panel immediately reloads local key metadata; the key value is never sent to the browser. Focused tests mock the response body and verify that it wins over a masked DOM value. Live API-key generation was not repeated during this implementation pass, so the current live response body was not independently inspected.

When AROME opens, the UI reads only this local file through `GET /api/arome/api-key`; this status request does not open Chromium or contact Météo-France. The panel shows missing, invalid, expired, or remaining validity days, and formats expiry with the fixed uppercase UTC month labels. The previous automatic renewal endpoint is retired by CODEX-051; renewal now uses the explicit manual portal and paste/save workflow. It never discovers a run, downloads a GRIB, starts wgrib2, or changes current wind data. **Mettre à jour le GRIB** remains separate and does not renew the long-lived key. Neither opening AROME nor a GRIB update automatically renews it. The browser receives status and expiry metadata only; the key value stays server-side and in the ignored local file.

Local credentials continue to come from `runtime/meteo-france/credentials.json` or the supported environment variables. The username and password are filled once and the form is submitted once per explicit AROME update or API-key renewal operation. A submitted form, leaving `login.do`, or returning to the public portal homepage is not proof of completed login. The browser observes the natural OAuth PKCE flow and requires the portal's `POST /oauth2/token` response to have HTTP 200; it then waits for a successful bearer-authenticated portal API response issued after that exchange, or a visible sign-out control, before navigating directly to the known AROME configuration URL. The application never makes a manual OAuth token request. Before clicking **Generate Token**, renewal also verifies that the portal session exposes a bearer value for its authenticated frontend requests; the value is never returned or logged. OAuth/API initialization timeouts, non-200 token exchanges, a missing portal bearer, or API-key generation responses 401/403 stop with `PORTAL_AUTH_INCOMPLETE`; they do not submit credentials again during that renewal and do not replace the previously stored API key. Invalid credentials, MFA/OTP and unknown pages retain their distinct structured errors; an unknown page still produces `PORTAL_LAYOUT_CHANGED`. The renewal job reports safe progress stages such as OAuth exchange confirmation and portal initialization, without credentials or token values. The existing persistent profile, `METEOFRANCE_HEADFUL=1`, token cache, and one-recovery safety behavior are unchanged.

For API-key renewal, the specific timeout codes below supersede the earlier generic timeout grouping. Renewal is a strict state-driven sequence with bounded waits at every transition. At the localized portal homepage, an authenticated identity/sign-out indicator or a successful portal API request carrying Authorization: Bearer confirms an existing session; the generic account control without that evidence identifies the logged-out state; an unknown state stops safely. The logged-out path clicks the account control once, waits for the BasicAuthenticator login.do page and all username/password/submit controls, then fills and submits once. Fresh login requires the natural POST /oauth2/token response to be HTTP 200. After that response, the flow allows a short 650 ms settle, then waits for an authenticated identity/sign-out indicator or a successful bearer-authenticated portal API response before proceeding. A bounded timeout or absent authenticated evidence returns PORTAL_AUTH_INCOMPLETE; the login and OAuth waits return LOGIN_PAGE_TIMEOUT or OAUTH_TIMEOUT.

Only after the portal state is confirmed does the browser open the known AROME configuration URL. Readiness requires that exact URL, CONFIGURE API AROME MODEL, visible OAuth2 and API Key controls, and Generate Token. The authenticated application context must also be present as the DefaultApplication label or a successful bearer-authenticated application API response for the AROME application UUID. A public metadata-only configuration page does not pass this gate. The flow uses short 200–800 ms settle delays only after the corresponding page, OAuth, authentication, application-context, or field evidence appears; these delays are secondary to state checks. Configuration and application-context waits are bounded and return CONFIG_PAGE_TIMEOUT or APPLICATION_CONTEXT_TIMEOUT as appropriate.

After configuration readiness, renewal selects the exact API Key form value apikey, waits for the validityPeriod number input, allows a short settle, writes exactly 94608000 seconds once, and verifies the value before continuing. It registers the response listener before one Generate Token click and waits for the exact generation POST. A missing response returns API_KEY_GENERATION_TIMEOUT; a non-success or unreadable response, or missing/empty top-level apikey, returns API_KEY_RESPONSE_INVALID. The generated key then passes the existing validation and atomic temporary-file/read-back/replacement path; any failure preserves the previous key. The API-key job exposes safe state progress and HTTP response status only, never credentials, cookies, bearer values or key material. On storage success the AROME panel immediately refreshes its local validity metadata. This action remains separate from GRIB download and processing.

The portal homepage, login form, API Key option, validity control and result input were inspected in a temporary read-only browser session. Automated tests mock the OAuth/navigation/form/configuration states and do not authenticate against Météo-France or generate a live key. The focused authentication and API-key tests cover OAuth response status, post-exchange authenticated API evidence, delaying configuration navigation until authentication completes, authenticated application context, waiting for the validity field, response-listener ordering, one generation click, API-key response capture and validation, safe metadata, atomic replacement, one credential submission, and the separation from GRIB jobs.

## CODEX-049 — AROME data age, UTC labels, and live GRIB progress (2026-10-10)

The AROME sidebar shows **Âge des données : ...** from the run/reference timestamp parsed from the selected GRIB inventory. It does not use file timestamps or download time, and its display refreshes locally once per minute while AROME is active; computing age makes no network request. **Mettre à jour le GRIB** starts remote package discovery/download. Manual API-key renewal opens the portal only after the user presses its button, and never fetches GRIB data.

Every AROME UTC date label uses the centralized `utcLabel()` formatter in `js/arome.mjs`, with the fixed form **DD MMM YYYY HH:mm UTC** and uppercase English month abbreviations (`JAN` through `DEC`). Forecast labels retain the model lead time as `H+N · DD MMM YYYY HH:mm UTC`.

The existing polled AROME job status reports streamed download bytes as the source body arrives. The UI displays decimal MB (1 MB = 1,000,000 bytes) and a percentage. A valid positive safe-integer `Content-Length` supplies the real total. If it is absent or invalid, progress uses **600,000,000 bytes**, marks that total estimated internally, and displays it as **~600 MB**. The received-byte count is not capped; when it exceeds the estimate the percentage is omitted. GRIB data continues streaming to a temporary file, then undergoes the existing validation and atomic publication. Failed updates remove the partial file and leave the previously validated local/cache GRIB available.

The single-package 600 MB estimate above describes the previous private PaquetAROME workflow. Current public multi-package progress is documented in CODEX-059; it reports per-file and overall bytes and omits an overall total until every group size is known.

Focused automated checks cover run-age boundaries, all month labels, H+N retention, decimal progress formatting, streamed known/estimated totals, and failed-update fallback preservation. **All 36 focused AROME display/provider/authentication tests pass** when run file-by-file. JavaScript syntax and `git diff --check` pass. The browser harness was updated for the new UTC labels but was not run because its update-button step exercises external authentication/download. Authentication, GRIB selection, local-first opening, viewport extraction, route overlay, barb geometry/density, and wind colors remain as documented in CODEX-046/047.

## CODEX-047 — AROME Météo-France session authentication (2026-10-10)

The authenticated PaquetAROME update source described below is historical and superseded by CODEX-059. The manual portal/API-key panel remains separate; normal GRIB updates no longer use this authentication path.

The **Mettre à jour le GRIB** button remains the only trigger for remote AROME package discovery/download. AROME entry and viewport extraction use the validated local/cache GRIB and do not open the portal or download a new package. The update job obtains an application token server-side and retains the currently usable GRIB if authentication, network, download or validation fails.

`js/server/meteo-france-auth.cjs` uses the bundled private Chromium executable at `runtime/chromium/chrome-win64/chrome.exe`, with its own persistent profile at `runtime/meteo-france/chromium-profile/`. The profile is separate from SOFIA's ephemeral contexts and is retained across LoloNavLog runs. The authenticated portal page supplies its Authorization bearer through observed portal requests (with browser storage as a fallback); token generation runs in that page context, so its session cookies are supplied by Chromium. No portal cookie or captured bearer is hardcoded.

Local credentials may be stored server-side in ignored `runtime/meteo-france/credentials.json` as `{ "username": "…", "password": "…" }`, or supplied with `METEOFRANCE_USERNAME` and `METEOFRANCE_PASSWORD`. If the portal session is valid, the application reuses it without submitting credentials. If the session is rejected, an update permits at most one automatic credential login attempt. MFA/OTP, missing/invalid credentials, a changed login form, failed login and portal/network errors stop the job with a concise message; there is no retry loop. Set `METEOFRANCE_HEADFUL=1` to open this dedicated profile visibly for a manual login/MFA, then retry the explicit update. Authentication failures do not invalidate or replace the active GRIB.

The portal endpoint is `POST /api/am/devportal/extension/applications/16e2ec13-49bf-4427-8862-d95a40ab8ac3/generate-token`, with `{ "scopes": [], "validityTime": 3600 }`. The returned one-hour AROME application token is held in server memory and reused until five minutes before expiry. An AROME API 401/403 permits one token/session recovery and one request retry for that update; a second authorization failure stops. Passwords, cookies and JWTs are never returned by local APIs or logged. The browser profile and credential file are ignored by Git.

Focused authentication tests use mocked browser sessions and API responses; they do not require the live Météo-France portal. The real browser login and token endpoint still require an operational local Chromium runtime and account session/credentials.

## CODEX-046 — AROME local-first GRIB, explicit update and wind-barb diagnosis (2026-10-09)

The authenticated update-source details in this historical entry are superseded by CODEX-059. Local-first discovery, cache fallback, route extraction, geographic conversion, rendering, wind calculations and viewport behavior remain applicable.

AROME starts from a valid local IP1 GRIB and makes no provider request or token check when the user opens the view. Source priority is the newest valid completed package in `runtime/arome/cache/`, then the development fallback `runtime/arome/arome-ip1-00H06H.grib2`. Local inventory is read with bundled `runtime/wgrib2/wgrib2.exe -s`; complete matching UGRD/VGRD records define the actual run, forecast hours and pressure levels. The fallback currently contains the 2026-10-08 12Z run, H+0–H+6 and 24 levels. The slider exposes only inventory-derived hours and shows UTC validity; initial selection prefers H+3 / 850 hPa when present.

**Mettre à jour le GRIB** is the explicit V1 package-discovery/download action. It obtains or reuses an authenticated Météo-France application token as described in CODEX-047, discovers PaquetAROME / AROME / 0.025 / IP1, selects the relevant package block, streams it to a temporary file with byte progress, verifies GRIB framing and the complete advertised U/V inventory, then atomically publishes the package and switches the selected source. Failures retain the previous local/cache source; incomplete `.part` files are removed. Opening AROME never starts a roughly 500 MB download; its key-validity check reads local metadata. The separate **Renouveler la clé 3 ans** action only authenticates and creates the key described in CODEX-050. The active run and local-source label appear beside the controls.

Wind processing selects the exact run/hour/pressure U/V pair with `-match`, crops the geographic request bbox with `-small_grib`, verifies `-grid` reports a lat/lon grid with `winds(N/S)`, and decodes `-csv` into paired numeric latitude, longitude, U and V. The route-derived geographic bounds are sent to the provider; the browser projects lat/lon through the existing calibration inverse and projects bearings through the same affine transform. Server logs report source, run, request, bbox, U/V inventory counts and paired point count without field dumps or credentials. Browser diagnostics report returned point count; SVG barb geometry is shown above the PDF tiles and thinned to visible chart cells.

The AROME map also draws the effective navigation route from the same waypoint sequence and PDF coordinates as the planner, with subdued legs and waypoint markers in a dedicated layer beneath the wind barbs. It does not copy the normal navigation/aeronautical overlay. Initial wind extraction uses the route bbox plus margin. After a 450 ms viewport-idle debounce, visible PDF corners are converted with `pdfToGeographic`; if their margin-expanded bbox exceeds the current wind-data bbox, the server re-extracts from the already selected local/cache GRIB using that viewport bbox. Panning and zooming do not change barb thinning or download another source GRIB.

Known-good regression: `runtime/arome/arome-ip1-00H06H.grib2`, run 2026-10-08 12Z, H+3, 850 hPa. Bundled wgrib2 finds one UGRD and one VGRD record, then geographic CSV extraction returns **1,400** paired points for the saved Beziers–Candillargues route. The first sample is U=12.7927 m/s, V=−13.7124 m/s, 36.4533 kt FROM 316.9873°. A headless Chrome run displays **237** visible barbs on the local chart; hover reports direction/speed and the exact 850 hPa / H+3 validity. The nearest extracted Montpellier point (43.600°N, 3.875°E) projects to local chart coordinates (1008.5, 1143.7); the nearest Nîmes point (43.800°N, 4.350°E) projects to (1439.1, 886.2). The date is a development regression fixture only.

Focused AROME tests cover local no-network selection, inventory-derived hours and levels, H+3 / 850 hPa extraction, U/V pairing and meteorological direction, route bbox, cache precedence, missing-credentials update and failed-update source preservation. The CODEX-047 authentication tests separately cover token caching/expiry, authenticated-session reuse, one login attempt, invalid credentials, MFA, API 401/403 recovery, dedicated profile handling and secret-safe errors. Tests are run file-by-file because the sandbox's parallel Node test runner fails with `spawn EPERM`. The current 31-file suite has **495 passing / 496 total** tests. Its one existing failure is the date-sensitive `test/notam-cache.test.js` persistence case: its fixed 2026-10-09 18Z validity is expired at the current run time, so default-time serialization purges the fixture. It is outside the AROME changes. Live portal authentication was not exercised; mocked browser/API behavior is covered.

## CODEX-045 — AROME wind view V1 (2026-10-09)

Météo now has contextual **TAF/METAR** (default) and **AROME** submodes. The original observations, reporting-station selection, manual navigation wind controls and weather print builder retain their existing behavior. AROME is a separate transient visualization: it never writes route data, navigation wind, headings, groundspeed, time, fuel or aircraft values. The print composer still prints TAF/METAR and the navigation map; AROME printing is outside V1.

`js/arome-view.mjs` owns an independent scroll/zoom viewport and SVG wind barbs. It reuses `js/pdf-tile-renderer.mjs`, the loaded PDF page, its cached operator analysis and a private raster-only filter state (images enabled; vectors/text/other disabled). It does not apply this filter to the navigation map or clone navigation/measurement overlays. Its tile cache is limited to 48 MiB. Geographic wind positions use the inverse of the existing local affine calibration, solely for rendering; barb bearings are projected through that same transform. Initial entry and changed routes fit the geographic route bbox with a margin; **Recentrer sur la navigation** restores this fit. The map has its own +/- controls, wheel zoom and pointer pan. Empty/incomplete route geography and missing calibration produce explicit messages. Coverage and centering remain bounded by the installed local PDF chart, with an extent warning; this is not a nationwide basemap or a new calibration model.

`js/arome.mjs` shares native level validation, route bounds, U/V conversion and display helpers. Each bbox side has a 15% margin, with minima of 0.25° longitude and 0.2° latitude. Every route point must have valid geographic coordinates. Wind speed is `hypot(U,V) × 3600 / 1852` knots; direction is meteorological FROM, `normalize360(atan2(-U,-V))`. Native levels are exactly **100, 125, 150, 175, 200, 225, 250, 275, 300, 350, 400, 450, 500, 550, 600, 650, 700, 750, 800, 850, 900, 925, 950, 1000 hPa**. Pressure remains the selected model level; displayed ISA feet are approximate explanatory text. There is no horizontal, vertical or temporal interpolation. Deterministic native-grid stride selection limits JSON to roughly 10,000 points; the browser retains one node per chart-anchored 52-pixel cell at the current zoom without averaging wind values. Barbs round their geometry to 5 kt (half 5, full 10, pennant 50); inspection retains the actual point wind rounded for display. Continuous light blue → blue → indigo → violet color reinforces speed. The inspection area has fixed height so hover cannot change the map viewport.

`js/server/arome-provider.cjs` implements official **PaquetAROME / AROME / grid 0.025 / IP1**, using `https://public-api.meteofrance.fr/previnum/DPPaquetAROME/v1`. Application-token acquisition and the one-hour in-memory cache are implemented in `js/server/meteo-france-auth.cjs`; see CODEX-047 for local credentials and session recovery. Provider response bodies, headers, native stderr and unexpected exception details are never returned or logged. The token is removed from the wgrib2 child environment. Runtime/cache/server files remain outside the static allowlist.

Discovery reads `/models/AROME/grids/0.025/packages/IP1`, selects the latest timestamp from official `referencetime` links, then reads that package with the selected `referencetime`. Only advertised GRIB2 `productARO` links provide forecast blocks. Legacy official links omitting `/v1` are recognized, while other hosts/models/packages are ignored; downloads are constructed against the fixed official endpoint with redirects disabled. Native hourly choices come from the discovered IP1 block intervals, including H+0 analysis where advertised. There is no fixed run date, fixed list of blocks or assumed H+51 endpoint. The downloaded inventory must contain both wind components at every advertised hour and every native pressure level. Catalogue metadata has a five-minute in-memory lifetime; explicit refresh bypasses it. A run changed since selection produces `RUN_CHANGED` and asks for a catalogue refresh.

Local APIs, subject to existing Host/Origin/body checks:

- `GET /api/arome/catalog` (optional `?refresh=1`): latest run, discovered blocks/hour choices and native pressure levels.
- `POST /api/arome/wind`: `{runTime, forecastHour, pressureHpa, route:[{lat,lon}]}` → HTTP 202 `{jobId}`. The server derives and validates the crop bounds.
- `GET /api/arome/jobs/:jobId`: queued/discovering/downloading/validating/processing/ready/error; download byte counts and total when available; compact wind JSON only on success. Errors contain `{code,message}`.

Jobs are serialized to avoid simultaneous large downloads/native processes. Identical requests share a job; completed results are held in memory, with at most 24 retained jobs and completed entries eligible for eviction after one hour. Switching controls clears stale displayed wind immediately and ignores obsolete responses; the server finishes already queued work so its downloaded source remains reusable.

The durable cache is **`runtime/arome/cache/`**. Whole bundles use `AROME_0.025_IP1_<canonical UTC timestamp>_<block>.grib2`, with a `.grib2.json` completion receipt recording bytes/run/block. Streaming downloads go to unique `.part` files. Before publication, the provider verifies every GRIB2 message boundary and the complete U/V inventory, then renames the source file and writes its receipt. Reuse checks receipt identity, size and GRIB framing; incomplete/corrupt entries produce an explicit error instead of silent reuse. Remove the indicated bundle and its receipt manually to force a fresh download. Pressure changes or time changes within a cached block reuse that source; crossing blocks downloads each missing bundle once. No automatic source eviction or aggressive cache cleanup exists. Disk usage can grow by several GB across runs. Extraction directories `extract-*` inside the cache are temporary and removed after processing; interrupted processes may leave `.part`/extraction files for manual cleanup. The entire `runtime/arome/` tree, including the exploratory source, and `runtime/wgrib2/` are ignored by Git.

The complete **`runtime/wgrib2/`** folder is a deployment dependency, including `wgrib2.exe` (validated supplied v3.1.3rc2) and all adjacent DLLs. Node `spawn` uses the explicit project-relative executable, that folder as cwd, no shell and a hidden window; it never relies on PATH. Each invocation has a three-minute timeout and two OpenMP threads. Extraction uses:

```text
wgrib2 source.grib2 -match ":d=<run YYYYMMDDHH>:(UGRD|VGRD):<pressure> mb:<anl or N hour fcst>:" -set_grib_type same -small_grib west:east south:north wind.grib2
wgrib2 wind.grib2 -grid
wgrib2 wind.grib2 -csv wind.csv
```

The pair must contain exactly UGRD/VGRD and use a regular latitude/longitude grid with `winds(N/S)`. CSV decoding verifies run, validity and pressure, pairs components by coordinates, normalizes longitude and removes points outside the requested bounds. Empty extraction, malformed data, unsupported grid, missing/runtime-failed wgrib2, download failure and corrupt caches have distinct structured errors. Whole-package inventory validation uses `-s`; the 500 MB source is never sent to the browser. Download timeout is 30 minutes; catalogue timeout is 30 seconds. Interrupted downloads restart rather than using HTTP Range in V1. Cache coordination is within one Node process; do not run multiple servers against the same cache.

Official references: [Météo-France package API catalogue contract](https://confluence-meteofrance.atlassian.net/wiki/spaces/OpenDataMeteoFrance/pages/853639487/API+Paquets+Mod+les+FR), [NOAA wgrib2 geographic subsets](https://www.cpc.ncep.noaa.gov/products/tools/wgrib2/small_grib.html), [NOAA CSV export format](https://www.cpc.ncep.noaa.gov/products/wesley/wgrib2/csv.html).

Verification: **482 automated tests across 30 files pass**, executed directly per file because the sandbox blocks the npm worker runner with `spawn EPERM`. Sixteen new focused cases cover native levels, known U/V vectors, block boundaries/gaps, official catalogue parsing/latest selection, cache identity/restart reuse, route margins, inverse projection, barb encoding, token/auth/network failures, GRIB framing/CSV validation, serialized/coalesced jobs, partial-download cleanup and HTTP access boundaries. App/server/module syntax and diff whitespace checks pass. The real bundled wgrib2 regression reads the existing 518,233,594-byte, 840-field test package without changing it and extracts **1,400** native route-area wind points at the reference 2026-10-08 12Z / H+3 / 850 hPa. A sample is U=12.7927 m/s, V=−13.7124 m/s → 36.4533 kt FROM 316.9873°. This date exists only in the explicit manual test fixture, never production selection.

`node test/manual-arome.cjs` performs native extraction then isolated headless Chromium checks with the actual local chart/route and fixture API responses. Its existing browser checks cover default TAF/METAR, AROME entry, no-route messaging, displayed real-fixture wind, inspection, independent pan/zoom, recentering, pressure/time request changes, return to TAF/METAR, and exact restoration of navigation viewport, overlay, waypoint display, wind controls and PDF filters. The harness now also waits for a terminal AROME authentication/update status; that live update step was not run as part of CODEX-047 validation. No saved route or aircraft file is written. The final visual check waits for all visible PDF tiles via `aria-busy`. The navigation toolbar zoom/center controls are hidden while AROME's own controls are active, preventing accidental changes to its hidden navigation viewport. A 48-pixel neighbor-distance check also prevents near-collisions across the 52-pixel sampling-cell boundaries.

Live discovery and initial network download were not exercised in the CODEX-046 validation; catalogue/download/cache behavior is covered using injected responses. CODEX-047 replaces the manual token setup with the persistent portal session and local credentials described above. Navigation-calculation integration remains deliberately deferred.

## CODEX-044-IMPL1 — composer Save as PDF title lifecycle (2026-10-07)

**Imprimer** prints its composed iframe. Chromium derives the Save as PDF suggested filename from the main tab title, so the composer sets the main document and iframe titles to the same generated navigation title immediately before iframe printing. The main title remains active until the iframe's `afterprint` event, then returns to `LoloNavLog`; a print-start failure or discarded preview also restores it. Main-window Ctrl+P keeps its existing `beforeprint`/`afterprint` path. The title format and printed content are unchanged.

Verification: 466 deterministic tests pass. The real Chrome kiosk Save as PDF check in `test/manual-print-filename.cjs` clicks the app's Imprimer button for LFMU → LFMT / JF-BOL with a fixed 2026-10-07 local date. Chrome saved `BEZIERS VIAS(LFMU)-MONTPELLIER MEDITERRANEE(LFMT) JF-BOL 20261007.pdf`; the main and iframe titles were dynamic at iframe `beforeprint`, and the main tab returned to `LoloNavLog` after `afterprint`. The isolated browser profile and PDF are under the OS temporary directory.

## CODEX-044 — compact NavLog print header and PDF title (2026-10-07)

The printed navigation sheet no longer contains the visible `LoloNavLog` heading. Its route heading and compact navigation/aircraft metadata remain; the normal application title and toolbar branding remain `LoloNavLog`. The table header continues to repeat on later printed pages.

The shared print title is `DepartureName(ICAO)-ArrivalName(ICAO) Registration YYYYMMDD`, with a single hyphen between endpoint tokens and the local print-generation date at the end. Exact endpoint matches use the current SIA model through `endpointAerodromeRadio()`, preferring the existing SIA name fields; arbitrary/manual points keep their entered waypoint names. The current aircraft registration field supplies the optional registration token. An empty registration omits the token without replacing it with an aircraft model. Windows-invalid filename characters are replaced with spaces while valid spaces, parentheses and hyphens remain. The helper supplies the composed iframe title and temporary top-level `document.title` during print; `afterprint` restores `LoloNavLog`.

The loaded 2026-09-03 SIA datasets name LFMU `BEZIERS VIAS` and LFMT `MONTPELLIER MEDITERRANEE`, so the exact source-derived acceptance title is `BEZIERS VIAS(LFMU)-MONTPELLIER MEDITERRANEE(LFMT) JF-BOL 20261007`. The shorter illustrative spelling `Bezier VIAS(LFMU)-Montpellier(LFMT)` is not present in those datasets; no airport-name exceptions were added.

Verification: **463 deterministic tests across 29 files pass**, including title format, SIA endpoint resolution, arbitrary point and missing-registration fallbacks, sanitization, temporary title restoration, normal branding, and existing composer behavior. The isolated Chrome print acceptance uses a read-only LFMU → LFMT route fixture, `JF-BOL`, and a fixed local 2026-10-07 print date. Its composed iframe title and temporary top-level title match the exact source-derived title above; `afterprint` restores `LoloNavLog`. The first printed PDF page has no visible `LoloNavLog`, while the normal UI still has it. The acceptance PDF was saved under the matching title with `.pdf`; the earlier composer scenario also retained its 16 nonempty pages and existing selected sections. The Chrome check uses `Page.printToPDF`, not an interactive printer dialog. Artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-r2ZzQb`.

## CODEX-043 — optional NOTAM section in Imprimer (2026-10-07)

The existing **Imprimer** section-selection fieldset now includes an optional **NOTAM** checkbox, off by default like the other optional documents. It uses the shared print composer and its preview/final-print document; it adds no separate print path or persistent selection setting.

At document-build time, the composer applies the current local NOTAM controls and route context to the NOTAM result already held in application memory. Only `visible` and `uncertain` evaluations are printed; locally hidden items, including permanent NOTAM while **PERM** is off, are excluded. Removing all filters makes newly visible items eligible. Filter changes invalidate only the cached NOTAM print block and do not rerender cached maps.

Each included item prints from its complete official `rawText`, regardless of screen accordion state. This preserves its available ID, DU/AU, A), Q), D), E), F) and G) text without using the parsed one-line E) projection. Parsed SUP AIP references are repeated as plain text. A stale briefing keeps a visible stale notice and is never silently refreshed by printing; the print builder does not contact SOFIA or change raw data or filter state.

The portrait NOTAM section has a clear **NOTAM** heading and compact readable blocks. Short blocks avoid a page split where practical; long E) text stays in normal flow, wraps, and can continue across pages. The heading stays with the first item, and the raw text has no clipping height or hidden overflow.

Verification: **464 deterministic tests pass across 29 files**, including composer selection/cache regressions, current filters, PERM behavior, raw-content preservation, SUP AIP text, collapsed-screen independence, and existing print sections. `test/manual-print-composer.cjs` uses isolated Chrome with three in-memory fixture NOTAMs and a long E) field: unchecked output omits NOTAM; checked output prints the two visible notices while PERM is off; **Supprimer tous les filtres** admits the permanent notice; turning PERM off removes it again. The screen accordions were collapsed throughout print checks. PDF text contains the complete long E) ending, A)/Q)/D)/F)/G), DU/AU and `SUP AIP 208/26`; the resulting composed file has **16 nonempty portrait/landscape A4 pages**. Printing made no additional SOFIA request and did not mutate fixture raw data. Existing NavLog, weather, aircraft, map/profile and Calculs sections remained in the composed print. Artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-IhKoUw`.

## CODEX-041-IMPL2-FIX2 - controles de filtres NOTAM

La colonne contextuelle NOTAM propose maintenant `Filtres par defaut` et `Supprimer tous les filtres`. Le profil par defaut reste SFC-FL050, corridor 20 NM, VFR active, IFR desactive, PERM desactive, obstacles actifs avec seuil 500 ft AGL, et seules les categories operationnelles principales sont activees ; procedures IFR, informations generales FIR et sol des aerodromes de transit restent desactivees.

`Supprimer tous les filtres` applique un profil local pleinement permissif : toutes altitudes et toutes distances, VFR/IFR/PERM actifs, obstacles actifs avec seuil 0 ft et toutes les categories actives. Les boutons mettent a jour les controles, le resultat et les compteurs sans requete SOFIA, sans modification de route, de cache ou du briefing brut.

La detection de permanence est centralisee dans `js/notam-filter.mjs` et reconnait le champ normalise `isPermanent`, `AU: PERM` meme lorsqu'il partage une ligne avec `DU:`, ainsi que `C) PERM`. Un NOTAM permanent echoue toujours au filtre lorsque PERM est desactive, quelle que soit sa section ou les autres criteres. Le grand panneau n'affiche plus la ligne d'audit `Afficher les NOTAM masques (...)` ; les compteurs restent dans la colonne contextuelle.

## CODEX-042 - decodage METAR/TAF CB, TCU et extremes TX/TN

`js/weather.mjs` decode les groupes nuageux FEW/SCT/BKN/OVC avec un suffixe optionnel `CB` ou `TCU`. `CB` est rendu comme Cumulonimbus et `TCU` comme Cumulus congestus (Towering Cumulus), avec un marqueur visuel d'avertissement conservateur. La base reste exprimee en centaines de pieds, sans conversion de terrain. Les groupes `NSC`, `NCD`, `SKC`, `VV003` et `VV///` restent pris en charge.

Le decodeur TAF reconnait les extremes `TX` et `TN`, y compris les temperatures negatives `M`, et affiche leur valeur, jour et heure UTC. Les groupes valides sont consommes par le decodeur et ne tombent plus dans les groupes non decodes. Les chaines METAR/TAF brutes restent les donnees source inchangees ; les acquisitions, le rendu de la vue Meteo et les autres domaines ne sont pas modifies.

## CODEX-041-IMPL2 — filtrage NOTAM local multi-critères

Les contrôles sont dans la colonne contextuelle centrale `#notamPanel`. Ils modifient uniquement l’état d’affichage en mémoire via `js/notam-filter.mjs` et ne relancent ni SOFIA, ni HTTP, ni Playwright. Le résultat brut et le cache restent intacts. Les valeurs par défaut sont SFC–FL050, corridor 20 NM, VFR activé, IFR désactivé, PERM désactivé, obstacles activés avec seuil 500 ft AGL ; les catégories restrictions, activités, ATS, aérodrome, obstacles, navaids et balisage sont activées, tandis que procédures IFR, informations générales FIR et sol des aérodromes de transit sont désactivées.

Chaque NOTAM reçoit `visible`, `hidden` ou `uncertain`. Un item incertain reste visible avec le badge « Conservé par prudence » et une raison. Toute dissimulation expose un ou plusieurs motifs dans l’audit du grand panneau. Les plages FL explicites sont comparées sans conversion inventée d’AGL/ASFC/AMSL ; les références non comparables restent incertaines. Les règles V/I/IV viennent de Q). Le filtre de distance utilise la polyligne géographique de route ; pour l’espace ou l’activité, le cercle Q) prime sur A). Pour un NOTAM local, A) est résolu par les coordonnées SIA et sa distance minimale à la route est utilisée. LFXX et les champs multi-FIR ne sont jamais traités comme un aérodrome. Les options Toutes altitudes et Toutes distances désactivent explicitement leur critère. Le bouton de réinitialisation ne recharge pas les données.

La colonne centrale affiche les compteurs SOFIA, affichés, masqués et conservés par prudence. Le grand panneau conserve les NOTAM visibles regroupés par section/catégorie et fournit « Afficher les NOTAM masqués (n) » avec le texte brut et les raisons. Avec tous les critères rendus permissifs, les NOTAM réels réapparaissent ; seuls les groupes NIL restent absents de la liste des items.

## CODEX-041-IMPL1-FIX4 — cache local NOTAM SOFIA

## CODEX-041-IMPL2-FIX1 — liens officiels SIA depuis les NOTAM

Le texte officiel E) est analysé par `js/notam-publications.mjs` pour détecter les références `SUP AIP nnn/aa` et `SUP AIP AIRAC nnn/aa`, avec tolérance sur la casse, les espaces, la ponctuation et `MODIFIE`. Les références sont dédupliquées et conservées comme métadonnées séparées du texte brut, y compris dans les évaluations NOTAM masquées. Chaque lien ouvre une recherche Google encodée avec `as_sitesearch=sia.aviation-civile.gouv.fr`; aucune URL PDF SIA n'est devinée. Les liens ouvrent une nouvelle fenêtre avec `target=_blank` et `rel=noopener noreferrer`. Le cache existant reste compatible car les références peuvent être dérivées de E) ou de `parsed.e`; le texte NOTAM original n'est jamais modifié.

Chaque PIB SOFIA acquis et parsé est fusionné dans le cache global nav/notam-cache/notams.json, exclu de Git. Les enregistrements sont dédupliqués par identifiant officiel, conservent le texte brut, les champs parsés, la section et la catégorie SOFIA, ainsi que firstSeen et lastSeen en UTC. Les dates B)/DU et C)/AU sont normalisées quand elles sont fiables ; PERM reste permanent, D) reste une planification et ne déclenche pas l'expiration. Les NOTAM dont la fin de validité est définitivement passée sont supprimés au chargement, après fusion et avant écriture ; les dates ambiguës sont conservées. L'écriture est atomique et les fichiers corrompus sont préservés avant réinitialisation. Aucun cookie, JSESSIONID, état Playwright, en-tête ou donnée de session n'est enregistré. Une erreur de cache n'empêche pas l'affichage du PIB fraîchement acquis.

## CODEX-041-IMPL3 — sous-vue interne SUP AIP

Le domaine NOTAM conserve ses deux vues internes `NOTAM` et `SUP AIP`, sans nouvel item dans le menu principal. La vue SUP AIP est une projection locale du briefing NOTAM courant : elle parcourt toutes les sections et catégories brutes, y compris les NOTAM masqués ou incertains, réutilise `js/notam-publications.mjs`, déduplique par type/numéro/année/indicateur AIRAC et conserve les identifiants source avec leur statut de filtrage. Elle ne télécharge aucun document, ne contacte ni SOFIA ni Google automatiquement et ne possède aucun stockage séparé. Le sous-onglet NOTAM conserve les filtres et résultats existants ; changer de sous-vue ne les réinitialise pas. Une route devenue obsolète conserve la liste SUP AIP et affiche l'avertissement de trajet. AZBA n'est pas implémenté, mais cette navigation interne pourra accueillir une troisième vue ultérieurement.

## CODEX-041-ANALYSIS1 — SOFIA NOTAM

The SOFIA workflow analysis is complete; CODEX-041-IMPL1 now implements the raw acquisition slice described below.

## CODEX-041-IMPL1 — acquisition NOTAM brute SOFIA

Le domaine NOTAM se trouve entre METEO et CARTE. Il utilise le site public SOFIA-Briefing par Playwright côté serveur, avec un navigateur et un contexte anonymes neufs par acquisition ; aucune session, cookie ou PIB n'est persisté. La date temporaire demandée est l'heure UTC pleine suivante, avec sélection réelle des widgets SOFIA. Le départ et l'arrivée doivent être des identifiants SOFIA exacts ; les points intermédiaires sont envoyés dans l'ordre effectif, sous forme de code reconnu ou de coordonnées SOFIA en degrés/minutes arrondies. Les valeurs brutes initiales sont FL000/FL999, rayon 30 NM, demi-couloir 15 NM.

Le serveur expose POST /api/notam/sofia et le fournisseur est dans js/server/sofia-notam-provider.cjs. Le résultat vérifie le départ et l'arrivée du PIB, conserve toute la hiérarchie SOFIA, les catégories NIL, les champs A)/B)/C)/D)/E)/F)/G)/Q) disponibles et le texte officiel brut. Le compteur annoncé par SOFIA est comparé au nombre parsé ; un écart devient un avertissement visible. Le fournisseur ne filtre pas la réponse ; le filtrage opérationnel local, la persistance du cache et l'audit d'affichage sont décrits dans CODEX-041-IMPL2-FIX4 et IMPL2. Une modification de route marque le PIB comme nécessitant une actualisation. Playwright reste la bibliothèque d'automatisation, mais SOFIA utilise exclusivement l'exécutable privé LoloNavLog runtime/chromium/chrome-win64/chrome.exe. Le chemin est résolu depuis le projet ; LOLONAVLOG_CHROME_PATH peut le remplacer. Aucun téléchargement Playwright ni repli vers Chrome/Edge système n'est requis.

Le runtime Chrome privé est attendu dans runtime/chromium/ et ce dossier est ignoré par Git. L'installation dépendance reste npm install, sans npx playwright install chromium. L'acquisition lance un navigateur et un contexte neufs, en mode headless par défaut ; SOFIA_NOTAM_HEADFUL=1 conserve le mode debug.

## CODEX-040 — visible brand and print document titles

The visible product name is **LoloNavLog**. The workspace (C:\MyNacAI), package name, API/storage paths, route format (mynavai-route), aircraft format (MyNavAI-aircraft), diagnostic globals and legacy migration keys remain unchanged for compatibility.

Every navigation print path uses js/document-title.mjs. CODEX-044 above defines its current route-first title, print date, and registration-only behavior; the original CODEX-040 date-first title and aircraft-name fallback have been superseded. The current effective route supplies the first and last waypoints. Exact SIA endpoint lookup uses endpointAerodromeRadio() and the source aerodrome name plus its ICAO identifier; a waypoint without an exact match remains its entered name, with no nearest-airport substitution.

Illegal Windows filename characters (\ / : * ? " < > |) are replaced, whitespace is normalized, and .pdf is not included. The composed package, retained NavLog, Calculs and map print helpers accept the same title. During a top-level browser print the title is set temporarily and restored to **LoloNavLog** on afterprint; the composed iframe receives the same title for its own print dialog.

Historical entries below retain legacy names when they describe persistent formats, diagnostics, paths, source code or past test artifacts.

## CODEX-039 Round-trip taxi fuel and Calculs mass reminder (2026-10-04)

The authoritative `calculateFuelPlan()` in `js/fuel-plan.mjs` adds **exactly 3.0 L** of return taxi fuel only when **Prévoir le retour** is enabled. `RETURN_TAXI_FUEL_L` is a calculation constant, not an aircraft field. One-way `returnTaxiFuelL` is zero. Existing outbound/independently wind-corrected return fuel, departure `taxiFuelReserveL`, safety `fuelReserveL`, missing-data rules, margin **1.05**, and density **0.7 kg/L** remain unchanged. Neither reserve is doubled. The operational **15 L safety reserve** stays one 15 L input; other configured profile reserve values retain their existing meaning and missing reserves are not replaced by a default.

Previous round-trip formula: `(outboundFuelL + returnFuelL + fuelReserveL + taxiFuelReserveL) × 1.05`. New formula: **the same expression + 3.0 L**. The fixed new allowance is added after the existing margin to meet the explicit requirement of exactly +3 L versus the previous round-trip total, rather than +3.15 L. The result now exposes `returnTaxiFuelL` and `fuelWithMarginL` as transient intermediate values. One-way numerical behavior is identical. Route inverse remains display-only for this fuel plan and cannot add another taxi allowance. Turning return off removes its navigation fuel contribution with the existing margin and the new fixed 3 L, restoring the original one-way result.

Calculs → **DEVIS CARBURANT** now shows separate **Roulage départ**, **Roulage retour** (0.0 / 3.0 L), and **Réserve sécurité** rows. The safety row explicitly states it is counted once. The actual numeric substitution shows the original components × 1.05 followed by the fixed return allowance; the final fuel and mass values come directly from the shared fuel result. NavLog, toolbar, central print output and available payload automatically consume the corrected result through their established flow. Navigation consumed fuel remains separate from planned departure fuel.

The same section includes **MASSE AU DÉCOLLAGE**: current MTOW, empty weight, planned liters, authoritative planned fuel mass and **Disponible équipage + bagages**. `calculateNavigation()` passes the already computed `availableWeightKg` from the unchanged `calculateAvailablePassengerWeightKg()` helper, its shared display text, and current weight inputs into the worksheet's transient `massContext`. The worksheet does not calculate payload or fuel mass independently. It presents `MTOW − empty weight − fuelPlan.fuelMassKg` with actual full-precision source values and formats the provided result through `formatAvailablePassengerWeightKg()`, exactly like NavLog. A display audit checks agreement with the application. Missing data is explicit; real zero and negative values remain unaltered. The additional return taxi naturally adds **2.1 kg** through the existing density and reduces available payload by the same amount versus the previous round-trip plan, with no separate mass adjustment.

Verification: **332 deterministic tests pass across 24 files**. Eighteen new focused cases cover exact one-way preservation, exactly +3 L against the previous round-trip formula, unchanged departure taxi, one 15 L safety reserve in both modes, 0 / 3 L return taxi, shared density/payload effects, toggling, current mass inputs, authoritative worksheet values, absence/zero/negative handling and mass audit divergence. An additional real application-flow DOM test reconciles NavLog/worksheet fuel and payload, checks the configured 15 L and 2.5 L reserves, reversal invariance, and exact one-way restoration. Existing asymmetric-return and route tests are updated only for the new allowance. All navigation/print/composer regressions pass; syntax and diff whitespace checks pass.

`test/manual-roundtrip-mass.cjs` uses actual isolated Chrome with the current saved Candi-Avigon-OL route read-only and an in-memory aircraft profile fixture: MTOW **472.5 kg**, empty **285 kg**, TAS **80 kt**, consumption **15 L/h**, safety reserve **15 L**, departure taxi **2.5 L**. One-way displays **26.8 L / 18.8 kg fuel / 168.7 kg crew+baggage available**. Round trip displays **37.3 L / 26.1 kg fuel / 161.4 kg available**, including the single 15 L reserve and 3.0 L return taxi. Outbound/return navigation fuel is independently solved (about 8.026121 L / 7.114031 L); the rounded mass subtraction is explanatory only, and final payload uses full precision. Reverse display leaves the plan/mass unchanged; turning return off restores all original result values exactly. Source annotations correctly change to user-edited after toggling. NavLog, toolbar, worksheet and composed-print content agree with no audit errors. The selected NavLog + Calculs package contains **seven nonempty A4 pages** with the new fuel and mass reminder present. Screen captures and the rendered final fuel/mass PDF page were visually inspected. Artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-Nm4d88`. No user aircraft/route files were saved and no live weather was used; native interactive printer dialogs/physical printing were not exercised.

CODEX-039 changed only `js/fuel-plan.mjs`, `js/app.js`, `js/calculation-worksheet.mjs`, `test/fuel-plan.test.js`, `test/routes.test.js`, this document; new `test/roundtrip-mass.test.js` and `test/manual-roundtrip-mass.cjs`. The task-start copies were used to review this task's complete diff separately from earlier uncommitted CODEX-037/038 work. Existing user launcher deletions, aircraft/route/calibration files and unrelated untracked files are preserved. No navigation geometry, wind triangle, bearings, groundspeed, SIA/weather, map filters, print-composer selection, NavLog table geometry, worksheet navigation formulas, aircraft schema or fuel density changed.

## CODEX-038 Central print composer (2026-10-04)

**IMPRIMER** follows **CALCULS** in the existing sidebar domain selector. The toolbar and context sidebar remain visible, and `#printComposerView` replaces the central map with a vertically scrolling selection area and stacked document preview. The Route buttons **Imprimer la navigation** / **Imprimer la carte** and the old separate NavLog preview actions are removed. Calculs now offers **Préparer l’impression**, which opens this same composer. This workflow supersedes the separate print entry points described in older entries below.

`js/print-composer.mjs` owns only transient session selection and document-render caching. A Set holds `navlog`, `weather`, `aircraft`, `map`, `calculations`, and individually selected `profile:<filename>` keys; default selection is **NavLog + current map**. The saved profile list comes from the existing `/api/pdf-filter-profiles` API. No second profile store, localStorage setting or persisted selection schema was introduced. Entering Imprimer prepares an aperçu but never prints automatically.

Document order is NavLog, météo, appareil, current map, selected saved-filter maps in list order, then Calculs. Unchecking a document clears stale output immediately and rebuilds the preview. Unchanged documents, including costly map renders, are reused from the current context cache. Route, input, weather, calibration and map/filter changes invalidate that cache; **Actualiser l’aperçu** rereads the profile list and forces fresh output. Version checks reject obsolete asynchronous generations, pending renders are shared for selection changes, and forced refresh replaces pending work without allowing its older completion to overwrite fresh cache entries. Print remains disabled until the selected documents have a current successful preview.

NavLog calls the unchanged `prepareNavigationSheet()` and clones the existing `#navigationPrintSheet`; its table, ATIS, SIA fields, handwriting areas and numeric values retain the existing print CSS. It waits for existing SIA loading and any already pending weather request. Preview composition itself does not fetch new weather. Météo calls the existing `renderRouteWeather()` with an isolated DOM target, using the same cached route stations, reporting-station resolver, raw METAR/TAF, French decoders, observation/validity and refresh timestamps. The added target parameter does not update the live weather display or its order key. **Actualiser la météo** explicitly invokes the existing refresh path and then refreshes the preview.

The aircraft summary reads the currently selected profile's editable controls: name/type, registration, TAS in current units, consumption, empty weight, fuel/taxi reserves and maximum takeoff weight. Missing optional fields are explicitly identified; no new defaults or persistence behavior are added. A missing selected aircraft produces a removable document error. Calculs refreshes through the existing calculation/model/render flow and clones the same `#calculationWorksheet`, without another worksheet engine or formula implementation.

Before hiding the map for Météo, Calculs or Imprimer, the application captures the existing `visibleMapPrintPlan()` viewport. `buildComposedMap()` uses the established `renderVisibleMap()` and `printOverlayCopy()` helpers, retaining zoom, viewport bounds, route geometry and overlay styling. The current-map document uses the current filter callback. Each saved-filter variant is fetched through the existing API and rendered with a private `createDetailedPdfFilterState()` / `createDetailedPdfOperationsFilter()` state; it never applies the profile to live controls, tiles or JSON. Unknown colors/groups are handled like existing profile application. All selected maps share the same captured viewport and route overlay. The map document markup/CSS was factored into `buildMapPrintDocument()` for reuse by both the composer and retained utility exports. Map rendering/calibration/geometry algorithms are unchanged.

The isolated preview iframe imports selected source DOM clones and embeds the existing NavLog/Calculs print rules plus shared map styles. Its width is measured before document height; it scales to the central area and exposes the whole document stack through the outer scrolling view, without nested iframe scrolling or horizontal clipping. The final action waits for images/fonts and invokes this same iframe's native **window.print()**. It does not build a different final document. The iframe remains available after printing. A prepared copy also supports the main window's native print event while Imprimer is selected; application chrome and selection controls are excluded. No custom PDF engine or dependency was added.

Named A4 pages preserve landscape NavLog/maps and portrait météo/aircraft/Calculs, with 12 mm margins. Every subsequent document starts a new physical page; normal document flow supports long weather and calculation sections. Headings avoid immediate breaks, weather product groups and calculation rows avoid splitting when they fit, and worksheet table headers repeat. Preview block labels are hidden in print. Errors are isolated per selected document: available previews remain visible, an explicit message identifies the unavailable item, and the pilot can deselect it to enable printing. A profile deleted after listing is automatically removed, as are selected profiles absent from a refreshed list. Failed profile-list refresh does not discard other document selections.

Validation: **313 deterministic tests pass across 23 files**, including **29 focused composer cases** for independent selection, document order, deletion, empty lists, cache reuse/invalidation, pending render sharing, forced-refresh races, stale-context rejection, isolated failures, cloned content, aircraft summary and unchanged map/filter geometry. Existing print tests now assert shared renderer behavior and removal of retired actions. JavaScript syntax and complete diff whitespace checks pass. The full suite is executed per test file because the worker-based runner is denied sandbox process spawning.

`test/manual-print-composer.cjs` exercises actual Chrome/PDF.js using the current saved Candi-Avigon-OL route read-only, one fixture weather response, and two API fixtures representing saved filter profiles. It verifies the default two documents without printing; all seven selected documents in order; removal of one map, removal/restoration of weather; exact source/preview NavLog, weather and Calculs text equality; distinct filter-map images with equal geometry; a single final native print invocation; clean profile deletion; and exact route, aircraft, live filters/profile, overlay, zoom and pan preservation on return. Selection changes and preview refresh issue no additional weather fetch. Its final six selected documents produce **14 nonempty A4 pages**: NavLog 1 landscape, météo 4 portrait, aircraft 1 portrait, current map 1 landscape, saved-filter map 1 landscape, Calculs 6 portrait. The unchecked profile is absent. Preview screenshots and rendered PDF pages were visually inspected; no application chrome, unwanted document, blank page or clipped NavLog was observed. Accepted run artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-JEXzbo`. The harness brings the app tab back to the foreground after PDF inspection so Chrome does not throttle subsequent offscreen PDF rendering. Native interactive print dialogs and physical printers were not exercised; the real final print entry point is checked with a print stub, and Chromium `Page.printToPDF` inspects the exact prepared document.

The existing browser harnesses were adapted to the central workflow and also pass: `test/manual-map-print.cjs` retains its normal and zoom/pan/filter scenarios with exact state preservation (`mynavai-map-print-h2ypjR`); `test/manual-calculations.cjs` retains its per-leg numeric comparisons, forward/reverse totals, edits/profile changes and six portrait pages without clipping (`mynavai-map-print-CwQgkV`). Their artifacts are under the same OS temporary directory.

CODEX-038 files: `index.html`, `js/app.js`, `js/sidebar-domains.mjs`, `js/map-print.mjs`, `server.js`, this document; new `css/print-composer.css`, `js/print-composer.mjs`, `test/print-composer.test.js`, `test/manual-print-composer.cjs`; updated `test/sidebar-domains.test.js`, `test/map-print.test.js`, `test/navigation-sheet.test.js`, `test/navlog-weather.test.js`, `test/routes.test.js`, `test/calculation-worksheet.test.js`, `test/manual-map-print.cjs`, `test/manual-calculations.cjs`. Prior CODEX-037 implementation and unrelated user launcher deletions, route/profile edits and untracked files are preserved. CODEX-038 changes no route/navigation, weather resolver/decoder, SIA, fuel/worksheet formula, aircraft persistence or map calibration algorithms.

## CODEX-037 Calculs audit and revision worksheet (2026-10-04)

**CALCULS** follows **CARTE** in the existing left domain selector. Its compact context contains an explanation and **Imprimer les calculs**. The toolbar and context stay visible; only the central map is hidden while `#calculationsView` displays the vertically scrolling `#calculationWorksheet`. The map DOM, PDF tiles, route, filters, overlay and zoom remain mounted. The existing weather-view switch now shares map-scroll preservation with Calculs, including weather→Calculs transitions and queued restoration callbacks. A successful restoration clears the saved scroll position so later map-domain switches cannot restore stale pan. Hidden map scroll events do not request new tiles.

The existing `calculateNavigation()` flow supplies the current effective route, navigation totals, independently solved outbound/return hours and the authoritative `calculateFuelPlan()` result to `buildCalculationWorksheet()` in `js/calculation-worksheet.mjs`. The worksheet never solves navigation or fuel again. `buildNavigationSheetWithUnits()`, `formatFuelLiters()`, unit conversions and the existing `formatFlightTime()` supply the same final formatting as NavLog: bearings and VS rounded to integers, distance/fuel to one decimal, ETE to the nearest second. Numeric substitutions retain extra decimals for explanation; sums and final results use the original full-precision data. Entering Calculs refreshes through the existing calculation flow; route/order/geometry/reversal, wind/DM, speed/aircraft, units and fuel edits update that model. Route/aircraft-name edits refresh its headings.

`solveWindTriangle()` was minimally extended to return its existing course/wind/air vectors, longitudinal and transverse wind components and discriminant as an audit object. `applyWindNavigation()` attaches that object to the originating waypoint and clears it on every pass, including the final point, invalid navigation and calm/no-geography fallback. The added signed correction is the normalized difference of the already solved CV and RV; it does not participate in the navigation solution. No existing numeric expression, tolerance, achievable-state rule, heading, groundspeed, timing or fuel algorithm changed. Audit objects and source labels are transient, never added to persisted route/aircraft schemas.

Each effective leg shows its endpoints, canonical coordinates, calibrated PDF distance `hypot(Δx, Δy) × nmPerPdfUnit`, the existing initial spherical geographic bearing, TAS and wind FROM. The exact vector method is explained: wind TO = FROM + 180°, `c = (sin RV, cos RV)`, `w = W × (sin TO, cos TO)`, longitudinal = `w·c`, transverse = `wEst·cos RV − wNord·sin RV`, `VS = longitudinal + sqrt(max(0, TAS² − transverse²))`, air = `VS·c − w`, and CV is the air-vector bearing. Signed correction = CV−RV in [−180°,180°); the worksheet explicitly defines drift as the opposite RV−CV. This is a reading of the solved headings, not a separate wind-triangle approximation. Magnetic conversion remains `CM = normalize360(CV − DM)`, **East positive / West negative**. ETE reads the destination's existing inbound hours (`distance NM / origin VS kt`); per-leg fuel reads `legTimeHours × active L/h`. The existing unavailable-time propagation, calm-without-bearing compatibility and geographic extrapolation are identified.

TOTAL NAVIGATION consumes the application's distance, time and consumed-fuel totals for the active direction. Internal checks compare full-precision leg sums with cumulative engine values, shared display formatting with application totals and the fuel-plan display with the authoritative plan. A mismatch is displayed as **ÉCART D’AUDIT**. The fuel section distinguishes the normal stored outbound order from its independently calculated return, even when Route inverse is active. It explains `(outboundFuelL + plannedReturnFuelL + fuelReserveL + taxiFuelReserveL) × 1.05`, then liters × **0.7 kg/L** for mass. The 5% margin and density are fixed application values. Both reserves are direct liters, not time reserves; missing reserves remain unavailable and have **no default**. The worksheet does not invent a 30-minute reserve, a taxi amount, capacity or endurance calculation.

Source annotations are presentation-only: initial TAS/wind/DM/return defaults, values from a loaded route, missing legacy fields using existing defaults, aircraft-profile values, absent optional profile values, and manually edited values. Capture-phase input listeners mark an edit before the existing recalculation listeners; profile/route loading sets the corresponding origins. A user-entered value equal to a default remains labeled as a user edit. Values retained after clearing a profile are identified as manual retained settings.

Printing reuses the existing isolated iframe/browser-print pattern from map printing. It refreshes the worksheet, clones the **same rendered worksheet DOM**, loads `css/calculations.css`, waits for styles/fonts, then invokes the iframe's native `print()` and removes it on `afterprint`. The document contains no toolbar/sidebar/map. A named **A4 portrait** page and normal unbounded document flow support multiple physical pages; section headings avoid immediate breaks, small blocks/rows avoid splitting and table headers repeat. The existing NavLog DOM, renderer, preview, unnamed A4 landscape page and `css/style.css` were not changed. No custom PDF engine or dependency was added.

Validation: **284 deterministic tests pass across 22 files**, including 20 focused worksheet cases, numeric equality with engine/NavLog snapshots, full-precision reconciliation, divergence detection, route reversal, wind/aircraft/DM edits, source/default labels, invalid/empty routes, real switch-function scroll preservation and print-document isolation. Node's worker-based test runner hits sandbox `spawn EPERM`; executing each test file directly completes the entire suite. JavaScript syntax and diff whitespace checks pass.

`test/manual-calculations.cjs` reuses isolated headless Chrome and reads the current saved Candi-Avigon-OL route without saving edits. It verifies five legs in order, visible toolbar/sidebar, scrolling, exact per-leg CM/RV/distance/ETE equality with the actual rendered NavLog, consumed fuel and distance/time totals, reversal, wind/fuel/profile changes, source labels, exact map zoom/scroll restoration, identical screen/print worksheet content and iframe cleanup. On the current local route/profile data, forward totals are **39.9 NM / 32:06 / 8.0 L** and reverse **39.9 NM / 28:27 / 7.1 L**; with manually set 10 L reserve and 2 L taxi, the one-way plan is **21.0 L / 14.7 kg** in both displayed directions. After additional live-control edits and switching to KR2S, the browser-print document produces **six nonempty A4 portrait pages**, with no detected horizontal clipping and with fuel/totals present. Screen and print-media screenshots were visually inspected. Artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-LNmW3r`. The harness copies the actual iframe stylesheet rules into its separate PDF-inspection tab, avoiding cross-origin stylesheet fetching from about:blank; production printing loads the real stylesheet in its same-origin iframe. Weather acceptance uses fixtures, not live provider data. Native interactive print-preview dialogs and physical printers were not exercised.

Files changed: `index.html`, `js/app.js`, `js/sidebar-domains.mjs`, `js/wind-navigation.mjs`, `server.js`, `test/sidebar-domains.test.js`, `test/weather.test.js`, this document; new `js/calculation-worksheet.mjs`, `css/calculations.css`, `test/calculation-worksheet.test.js`, `test/manual-calculations.cjs`. Pre-existing launcher deletions, route/profile edits and unrelated untracked user files are retained untouched. No duplicate navigation engine, persistence change or validated navigation/fuel algorithm change was introduced.

## CODEX-036 Carte sidebar and saved PDF filter profiles (2026-10-04)

The left domain selector now has **CARTE** immediately after **METEO**. It uses the existing domain-selector path: only METEO activates the central weather view. CARTE leaves the map in the central viewer, with the toolbar and sidebar still visible; switching domains changes no route, waypoint, zoom, pan, weather cache, NavLog or live filter state.

The existing Calibration button and FILTRE PDF element are moved as their original DOM nodes into CARTE when the app starts, so their established dialog and immediate PDF redraw listeners are retained. The PDF menu is displayed inline in the scrolling sidebar. `Centrer sur la route` remains in the top toolbar. No calibration math, PDF geometry, navigation, SIA or weather behavior was changed.

CARTE also contains named saved PDF filters. Profiles are JSON documents under `nav/pdf-filter-profiles/`, exposed only by the local Node server's `/api/pdf-filter-profiles` CRUD endpoints and validated as `{ format: "mynavai-pdf-filter-profile", version: 1, name, filterState }`. The state contains all current logical settings: four master families, every image/vector/text subgroup, and normalized uppercase `#RRGGBB` fill, stroke and text color selections. Renderer caches, tile state and DOM references are never persisted. Atomic local-file writes and the route/aircraft directory checks are reused; browser localStorage is not used.

Sauvegarder creates a new name and rejects a duplicate rather than overwriting it. Charger applies the saved logical state and redraws only through the existing filter path. Editing remains live but does not change the stored profile; Mettre à jour explicitly overwrites the selected profile. A different name saves an independent copy, and Supprimer removes only the selected stored profile while leaving the live map filter untouched. Color controls discovered after an early load retain the pending logical values; color entries absent from the current or a future PDF are ignored safely while common generic and color settings restore normally.

Verification: 264 deterministic tests pass, including server CRUD/restart persistence, duplicate rejection, complete state validation, and sidebar/map/weather placement tests. `test/manual-carte-profiles.cjs` exercised the live browser: CARTE kept the map visible, Calibration/FILTRE PDF left the top bar, Centrer sur la route remained there, and save/load/update/save-as/delete preserved live map state.

## CODEX-035-FIX1 source-driven NavLog ATIS labels (2026-10-04)

The DÉPART and ARRIVÉE ATIS label now identifies the same resolved reporting station used by the existing CODEX-035 METAR cells: `ATIS (LFMT)`, for example, when LFNG falls back to LFMT; direct LFMV uses `ATIS (LFMV)`. A station still appears in parentheses when it has no published XML-SIA ATIS service, but no phone is invented.

XML-SIA is the sole authority for ATIS metadata. `js/sia-navlog.mjs` follows the existing exact XML-SIA aerodrome identifier index, then only that aerodrome's linked XML-SIA `Service=ATIS` records and their linked `Frequence` rows. The helper retains published frequencies internally without changing the compact table layout. It extracts the first French ten-digit telephone number only when it follows a `TEL` or `TEL ATIS` marker in that ATIS frequency's `<Remarque>`; grouped and compact source formats normalize to two-digit groups for display. A TWR/other-service remark, bare numeric value, missing remark, missing service, missing XML aerodrome, or ambiguous XML aerodrome supplies no phone. No airport, frequency or phone map is hard-coded; no web lookup or persistence is added.

The existing first-column ATIS cell renders the source ICAO and, when present, its phone below it using the same sheet DOM for preview and print. Narrow no-break spaces preserve phone digit grouping in the constrained cell without changing row height or table dimensions. The rendered phone always belongs to the exact source ICAO shown beside it. Weather selection, cache/fetch behavior, METAR/TAF parsing, endpoint radio/runway lookup, airspace/radio rules and navigation wind/calculations are unchanged.

Focused source-fixture coverage is in `test/sia-navigation.test.js`, and the NavLog renderer assertions are in `test/navlog-weather.test.js`. They cover LFMT/LFMV, service-to-frequency linkage, `TEL ATIS`, `TEL`, compact digits, absent phones/services, non-ATIS safety, fallback/direct resolved-source labels, preview/print parity and unchanged weather cells. The full suite passes **261 tests**. The real Chrome fixture verifies LFNG→LFMT and LFMV directly from the installed 2026-09-03 XML-SIA pair: LFMT displays `04 67 13 11 70`, LFMV `04 90 84 32 84`, both preview/print values match, manual cells remain blank, no populated cell overflows, and the PDF remains one A4 landscape page. Artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-iqzbfr`.

## CODEX-035 NavLog endpoint METAR prefill (2026-10-04)

DÉPART and ARRIVÉE now prefill only Heure, Pt Rosée, Vent ° / Kt, Visi, T° and QNH from the existing in-memory weather snapshot. The first and last effective waypoints (including reversed routes) use the unchanged route-aware reporting-station resolver: direct products win, otherwise the existing nearest reporting station within 50 NM supplies the observation. Actual reporting identity is retained in cell tooltips; no airport mapping is hard-coded.

Values are parsed from raw METAR, never French presentation text or TAF: DDHHMMZ supplies HH:MM UTC; temperature/dew-point groups preserve negative M values; wind retains calm, VRB and gusts in compact direction / knots form (MPS is converted to knots); 9999/CAVOK displays 10 km+, numeric metres display kilometres; Q groups supply hPa digits only. Missing fields remain blank, including after refresh. Trends and remarks cannot fill missing observation fields. Info, App/CFU, Sunset, Remarques, ATIS, Clearance, Horamètre and Bloc Départ stay untouched.

Opening NavLog waits for the existing weather loader after SIA loading. Fresh snapshots are reused without requests; concurrent consumers share the pending load. No second weather fetch path, provider change or persistent weather storage exists. The shared prepareNavigationSheet renderer fills the same DOM for preview and beforeprint using the latest snapshot. Native printing uses currently held observations synchronously. Navigation wind, heading, drift, groundspeed, timing, fuel, waypoint QNH, layout and print dimensions are unchanged; weather-to-navigation wind integration remains future work.

Deterministic fixture coverage is in test/navlog-weather.test.js, including LFNG served by LFMT, direct LFMV, formatting, missing fields, refreshed state, cache reuse, concurrent loading, selective cell writes and navigation-wind preservation. Explicit Actualiser requests wait for a pending consumer then force refresh, including immediately after cached tab entry.

Verification: 258 tests across 20 files pass sequentially (the parallel Node test runner is blocked by sandbox spawn EPERM); syntax and diff whitespace checks pass. test/manual-navlog-weather.cjs loads the saved Candi-Avigon-OL route read only with fixture weather in real Chrome. Departure shows 19:00 / 17 / 020 / 08 / 10 km+ / 19 / 1026; arrival shows 19:00 / 18 / 000 / 00 / 10 km+ / 20 / 1026. Preview and print values match, manual cells stay blank, no populated cell overflows, and the PDF contains one A4 landscape page. Reopening uses the single cached request; Actualiser supplies revised departure 20:00 / -5 / 160 / 20 G30 / 4 km / -2 / 1020. Navigation wind controls remain unchanged. Screenshot/PDF artifacts: C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-5XFGs7. Native interactive print dialog and a physical printer were not exercised. No live weather is used by automated or browser acceptance tests.

## CODEX-034 route weather view (2026-10-03)

The existing **METEO** domain keeps the top toolbar and left sidebar in place. Selecting it hides only `#mapContainer` inside `#viewer` and shows `#weatherView`, which scrolls vertically within the same central area. Switching domains toggles presentation only; it does not reload the planner, render/recenter the PDF map, or alter route, pan, zoom, waypoint, aircraft, or navigation wind state. The existing METEO sidebar wind inputs remain their existing navigation controls; fetched observations are not connected to them or to NavLog calculations.

Route-weather location selection uses only current SIA aerodrome identifiers, names and geographic coordinates, and the geographic positions of current route waypoints. Aerodromes within **10 NM of any route segment** are considered route relevant, with exact departure and destination aerodromes retained as endpoint exceptions. Duplicate identifiers in the two SIA exports prefer the unique XML-SIA aerodrome, falling back to a unique AIXM record; ambiguous identities are omitted. Weather comes from the live, no-key AviationWeather.gov Data API (`/api/data/metar` and `/api/data/taf`) through the local Node server at `/api/weather`. The browser makes same-origin requests to the local server; no browser-to-provider CORS dependency, third-party framework, API secret, or database was added. The server validates and deduplicates ICAO station identifiers, accepts up to 30 per request, applies a 10-second timeout, and fetches METAR and TAF concurrently. The browser batches larger route station sets in groups of 30.

SIA identifies locations only; AviationWeather.gov supplies published weather messages and provider times. A route aerodrome is used directly when either product is available. Otherwise a route-relevant reporting station with at least one actual product may cover it only if it is the nearest such station within **50 NM great-circle distance**. No product is transferred or attributed to the route aerodrome: cards show the actual reporting identifier and name, and list the route locations covered. Several locations resolving to one station share a single card. If no suitable station/product exists, the location is explicitly marked unavailable. Provider failure retains prior in-memory results with an error message.

METAR and TAF raw strings remain visible as authoritative source text. A deterministic local decoder translates common wind (including variable direction ranges), visibility/CAVOK, weather, cloud, temperature/dew point, QNH/altimeter setting, observation time, TAF validity and TEMPO/BECMG/FM/PROB groups into French. Unknown groups stay in raw text and are labeled non-decoded by the aid where recognized as unsupported; no weather values are inferred or sent to an LLM. Unsupported/unimplemented remarks and formats may remain undecoded. Observation and validity timestamps are displayed in UTC when supplied. The top-bar **Actualiser** button forces a new request. Automatic tab entry uses a transient in-memory snapshot with a five-minute freshness window; no weather is written to SIA indexes, route JSON, AIRAC files or persistent storage. Geometry/location-set changes while METEO is open trigger a new selection/fetch; requests are batched, and responses that finish after a route change trigger a fetch for the latest route.

Focused coverage is in `test/weather.test.js`: geographic corridor selection, direct and fallback stations, LFNG-to-LFMT-style generic resolution, fallback cutoff, deduplication, raw retention, French decoder cases, unsupported groups, view preservation, transient storage, refresh/failure and request batching. The existing `test/sidebar-domains.test.js` continues to cover exclusive tab selection and planner-state preservation. No weather value is passed to `applyWindNavigation`, `recalculateNavLog`, or route persistence. A live-provider/browser manual acceptance check depends on network reachability and a running local server; automated tests use fixtures/source assertions and do not call live weather.

### CODEX-034-FIX1 route progression ordering

Route-relevant aerodromes are ordered by their closest projected position along the **current effective waypoint sequence**, using geographic latitude/longitude rather than PDF coordinates. Each leg contributes its great-circle length to cumulative route progress; local geographic projection determines the nearest point and along-leg fraction. Reversed routes use `getEffectiveWaypoints()`, so progress and display ordering reverse with navigation direction. A route geometry/order edit recomputes the relevant location list and its progress.

Reporting-station blocks inherit the order of the route locations they serve. Locations are passed to the existing resolver in route-progress order; its first insertion of a deduplicated station is therefore at the earliest served progress, and its served-location labels retain that order. A fallback station's own geographic position does not move the block away from the route location that caused the fallback. Weather-request identity uses the sorted set of station IDs separately from presentation order, so reversing or editing a route without changing the selected station set reuses the existing in-memory weather snapshot; refresh and freshness behavior are unchanged. Focused tests cover polyline progression, non-alphabetical ordering, fallback placement, deduplication, reversal, route edits, and stable cache identity.

### CODEX-034-FIX2 route-corridor selection and destination ordering

The previous **25 NM route corridor** was too broad: on the saved LFNG–AS–Garon Pistes–BC–SW–LFMV route it admitted LFMI, LFMO and LFMY despite those aerodromes lying well off the flown path. `WEATHER_ROUTE_CORRIDOR_NM` is now **10 NM**, measured from each aerodrome to its nearest projected position on the current geographic route polyline. The route geometry is prepared once per selection pass (segment lengths and cumulative lengths), then each aerodrome is measured once. No ICAO-specific inclusion or exclusion is used. Exact route departure and destination identifiers are included even outside the corridor; these endpoint flags force departure to the beginning and destination to the end of route progression. The SIA/location result is memoized against ordered waypoint names and geographic positions, so ordinary navigation recalculations do not repeat the aerodrome-to-route geometry scan.

On the current saved acceptance route, the local geographic calculation places LFNG about **0.7 NM** from the line, LFMT about **5.2 NM**, LFTW about **0.3 NM**, and LFMV about **0.8 NM**; all are retained (LFNG and LFMV are also endpoint exceptions). LFMI is about **21.7 NM**, LFMO **14.8 NM**, and LFMY **19.8 NM** from the route and are excluded by the generic 10 NM corridor. LFNG can still resolve to LFMT through the existing actual-product and 50 NM fallback rule. Reporting-station blocks continue to inherit route-context position and deduplication order. Any group serving the current destination is explicitly sorted last, including when that same reporting station is shared with an earlier context. Reversal recomputes endpoint roles and route progress; changing only order/relevance while retaining the same station-ID set reuses weather already in the in-memory snapshot. Provider requests, METAR/TAF parsing, decoding, refresh and cache freshness are unchanged.

Focused tests cover tight-corridor inclusion/exclusion against these deterministic geographic fixtures, endpoint exceptions, direct intermediate products, fallback placement, destination-last behavior, reversed-route order, edits, and unchanged provider/decoder paths. The full-source route distance figures use the current saved Candi-Avigon route and the current local calibration; they are local geographic approximations, not a new navigation-distance calculation.

## CODEX-033 full-screen NavLog preview before printing (2026-09-29)

The planner's **Imprimer la navigation** action loads SIA if needed, refreshes the existing `#navigationPrintSheet`, and enters the in-app NavLog Preview. It does not invoke printing. Preview state is held in the focused `navLogPreviewActive` flag and `body.navLogPreviewActive` class; `showNavLogPreview()` and `hideNavLogPreview()` switch visibility without reinitializing the planner or changing route state. **Retour** exits preview and restores focus to the planner action. Escape also exits while preview is active.

The preview reuses the exact same `#navigationPrintSheet` DOM and `prepareNavigationSheet()` content renderer as printing; there is no second NavLog generator. The full-screen PDF-viewer-style presentation has a fixed top toolbar and a separate vertically scrolling document area. Its `.navLogPreviewPage` items are stacked vertically with a modest gap, so future pages can use the same viewer without changing the toolbar or scroll container; the current NavLog remains one page. Screen fit prioritizes width only: each page scales proportionally to the available viewer width with modest side margins, and its height follows naturally, without shrinking to fit the viewport height. Print media explicitly clears this transform and resets viewer-only positioning, dimensions, overflow, margins and decoration, so screen sizing and scrolling cannot affect physical print dimensions or pagination. The toolbar and planner chrome are screen-only. Crucially, `#navLogPreview` remains the visible print ancestor: the print rule hides other direct body children, hides the toolbar, resets the viewer container, and shows the existing sheet. A4 landscape, existing table geometry/typography and one-page behavior are retained.

## CODEX-032 exact aerodrome endpoints, runway designations and equal print fonts (2026-09-27)

Only the first and last waypoints receive the new aerodrome lookup. Their trimmed, case-normalized **name** must exactly equal a published SIA aerodrome identifier; geographic proximity and partial names are not used. Intermediate waypoints receive no aerodrome radio or runway lookup even if their names match. An unknown endpoint contributes no aerodrome information. `js/sia-loader.mjs` creates an in-memory identifier index from AIXM `AhpUid/codeId` and XML-SIA `Ad/@lk` (`[LF][NG]` → `LFNG`), and attaches source `Rwy` rows through typed `AhpUid` or `Ad pk` references. No route format or generated database changes.

The endpoint RADIO path prefers the exact XML-SIA `Ad` and its typed `Service` → `Frequence` links; AIXM is a fallback if XML-SIA has no usable service. It selects the published TWR/Tour service when present, otherwise AFIS, otherwise A/A, and retains a distinct SOL service for a controlled aerodrome endpoint. It displays all distinct frequencies under the chosen service and all distinct published runway designations as separate `RWY <designation>` lines. It does not choose an active runway from wind. Duplicate identifiers within one export remain ambiguous and produce no endpoint information. En-route CTR/TWR, SIV, APP-sector and geometry logic are unchanged; the old proximity-based helper is not called by NavLog endpoint rendering.

In the installed 2026-09-03 exports, exact `LFMU` resolves XML-SIA `Ad` pk 14, TWR 120.175, runway 09/27; exact `LFNG` resolves `Ad` pk 528, A/A 120.605, runway 14/32. A waypoint named `LFMU-Beziers` or `LFNG A/A` does not trigger the special endpoint lookup. The RADIO print body now uses **6.5 pt bold**, exactly the same as `Altitude planifiée` (6.5 pt bold); the former CODEX-031 4.5 pt RADIO instruction is superseded. Separate RADIO lines and table widths remain unchanged.

Verification: **213 tests across 18 files** pass sequentially. Focused tests cover exact first/last matching, intermediate exclusion, unknown names despite airport coordinates, AFIS and multiple runway/frequency retention. The full-source route audit asserts LFNG/LFMU endpoint data, a nearby unknown name produces no endpoint entry, and the existing Béziers CTR and Montpellier en-route radio checks remain passing. The Chrome print check used an in-memory copy of the saved Béziers route with endpoint names `LFMU` and `LFNG`, without editing the saved route: computed RADIO and altitude fonts were both 8.66667 px (6.5 pt) at weight 700; departure and destination RADIO showed the source-derived two-line entries, no populated text escaped its cell, and the landscape PDF contained one page. The generated screenshot was visually inspected.

## CODEX-031 NavLog RADIO and planned-altitude typography (2026-09-27)

Printed RADIO text is **4.5 pt bold**, reduced exactly 2 pt from the previous declared 6.5 pt. Printed `Altitude planifiée` text is **6.5 pt bold**, including waypoint altitude/QNH and leg airspace entries. The leg-row cells now carry explicit RADIO and altitude classes: inspection found the former print selector addressed column 8 (altitude) rather than column 7 (RADIO). These rules affect only the print table cells; column widths, table geometry and SIA/navigation data are unchanged. `js/app.js` joins the existing RADIO service entries with a newline, and print CSS preserves each newline with `white-space: pre-line`. Thus `TWR 118.200 / 118.775` remains together on one line, immediately followed by `SIV 125.900` on the next when both entries apply. The data model and radio selection/deduplication rules are unchanged.

Verification: all **211 tests across 18 files** pass. `test/manual-navlog-typography.cjs` loaded the actual saved Béziers route and SIA pair in Chrome print mode. Computed fonts were 6 px (4.5 pt) RADIO and 8.66667 px (6.5 pt) altitude, both weight 700; TWR/SIV text contained the expected single newline, no populated RADIO or altitude text escaped its cell, and the landscape PDF contained one page. The generated print screenshot was visually inspected. The pre-existing map print browser check also passed.

## CODEX-030 NavLog SIV, CTR/TWR and APP-sector presentation (2026-09-27)

The in-memory SIA model and three-level route analysis retain every AIXM RAS and `SECTOR` record, including `txtLocalType`, geometry, vertical limits and source diagnostics. Printed leg airspace excludes all `RAS` and specifically `SECTOR` with `txtLocalType=APP`; this is a presentation rule applied after the existing geographic and vertical analysis. Other relevant airspaces, including CTR, TMA and R/P/D areas, retain their ordinary filtering and printing. APP-sector services do not contribute RADIO entries. The Béziers CWA geometry and per-waypoint QNH calculation are unchanged.

An exactly intersected RAS with a resolved XML-SIA SIV/FIS association now contributes **`SIV <frequency>`** to RADIO, once per distinct value in the leg. The prior `LOCATION INFO <frequency>` wording is superseded. Unresolved or ambiguous associations remain diagnostic and produce no guessed radio. The RAS source linkage and frequency remark parsing remain as described in the earlier CODEX-030 section below; no sector or frequency is hard-coded into production.

For AIXM CTR transit, `js/sia-ras.mjs` builds an in-memory association to an XML-SIA CTR with matching normalized name or named part and overlapping source geographic bounding boxes. This cross-export match is an inference because the exports have separate identifier spaces. The XML-SIA `<Service><Espace pk=...>` relationship is the typed authority for a CTR's radio service, and `<Frequence><Service pk=...>` supplies its frequency. Only `Service=TWR` with `IndicService=Tour` or `Tower` is accepted for an airborne transit; `Sol`/Ground is excluded. Missing or multiple cross-export matches remain unresolved/ambiguous. If the linked Tour service publishes multiple frequencies without enough applicability information to select one, RADIO shows **all distinct published Tour values** as `TWR x / y`; the association records `multiple-published-tour-frequencies` and individual frequency source IDs. CTR radio is added when the leg's exact horizontal crossing is vertically relevant, including a crossed CTR with indeterminate vertical status. Repeat CTR entries collapse in the same leg. Aerodrome departure/destination TWR and SOL behavior remains separate and unchanged. Other existing airborne service paths remain available outside suppressed APP sectors.

In the actual 2026-09-03 pair, XML-SIA Montpellier CTR pk 1197 links Tour service pk 5410 to 118.200 and 118.775; Sol service is separate and is absent from transit RADIO. XML-SIA Béziers CTR pk 1166 links Tour service pk 720 to 120.175. The saved Béziers–Candillargues route now prints CTR BEZIERS 1 with `TWR 120.175` on the first leg, while CTR BEZIERS 2 stays geographically excluded. Later Montpellier CTR legs print `TWR 118.200 / 118.775` alongside `SIV 125.900` when both apply. `SECTOR FA 1`, `SECTOR FE 1` and `SECTOR FE 3` no longer appear in the printed altitude list. CTR, R 191 C and TMA entries remain where relevant. `test/manual-navlog-radio-audit.cjs` loads both actual source files and asserts these route results; focused tests cover semantic APP suppression, source-linked CTR/Tour selection, multiple Tour values, SOL exclusion, SIV formatting and deduplication.

This still depends on supported AIXM crossing geometry and a defensible cross-export CTR match. XML-SIA part geometry remains unverified, and source remarks may leave the choice between multiple Tour frequencies unresolved; the printout lists them instead of choosing one. Verification: **211 tests across 18 files** pass sequentially; both full-source audits and the Béziers arc regression pass; syntax and diff whitespace checks pass.

## CODEX-030 SIA RAS information in NavLog RADIO (2026-09-27)

All AIXM `Ase` records of type `RAS` remain in the in-memory model and per-leg diagnostics, including their raw type, `txtLocalType`, geometry and source fields. `js/sia-navlog.mjs` excludes every RAS from the printed leg `Altitude planifiée` airspace list, whether its vertical result is definite or indeterminate. CTR, TMA, restricted/prohibited/danger areas and other non-RAS airspaces retain their prior display logic. The existing waypoint planned-altitude/QNH text is unchanged.

`js/sia-ras.mjs` builds a source-backed radio association for each RAS. It requires `txtLocalType = FLIGHT INFORMATION SECTOR`, an exact normalized name match to one XML-SIA `SIV` `Espace` plus `Partie`, a typed FIS `Service` link to that `Espace`, and a typed `Frequence` link to the service. When frequency remarks distinguish numbered SIV parts, the matching `Partie` number selects the frequency. A service with exactly one unnumbered frequency can supply that frequency. Conditional exclusions in remarks are not promoted to unconditional radio advice. Missing or conflicting evidence remains `unresolved` or `ambiguous`, with source IDs and reasons in `model.rasAssociations`; no frequency or airspace identity is hard-coded in production. A resolved radio entry appears only when that RAS has a supported, exact horizontal crossing on the leg, independent of altitude; duplicate entries collapse. Unsupported geometry cannot create a confirmed radio crossing. The existing aerodrome and other airborne-service RADIO logic remains in place.

The 2026-09-03 export contains **403 AIXM RAS**: 129 flight information sectors, 122 DLG-ATS, 109 FBZ, 23 RMZ, 10 FRA, 9 TMZ and 1 RMZ-TMZ. The current association audit resolves 33, leaves 368 unresolved, and marks 2 ambiguous. Source-backed examples from different areas are `LFSTFS1` Strasbourg 1 → STRASBOURG INFO 136.135, `LFRBFS4P1` Iroise 4.1 → IROISE INFO 135.830, and `LFQQFS1` Lille 1 → LILLE INFO 126.480. XML-SIA Montpellier `SIV` pk 300223 links FIS service pk 5370 to frequencies 134.375 for sectors 1/1.1/1.2, 125.900 for 2/2.1, and 136.625 for 3. The saved Béziers/Montpellier route crosses AIXM `LFMTFS2` on its later legs, so those leg RADIO cells show **MONTPELLIER INFO 125.900**; its first leg has no confirmed FIS-sector radio. This follows the actual sector and the frequency remark; 134.375 belongs to Montpellier sector 1. All RAS altitude labels are suppressed on that route, while its other airspace labels remain. `test/manual-ras-audit.cjs` checks the complete source pair and saved route; set `SIA_RAS_AUDIT_FULL=1` for every RAS record and association. Focused fixture coverage checks part-number selection, deduplication, distinct frequencies, unresolved behavior, preserved non-RAS labels and ALT/RADIO placement.

The radio mapping is intentionally limited by exact source-name linkage, explicit service/frequency links, and supported geometry. Source records with different naming, conditional frequency context, or unsupported boundaries stay inspectable without a guessed radio instruction. The sequential regression suite passes **210 tests across 18 files**; syntax and diff whitespace checks pass.

## CODEX-029-FIX1 Béziers horizontal airspace segregation (2026-09-27)

Focused investigation of the real saved `nav/saved-routes/Bezier-Candi.json` first leg, **LFMU-Beziers → debut Mili**, using the current `maps/marseille-2026.calibration.json` geographic transform. Canonical geographic endpoints are approximately (43.3243531291, 3.3509304528) and (43.3900343538, 3.5267103872). The pre-fix print included both `CTR BEZIERS 1 [D] 0 HEI/1500 AMSL` and `CTR BEZIERS 2 [D] 800 AMSL/1500 AMSL`, although this leg travels north/east through part 1 and stays north of part 2.

**Root cause:** `js/sia-geometry.mjs` computes arc bearings clockwise from north, but its CWA/CCA sweep selection had the Cartesian sign reversed. AIXM `Abd` 1568256 (`LFMU2`) ends with a CWA 7 NM arc centered on 43.323333, 3.353333. The wrong sweep took the long path around the circle and expanded the derived southern boundary north to about 43.439904°N, falsely including the route. CWA now advances bearing in the positive direction; CCA decreases bearing. The same AIXM boundary now has max latitude about **43.290556°N**. Its arc radius and source vertices remain unchanged. This is a generic bearing-convention correction, with no named-airspace special case, text filter, altitude adjustment, route change or map-calibration change.

The Level 1 representation keeps AIXM `Ase`/`Abd` source boundaries and XML-SIA `Espace` → separate `Partie` → per-part `Volume` links. XML-SIA Béziers `Espace` pk 1166 contains part 1 pk 167 and part 2 pk 4410. The XML `Geometrie` coordinates are latitude,longitude; its expanded curves provide independent source evidence, but XML contour grammar is still unverified and the engine does not promote those XML parts to confirmed polygons. In the AIXM model, `LFMU1` and `LFMU2` are separate `Ase` records with separate `Abd` boundaries. `js/sia-navlog.mjs` bbox-filters each part and performs geographic segment/polygon containment or edge intersection **on that part**, then evaluates only its linked limits/volumes. Parent membership cannot turn a sibling part into a crossing. Level 2 retains per-part horizontal states independently of altitude; Level 3 applies the existing two-altitude/two-QNH vertical test only after a supported horizontal crossing. A bbox overlap alone does not produce a printed crossing.

The post-fix real-leg diagnostic (`node test/manual-beziers-horizontal.cjs`) loads the complete actual SIA pair, reads the saved route and calibration, and reports source IDs, geographic endpoints, bboxes, candidate and intersection states, plus print labels. AIXM `LFMU1`/`Abd` 1568684: bbox candidate **yes**, exact intersection **yes**, printed **yes**. AIXM `LFMU2`/`Abd` 1568256: bbox candidate **no** after correction, exact evaluation skipped because bbox proves disjoint, printed **no**. XML-SIA part 1 is an indeterminate bbox candidate; XML-SIA part 2 is not a candidate. The real leg prints `CTR BEZIERS 1 [D] 0 HEI/1500 AMSL` and `SECTOR FA 1 0 HEI/FL145`; it does not print CTR Béziers 2. The earlier CODEX-029 full-route probe's three-CTR list was produced with the incorrect CWA sweep and is superseded for this Béziers case.

Regression coverage: `test/sia-navigation.test.js` now verifies the Béziers southern CWA stays south, a shared-parent multipart fixture cannot leak its sibling, route entry/exit/full crossing, start/end containment, boundary touch, nearby exterior, and bbox-only false positives. The real-source saved-route test asserts part 1 crossed and part 2 not crossed; it is kept separate from the fast test suite because loading the two complete XML exports takes about 24 seconds. All **209 tests in 18 files** pass sequentially, and the real-source regression passes. In one measured run, complete SIA load took 23.93 s and the Béziers route analysis about 9.9 ms; no meaningful performance penalty from the sign correction was observed. `git diff --check` and syntax checks pass. Remaining limits are those documented under CODEX-029: XML-SIA contour grammar and FNT/incomplete AIXM boundaries are still unsupported, and long geographic route segments/dateline handling remain unverified.

Changed for FIX1: `js/sia-geometry.mjs`, `test/sia-navigation.test.js`, this CODEX.md section; new `test/manual-beziers-horizontal.cjs`. The current per-waypoint QNH work was already present and is unchanged by this fix.

## Per-waypoint QNH for saved routes and SIA FL comparisons (2026-09-27)

Each waypoint now has a numeric `qnh` in hPa, edited alongside its altitude in the waypoint dialog. The default is **1013.25 hPa**. The editor and server accept finite numeric values from 800 through 1100 hPa; an empty or invalid editor value is rejected. Route version remains 1: save serializes `qnh` on each waypoint, and route validation normalizes older saved/imported waypoints with a missing or null `qnh` to 1013.25. The browser also defaults missing in-memory waypoints during load, print and analysis. QNH is not a route-global setting; the value on A and the value on B may differ.

For a waypoint whose planned altitude reference is `QNH`, `js/sia-navlog.mjs` treats its altitude as the indicated QNH altitude and derives an ISA standard-pressure altitude with `Hstd = 145366.45 × [1 − (QNH/1013.25)^0.190284 × (1 − Hqnh/145366.45)]`, feet and hPa. This is the standard-atmosphere pressure relationship used to compare the point to SIA `STD/FL` limits (FL value × 100 ft). [FAA's pilot/controller glossary](https://www.faa.gov/air_traffic/publications/ATpubs/ATC/PCG/F.HTM) distinguishes QNH altimeter altitude from the 1013.2 hPa flight-level datum; the formula applies that datum change under ISA assumptions. For `QNH` waypoint altitudes, compatible SIA `ALT/AMSL` limits compare to the indicated altitude value. `FL` waypoint altitudes continue to compare directly to `STD/FL`; explicit `AMSL` altitude retains the previous conservative FL policy. QFE and ASFC waypoint altitudes remain unresolved where a datum/terrain conversion would be required. Neither the QNH value nor this conversion resolves a nonzero `HEI/ASFC` floor, supplies terrain elevation, or corrects temperature/pressure variation along a leg.

The existing two-altitude rule is now explicitly **two altitude and two QNH**: evaluate the whole horizontal leg once at waypoint A's altitude using A's `qnh`, and once at waypoint B's altitude using B's `qnh`; do not interpolate. Level 2 horizontal results remain cached when only either QNH changes. Level 3's cache key includes each waypoint's QNH, so editing A or B recomputes the vertical result without reparsing SIA or recomputing geometry. A known compatible bound may clear a volume, and a volume remains relevant if either endpoint test penetrates it.

The printed waypoint row's existing **Altitude planifiée** cell appends the stored per-waypoint QNH immediately after the altitude, for example `56 ft AMSL (QNH = 1013.25 hPa)` or `1500 ft QNH (QNH = 1007 hPa)`. This uses the effective route order, including return display. It adds no print column and does not change the separate blank ATIS QNH writing boxes. Focused tests cover a nondefault value surviving save/load, missing legacy values, invalid values, editing, printed order/value, endpoint A/B FL classification, horizontal cache reuse on a QNH edit, and continuing terrain uncertainty. The sequential complete suite passed **207 tests across 18 files**.

Changed: `js/waypoint-altitude.mjs`, `js/app.js`, `js/sia-navlog.mjs`, `server.js`, `index.html`, `test/routes.test.js`, `test/sia-navigation.test.js`, and this entry. Earlier CODEX-028/029 notes about no QNH data or conversion describe the prior implementation and are superseded here.

## CODEX-029 verified AIXM geometry, vertical relevance and compact NavLog (2026-09-27)

Purpose: reduce the CODEX-028 bbox candidate flood by calculating supported horizontal intersections, evaluating both planned endpoint altitudes, and printing only relevant confirmed crossings. The parsed Level 1 SIA model still retains both raw exports. Level 2 still caches all bbox candidates and their per-part horizontal state (`crossed`, `clear`, `indeterminate`) independently of altitude; geometry changes invalidate touching legs. Level 3 recomputes vertical status at A and B without climb interpolation. A horizontally crossed but vertically clear volume remains in Level 2 and is omitted from the print list. `routeAnalysis()` retains per-leg candidates, intersected parts, `atA`/`atB` tests, states and reason codes for development.

`js/sia-geometry.mjs` derives AIXM `Abd/Avx` geographic rings from the authoritative raw vertices. The raw `vertices` and their `sourceFields` remain in memory. [AICM 4.5 manual](https://aixm.aero/sites/default/files/imce/library/aicm_manual_4-5.pdf) defines each vertex code as the path to the next and final-to-first closure. Supported source codes are `GRC` (great-circle sampled by spherical destination/bearing), `RHL` (rhumb path sampled in Mercator coordinates), and `CWA`/`CCA` (clockwise/counterclockwise circle arc from source center/radius). Explicit `CIR` has a one-vertex implementation, although no CIR `Abd/Avx` was observed in these exports. Arc radii accept NM/KM/M; endpoint distance from the center must agree with radius within max(0.05 NM, 0.5% of radius), otherwise the part stays unsupported. Derived segments have at most 0.25 NM between sample points and arcs at most 0.005 NM sagitta by construction. The derived polygon and expanded bbox are separate from raw geometry. `boundaryGeoJson(aixm Abd mid)` on `window.MyNavAISiaDiagnostics` returns a geographic GeoJSON polygon for development plotting. The normal map UI is unchanged.

`FNT` requires the referenced geographic-border geometry and is unsupported. Missing coordinates, insufficient vertices and arc/radius inconsistency also stay unsupported; no fallback straight chord is used. XML-SIA `Contour`/`Geometrie`, including its `cir` instructions, remain unverified because a complete authoritative grammar and correspondence to AIXM boundaries have not been established. Multipart source airspaces retain their separate parts; XML-SIA volumes remain attached to their individual `Partie`. AIXM `Ase` limits apply to its linked `Abd` boundaries. Geographic route legs first use bbox rejection, then point-in-polygon/edge intersection including boundary touch. The route segment is represented by the direct lat/lon segment between canonical geographic waypoint positions, while the source boundary is sampled as described above; the route geodesic itself is not densified. Very long legs, dateline/polar crossings, and chart alignment still need independent validation.

Vertical logic: compatible AMSL/ALT and FL/STD limits compare directly in their own reference. An AMSL altitude more than 2,000 ft below an FL floor is conservatively cleared; an AMSL altitude more than 2,000 ft below an FL ceiling can be treated as below that ceiling when a surface floor is present. Cases near the FL boundary remain indeterminate; this is an operational buffer, not a pressure conversion or guarantee for unusual pressure conditions. A known compatible floor/ceiling can clear one endpoint before an unknown opposite bound. SFC and **zero** HEI/ASFC are treated as surface floors for an aircraft assumed physically above ground; nonzero HEI/ASFC remains terrain-dependent. XML-SIA `AdRefAltFt` and AIXM aerodrome elevation are retained in Level 1, but a single ARP elevation cannot resolve terrain along an entire route leg, so it is not used to convert nonzero HEI/ASFC. There is no terrain grid, live QNH, QFE conversion, schedule/NOTAM activation or vertical climb interpolation.

Print uses source type and source class separately: `CTR BEZIERS 1 [D] 0 HEI/1500 AMSL`; absent class is omitted, and XML-SIA volume class is read per volume. Only `horizontal === crossed` items appear. Confirmed crossings with indeterminate vertical status get one `*` and a single print legend. Repeated geometry, reference and terrain debug messages are absent from the NavLog. Unsupported-geometry candidates stay in diagnostics and are not represented as confirmed printed crossings, so **the printout is not an exhaustive airspace clearance source**. Radio logic and all existing print columns remain as in CODEX-028.

Actual 2026-09-03 full export run: 4,452 AIXM boundaries plus 4,461 XML-SIA parts = 8,913 parts. **1,769 AIXM boundaries decoded; 7,144 total parts remain unverified** (2,683 AIXM and 4,461 XML-SIA). AIXM statuses: 2,166 insufficient vertices, 322 FNT, 185 missing coordinates, 7 invalid CWA and 3 invalid CCA. Source vertex counts: GRC 19,773, RHL 888, FNT 458, CWA 399, CCA 197; verified-boundary vertices include GRC 14,916, RHL 722, CWA 302, CCA 162. Counts refer to supported entire boundaries, never isolated vertices promoted independently.

The real LFMU (56 ft AMSL) to LFMT (1,000 ft AMSL) probe validates source-derived Béziers CTR parts `LFMU1`/`LFMU2` (class D, 0 HEI or 800 AMSL to 1,500 AMSL), Montpellier CTR `LFMT` (class D, 0 HEI to 1,500 AMSL), and the AIXM LF-R191 C boundary with its 800 HEI/2,500 AMSL terrain-dependent range. LF-R191 A/B/C geometry all decode from their GRC/RHL vertices; their nonzero HEI floors remain uncertain when relevant. Montpellier TMA records retain individual boundaries/limits; at this low altitude their directly comparable floors exclude them from print. The 56/1,000 ft probe prints eight compact entries: the three CTR entries, four surface-floor sectors with high FL ceilings, and `R 191 C 800 HEI/2500 AMSL *`. It no longer prints the former FL195/FL245, FL195/FL999 or FL660/FL999 clutter. This is a full LFMU-to-LFMT leg, so Montpellier CTR also appears; a shorter departure leg would have a different intersection set. No airspace identity or boundary is hard-coded.

Measured integration run: source discovery about 32 ms; complete parse/index/derive about 23.7 s; route horizontal+vertical about 15 ms; altitude-only recalculation about 0.55 ms with the one horizontal computation retained. Node RSS rose about 420 MB and post-load heap was about 293 MB in this run. `test/manual-sia-integration.cjs` reports source counts, geometry status/primitive counts, LFMT/LFMU/R191 data, printed route entries, timing and memory. Focused tests cover GRC/RHL closure, clockwise/counterclockwise arcs, bbox false positives, inside/crossing, SFC/zero HEI, high FL exclusion, class display, cache retention and compact print. The complete sequential suite passed **206 tests across 18 files**. App/server/module syntax and `git diff --check` passed. The earlier CODEX-028 section's `249` count was a reporting mistake for the present suite; this run counted actual per-file results.

Changed: `js/sia-loader.mjs` (derived geometry and aerodrome elevations), `js/sia-navlog.mjs` (vertical and compact display), `js/app.js` (diagnostic export/legend), `server.js` (module allowlist), `index.html`/`css/style.css` (single legend), `test/sia-navigation.test.js`, `test/manual-sia-integration.cjs`, this section; new `js/sia-geometry.mjs`. Future work: decode referenced FNT borders and XML-SIA contour grammar, inspect incomplete AIXM boundaries and arc mismatches, validate mapped rings against chart features, account for geodesic route paths/longitude wrapping, and add terrain/pressure data only with validated sources.

## CODEX-028 in-memory SIA loader and NavLog airspace/radio awareness (2026-09-27)

The app discovers the current paired exports under `SAI db/export_xml_bd_sia` from XML roots, versions and effective dates rather than fixed filenames. It selects the newest date shared by AIXM 4.5 and XML-SIA Version 5; missing, ambiguous or mismatched pairs fail clearly. `GET /api/sia/status` reports selected file metadata, and `GET /api/sia/source?dataset=aixm|xmlSia` streams only those discovered files. The static allowlist serves the SIA loader and NavLog module. Restart the Node server after changing/replacing source files and refresh the browser to load the pair. There is no derived database, disk cache, background poller or automatic AIRAC activation.

`js/sia-loader.mjs` incrementally tokenizes each response stream, materializing one XML row at a time. It accepts source encodings, rejects DTD input, validates pair date/version/source identity, and builds distinct source-typed ID maps for AIXM `mid` and XML-SIA `pk` references. The in-memory Level 1 model retains airspaces, components, volumes, aerodromes, services, frequency links and provenance/leaf fields; unresolved links and unsupported geometry are counted. Source XML remains unchanged and no parsed/indexed data is written. `js/sia-navlog.mjs` owns Level 2 horizontal candidates by route-leg geometry and Level 3 endpoint-altitude evaluation. Altitude edits reuse horizontal candidates; coordinate changes recompute only touching legs. The model lifetime is the browser page. `window.MyNavAISiaDiagnostics` can inspect status/route analysis or explicitly reload.

NavLog analysis runs after ordinary navigation calculations and does not change route order, distance, track, wind, time, fuel, altitude values or route serialization. Horizontal filtering currently uses route segment/bounding-box overlap to find possible airspaces. Exact segment/polygon intersection is enabled only for explicitly supported geometry (synthetic/test model data); actual source `GRC`/`RHL` semantics have not been verified against an authoritative specification. In the current actual pair, **8,913/8,913 parts are unverified/unsupported**. Bbox candidates are shown with **géom. à vérifier**, never as definitive crossings. This warning mode can include false positives and can miss areas when unresolved primitives extend beyond vertex bounds. It does not provide a definitive “all crossed airspaces” guarantee until geometry semantics are resolved and validated. Do not treat `Geometrie` or `GRC` vertices as polygons by assumption.

For supported geometry, the analyzer separately evaluates planned altitude at each leg endpoint. AMSL/ALT compares only to compatible AMSL limits; FL compares only to standard-pressure FL limits. No interpolation, QNH/QFE conversion, terrain lookup or pressure conversion is performed. `HEI`/`ASFC`/`SFC`, unknown references, missing limits, differing datums and secondary/conditional bounds remain indeterminate unless one known compatible bound proves a point clear. Endpoint penetrations and uncertainty stay on the leg row. Geometry limitations apply before any vertical conclusion can be definitive.

The print sheet reuses existing columns: nearby departure/destination TWR/SOL frequencies appear on endpoint waypoint rows; airborne service frequencies linked to displayed transit candidates and airspace candidate labels/reasons appear on leg rows in existing RADIO and **Altitude planifiée** cells. Tower/Ground is separated as TWR/SOL; co-located exports combine only with normalized name match and positions within 0.1 NM. Services with more than two frequencies are marked for user choice. No columns or persisted route fields were added. Initial SIA loading is asynchronous after map load; printing waits for it and reports load errors. The optional status/details panel shows AIRAC, filenames/versions, timings and diagnostics.

Full actual-source integration against `AIXM4.5_all_FR_OM_2026-09-03.xml` (43,836,708 bytes) and `XML_SIA_2026-09-03.xml` (27,215,258 bytes): discovery 31 ms, parse/index 22.54 s, 62,473 AIXM rows and 40,254 XML-SIA rows; 9,007 source airspace records, 8,913 parts, 4,556 volumes, 1,479 aerodrome records and 1,728 services. Node RSS increased about 296 MB (heap after parse about 194 MB). Dangling frequency links: AIXM 0, XML-SIA 82. A route probe retained 88 horizontal bbox candidates across an altitude-only edit with one horizontal computation; all actual geometry parts are unresolved, so it emitted zero definitive crossings. LFMT resolved TWR 118.200/118.775 and SOL 121.955; LFMU resolved TWR 120.175. R191 A/B/C source links and upper/lower limits were retained with terrain-relative floors explicit.

Verification: all **249 tests across 18 test files pass** when run sequentially. `test/sia-navigation.test.js` covers stream/chunk parsing, source-scoped identities, pair mismatch/incomplete XML, radio link roles/placement, endpoint altitude handling, FL/AMSL/terrain uncertainty, cache invalidation and server discovery. `test/manual-sia-integration.cjs` reads both complete actual XML files in memory, checks LFMT/LFMU/R191, reports counts/timing/RAM and probes a route; it writes no derived output.

Changed files for CODEX-028: `server.js`, `index.html`, `css/style.css`, `js/app.js`, **new** `js/sia-loader.mjs`, **new** `js/sia-navlog.mjs`, **new** `test/sia-navigation.test.js`, **new** `test/manual-sia-integration.cjs`, and this entry. The CODEX-027 investigation and its inventory utility remain historical source analysis.

## CODEX-027 SIA AIXM 4.5 and XML-SIA data investigation (2026-09-27)

Added a source-only structural investigation at `docs/SIA_XML_DATABASE_ANALYSIS.md` and a read-only full-file inventory utility at `test/investigate-sia-xml.ps1`. It records metadata, observed row families and counts, identifiers and typed references, aerodromes/runways/navigation aids, service/frequency chains, airspace types/classes/vertical references/schedules, geometry/coordinate encodings, cross-export matching limits, representative LFMT/LFMU/R191 evidence, unresolved semantics, and answers to the investigation questions. Counts derive from full-file scans and focused checks against the supplied 2026-09-03 exports; interpretations and unknowns are marked separately.

The inventory utility reads the original XML with DTD processing disabled and writes its JSON inventory to the operating-system temp directory. It does not change source XML, application behavior, schemas, routes, or production data. No importer, intersection engine, terrain lookup, activation service, or map integration was implemented. Existing tests were requested and are run as part of this investigation; completion results are recorded in the analysis report.

Changed for this investigation: **new** `docs/SIA_XML_DATABASE_ANALYSIS.md`, **new** `test/investigate-sia-xml.ps1`, and this CODEX-027 entry.

## CODEX-026 hierarchical detailed PDF filters (2026-09-27)

The toolbar's **FILTRE PDF** menu is a nested, collapsible technical filter for the actual page-3 paint stream, not a semantic chart-layer selector. Its families are **Images**, **Vecteurs** (exact **Remplissages** and **Traits** colors), **Textes** (exact **Couleurs**) and **Autres**. Image-size buckets remain unchanged. Each color row is generated from the cached page-3 analysis and displays a swatch, canonical uppercase `#RRGGBB`, and cached paint count. No font, text-size, line-width or dash filters are exposed.

Effective fill, stroke and text color switches are independent, including when the same RGB appears in more than one family. All detailed switches default on, so the initial full-content render still passes `operationsFilter: null`. Existing **Noir / gris**, **Bleu / cyan**, **Magenta / rouge**, **Vert**, **Autres vecteurs**, and text color groups remain inside collapsed **Groupes simplifiés** sections. A family master or simplified group is an additional gate over remembered exact-color choices: disabling/re-enabling a gate does not overwrite detailed selections. State is session-only and is not written to routes or browser storage.

The page's first render already builds per-operator families, paint kinds, normalized effective RGB values and per-color counts once. Tile renders and menu opening reuse that classification. On the current PDF, obtaining the public operator list takes about **3.35 seconds** and the paint classification about **61 ms** in Node; classification does not repeat for tiles or control changes. A sorted, compact bitset signature covers image/vector/text/other masters, simplified groups, and each exact fill/stroke/text color state; CODEX-025 includes it in tile identity, so incompatible filter states cannot share a tile. Each render filter snapshots its state so queued work cannot change meaning mid-render. Only requested visible/prefetch tiles render and the bounded cache evicts by its existing context/LRU rules. Filter changes rerender at the same zoom and scroll position; map/navigation/measurement overlays and all canonical coordinates remain independent.

For the current Marseille page 3 analysis, the public PDF.js operator list yields **28 fills / 16,599 fill paints**, **20 strokes / 30,139 stroke paints**, and **15 text colors / 5,471 text-show operations**. The exact-color controls derive from loaded PDF data; these figures are regression targets, not hard-coded choices. PDF.js's public list has already normalized source colors to RGB, so the UI describes effective RGB, not original PDF color-space provenance. Page paths encode fill/stroke action inside `constructPath`; clipping paths and graphics support remain retained. The public expanded list has 299,804 operations; the render task's cached display list remains the index source for `operationsFilter` as documented under CODEX-006.

The earlier white-fill visual experiment could not be run because the isolated Chrome harness did not produce its DevTools startup file in this environment. No claim is made about which named panels or underlying geographic details become visible after suppressing `#FFFFFF`. That control means only “allow/suppress vector fills whose effective RGB is `#FFFFFF`”; it is not labeled as a mask filter. The existing diagnostic inventory identified many opaque white vector fills, so broad collateral effects remain possible and require visual confirmation.

Verification for this change: **188/188 tests pass** across all 17 test files run sequentially. The package's parallel `npm.cmd test` runner could not start its test workers on the last attempt (`spawn EPERM`), so the files were executed directly to complete the suite. Coverage includes real page-3 inventory counts, fill/stroke/text independence, master/group gates, default bypass, stable signatures, queued-render state snapshots and tile-key isolation. `test/manual-pdf-white-suppression.cjs` captures baseline, white-fill-only, exact blue/red fill, exact white stroke/text, and restored screenshots by operating the actual UI. Its browser run remains unverified because Chrome startup failed in the sandbox; the established `test/manual-map-print.cjs` runner fails at the same missing `DevToolsActivePort` startup step. No navigation calculations, calibration, routes, waypoints, pan/zoom, measurement, printing, aircraft or persistence behavior was changed.

Changed files: `js/pdf-content-filter.mjs`, `js/app.js`, `index.html`, `css/style.css`, `test/pdf-content-filter.test.js`, **new** `test/pdf-detailed-filter.test.js`, **new** `test/manual-pdf-white-suppression.cjs`, and `CODEX.md`.

## CODEX-024 temporary cumulative map measurement (2026-09-26)

The existing empty-map context menu adds **Mesurer**. Selecting it copies the original CODEX-023 right-click canonical position as the measurement origin, independently of later menu/pointer movement. The origin marker appears immediately, with no line or distance label until a second point exists. While active, that single menu entry reads **Fin mesure**; selecting it clears all markers, segments, total and temporary state. **Créer un waypoint** retains the original-context creation/insertion workflow and does not alter an active measurement. **Créer un POI** remains disabled/deferred.

Only while measuring, a simple left click on empty map appends one point at release. The existing map controller owns the distinction: a gesture that stays below its **4 screen-pixel** threshold is a click; reaching the threshold owns a pan even if the pointer later returns to its origin. Panning follows the pointer and adds no measurement point. Pointer cancellation, capture loss, blur and Escape do not append points. CODEX-007 waypoint hits retain higher priority: waypoint gestures neither pan nor append measurement points. Right-click only opens the menu and **never adds a measurement point**. Escape dismisses the menu/cancels an in-progress gesture but retains the measurement. Outside measurement mode, empty-map left click still does nothing; explicit calibration clicks remain unchanged.

New `js/map-measurement.mjs` owns `{ active, points: [{ x, y }, ...] }` separately from waypoints, aircraft, timers and PDF state. Every point is copied in canonical **scale-1 PDF.js viewport coordinates**. `measurementDistanceNM()` applies the unchanged `pdfToGeographic()` transform and sums unchanged `geographicDistanceNM()` great-circle distances for every consecutive pair, at full precision. It never uses screen/PDF Euclidean distances or the route's calibrated PDF-distance formula. `distanceFromNM()` performs the existing NM/km conversion (1 NM = 1.852 km); only the final label rounds to one decimal. Changing units updates the total through the existing overlay refresh without changing geometry or summing rounded values. If geography is unavailable for any point, the complete total reads **Distance indisponible**, with no fallback or misleading partial sum. Accuracy inherits the existing local affine calibration, spherical distance and extrapolation limitations.

A pointer-transparent `measurementOverlay` SVG is a sibling of the existing navigation SVG inside the same CODEX-001 logical map. It uses the same full-map CSS pixel coordinates, drawing canonical positions multiplied by current zoom. Dashed violet segments, small markers and a light label with dark halo distinguish measurement from the unchanged red route. It sits below navigation symbols. `drawOverlay()` also refreshes measurement at logical zoom changes; native scroll moves both together. Canvas tile origin/overscan never enter the stored geometry or distance. Wheel cursor anchoring, +/-/100%, zoom bounds, PDF master/subgroup filters and tile scheduling are unchanged; measurement remains visible independently of PDF filters. The first origin marker has no total label; later totals sit beside the newest point. At chart edges a label can be clipped by the map boundary.

**Fin mesure**, successful route replacement, map loading and successful manual recalibration clear all temporary state. Failed route loading leaves the existing working context and measurement intact. This checkout has no separate new-route/reset command; deleting a saved route file does not replace the active route. Measurements are not serialized in route/aircraft JSON and disappear on refresh/restart. Route distance semantics, calibration formulas, navigation, reverse route, wind, fuel, weight, timer and waypoint altitude/reference behavior are unchanged.

Printing is unchanged: map printing still clones only `waypointOverlay`, so the separate measurement SVG is excluded. Navigation-sheet printing never consumes measurement state. No POI system or measurement printing was added. The server allowlist serves the new module; no dependency was added. Restart an already-running Node server and refresh the application to load its new allowlist entry.

Verification: **171/171 automated tests pass**. Focused coverage includes cumulative full-precision geography, unavailable geography, unit conversion, origin display, pan/zoom/nonzero tile invariance, click/drag threshold, waypoint ownership, cancellation, right-click non-addition, context waypoint creation, Escape persistence, Fin mesure cleanup, unchanged route data, omission from saved JSON, and successful/failed route loading. Existing tests retain their assertions; DOM fixtures now supply the real measurement controller. JavaScript syntax and diff whitespace checks pass.

`node test/manual-map-measurement.cjs` exercises real Chrome/PDF.js with Marseille page 3, an isolated temporary profile and an in-memory route (no user-file writes). The requested three-point workflow produced **26.9 NM**, independently checked against the existing geographic helpers. It passed pan without point creation, cursor-wheel/+/- zoom through 500%, nonzero-origin tile replacement, unchanged geometry/total, NM/km switching, existing waypoint drag with preserved metadata and fixed map scroll, right-click/escape persistence, context waypoint creation without measurement mutation, full Fin mesure cleanup, normal-mode no-action clicks, PDF filters, route/timer attachment, print-overlay exclusion and route-load cleanup. No captured browser errors or unhandled rejections occurred. Screenshots were visually inspected; artifacts are under `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-3izKDx`. This is browser-driven verification, not a claim of human mouse-feel, pilot-coordinate or physical-printer validation.

Changed files: `js/app.js`, `js/map-interaction.mjs`, **new** `js/map-measurement.mjs`, `index.html`, `css/style.css`, `server.js`, `test/map-interaction.test.js`, **new** `test/map-measurement.test.js`, `test/routes.test.js`, `test/geography.test.js`, **new** `test/manual-map-measurement.cjs`, and `CODEX.md`.

## CODEX-023 desktop map interactions (2026-09-26)

This section supersedes historical descriptions of left-click waypoint creation and absent waypoint dragging. Empty-map left drag now pans the existing CODEX-001 logical viewport: after a **4 screen-pixel** threshold, scrollLeft/scrollTop equal starting scroll minus pointer displacement. The map follows the mouse direction, with browser-native scroll bounds. Pointer capture, release, cancellation, lost capture, Escape and window blur clean up pan ownership. Idle/active cursors are grab/grabbing. Simple empty-map left clicks do nothing, including after Nouveau waypoint; that button now explains the context-menu workflow. Explicit calibration mode retains its existing calibration clicks and crosshair.

The existing CODEX-007 capture-phase waypoint handler retains priority, its hit radius, 4-pixel threshold, previews and position-only commit. It now exposes its hit test and active ownership to the new `js/map-interaction.mjs` controller. The map refuses waypoint hits, consumed events and active waypoint gestures; a single gesture never moves both. UUIDs, normal route order, altitude/reference, timer identity, reverse traversal and all navigation calculations remain unchanged.

Wheel up/down zooms without Ctrl, using the existing factor **1.25** and **50–500%** limits. A non-passive wheel listener prevents page scrolling. Events during PDF rendering coalesce into one pending target; the existing render-idle mechanism serializes PDF work. A new pointer interaction or Escape cancels pending wheel work. Existing +/-/100% controls retain their center-preserving behavior. Wheel zoom records the scale-1 point `(client - full logical map rectangle origin) / zoom`; after changing logical dimensions, scroll becomes `point * newZoom - cursor offset within viewer content box`. Viewer borders are excluded. Exact anchoring is limited by native scroll bounds and browser scroll rounding near chart edges.

The full logical map rectangle already incorporates viewer scrolling. It does not depend on the canvas tile or its potentially nonzero origin; PDF/SVG alignment and canonical scale-1 PDF.js viewport coordinates remain unchanged. Pan invokes no direct PDF render: the existing overscan coverage test, 100 ms scroll debounce and serialized tile renderer remain responsible. SVG redraw now also occurs when new logical dimensions are installed so it matches the PDF scale while rendering. Active master/subgroup filters pass through unchanged. Rapid movement beyond overscan can still briefly expose white space until a tile completes.

Right-click empty map opens a dark-themed menu near the pointer, clamped to the window. It copies the original canonical point once. **Créer un waypoint** passes that copy into the existing name/altitude/reference/insertion dialog via `createWaypointAt()`, preserving append, UUID-based insertion and reverse-route behavior. **Créer un POI** is visibly disabled: no POI model, persistence, icon or navigation behavior exists. Waypoint right-click does not open this empty-map menu. Command selection, outside pointerdown, Escape, another context menu, map interaction, scroll, resize and blur dismiss it. Calibration mode keeps its dedicated interaction. No print, persistence, geographic, wind, fuel, mass or timer calculations changed.

Changed files: `js/app.js`, `js/waypoint-drag.mjs`, **new** `js/map-interaction.mjs`, `index.html`, `css/style.css`, `server.js` (static module allowlist), **new** `test/map-interaction.test.js`, **new** `test/manual-map-interaction.cjs`, and `CODEX.md`. No dependencies added. The pre-existing user modification to `_ a faire.txt` was left untouched.

Verification: **165/165 automated tests pass**, including pan direction/threshold/bounds/cancellation, real waypoint-handler ownership, context capture/dismissal, and canonical coordinates across zoom levels; existing navigation/print/filter/persistence regressions pass. App/module syntax and diff whitespace checks pass. `node test/manual-map-interaction.cjs` uses the existing isolated Chrome lifecycle on real `marseille-2026.pdf` page 3, with temporary artifacts and in-memory test routes only. Browser-driven checks cover normal/high-zoom pan, no-action left click, cursor anchoring up to 500%, nonzero-origin tile replacement, original-context waypoint creation, waypoint UUID/movement without pan, menu Escape/outside dismissal, filters, +/-/100%, route loading/auto-centering, forward/reverse route attachment and timer presence, and a wheel burst during rendering. Screenshots were visually inspected, including the dark context menu and disabled POI entry. Final artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-hmcRgo`. Interactive human mouse-feel assessment and physical printing are not claimed.

## CODEX-022-FIX3 departure and arrival ATIS forms (2026-09-25)

The print sheet now has two independent static HTML tables: `printAtisDeparture` below the compact header and before the navigation table, and `printAtisArrival` after the navigation table/TOTAL. Both are blank handwriting forms; their context labels are **DÉPART** and **ARRIVÉE**. No JavaScript population, inputs, operational data, route/aircraft persistence or web UI controls were added. All navigation, wind, fuel and mass calculations remain unchanged.

Both forms reproduce the supplied screenshot's unequal horizontal proportions using the same twelve-column colgroup and three-row structure. The heading has Info, Heure, App/CFU (colspan 2), Sunset, Pt Rosée, Vent ° / Kt, Visi, T°, QNH and Remarques. The ATIS writing row splits App/CFU into two blank cells. The Clearance row keeps the narrow Info cell, merges Heure/App/CFU into a three-column blank area, places Horamètre under Sunset with a two-column blank area, and Bloc Départ under Visi with a two-column blank area. Remarques spans both writing rows. Context titles use the reference's unbordered upper-left area. All `td` cells are empty; both forms have identical structure/proportions.

Shared print CSS column-weight variables retain the existing navigation widths (3/7/4/4/3/3/10/16/5/4, total 59). The ATIS width derives from the sum through RADIO (34/59), with collapsed-border compensation. Both left edges align with the number column's left edge and both right edges with RADIO's right edge; the forms do not extend into Altitude, Passage or E95(l). Changing the shared RADIO weight also updates the ATIS span. Each block measures approximately **157.3 mm wide × 18.3 mm high**, including its compact title/header; the heading is 4 mm and each handwriting row 7 mm. There is a **3 mm gap** before navigation and after TOTAL. Blocks have `break-inside: avoid` and remain independent from navigation rows/borders.

To retain one A4 landscape page for the six-waypoint representative route even with ROUTE RETOUR, navigation header/leg/TOTAL vertical padding is reduced to 1 mm, the route-title bottom margin to 2 mm and summary bottom margin to 3 mm. Navigation text sizes, column widths, waypoint handwriting heights, row structure and values remain unchanged. No clipping, hidden overflow, forced return page or duplicate navigation table was introduced. Unusually long routes retain normal readable pagination.

Verification: **148/148 automated tests pass**; JavaScript syntax checks pass. Tests cover the exact reference labels/colspans/rowspan, identical forms, blank fields, order and independence, existing header/table, unchanged column weights and absence of ATIS data in saved route JSON. Real headless Chrome screenshots were visually inspected against the reference. All four generated PDFs (both display directions and planned-return settings) fit one A4 landscape page. At 1032 px printable width, each block is 594.625 × 69.015625 px; its left edge is exactly navigation's left edge, and its right edge is within 0.063 px of RADIO's measured border. Gaps measure 11.328125 px (3 mm). No checked heading or compact value clips; RADIO/F/A handwriting cells, altitude, Passage/E95, TOTAL, fuel and mass remain correct. The 60-waypoint overflow fixture also generates a PDF without a clipping rule. Native interactive Print Preview and a physical printer were not exercised. Artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-B4YzKV`.

Changed files: `index.html`, `css/style.css`, `test/routes.test.js`, `test/manual-navigation-legs.cjs`, `CODEX.md`. No production JavaScript changed.

## CODEX-022-FIX2 printed RADIO handwriting column (2026-09-25)

PRINT ONLY: add **RADIO** immediately after ATA and before Altitude planifiée. Each waypoint has one intentionally empty `navigationRadioCell`, using the existing handwriting-cell styling and 9 mm height. No identifier, frequency, automatic content, editor/control, data property or persistence is added. Leg and TOTAL rows receive one extra blank cell to retain alignment; the approved CM/RV, DISTANCE, ETE values and TOTAL distance/time are unchanged.

RADIO uses **10% declared column width**, taken entirely from Altitude, which changes **26% -> 16%**. The existing declared sum stays 59%, preserving all other actual column widths. On A4 landscape this gives approximately **46.2 mm RADIO**, with Altitude **120.2 -> 74.0 mm**. RADIO is wider than FTA/ATA and has room for handwriting such as RHONE 119.700. Passage remains 5% declared (about 23.1 mm) and E95(l) 4% (about 18.5 mm), with unchanged compact padding. The table still fits the printable width, with centered RADIO heading and aligned borders. All compact header fields, previous removals, navigation type, fuel/mass displays and route-direction behavior remain unchanged.

Verification: **147/147 automated tests pass**; JavaScript syntax checks pass. Regression coverage checks exact column order, blank RADIO on every waypoint in both directions and units, blank leg cells, unchanged F/A cells and TOTAL values, and no new waypoint JSON properties after print/save/load. Real headless Chrome screenshots were visually inspected; four PDFs (both directions and both planned-return states) each contain one A4 landscape page. Browser geometry checks confirm unchanged first six columns and unchanged Passage/E95 widths and positions. At 1032 px printable width, RADIO is 174.75 px; Altitude changes 454.359375 -> 279.609375 px; handwriting rows are 34.015625 px high (9 mm). Checked text does not clip. Native interactive Print Preview and a physical printer were not exercised. Artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-IEboct`.

Changed files: `index.html`, `css/style.css`, `js/app.js`, `test/routes.test.js`, `test/manual-navigation-legs.cjs`, `CODEX.md`.

## CODEX-022-FIX1 compact printed sheet (2026-09-25)

This section supersedes earlier print-header and right-column descriptions. PRINT ONLY: remove the Avion/name block, Temps total header block and the entire explanatory paragraph (`printNavigationNote`). Keep Immatriculation with its existing selected-profile/nonempty-registration visibility rule. Shorten print labels to **TAS**, **Dm**, **Poids dispo**, and rename the cumulative consumed-fuel column exactly **E95(l)**. Values, units, signs, missing-data handling and negative passenger-weight styling are unchanged. The web application's names, labels, warnings, panels, aircraft/route data, persistence and all calculations remain unchanged; the existing snapshot note is simply no longer rendered in print.

Passage's declared colgroup width changes **15% -> 5%** and consumed fuel **15% -> 4%**. Horizontal padding for those two headings and waypoint cells changes **1 mm -> 0.5 mm** per side; borders and font sizes remain. The existing fixed-layout table normalizes the declared percentages, whose sum is 59%; actual A4 landscape widths are approximately **69.4 -> 23.1 mm** for Passage and **69.4 -> 18.5 mm** for E95(l). The recovered 21 declared percentage points go to Altitude (5% -> 26%) so the full-width table keeps exactly the existing physical widths and boundaries for #, CM/RV, DISTANCE, ETE, FTA and ATA. No spacer or duplicate column is added. Altitude content/formatting and all waypoint, leg, F/A handwriting and TOTAL values remain unchanged.

CODEX-022 removals remain in effect. Navigation still follows `includeReturnFuel` independently of Route inverse, with one existing navigation table and no generated return sheet. Bottom TOTAL distance/ETE and the authoritative CODEX-020 fuel and CODEX-021 passenger-weight displays remain unchanged.

Verification: **146/146 automated tests pass**; app and browser-check JavaScript syntax checks pass. Real headless Chrome print-media screenshots were visually inspected at approximately A4's printable width (1032 px). Four generated PDFs (both navigation types in both display directions) each contain one page. Browser measurements compare the previous and new width rules: the first six column positions/widths are unchanged, Passage is 262.125 -> 87.375 px and E95(l) is 262.1875 -> 69.953125 px, with no text overlap/clipping in the checked headers or cells. Passage and E95 values match the reference saved route; fuel/mass remain 20.7 L / 14.5 kg / 200.5 kg available one-way and 28.1 L / 19.7 kg / 195.3 kg available with planned return. Native interactive Print Preview and a physical printer were not exercised. Artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-rajvlj`.

Changed files: `index.html`, `css/style.css`, `js/app.js`, `test/routes.test.js`, `test/manual-navigation-legs.cjs`, `CODEX.md`.

## CODEX-022 printed navigation cleanup (2026-09-25)

This section supersedes historical print-field descriptions below. Changes are PRINT ONLY: the header no longer renders Fb, Fv moyen, Consommation or Distance totale, and the table no longer renders VS (heading, cells or colgroup). The existing snapshot calculations remain available, including `averageWindFactor`; Fb, consumption, distance and VS retain their existing application controls/displays and calculations. Inspection found no separate screen Fv moyen display, so none was added or removed. No web UI layout, navigation/wind/fuel/mass formula, aircraft profile, persistence, map, timer or route-direction behavior changed.

The header adds **Navigation : ALLER SIMPLE** when the existing `includeReturnFuel` / **Prévoir le retour** checkbox is false and **Navigation : ALLER-RETOUR** when true. This is independent of **Route inverse**, whose effective waypoint order and ROUTE RETOUR banner remain unchanged. There is still one navigation sheet/table: planned return never creates a return table, second sheet or forced return page break. The existing normal-flow pagination for unusually long routes is retained; both modes of the saved six-waypoint route fit one A4 landscape page.

The table now contains **# | CM/RV | DISTANCE | ETE | FTA | ATA | Altitude planifiée | Passage | Carburant consommé**. Waypoint cells project existing snapshot indexes 0, 1, 2, 10 and 11 with the existing name colspan and F/A handwriting cells. Duplicate RV/CV/CM and Branche/Cumul/Temps branche columns remain absent. CM/RV, distance, ETE, FTA/ATA and altitude keep their structure, formatting and width rules. VS's former 7% width is absorbed by Passage (8% to 15%), retaining the total declared width and thus the browser's existing proportional left-column widths. The bottom **TOTAL | total distance | total ETE** still consumes `sheet.totalDistance` / `sheet.totalTime` unchanged.

The fuel and passenger-weight print displays still consume the authoritative CODEX-020/021 display results with no duplicated formula. Complete automated suite: **145/145 pass**, with syntax checks passing. Focused regressions cover removed print fields/columns, remaining calculations and UI inputs, totals, F/A cells, altitude, direction, both planned-return labels and unchanged fuel/mass results.

Real headless Chrome print-media screenshots were visually inspected; generated PDFs were checked as one page for all four combinations of forward/reverse display and planned return false/true. Saved Candi-Avigon-OL gives **73.5 km / 30:54** forward and **73.5 km / 28:15** reverse. One-way fuel is **20.7 L — 14.5 kg**, available passenger weight **200.5 kg**; planned-return fuel is **28.1 L — 19.7 kg**, available passenger weight **195.3 kg**, identical on screen and print in either display direction. FTA/ATA, altitude and TOTAL remain visible with no VS placeholder. Native interactive Print Preview and a physical printer were not exercised. Artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-e3uMrY`. `test/manual-navigation-legs.cjs` reproduces these checks without saving route/profile edits and retains the existing long-route and negative-passenger-weight checks.

Changed files: `index.html`, `css/style.css`, `js/app.js`, `test/routes.test.js`, `test/navigation-sheet.test.js`, `test/manual-navigation-legs.cjs`, `CODEX.md`.

## CODEX-021 available passenger weight (2026-09-24)

`calculateAvailablePassengerWeightKg()` in `js/fuel-plan.mjs` derives `AvailablePassengerWeightKg = maxTakeoffWeightKg - emptyWeightKg - fuelPlan.fuelMassKg`. It consumes the authoritative full-precision `fuelMassKg` object produced by CODEX-020 and rounds only the final screen/print text to one decimal place. It does not recalculate fuel.

The toolbar and navigation-sheet header show **Poids disponible passagers** only when an aircraft is selected, both aircraft weights are valid, and CODEX-020 produced a complete fuel plan. Missing data hides the result without substituting zero. A real zero displays as `0.0 kg`; a negative value remains unclamped and uses danger styling. Changes to the aircraft, either weight, fuel inputs, planned-return option, route, performance or wind flow through the existing navigation recalculation. `reverseRoute` remains display-only for this calculation under CODEX-020 semantics.

The value is derived and is never written to aircraft or route JSON. The source profile properties remain `emptyWeightKg` and `maxTakeoffWeightKg`; fuel mass remains `fuelPlan.fuelMassKg`.

Verification: **144 automated tests pass**. The numerical regression verifies `525 - 310 - 29.4 = 185.6 kg` and separately uses an unrounded `29.37459 kg` fuel mass. UI coverage includes missing data, return planning, wind changes, live weight edits, zero, negative danger styling, print parity, and omission from both route and aircraft persistence. Real Chrome with 310 kg empty weight and 525 kg MTOW displayed **195.3 kg** on screen and in Print Preview from the full-precision 28.1 L / 19.7 kg displayed fuel plan; changing MTOW to 300 kg displayed and printed **-29.7 kg** in danger styling. Forward and return Print Preview images and PDFs are in `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-0uf3AV`.

## CODEX-020 fuel requirement and planned return (2026-09-24)

Routes add the optional Boolean `includeReturnFuel`, exposed as **Prévoir le retour** in the ROUTE panel. New saves always write its current state; old routes default to `false`. It is independent of `reverseRoute`: the fuel plan always defines outbound as the normal stored waypoint order and return as its reverse, regardless of the direction currently displayed.

`js/fuel-plan.mjs` owns the display calculation. One-way departure fuel is `(outboundFuelL + fuelReserveL + taxiFuelReserveL) × 1.05`; planned-return fuel is `(outboundFuelL + returnFuelL + fuelReserveL + taxiFuelReserveL) × 1.05`. Mass is departure liters × 0.7 kg/L. Outbound and return fuel use their respective full-precision route hours multiplied by the current aircraft fuel flow. The browser builds normal and reversed waypoint snapshots, then reuses `updateWaypointGeography()` and `applyWindNavigation()` so wind-corrected return timing is solved independently rather than doubled or inferred from the display direction.

The toolbar and navigation-sheet header display `Devis carburant : XX.X L — XX.X kg` only when the selected mode has complete timing, positive fuel flow, and both non-negative profile reserves. One-way mode never requires return timing. Planned-return mode hides both outputs if reverse navigation is unavailable. Changes to the checkbox, reserves, wind, performance, route geometry or aircraft selection recalculate through the existing navigation refresh.

Verification: **142 automated tests pass**. Pure tests cover both formulas, asymmetric outbound/return hours, the 0.7 kg/L conversion, and mode-sensitive missing data. UI/API coverage checks `includeReturnFuel` validation, save/load, legacy false default, wind-dependent return timing, invariance under `reverseRoute`, immediate toggling, hidden incomplete results, and matching screen/print text. Real Chrome on saved Candi-Avigon-OL with 10 L reserve and 2 L taxi reserve produced **28.1 L — 19.7 kg** with return planned in both display directions; the same value appeared in the print header. Artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-3ACCx4`.

## CODEX-019 optional aircraft mass and reserve data (2026-09-24)

Version-1 aircraft profiles support four optional, unit-qualified numeric properties: `emptyWeightKg`, `fuelReserveL`, `taxiFuelReserveL` and `maxTakeoffWeightKg`. Each accepts any finite number greater than or equal to zero. Missing properties remain absent from normalized JSON and display as empty controls; explicit zero remains present and displays as zero. Existing profiles containing only name, registration, `speedKt` and `fuelConsumptionLph` remain valid without migration.

The AIRCRAFT panel adds numeric `step="any"` controls with visible kg/L units. Saving includes only non-empty optional values. Loading or switching profiles replaces all four controls with that profile's values, and starting a new profile clears them. These properties are profile data only: no route snapshot, navigation, fuel, endurance, weight, warning or print calculation consumes them.

Example persisted profile:

```json
{
  "format": "MyNavAI-aircraft",
  "version": 1,
  "name": "Profile A",
  "registration": "F-A",
  "speedKt": 90,
  "fuelConsumptionLph": 18,
  "emptyWeightKg": 278.75,
  "fuelReserveL": 12.5,
  "taxiFuelReserveL": 0,
  "maxTakeoffWeightKg": 472.5
}
```

Verification: **138 automated tests pass**. Coverage includes all four values, decimal precision, explicit zero, disk persistence and API reload, profile switching, blank missing values, legacy schema compatibility, invalid negative/non-finite/type inputs, and unchanged TAS/fuel-flow selection behavior.

## CODEX-018 final printed left-side layout (2026-09-24)

### FTA / ATA handwriting cells

Two separate print-only waypoint columns, **FTA** and **ATA**, follow ETE. Every waypoint row contains a small, light **F** or **A** identifier at the top-left and otherwise remains blank for handwriting. A dark table border separates the cells. Leg rows contain blank cells in both positions; no altitude, MEA or inferred leg data was added there. The existing CM/RV (7%), distance (4%) and ETE (4%) columns and their data generation are unchanged.

FTA and ATA each use 3% of table width and the altitude column uses the remaining 5% of its former 11% allocation, so the boundary and every column to the right of altitude remain fixed. Altitude values retain the existing formatter and may wrap inside their own cell to prevent crossing the unchanged RV border. Waypoint handwriting cells have a 9mm minimum height, white background, dark borders and 6.5pt identifiers, leaving the rest available for pen input.

Chrome print-media verification covered the saved six-waypoint route forward and reverse, plus a 60-waypoint seven-page A4 landscape fixture. Both directions contain separate FTA/ATA cells for every waypoint, left/top identifiers, visible dividers, blank corresponding leg cells and repeated headers on every page. Artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-OHcDkQ`.

### Removed duplicate bearing columns

The printed columns RV, CV and CM immediately after altitude were removed. `prepareNavigationSheet()` omits display snapshot indexes 3–5 when projecting waypoint rows; the underlying effective waypoint model, wind solution, reverse calculations and screen displays remain unchanged. CM and RV continue to appear together in each left-side leg row, while CV is intentionally absent from print. No empty placeholder columns remain.

The later cleanup also removes printed **Branche**, **Cumul** and **Temps branche** columns and their actual colgroup cells. The surviving right-side print sequence is **VS | Passage | Carburant consommé**. Waypoint projection consumes the existing snapshot fields at indexes 6, 10 and 11, so their calculations and screen use remain unchanged while recovered width is available to the remaining table.

After the final effective waypoint, a bold `navigationTotalRow` places **TOTAL**, the existing formatted route total distance, and the existing formatted route total time directly under CM/RV, DISTANCE and ETE. These values are `sheet.totalDistance` and `sheet.totalTime`, sourced from the already-calculated full-precision effective route totals; the print layer does not sum rounded leg strings. The saved route verifies 73.5 km / 30:54 forward and 73.5 km / 28:15 return. Chrome verified both directions and a seven-page landscape fixture: removed headings never recur, headers repeat, and TOTAL appears on the final page. Artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-lEECRQ`.

The printed table's left 29% is now **# | CM/RV | DISTANCE (unit) | ETE | Altitude planifiée**. The old 15% waypoint area is split into 7% CM/RV, 4% distance and 4% ETE columns; the existing 3% number and 11% altitude widths are retained. Consequently every column to the right of altitude starts at the same position and retains its existing heading, width, value, border, alignment and styling.

Each waypoint row contains its number, one centered name cell spanning the three navigation columns, and the existing formatted altitude/reference. All existing right-side cells are then emitted in their original order with their original display values. Each waypoint except the last is followed by a five-cell left-side leg row: blank number, CM/RV, numeric-only distance, individual ETE and blank altitude. It adds no cells to the right-side area. There are N waypoint rows and N-1 leg rows.

`buildNavigationSheetWithUnits()` supplies display-only leg rows. The origin's existing `magneticHeading` and `trueTrack` provide CM then RV; the destination's existing `legDistance` supplies the distance in the selected unit, and its full-precision wind-corrected `legTimeHours` supplies ETE through the existing formatter. Reverse printing consumes the actual effective return model. No navigation, distance, wind, VS or timing calculation was added.

Verification: all **135 automated tests pass**. Focused tests cover the exact header and selected unit, name colspan and centering, waypoint-only number/altitude, blank leg number/altitude, numeric-only distance, individual full-precision ETE, no final leg, normal/return values, unchanged right-side physical cell indexes and A4 landscape CSS. The isolated Chrome check loaded saved Candi-Avigon-OL read-only and visually matched the requested structure in both directions. Forward first leg is 056°/063°, 13.5, 05:42; return first leg is 247°/244°, 11.2, 04:18. A 60-point fixture prints across seven landscape A4 pages with repeating headers. Artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-CjJzSd`.

Changed implementation files: `index.html`, `css/style.css`, `js/navigation-sheet.mjs`, `js/app.js`. Focused checks are in `test/navigation-sheet.test.js`, `test/routes.test.js` and `test/manual-navigation-legs.cjs`.

## CODEX-015-FIX1 clarified departure rule / FIX2 resolution (2026-09-24)

The user clarified that a timer starting at the first effective waypoint follows the departure when direction changes. The checkbox change handler reconstructs the previous effective order using the opposite of the checkbox's newly updated value. If the selected UUID was that order's first point, it selects the new effective first UUID before the existing navigation/timer recalculation. Otherwise it preserves the UUID. This is symmetric, updates the selector and SVG immediately, and saves the resulting UUID through existing persistence. Loading a route does not trigger this toggle rule. No timer mathematics, visual design, stored waypoint ordering, wind calculations, viewport or map printing changed.

Final verification: **132/132 automated tests pass**, including actual checkbox-to-SVG coverage for departure and intermediate starts, exact forward restoration, reverse VS/geometry, and save/load of the automatically switched UUID. Real headless Chrome screenshots were visually inspected on the saved Candi-Avigon-OL route: **LFNG 31 ticks -> LFMV 27 ticks -> LFNG 31 ticks**, major labels through t=30 / t=25 / t=30. Garon Pistes retains its UUID and shows **18 -> 11 -> 18 ticks**. Files on disk were not overwritten by browser checks. Artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-Zz4N91` (departure) and `mynavai-map-print-Au9ojz` (intermediate) under the same temp directory.

Printed Fv moyen remains complete and verified: full-precision total effective leg minutes / total effective distance, three decimals, header only. The Chrome wind scenario gives 0.687 min/NM forward, 0.675 min/NM return, and 0.365 min/km return with the same 28:29 physical time. Print preview retains ROUTE RETOUR and twelve columns; screenshot/PDF artifacts are under `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-gMX3sy`. Native interactive print dialog and physical printer were not exercised.

### Original reproduction before the clarified rule

Reproduced the reported disappearance in real Chrome with the existing saved `Candi-Avigon-OL.json`, without saving changes. Temporary instrumentation at the actual timer SVG renderer recorded normal: six effective points, start index 0, 31 generated events and 31 SVG ticks; reverse: six points, start index 5, zero events and zero SVG ticks; restoring normal: 31 events/ticks with identical coordinates. First/last normal canonical event positions were (1218.0669888102038, 1128.632218383008) and (1924.5003075461652, 767.2177998601014). The saved timer UUID identifies the original departure, which becomes the terminal effective point. Thus failure category A (no generated events) is caused by the selected terminal UUID, not an incorrect index lookup, SVG coordinates, missing redraw or later removal. Temporary app instrumentation was removed.

On the same route, choosing the existing intermediate Garon Pistes UUID produces 18 / 11 / 18 actual SVG ticks through normal / reverse / normal toggles, with t=5/t=10 labels visible in both directions. Screenshots were inspected in Chrome. Artifacts are under `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-51joAP`; original failing scenario under `mynavai-map-print-9qKTkT` in the same temp directory.

Added `test/manual-reverse-timer.cjs`, reusing the isolated Chrome lifecycle and loading this saved route read-only (set `TIMER_START_MODE=middle` for the intermediate UUID scenario). The initial investigation passed 130 tests but left production behavior unchanged pending clarification. The clarified rule and final results above supersede that state.

## CODEX-015-FIX1 initial timer verification and printed Fv moyen (2026-09-24)

Historical investigation below predates the clarified departure-following rule above; its strict UUID preservation interpretation is superseded for a timer starting at the effective departure.

The printed navigation header now includes **Fv moyen**, calculated in `buildNavigationSheetWithUnits()` as the sum of full-precision effective inbound leg times in minutes divided by the sum of effective leg distances in the selected distance unit. It uses the complete route regardless of timer start, never rounded displayed VS. Three decimals match Fb precision; units are min/NM or min/km. Missing/invalid leg data and zero total distance display `--` with the unit. No waypoint column, persistence, wind mathematics, PDF rendering or print-layout rules changed.

Investigation found the existing CODEX-015 timer pipeline already correctly generates and renders reverse marks using effective reversed geometry and return VS. The reproducible disappearing-mark case is a selected outbound departure UUID: after reversal that same UUID is the effective arrival, leaving no timed legs. Keeping this UUID and producing no marks is required by the requested start-waypoint semantics, so the calculation and rendering were deliberately preserved. Choose the original arrival UUID to time the complete return; an intermediate UUID times only the remaining effective legs. No general reverse-rendering defect was reproduced.

Verification: the complete `npm.cmd test` suite passes **129/129** tests (six additional cases). Added coverage checks reverse-first/terminal UUID starts, forward restoration, opposite-direction SVG minor/major labels for 1/2/5-minute intervals, effective wind-corrected Fv, NM/km invariance of physical time, DM invariance, no-wind behavior, unavailable/zero-distance cases, full precision independent of rounded VS, and header-only placement. Existing return VS/geometry and UUID regressions remain passing.

`node test/manual-navigation-fix.cjs` reuses the isolated Chrome setup of the map-print verification without modifying saved routes. Headless real Chrome was exercised and its screen/print screenshots visually inspected: with the same intermediate UUID, forward shows 14 ticks and return immediately shows 10, both including t=5/t=10. Wind 010 degrees / 15 kt gives forward Fv 0.687 min/NM (28:59) and return 0.675 min/NM (28:29). Print media shows the compact header value, unchanged twelve columns and ROUTE RETOUR. A PDF was generated. Artifacts: `C:/Users/AIAgent/AppData/Local/Temp/mynavai-map-print-u9UHZG`. The native interactive print dialog and physical printer were not exercised.

Updated on 2026-09-23 for CODEX-017 visible-map printing. The actual implementation is the source of truth. Reinspect relevant files before acting and update this document when important behavior or architecture changes.

## CODEX-017 Imprimer la carte

The ROUTE panel has a separate **Imprimer la carte** button beside navigation-sheet printing. It prints the right-hand viewer's currently visible rectangle, with no sidebar, toolbar, scrollbars or controls. It never centers, changes zoom, rewrites waypoints or changes route context. To print the whole route, use **Centrer sur la route** first; otherwise choose zoom/scroll manually. **Imprimer la navigation** and native parent-page printing retain the existing CODEX-014 navigation-sheet behavior.

`js/map-print.mjs` owns the isolated print representation. After waiting for the existing renderer to become idle, it snapshots viewer/map geometry, current PDF filters, route-name/reverse state and the live SVG overlay. The crop origin is `viewer.getBoundingClientRect().left/top + viewer.clientLeft/clientTop - map.getBoundingClientRect().left/top`; width/height are `viewer.clientWidth/clientHeight`. These are displayed-map coordinates, already incorporating scroll and excluding borders/scrollbars. No tile bounds, overscan or tile canvas pixels are used. The viewport aspect ratio is retained, including white space outside chart bounds when the map is smaller than the viewer.

A dedicated canvas renders the original PDF page through PDF.js at `zoom * outputScale`, translated by `(-cropLeft * outputScale, -cropTop * outputScale)`. The same current display-stream `operationsFilter` callback is passed unchanged, retaining all CODEX-001/CODEX-009 family/subgroup semantics. Printing refuses to proceed before initial PDF analysis is available rather than silently using an unfiltered chart. The output is independent of the screen tile and does not recolor the PDF.

The SVG layer is cloned, with computed font, stroke, timer and visibility styling made explicit. Only the clone uses black navigation fills/strokes, with white text/marker halos for readability. Its viewBox uses the same crop origin and output scale as the PDF, so canonical scale-1 positions align through the existing zoom conversion. The cloned SVG is rasterized onto the PDF canvas; screen DOM/colors are untouched. This includes the current effective return-route line and UUID-based timer marks/major labels, as well as other currently visible overlays. There is no new timer or navigation calculation.

An isolated, offscreen same-origin iframe contains only a compact `NAVIGATION — <current route name>` header and the composed map image. Reverse mode adds **ROUTE RETOUR**. The title uses `textContent`, with **Route sans nom** for an empty name. Print is A4 landscape with 12 mm margins. The image fits a maximum 273 × 170 mm map area at 300 dpi (at most 3225 × 2008 pixels), preserving aspect ratio and centered beneath the header. Pixel rounding is less than one output pixel. Images/fonts finish decoding before the iframe prints; `afterprint` removes it. The live map and navigation-sheet print styles are not changed.

Verification: `npm.cmd test` passes all 123 tests, including five new crop/zoom/pan, border/scrollbar, aspect/DPI, overlay-color isolation, PDF-filter forwarding/composition and print-separation tests. `node test/manual-map-print.cjs` provides a reproducible Chrome-assisted visual check using a temporary browser profile and in-memory route, without saving route files. On 2026-09-23, Chrome print-media previews and generated PDF pages were visually inspected at 100% and 156% zoom with arbitrary pan, reverse-route timer labels, and PDF raster images disabled in the second case. Both PDFs contain exactly one landscape A4 page (approximately 842 × 595 points), matching the viewport crop with aligned black overlays and preserved PDF colors. Browser assertions verify unchanged scroll, zoom and screen SVG after composition. The native interactive print dialog and physical printer were not exercised; these remain recommended user checks. Preview/PDF artifacts for this run are in the OS temporary directory `mynavai-map-print-4Zrb2A`.

## CODEX-016 navigation context saved with routes

Version-1 route JSON adds optional `selectedAircraftId`, `speedUnit` (`kt` or `km/h`) and `distanceUnit` (`NM` or `km`). Aircraft IDs use the existing stable profile filename, including `.json`; profile updates/renames retain that identifier. The route references the profile rather than embedding its name, registration or complete performance document. The existing route `speedKt` and `fuelConsumptionLph` fields remain backward-compatible manual/no-profile fallbacks. A successfully resolved profile is authoritative: its current on-disk TAS and fuel flow override those fallback fields. Route saves take TAS directly from full-precision `canonicalSpeedKt`, not the rounded display input. Aircraft profile persistence itself is unchanged.

Loading first fetches the route and resolves a saved profile before replacing active state. It then installs waypoints, selects the resolved aircraft through shared `applyAircraftProfile()`, restores speed/distance selectors, restores wind/DM/timer/reverse state, synchronizes displayed controls once, recalculates navigation once, refreshes the view and performs existing CODEX-004 auto-centering. Display units never reinterpret canonical knots, NM distances or L/h; wind and navigation use full precision. Print uses the resulting active context through its unchanged calculations.

Missing new properties preserve the current/default aircraft and unit selections. A saved profile returning 404 keeps the current aircraft and performance, loads all other route settings, and shows a non-blocking Route-panel warning. With no current aircraft, existing route speed/fuel fallback fields are used. No fake profile is created and no legacy files are migrated. New saves explicitly write `selectedAircraftId: null` when no profile is selected; loading that explicit state clears selection and restores the manual fallback values. Other profile lookup failures (for example HTTP 503) are reported without partially replacing the active route/context. Unit enums and profile ID syntax are validated; an absent profile file does not make a route invalid.

Verification: `npm.cmd test` passes all 118 tests, including five new CODEX-016 tests. Coverage includes all four speed/distance unit combinations, A-to-B-to-A profile selection, current profile changes overriding route fallbacks, exact saved canonical TAS, unchanged wind and distances, wind/DM/timer/reverse persistence, one recalculation before centering, legacy and missing-profile behavior, explicit no-profile state, invalid context fields, and failure atomicity. Browser verification is recommended for aircraft/unit selector restoration, the missing-profile warning and auto-centering.

## CODEX-015 Route inverse / return route

The ROUTE panel's **Route inverse** checkbox (`reverseRoute`) switches traversal direction without reversing the authoritative `waypoints` array. `effectiveRouteOrder()` in `js/waypoint-order.mjs` returns a separate array: normal mode retains existing waypoint references and normal calculation behavior; return mode uses reversed shallow copies so return-derived fields cannot overwrite the normal waypoint data. UUID, name, canonical coordinates, altitude/reference and other waypoint metadata remain attached to their point. `returnWaypoints` is a derived snapshot rebuilt by every `calculateNavigation()` call, never persisted. `getEffectiveWaypoints()` supplies the active calculated order to waypoint cards, route polyline, timer controls/geometry and print. Unchecking immediately recalculates the original order. Centering continues to use the same canonical points; their bounds do not depend on traversal order.

The entire existing calculation pipeline runs in effective order: geographic positions and outbound initial bearings, inbound PDF distances, wind triangle, CV/CM/VS, inbound leg times, cumulative times and fuel, and totals. Reciprocal bearings are calculated from reversed geometry, not obtained by simply adding 180° to old bearings. Wind correction is solved again, not sign-flipped. METEO FROM direction and canonical wind speed do not change. DM keeps its sign and value, with `CM = normalize360(CV - DM)`. The final effective waypoint has no outbound leg. Wind, TAS, DM, units, edits and loading all use the same recalculation flow.

Timer selection remains UUID-based: a surviving selected start remains T+0 in either direction, with no marks before that point. Timer choices follow effective order, return markers use recalculated return VS, and rendering uses the same effective leg indices as marker generation. If the start is removed, the first effective waypoint becomes the fallback. A selected effective arrival produces no marks.

Insertion choices follow the effective route. In return mode, **Avant X** inserts after X in the authoritative array, and **À la fin de la route** inserts at its beginning; existing points are never reordered. Editing/deletion still resolve the displayed UUID against the authoritative array. The existing position-only `moveWaypointPosition()` helper is unchanged: callers resolve the underlying point by UUID and recalculate. This version has no active waypoint pointer-drag handler; CODEX-015 does not introduce one.

Saved version-1 routes now include Boolean `reverseRoute` when saved by the UI, alongside the unchanged normal/original waypoint array. The API validates the optional Boolean and rejects other types. Existing documents may omit it and load unchecked (`false`); no legacy route files are rewritten automatically. Return-derived values are excluded from storage just like normal-derived values. Loading restores direction before calculation and retains timer UUID selection.

Printing uses the active effective route and adds a bold bordered **ROUTE RETOUR** header only in reverse mode. CODEX-014 A4 landscape, columns, altitude/reference formatting and shared FROM-text/TO-arrow wind indicator are preserved. Native printing and the print button refresh the direction and calculations.

Verification: `npm.cmd test` passes all 113 tests (eight added for CODEX-015). Automated coverage includes normal/reverse order, frozen source preservation, repeated toggles, reciprocal geometry and wind calculations, unchanged DM, reversed distance/time/fuel, altitude attachment, timer UUID/VS/geometry, insertion, actual sidebar editing by UUID, position-helper updates, unit changes, empty/single/impossible routes, disk/UI persistence and legacy loading, centering inputs, and normal/return printing with the existing wind indicator. Browser verification is still recommended for checkbox layout, insertion/editing in return view, timer appearance and multi-page print preview with the return banner.

## CODEX-014 A4 landscape navigation-sheet printing

The existing `@page { size: A4 landscape; }` and 12 mm margins are retained. Print-only styles use the full available width, white backgrounds and dark text, preserve all twelve navigation columns (including altitude and its vertical reference), keep numeric cells unwrapped, repeat table headers and avoid splitting waypoint rows. The table remains in normal document flow for multi-page routes. Route headings avoid a page break immediately after them. Normal screen layout and dark theme are unchanged.

The printed header now contains the compact wind text and north-pointing SVG arrow used by CODEX-013. `formatWindIndicator()` in `js/navigation-sheet.mjs` shares formatting and `renderWindIndicator()` shares DOM rendering between screen and print. Both use the existing METEO direction and `canonicalWindSpeedKt`, plus the current selected speed unit; no new wind state is introduced. Text is meteorological FROM, rounded and padded to three digits; arrow rotation is normalized FROM + 180 (TO). FROM 010° / 15 kt shows 010° 15 kt with the arrow at 190°. Speed uses the same whole-number display conversion as the toolbar (15 kt becomes 28 km/h). Zero wind displays CALME with no visible arrow. Native printing and the print button refresh the snapshot. Navigation mathematics, persistence and PDF rendering are unchanged.

Verification: `npm.cmd test` passes all 105 tests. Automated coverage checks cardinal arrows, 010° → 190°, live unit changes, calm wind, 100 printed waypoint rows with all twelve columns and altitude/reference preserved, and unchanged navigation values before/after preparing print. Real-browser print preview still needs visual verification of A4 landscape paper size, long-route pagination, repeated headers and absence of clipping.

## CODEX-013 top-bar wind indicator

The permanent, display-only `windIndicator` appears next to the zoom readout in the existing toolbar, without a new panel or editable control. Its text shows the meteorological wind FROM direction, rounded to whole degrees, wrapped and padded to three digits, followed by whole-number speed in the existing selected speed unit (kt or km/h). The thin 24 × 24 SVG arrow points in the direction the wind blows TO, not FROM. Its unrotated path points north/up; SVG positive rotation is clockwise because screen y increases downward. The group rotates around (12,12) by `(FROM + 180) % 360`. FROM 010° therefore displays `010°  15 kt` for a 15 kt wind, with the arrow toward 190°, ten degrees west of south. FROM 000/090/180/270 points south/west/north/east respectively.

`updateWindIndicator()` reads the existing METEO `windDirection.value`, `canonicalWindSpeedKt`, and existing `speedUnit.value`, converting speed with `speedFromKt()`. No separate wind state exists. The view refreshes at startup and through the existing `calculateNavigation()` flow, including wind edits, speed-unit switching and route loading. It never writes to METEO controls or canonical state. Zero speed displays CALME and hides the arrow; invalid values display Vent — with the arrow hidden. The tooltip and accessible label explain FROM text versus TO arrow. Styling uses CODEX-010 text colors, a thin 1.5-pixel stroke and compact 13-pixel text. Wind triangles, CV/CM/VS, timer markers, route geometry and persistence are unchanged.

Verification: all 104 automated tests pass and app JavaScript syntax checks pass. New DOM-handler tests cover all five requested directions, SVG clockwise screen orientation, FROM text, speed edits, unit conversions, startup/calm behavior and invalid values. Existing regression coverage passes. No manual real-browser visual check was performed.

## CODEX-012 cumulative route timer markers

ROUTE owns the compact Repères temps controls: Off (default), 1, 2 or 5 minutes and Départ chrono. The start selector follows authoritative waypoint-array order and uses IDs, with numbered names to distinguish duplicates. A missing/deleted selection falls back to the first remaining waypoint; an empty route disables the selector. Selecting arrival or a single point produces no marks.

`js/route-time-markers.mjs` separates pure calculation and display geometry from the DOM. Timing begins conceptually at T+0 at the selected waypoint; only positive interval events are displayed. Each leg duration is the existing full-precision inbound `legDistance` divided by CODEX-008 outbound `groundSpeedKt`, converted to minutes. This intentionally avoids global cumulative time, which can be unavailable because of an impossible leg before the selected start. No wind triangle is duplicated or changed. Timing remains cumulative across waypoints, and linear fractions interpolate canonical PDF x/y without modifying the route. The first invalid timed leg stops generation. Zero-duration legs are safely skipped. A single increasing event counter assigns exact waypoint events once to the incoming leg, snapping within 1e-9 minutes of its end.

`calculateNavigation()` refreshes configuration, selector choices and derived marker data and redraws the overlay, covering speed/wind, calibration and route edits. Off skips marker generation. `drawOverlay()` draws route, timer ticks/labels, then waypoint symbols/names and calibration. Every interval still generates a marker. Presentation groups markers in fives continuously from the selected start, without restarting at waypoints: minor marks 1–4 have 10-pixel ticks, the normal 1.5-pixel stroke and no text; every fifth mark is a major mark with a double-length 20-pixel tick, a slightly thicker 2-pixel stroke and a bold 12-pixel `t=<elapsed minutes>` label with a pale halo. Intervals 1/2/5 therefore label t=5,t=10,t=15 / t=10,t=20,t=30 / t=25,t=50,t=75 respectively. No t=0 label is drawn. Ticks use normalized perpendicular vectors. Labels sit 18 display pixels from the tick center, vertically centered and anchored to extend away from the tick, preferring below/left away from existing top-right waypoint labels. Waypoint symbols and names remain drawn above timer marks. Zero-length geometry produces no tick. Zoom multiplies canonical positions only; screen-sized ticks and text match the existing SVG/viewBox convention. This minor/major convention changes presentation only, with timing, start selection, VS, marker positions, route geometry, persistence and waypoint behavior unchanged. PDF tile origins, overscan, scroll and content filters never enter marker calculations or persistence. No PDF bitmap/filter code changed.

Version-1 JSON adds optional `timerIntervalMinutes` (0/1/2/5), `timerStartWaypointId` (waypoint ID or null) and waypoint `id`. New saves retain waypoint IDs, so duplicate names and route reloads preserve the selected start. The server validates unique bounded IDs, supported intervals and referenced membership. Legacy routes without these fields still load with fresh IDs and timers Off. Only configuration and IDs are saved: generated marker positions, event labels, VS and other derived values are omitted.

This checkout has no active CODEX-007 pointer-drag handler; the existing position-only helper is unchanged. Marker calculation runs with navigation recalculation, never in a new pointermove listener. Any future drag commit should use that existing navigation recalculation path. Altitude/reference data and calculations remain untouched. No live stopwatch, GPS, aircraft position, alarms or ETA clock is implemented. Landscape printing was not changed.

Verification: the complete automated suite passes (102 tests), including cumulative and delayed starts, boundary tolerance, different VS, wind changes, Off/arrival/empty/single cases, deletion fallback, zoom geometry, disk/UI timer round-trip, legacy loading and existing regressions. SVG rendering tests for each interval verify every tick, cumulative t= labels only at sequence numbers divisible by five, double-length major ticks at multiple zoom levels, label offsets and outward anchors, and uninterrupted cumulative timing across waypoint boundaries. Tests use isolated temporary route files. No manual real-browser visual checks were performed for CODEX-012; label readability on dense chart areas remains to be checked interactively.

## Mandatory development rules

1. Always inspect the existing implementation before modifying it.
2. Preserve working functionality unless the requested change explicitly requires changing it.
3. Prefer small, targeted changes over unnecessary rewrites or refactoring.
4. Never silently change map calibration or navigation mathematics. Do not change the calibration model unless specifically requested.
5. Waypoint geometry must remain independent of display zoom.
6. Canonical distances are expressed in nautical miles (NM); user-visible distances may be displayed in NM or km.
7. Canonical aircraft speed is expressed and persisted in knots (kt); the UI may display kt or km/h.
8. Altitudes are expressed in feet (ft).
9. Before adding a dependency, explain why it is necessary. Prefer the existing stack or browser/Node built-in capabilities when practical.
10. Keep the application simple. This is currently a local navigation-planning tool, not a large web platform.
11. Do not introduce cloud services, databases, frameworks, authentication, Docker, or external infrastructure unless specifically requested.
12. When modifying code, state exactly which files were changed.
13. After modifications, check for obvious JavaScript/HTML errors and report what was tested.
14. Do not delete existing functionality merely because it appears unused without asking first.
15. Keep CODEX.md updated when an architectural decision or important project behavior changes.

## Purpose and architecture

MyNavAI is a local, French-language aeronautical navigation planner. It displays a PDF chart, lets the user place named waypoints with altitudes, connects them in array order, and calculates leg distances, wind-corrected headings and ground speeds, cumulative distances, elapsed passage times, fuel, total distance, and total flight time from aircraft TAS plus global wind. Optional four-point geographic calibration adds derived waypoint latitude/longitude and outbound initial true bearing.

The application is a static HTML page with CSS and a browser application module and an isolated geographic-math module. PDF.js renders into a canvas. An absolutely positioned SVG draws route lines, waypoint labels, and calibration geometry. A minimal local Node.js server serves the application and a route API. Each route is stored as a JSON file under `nav/saved-routes/`. Browser localStorage is read only for explicit legacy migration. There is no framework, build pipeline, database, cloud service, or account integration.

## Actual workspace structure

```text
C:\MyNacAI\
  CODEX.md                              This permanent context document
  index.html                            Page, route/import controls, waypoint dialog
  server.js                             Node static server, route API, fixed calibration API
  Start-MyNavAI.bat                      Starts Node, waits 500 ms, opens localhost:3000
  css/
    style.css                           Layout and visual styles
  js/
    app.js                              UI, PDF distance/time calculations, route handlers
    geography.mjs                       Coordinate conversion, affine fit, bearings, validation
    navigation-sheet.mjs                Units, fuel calculation and printable display snapshot
    waypoint-altitude.mjs               Vertical-reference validation and shared altitude formatting
    wind-navigation.mjs                 Wind triangle, magnetic heading and per-leg timing
    sidebar-domains.mjs                 Presentation-only domain switching
    pdf-content-filter.mjs              PDF.js OPS family classification and diagnostics
    viewport-render.mjs                 Visible-region, zoom-anchor and tile-coordinate helpers
    waypoint-order.mjs                  Effective route order and UUID-based insertion in either direction
  maps/
    marseille-2026.pdf                   Three-page chart PDF
    marseille-2026.calibration.json      Separate calibration data
  lib/                                  Empty at inspection
  nav/
    aircraft/                           Individual aircraft profile JSON files, created by server
    saved-routes/                       Individual route JSON files; initially empty
  test/
    routes.test.js                      Built-in Node HTTP/disk/client-handler tests
    geography.test.js                   Geographic math, calibration API and dialog tests
    navigation-sheet.test.js            Fuel calculations and printable waypoint data tests
    wind-navigation.test.js             Wind vectors, magnetic headings, timing and fuel tests
    sidebar-domains.test.js             Domain defaults, ownership and state-neutral switching
    pdf-content-filter.test.js           Family filtering and actual page-3 operator-count tests
    viewport.test.js                    Route bounds, zoom-to-fit, scrolling and zoom-control tests
    waypoint-order.test.js              Insertion positions, recalculation and tiled-click tests
  package.json                          npm metadata and dependency declaration
  package-lock.json                     Lockfile v3, exact dependency resolutions
  node_modules/                         Installed third-party assets
    .package-lock.json                  npm installation metadata
    pdfjs-dist/                         PDF.js 6.3.289
    @napi-rs/
      canvas/                           Optional Node canvas dependency, 1.0.9
      canvas-win32-x64-msvc/             Installed native canvas binding, 1.0.9
```

The complete directory tree was enumerated, including dependencies. All project-owned text files were read. Dependency manifests/lockfiles and PDF.js documentation were inspected; generated third-party code, fonts, WASM, and native binaries are installed assets, not project source modules. PDF.js includes `build`, `legacy`, `web`, `types`, `cmaps`, `iccs`, `image_decoders`, `standard_fonts`, `wasm`, documentation/license files, its package manifest, and `webpack.mjs`.

No `.git` directory, AGENTS.md, or README was found. `lib` remains empty. `nav/saved-routes` is created automatically by the server and contains user data, not application code. The test suite creates isolated temporary directories and does not modify real saved routes. The manifest declares `directories.lib = "lib"`, but the app does not import it.

## Dependencies and application startup

- Only direct npm dependency: `pdfjs-dist: ^6.3.289`. Installed and locked version: `6.3.289`.
- No devDependencies. PDF.js optionally depends on `@napi-rs/canvas: ^1.0.0`; installed canvas and Windows x64 binding are `1.0.9`. The lockfile lists optional bindings for other platforms, which are not all installed.
- Installed PDF.js declares Node `>=22.13.0 || >=24`. Node observed during inspection was `v24.18.0`. The application UI runs in the browser.
- Package metadata: name `mynacai`, version `1.0.0`, license `ISC`, type `commonjs`. HTML explicitly loads `js/app.js` as a browser ES module; CommonJS is not its browser execution mode.
- `main: "server.js"`. `npm start` runs `node server.js`; `npm test` runs `node --test test/*.test.js`. No dependency was added or updated, and the lockfile was unchanged.

Start with `Start-MyNavAI.bat` or run `node server.js` / `npm start` from the project root. In Windows PowerShell environments that block `npm.ps1`, use `npm.cmd start` and `npm.cmd test`. Open **http://localhost:3000**.

The batch file changes directory to its own location (`%~dp0`), starts a minimized server command window, waits approximately 500 ms with PowerShell, and opens the browser. It no longer invokes `npx serve`. Ctrl+C in the server window stops the server. Stop any old server on port 3000 before starting this one; the Node server reports an occupied port. The 500 ms delay is fixed, not a readiness check, so a slow start may require refreshing the browser.

The Node server binds to `127.0.0.1:3000`. It serves an explicit allowlist: the page, CSS, app/geography modules, chart, calibration JSON, and the PDF.js module/worker. It serves appropriate JavaScript MIME types and supports GET/HEAD for static files. It streams the PDF as a full response; byte-range serving is not implemented. PDF.js successfully loaded the actual PDF through this server in verification.

Direct `file://` loading and generic static servers cannot provide file persistence: route controls require this server's API. No package installation is needed for the new server, which uses Node built-in modules only; the existing installed PDF.js remains required.

Use a modern browser supporting ES modules, workers, canvas, SVG, native `<dialog>`, localStorage, and `crypto.randomUUID()`. Localhost provides an appropriate secure context for UUID generation.

The module imports `../node_modules/pdfjs-dist/build/pdf.mjs`. Its `GlobalWorkerOptions.workerSrc` is `../node_modules/pdfjs-dist/build/pdf.worker.mjs`. Chart and calibration URLs are `/maps/marseille-2026.pdf` and `/maps/marseille-2026.calibration.json`; root-relative URLs mean hosting beneath an arbitrary URL subdirectory requires path adjustments.

## CODEX-009 desktop UI architecture

Below the 48 px toolbar, `#workspace` is a horizontal flex layout with three parts: a permanent 100 px `#domainSelector`, a 310 px independently scrolling `#contextPanel`, and the flexible `#viewer` map consuming all remaining width and height. The map is always mounted and visible. Context switching only changes each `.domainPanel` element's `hidden` property plus selector classes/ARIA state; it does not call PDF rendering, navigation calculation, centering, zoom or scrolling functions. ROUTE is always selected on startup. The selection is session-only presentation state and is not persisted.

The selector has exactly three `.domainButton` controls: ROUTE, AIRCRAFT and METEO. `js/sidebar-domains.mjs` owns the small presentation helper and validates unknown domains back to ROUTE. The contextual panel is structurally ready to become collapsible later, but CODEX-009 keeps it permanently visible.

Control ownership is:

- **ROUTE:** route files/name/import/print, DM, distance/time/fuel totals, calibration, waypoint actions/list and navigation results.
- **AIRCRAFT:** aircraft profile identity/selection, distance and speed display units, TAS, Fb and fuel consumption. Future compass calibration belongs here but is not implemented.
- **METEO:** the existing wind FROM direction and wind speed. No other meteorological sources or fields are implemented.

These are the original control nodes, not copies. There remains one selected aircraft, TAS, fuel-flow value, wind direction, canonical wind speed, DM, route array and waypoint array. Navigation combines all three ownership domains:

```text
ROUTE + AIRCRAFT + METEO
            |
            v
   navigation calculations
```

## MyNavAI Visual Design System

CODEX-010 is implemented entirely in `css/style.css`; it does not alter HTML structure or application behavior. Future UI work must reuse the centralized `:root` variables instead of introducing arbitrary colors:

- Surfaces: `--bg-app: #09090d`, `--bg-sidebar: #0d0d12`, `--bg-panel: #111116`, `--bg-group: #15151b`, `--bg-control: #18181f`, `--bg-control-hover: #202029`.
- Borders: `--border: #30303a` and `--border-subtle: #24242c`.
- Text: `--text-primary: #f3f3f5`, `--text-secondary: #a5a5b0`, `--text-muted: #777783`.
- Selection/action: `--accent: #7657e8`, `--accent-hover: #896cff`, plus restrained transparent `--accent-soft` and `--accent-focus` variants.
- Semantics: `--success: #65e89a`, `--warning: #f0dc58`, `--danger: #ef6b73`, with violet reserved for selection and primary actions.
- Radius scale: `--radius-control: 6px` and `--radius-panel: 9px`.

The typography remains Arial with hierarchy from size, weight, spacing and the three text colors; no font dependency was added. Labels/helper text are secondary or muted, while route totals and navigation values retain high contrast and tabular numerals where practical. Primary buttons use violet; ordinary actions use dark bordered controls; destructive actions use restrained red; disabled controls use reduced opacity. Inputs/selects use dark control surfaces, visible borders, muted placeholders and a violet two-pixel `:focus-visible` outline plus soft focus ring. Checkboxes use the violet native accent.

The domain selector uses a soft violet selected background, violet border and narrow inset indicator rather than the former yellow fill. Panels, waypoint cards, totals, PDF filter menu and dialogs follow the charcoal surface hierarchy with subtle borders and small radii. Dialog backdrops darken the application without changing its state. The context panel retains a visible thin dark scrollbar.

The aeronautical chart is visually neutral: `#mapContainer` and `#pdfCanvas` remain white, with `filter: none` and `opacity: 1`. Do not apply theme filters, inversion, hue/brightness changes or opacity to PDF content. Route/waypoint/calibration overlay colors are unchanged. Print media explicitly uses a white navigation sheet, black text, light color scheme and white table cells; dark application chrome is excluded from printing.

## Important DOM IDs

| IDs | Purpose |
| --- | --- |
| `toolbar` | Top toolbar, 48 px high |
| `zoomOut`, `zoomIn`, `zoomReset` | Zoom down/up and reset to 100% |
| `centerRoute` | Center/fit the current route in the map viewport |
| `pdfDisplayFilters`, `pdfFilterImages`, `pdfFilterVectors`, `pdfFilterText`, `pdfFilterOther` | Experimental page-3 PDF master-family menu; all enabled by default |
| `pdfSubImageTiles`, `pdfSubImageLarge` | Image subgroups: small raster tiles and large raster objects |
| `pdfSubVectorNeutral`, `pdfSubVectorBlue`, `pdfSubVectorRed`, `pdfSubVectorGreen`, `pdfSubVectorOther` | Vector subgroups by effective fill/stroke color family |
| `pdfSubTextNeutral`, `pdfSubTextBlueGreen`, `pdfSubTextWarm` | Text subgroups by effective fill-color family |
| `calibrateBtn` | Start four-click calibration with a coordinate dialog after each click |
| `calibrationInfo`, `calibrationMessage` | Geographic availability, fit residual, pending/save/error messages |
| `saveCalibration`, `cancelCalibration` | Explicit save to the fixed JSON file; cancel a draft |
| `calibrationDialog`, `calibrationForm`, `calibrationPointTitle`, `calibrationPointError` | Per-control coordinate entry and validation |
| `latitudeDegrees`, `latitudeMinutes`, `latitudeHemisphere` | Latitude degrees/minutes and N/S |
| `longitudeDegrees`, `longitudeMinutes`, `longitudeHemisphere` | Longitude degrees/minutes and E/W |
| `cancelCalibrationPoint` | Cancel the whole draft, retaining the active calibration |
| `zoomIndicator`, `status` | Zoom display and progress/action/error text |
| `workspace` | Horizontal selector/context/map layout beneath the toolbar |
| `domainSelector`, `.domainButton` | Permanent 100 px ROUTE/AIRCRAFT/METEO selector; ROUTE defaults selected |
| `contextPanel`, `.domainPanel` | Independently scrolling 310 px contextual area with one visible panel |
| `routePanel`, `aircraftPanel`, `meteoPanel` | Domain-owned control containers |
| `routeManager`, `routeName` | Route controls and name input, maxlength 50 |
| `saveRoute`, `savedRoutes`, `loadRoute`, `deleteRoute` | Save, select, load, and delete project JSON route files |
| `routeStorageStatus` | Persistent route/API errors and invalid-file warnings |
| `importBrowserRoutes`, `importRouteFile`, `migrationStatus` | Explicit legacy-browser import, JSON-file import, and import results |
| `addWaypoint`, `addInstructions`, `waypointList` | Arm creation, instructions, generated waypoint cards |
| `viewer` | Scrollable chart area |
| `mapContainer` | Relative-positioned canvas/SVG wrapper sized by JavaScript |
| `pdfCanvas`, `waypointOverlay` | PDF canvas and SVG layer; SVG has `pointer-events: none` |
| `aircraftPanel`, `aircraftSpeed` | AIRCRAFT context and displayed TAS input, default 90 kt |
| `distanceUnit`, `speedUnit`, `speedUnitLabel` | Independent NM/km distance and kt/km/h speed display selection and dynamic speed suffix |
| `baseFactor`, `baseFactorUnit`, `baseFactorError` | Editable Fb and dynamic min/NM or min/km unit/validation message |
| `windDirection`, `windSpeed`, `windSpeedUnitLabel`, `windError` | Global true FROM direction, canonical/display wind speed, suffix and validation |
| `magneticDeclination`, `magneticDeclinationError` | ROUTE-owned global DM and validation; positive East and negative West |
| `totalDistance`, `totalTime` | Route totals |
| `waypointDialog`, `waypointForm` | Modal waypoint creation form |
| `waypointName` | Required name, maxlength 20; default WP plus next array position |
| `waypointAltitude`, `waypointAltitudeReference` | Optional numeric planned level and QNH/QFE/FL/AMSL/ASFC selector; new points default only the selector to QNH |
| `waypointAltitudeError` | Waypoint altitude/reference validation message |
| `waypointInsertion`, `waypointInsertionError` | Append/before-target choice and stale-target error |
| `cancelWaypoint` | Explicit cancellation and pending-state cleanup |

Generated cards use `.waypointItem`, `.waypointTitle`, `.waypointAltitude`, `.waypointDistance`, `.waypointTiming`, `.editWaypoint`, and `.deleteWaypoint`. Edit/delete buttons carry waypoint IDs in `data-id`. CSS uses fixed selector/context widths and a flexible map; there is no dedicated tablet breakpoint yet.

## JavaScript state and functions

Browser UI and navigation logic are in `js/app.js`, using module-scoped state and direct DOM event listeners. `js/geography.mjs` isolates the geographic transform/conversions, bearing/distance formulas, and shared calibration validation. `server.js` owns disk persistence, route validation, and HTTP serving. Node loads the synchronous ES module using the installed Node 24 runtime (also supported by the existing Node 22.13+ dependency requirement).

| State/constants | Meaning |
| --- | --- |
| `PDF_URL`, `CALIBRATION_URL`, `MAP_PAGE` | Fixed asset paths and page 3 |
| `pdfPage` | Loaded PDF.js page, initially null |
| `zoom` | Initially 1; `MIN_ZOOM = 0.50`, `MAX_ZOOM = 5.00`, `ZOOM_FACTOR = 1.25` |
| `rendering` | Prevents overlapping renders and zoom changes during rendering |
| `canonicalSpeedKt` | Full-precision active aircraft TAS in knots; independent of the selected display unit |
| `canonicalWindSpeedKt` | Full-precision global wind speed in knots; independent of the selected display unit |
| `waypoints` | Ordered in-memory route |
| `addWaypointMode`, `pendingPoint` | Creation mode and selected scale-1 coordinates |
| `calibrationMode`, `calibrationStep` | Manual calibration mode and next point index |
| `calibrationPoints`, `calibrationNames` | Ordered point objects and names `["A", "B", "C", "D"]` |
| `calibrationVerticalNM` | Initially `DEFAULT_CALIBRATION_VERTICAL_NM = 30`; accepts positive JSON override |
| `nmPerPdfUnit` | Current local distance scale, initially null |
| `geographicTransform`, `calibrationDocument` | Active fitted geographic transform (or null) and serializable calibration |
| `calibrationDraft`, `pendingCalibrationPoint` | Uncommitted controls; current clicked position awaiting coordinates |
| `calibrationDirty`, `calibrationSaving` | Unsaved completed calibration and in-flight save |
| `LEGACY_ROUTE_STORAGE_KEY` | `mynavai.routes.v1`, read only by explicit migration |
| `routeBusy` | Disables route controls while an asynchronous API/import action runs |

Startup calls `routeAction(() => updateSavedRouteList())` and `loadMap()` independently; API errors remain in the route panel even if map loading updates toolbar status. No saved route is opened automatically. Every call to `calculateNavigation()` first refreshes derived geography via `updateWaypointGeography()` and then runs the original PDF distance/time mathematics. `loadMap()` loads the PDF with progress messages, obtains page 3, awaits `loadCalibration()`, recalculates navigation/list if calibration loading reports success, and awaits `renderMap()`. Its outer catch logs failures and sets a console-directed error message.

`renderMap()` gets the full logical PDF viewport at current zoom and uses it to size `mapContainer` and the full-page SVG viewBox. The bitmap canvas is only a translated tile covering the visible `viewer` region plus overscan; see **CODEX-001 rendering architecture** below. It updates zoom/status and redraws the SVG, catches rendering errors, and resets `rendering` in `finally`.

`drawOverlay()` clears SVG and calls `drawRoute()`, `drawWaypoints()`, and `drawCalibration()`. The route is a red polyline. Red waypoint circles have name/altitude labels. Blue calibration markers and a dashed polygon remain displayed after calibration. Geometry is multiplied by zoom; marker radii, font sizes, and stroke widths remain in display units.

The add button disables calibration mode and arms a canvas click. Clicking stores `pendingPoint`, retains the existing default name `WP${waypoints.length + 1}`, dynamically populates the insertion selector, and opens the modal. Form submission appends by default or inserts immediately before the selected waypoint UUID, then clears creation state, closes the dialog, recalculates, and refreshes overlay/list. The explicit cancel button clears creation state. `updateWaypointList()` rebuilds cards and attaches edit/delete handlers. Editing changes the name and planned altitude/reference on the same object and does not change its UUID, x/y, array position or geometry. Deletion filters `waypoints` by ID and recalculates/redraws. Aircraft speed input recalculates navigation and cards immediately.

## CODEX-002 waypoint insertion

The waypoint array remains the sole authoritative normal route order. `js/waypoint-order.mjs` exports `APPEND_WAYPOINT` (the empty select value), `waypointInsertionChoices()` and `insertWaypoint()`. CODEX-015 adds `effectiveRouteOrder()` and direction-aware insertion as documented above; no per-waypoint order indices are stored.

Each time the waypoint dialog opens, `populateWaypointInsertion()` rebuilds `waypointInsertion` from the current array. The first/default choice is **À la fin de la route**. Each following choice is **Avant <name>** in current route order, but its value is the existing waypoint UUID, so duplicate names are unambiguous. Opening the dialog always resets to append. Inserting in the middle does not rename existing waypoints and does not change the original default-name rule.

On submit, `insertWaypoint()` resolves the selected UUID against the current array at that moment. Empty selection uses the original `push`; a found UUID uses `splice(index, 0, waypoint)`. If the target has disappeared, the array is left unchanged, the dialog remains open, choices are refreshed, and `waypointInsertionError` asks the user to choose again. A stale numeric index is never stored.

After a successful insertion, the existing `calculateNavigation()`, `drawOverlay()` and `updateWaypointList()` calls run exactly as for the former append-only flow. Route SVG order, cards, legs, cumulative NM, passage times, fuel, geography, outbound true tracks, totals and print order therefore all derive from the modified array. Persistence already serializes that array order and adds no insertion property. CODEX-001 tile-local clicks still pass through `canvasPointToPdf()` before insertion; x/y remain scale-1 PDF.js viewport coordinates.

## Route viewport centering

**Centrer sur la route** (`centerRoute`) sits directly after 100% in the existing zoom toolbar. It invokes `centerRouteViewport()` in `js/app.js`. This changes only `zoom` and the `viewer` scroll offsets and uses the existing `renderMap()`. No waypoint geometry, navigation calculations, calibration or saved data is modified.

`routeViewportFit()` reads all current waypoint PDF x/y values, finds minX/maxX/minY/maxY, and pads each horizontal side by `(maxX-minX)*0.10` and each vertical side by `(maxY-minY)*0.10`. Desired dimensions equal 1.2 times the route dimensions. Zoom is the smaller of `viewer.clientWidth / paddedWidth` and `viewer.clientHeight / paddedHeight`, clamped to the existing 0.50–5.00 range. These viewport dimensions exclude sidebars and scrollbars; `#viewer` has min-width: 0 so it can shrink within the flex layout. A single point or coincident points use 100%; a zero-sized axis imposes no fit constraint. Short routes cannot exceed 500%.

The handler waits for rendering, remeasures the viewer, and reduces zoom once more if newly introduced scrollbars require it. `routeViewportScroll()` centers the padded bounds using `centerX*zoom - clientWidth/2` and `centerY*zoom - clientHeight/2`, clamped between zero and the rendered canvas size minus the visible viewport size. It is independent of previous zoom/scroll. Existing manual zoom controls continue normally. Empty routes, unavailable PDF and zero-sized viewports safely do nothing; a request made during rendering waits for the active and queued render work to finish.

After an explicit saved-route load succeeds, the handler establishes the waypoint array, restores speed/fuel, recalculates navigation, refreshes the list/overlay, and then calls this same `centerRouteViewport()` path with map-readiness waiting enabled. It awaits the startup map promise and any active or queued PDF render, so the resulting scroll position triggers the normal CODEX-001 visible-tile update without an arbitrary timeout. A failed load never reaches centering. Waypoint creation, insertion, deletion and navigation-input changes do not call it. The manual button remains available and uses the same function.

Limits: full visibility plus the requested margins is mathematically impossible when the required fit zoom is below the existing 50% minimum. That limit is preserved and the UI asks the user to enlarge the window. Near PDF edges, exact centering and all four margins may be constrained by valid scroll bounds; no outside-map scrolling or artificial map padding is added. Bounds cover waypoint positions and connecting lines, not text-label extents. Reclick after resizing the window; this is a one-shot viewport action. Browser visual verification remains outstanding; geometry and event behavior are tested with DOM stubs.

## CODEX-001 rendering architecture

The previous renderer allocated the whole scaled page as one canvas. The scale-1 page is about 2863 × 1871 pixels; at 500% this meant roughly 14315 × 9355, around 134 million bitmap pixels, for every zoom render. CODEX-001 keeps the full logical chart dimensions for scrolling and SVG positioning but limits the PDF bitmap to the current visible area plus overscan.

`js/viewport-render.mjs` contains pure display helpers:

- `calculateRenderRegion()` expands the visible `viewer` rectangle by 50% of the viewer width/height on every side, then clips it to the scaled page. Away from page edges this produces a tile approximately twice the viewer width by twice its height, independent of zoom.
- `regionContainsViewport()` decides whether scrolling remains inside the current completed tile.
- `zoomCenterPosition()` preserves the scale-1 PDF position at the center of the viewer across manual zoom changes and clamps scroll to valid page bounds.
- `canvasPointToPdf()` adds the tile's scaled origin to a canvas-local click, then divides by zoom. Canonical waypoint/calibration x/y therefore remain PDF.js scale-1 viewport coordinates.

`mapContainer` remains the full scaled page and supplies scroll extent. `waypointOverlay` also remains full-sized and continues to draw route, waypoint, label and calibration coordinates as `PDF coordinate × zoom`. `pdfCanvas` is now absolutely positioned at the tile's `left/top`; its bitmap dimensions equal only the tile width/height. PDF.js still receives the normal full-page viewport at the selected zoom, plus render transform `[1, 0, 0, 1, -tile.left, -tile.top]`, so the requested chart portion lands at canvas origin without changing chart geometry or stored coordinates.

The `viewer` scroll listener waits 100 ms after the visible rectangle leaves the completed tile before rendering a replacement. Scrolling within the overscan requires no PDF render. Scroll events during a render are rechecked afterward; one pending render is retained instead of starting overlapping PDF.js jobs. Resize uses the same coverage check. Areas newly exposed beyond the tile can briefly show the map's white background during a rapid/large scroll until the debounce/render completes.

Manual zoom remains limited to 50%–500% and now preserves the approximate visual center. Route centering supplies its route center directly to the renderer, then retains its existing final scroll clamp. The canvas, logical page and SVG all use the same zoom. Saved routes, calibration, navigation/fuel math and geographic conversion do not depend on the tile and are unchanged. The new browser module is included in the server's explicit static allowlist; there is no new package dependency.

## CODEX-006 experimental PDF content-family filters

Page 3 has no usable PDF Optional Content Group/layer structure: PDF.js 6.3.289 returns an optional-content configuration without groups or ordering. **Affichage PDF** therefore filters rendering-operation families, not true PDF layers. Images, Vecteurs, Textes and Autres all default enabled. With all enabled, `operationsFilter` is `null`, preserving the original PDF.js render path exactly.

`js/pdf-content-filter.mjs` classifies exported `pdfjsLib.OPS` identifiers by name; it does not hard-code numeric opcodes. The exact configured families for PDF.js 6.3.289 are:

- **Images:** `paintImageMaskXObject`, `paintImageMaskXObjectGroup`, `paintImageXObject`, `paintInlineImageXObject`, `paintInlineImageXObjectGroup`, `paintImageXObjectRepeat`, `paintImageMaskXObjectRepeat`, `paintSolidColorImageMask`.
- **Vecteurs:** `moveTo`, `lineTo`, `curveTo`, `curveTo2`, `curveTo3`, `closePath`, `rectangle`, `stroke`, `closeStroke`, `fill`, `eoFill`, `fillStroke`, `eoFillStroke`, `closeFillStroke`, `closeEOFillStroke`, `rawFillPath`, plus `constructPath` except when it completes a pending `clip`/`eoClip` operation.
- **Textes:** visible glyph-paint operations `showText`, `showSpacedText`, `nextLineShowText`, `nextLineSetSpacingShowText`. Text setup/matrix/font operations remain support so later state stays valid.
- **Autres:** `shadingFill` and legacy/generic `paintXObject`. Neither occurs in this page-3 display stream.

Every operation not listed as independently visible is always retained as graphics-state/support machinery. On this page that includes `dependency`, `save`, `restore`, `transform`, `clip`, `setGState`, fill/stroke colors, line width/cap/join/dash, `beginText`, `endText`, `setFont`, character/word spacing, text matrices/moves and leading moves. The `constructPath` immediately following a pending clip is also retained, preventing image/vector/text clipping from breaking when visible vectors are disabled. Form/group, marked-content, annotation and compatibility begin/end operations would likewise remain balanced if encountered.

PDF.js exposes only an operation index to `operationsFilter(index)`. Its public `page.getOperatorList()` is an expanded analysis stream whose indexes differ from the compact display stream used by `page.render()`. For this PDF, the public list has 299,804 operations while the display list has 161,375. The implementation therefore captures and caches the exact display operator-list object from the first unfiltered PDF.js 6.3.289 render task, then derives filter indexes from it. This uses the render task's underscored internal operator-list reference and is intentionally version-specific technical debt; revalidate it before upgrading PDF.js.

Page-3 display-stream counts are: 161,375 total; 5,840 image; 46,738 visible vector; 5,471 visible text; 0 other-visible; 103,326 support/state. The public expanded list has the same visible-family counts and 241,755 support operations, totaling 299,804. Actual operations present are `paintImageXObject` for every image, `constructPath` for vector/clip paths, and `showText` for visible text. The console helper `await window.MyNavAIPdfDiagnostics.summarizePage3()` explicitly prints and returns the cached display summary; normal use produces no diagnostic logging.

Changing a checkbox invalidates and rerenders only the current CODEX-001 tile. It retains logical full-page dimensions, zoom, scroll position, tile origin and the separate SVG overlay. A toggle during rendering queues one follow-up render. It never recenters or changes waypoint/calibration/navigation state. If a user toggles before the first render finishes, the initial unfiltered render seeds the exact operator list and a filtered follow-up is queued.

Direct 50% local renders of the actual page found: Images-only shows shaded relief, terrain and raster base cartography; Vectors-only shows dense airspace boundaries, symbols, colored fills and other linework; Text-only shows aerodrome/frequency/place/airspace labels; Other-only is blank. No obvious operational airspace overlay was seen baked into the image-only result, although raster base cartography itself contains geographic/terrain information. Airspace boundaries are primarily vector and their labels are primarily PDF text. Browser visual checks at normal working zoom remain required, especially an all-enabled comparison with the original and mixed Images+Vectors without text.

### CODEX-006B subgroups

The four master switches remain authoritative. A disabled master suppresses every child subgroup in that family and disables their controls without changing their checked values; re-enabling the master restores the previous child selection. All ten child switches default enabled and are session-only. The all-enabled configuration still passes no `operationsFilter`. No filter state enters route, aircraft or calibration JSON.

The image split is structural: **Fond raster principal** contains 5,828 image paints whose decoded width and height are both at most 64 pixels; **Raster secondaire** contains 12 larger image paints. Page 3 uses 5,520 64 x 64 tiles plus edge tiles in the first group. The second group consists of twelve images approximately 1,491/1,492 x 1,058/1,059/1,420. Dimensions come from PDF.js page image objects after the initial unfiltered render. An unresolved image conservatively falls into the large group.

Vector and text classification simulates the display stream's `save`/`restore`, current fill/stroke RGB colors and line width. A stroked path uses the effective stroke color; a filled path uses the fill color. Text uses the effective fill color at its glyph-paint operation. The current page uses direct RGB color operators; re-audit classification if the PDF or PDF.js version introduces color spaces, patterns or color-changing extended graphics states. Line widths and exact colors are included in diagnostics, but line width does not determine a subgroup.

The five vector subgroups and current display-stream counts are:

- **Noir / gris** (29,280): `#141413`, `#2c2e35`, `#595b61`, `#65676c`, `#6f7176`, `#707276`, `#7a7c80`, `#85878b`, `#9b9ca0`, `#b0b1b3`, `#d8d9da`, `#f5f5f6`, `#ffffff`.
- **Bleu / cyan** (7,122): `#0089cf`, `#00a5e2`, `#0065b7`, `#0074c0`, `#034eaa`, `#288acc`, `#74b9e3`, `#9ce3f3`, `#a8e8fb`, `#abceeb`.
- **Magenta / rouge** (3,147): `#a243a2`, `#ad44a2`, `#f4dae6`, `#f5dce9`, `#ff2e17`, `#ff2e37`, `#ff2e3e`, `#ff7d24`, `#ffbfaa`.
- **Vert** (6,510): `#005828`, `#005d29`, `#00ab4f`, `#36b64b`, `#afe1c3`, `#dff2e1`.
- **Autres vecteurs** (679): every other effective vector color, currently chiefly yellow/orange/brown styles.

The three text subgroups are **Texte noir / gris** (2,450: `#2c2e35`, `#595b61`, `#6f7176`, `#b0b1b3`, `#ffffff`), **Texte bleu / vert** (2,607: `#005d29`, `#0065b7`, `#0089cf`, `#034eaa`) and **Texte rouge / brun** (414: all remaining effective text colors). These finite sets reflect the inspected page-3 stream rather than general PDF semantics.

`analyzePdfOperatorList()` performs this stateful classification once on the cached compact display list. `createPdfOperationsFilter()` combines master and subgroup state while always retaining support/state operations. `await window.MyNavAIPdfDiagnostics.summarizePage3()` returns both family and subgroup summaries and prints subgroup counts plus observed colors, line widths, image dimensions and fonts. Normal operation remains silent.

Isolated local page renders showed the small tiles as the land relief/base raster and the twelve large images as coastal/sea raster overlays. Neutral vectors contain dense general linework and gray fills; blue/cyan contains extensive hydrographic and aeronautical-looking boundaries/symbols; magenta/red contains red/magenta boundaries and symbols; green combines green terrain-like shapes with green linework; the residual group contains sparse yellow/orange/brown features. Text color groups likewise contain mixed label roles. Consequently, controlled airspace, restricted areas and altitude-related labels are only partly separable by these controls; color is not a reliable semantic tag, and associated boundaries and labels can be split between vector and text subgroups. These controls are diagnostic visualization aids, not an authoritative aeronautical layer model.

## Calibration and coordinate architecture

The app's "PDF coordinates" are **PDF.js viewport coordinates at scale 1**, using the displayed chart's top-left origin with y increasing downward. They are not native PDF user-space coordinates. Geographic coordinates, when available, are derived through the separate local transform described below. Preserve this existing convention for calibration and route compatibility.

Map clicks calculate `(event.clientX - rect.left) / zoom` and `(event.clientY - rect.top) / zoom`. Drawing uses stored x/y multiplied by zoom. Navigation uses unscaled x/y only. Installed PDF.js confirmed three PDF pages; page 3 has scale-1 viewport 2863 x 1871, rotation 0, and native view `[0, 0, 2863, 1871]`.

The current calibration file contains user-saved geographic controls (`local-affine-v1`): A (665.6, 1274.368; 43.5, 3.5), B (661.504, 644.096; 44, 3.5), C (1570.816, 632.832; 44, 4.5), D (1583.104, 1262.08; 43.5, 4.5). Each tuple is PDF x/y followed by latitude/longitude. The fuel/print implementation did not change this file. Always inspect it again because calibration is editable user data. The following is the original scale-only compatibility example, now used as a fixed test fixture:

```json
{
  "map": "marseille-2026.pdf",
  "page": 3,
  "calibrationType": "latitude-scale",
  "latitudeSpanDegrees": 0.5,
  "verticalDistanceNM": 30,
  "points": {
    "A": { "x": 208, "y": 1277 },
    "B": { "x": 207, "y": 645 },
    "C": { "x": 661, "y": 644 },
    "D": { "x": 664, "y": 1275 }
  }
}
```

A is bottom left, B top left, C top right, and D bottom right. AB and DC each represent 0.5 degree latitude, or 30 NM. `calculateCalibrationScale()` uses:

```text
leftSide = hypot(B.x - A.x, B.y - A.y)
rightSide = hypot(C.x - D.x, C.y - D.y)
averageVertical = (leftSide + rightSide) / 2
nmPerPdfUnit = calibrationVerticalNM / averageVertical
```

The original example's scale is approximately `0.047505640245541735 NM/unit`; the current saved controls give approximately `0.04763215483885623 NM/unit`. This is one uniform local planar distance scale, separate from the geographic transformation. Horizontal sides do not separately calibrate longitude. Do not change this model unless specifically requested.

`loadCalibration()` still fetches the same static JSON URL with `cache: "no-store"`. Shared `parseCalibration()` checks the map/page, finite bounded PDF coordinates, positive vertical distance/latitude span, and nonzero vertical sides. It returns a normalized document, ordered controls, optional transform, and geographic warning. Missing geographic fields give a null transform without affecting scale. Incomplete/invalid geography gives a warning and disables only geographic features on load; strict server saves reject it. The existing `calculateCalibrationScale()` formula is unchanged.

### Extended calibration schema and coordinate entry

All existing required data remains: `map`, `page`, `calibrationType: "latitude-scale"`, `latitudeSpanDegrees`, `verticalDistanceNM`, and A/B/C/D x/y. Each control may additionally contain numeric `latitude` and `longitude` in signed decimal degrees. All four complete pairs are needed for geography. Valid geographic saves add `geographicTransform: "local-affine-v1"`; the primary distance calibration remains latitude-scale. No transform coefficients are persisted: they are reconstructed from the controls. Unknown extra properties are not written.

Latitude is positive north/negative south; longitude positive east/negative west. UI entry uses separate integer degrees, decimal minutes, and hemisphere fields. Decimal minutes accept a point or comma with explicit parsing (no locale-dependent parseFloat). Latitude degrees are 0–90, longitude 0–180, minutes are 0 <= M < 60, and minutes must be zero at 90/180 degrees. No real coordinate defaults are prefilled. Waypoint display rounds total milli-minutes before splitting into degrees/minutes, so 59.9996 minutes carries correctly. Latitude uses two degree digits, longitude three, and minutes three decimal places.

### Inspected geometry and chosen transformation

The existing controls have AB = 632.000791, DC = 631.007131, BC = 454.001101, AD = 456.004386 PDF units: a nearly rectangular but slightly skewed quadrilateral. Its footprint is small relative to the 2863 x 1871 chart. No geographic coordinates or complete Lambert parameters were available in the calibration file. Do not infer geographic coordinates from these PDF values.

The chosen first implementation is a **centered, normalized, least-squares affine fit using all four controls**, in a local equirectangular east/north coordinate plane:

1. Unwrap control longitudes around the first control; compute mean latitude phi0 and unwrapped longitude lambda0.
2. Represent known geography by east = (lambda - lambda0) * cos(phi0), north = phi - phi0, in angular units.
3. Center PDF coordinates at their four-point mean and normalize by the greatest control radius to reduce conditioning problems.
4. Fit east = a*u + b*v and north = c*u + d*v by solving the centered 2x2 normal equations over **all four** controls. Centering supplies the affine intercepts.
5. Convert fitted east/north back to decimal latitude and wrapped longitude. PDF x/y remain canonical.

`buildLocalGeoTransform()` and `pdfToGeographic()` isolate this design so a proper Lambert inverse can replace it later. Affine fitting accommodates local rotation, shear, and unequal axis scales: PDF vertical is never presumed to be True North. This is a least-squares fit, **not exact four-corner interpolation** for non-affine input. The UI reports maximum and RMS control residuals in NM; even zero residual does not establish accuracy elsewhere.

This is not a full Lambert conformal conic inverse. LCC needs projection parameters such as standard parallels, central meridian, origin and ellipsoid; see the [PROJ LCC reference](https://proj.org/en/stable/operations/projections/lcc.html). No such parameters or datum are assumed as the chart's actual definition. Affine fitting cannot reproduce varying Lambert grid convergence/curvature over the whole chart.

Both PDF and geographic controls must form ordered, convex, noncollapsed quadrilaterals. Degenerate/ill-conditioned fits are rejected. Calibration is limited to 10-degree latitude/longitude spans and mean latitude below 85 degrees in magnitude. Predicted coordinates beyond 10 degrees from the control center or at/outside a pole are unavailable. Points outside the PDF control polygon are still calculated but explicitly labelled **Hors zone de contrôle — extrapolation**. Accuracy generally worsens away from the controls. Three displayed decimal minutes are a formatting choice, not an accuracy claim.

### True track and geographic validation distance

`updateWaypointGeography()` recalculates each waypoint's `latitude`, `longitude`, `geographicExtrapolated`, `trueTrack`, and `geographicLegDistance` from x/y and the active transform. It does not reorder waypoints or change their chart positions. Geographic leg distance remains validation data for the leg arriving at a waypoint; `trueTrack` has the outbound ownership defined below.

### CODEX-003 outbound true-track ownership

`trueTrack` consistently means the **outbound initial spherical great-circle bearing from this waypoint to the next waypoint**, clockwise from geographic True North. For each index `i < waypoints.length - 1`, `trueTrack[i] = initialTrueBearing(waypoints[i], waypoints[i + 1])`; the final waypoint always has `null`. Empty and one-waypoint routes have no track. Adding a following waypoint gives the former final waypoint a track; deleting the final waypoint clears the new final waypoint's track. Insertion naturally recalculates both adjacent outbound tracks through the existing full-route recalculation.

The bearing remains true, not magnetic; it is not a PDF line angle and not a constant heading along a great circle. The existing `initialTrueBearing()` formula is unchanged. In radians:

```text
east  = sin(deltaLongitude) * cos(latitude2)
north = cos(latitude1)*sin(latitude2)
        - sin(latitude1)*cos(latitude2)*cos(deltaLongitude)
bearing = normalizeDegrees(atan2(east, north))   // [0, 360)
```

Rounded display applies modulo 360 again, so 359.8 degrees becomes `000°T`, not 360. French label: **Route vraie**. The last waypoint, a waypoint without a following waypoint, coincident/antipodal pairs, a polar origin, or unavailable geographic positions have no bearing and display a dash. This is a spherical approximation, not an ellipsoidal geodesic solution.

`geographicDistanceNM()` uses haversine and mean spherical Earth radius 6,371,008.8 m / 1852. It is used for validation/residuals only. See the original [spherical bearing and haversine formulas](https://www.movable-type.co.uk/scripts/latlong.html). Displayed legs, cumulative distance, totals and passage times continue using the existing calibrated PDF scale. No great-circle distance has replaced that method.

### Manual workflow and narrowly scoped persistence

1. Wait for the chart, then click the existing **Calibration** toolbar button.
2. Click A bottom left. Enter its exact latitude degrees/minutes/N-S and longitude degrees/minutes/E-W, then **Valider ce point**.
3. Repeat B top left, C top right, D bottom right. Inputs are blank for each new control; no coordinates are invented.
4. After D validates, the complete geographic/scale calibration is applied in memory and all waypoint fields are recalculated. Review the residual and coordinate/track displays.
5. Click **Enregistrer la calibration** in the sidebar to persist it. Until successful save, the panel explicitly says it is not saved. Reload then uses the persisted control points.

Draft controls are separate from the active calibration. Cancel button or Escape cancels the entire draft and preserves the old active calibration. Starting a new draft also preserves a previously completed unsaved calibration until replaced by a valid set. Validation errors keep the coordinate dialog open. Save errors leave the completed calibration active and allow retry. JSON is also logged to the console for inspection.

The new API is fixed, not a generic file-writing facility:

| Endpoint | Behavior |
| --- | --- |
| `GET /api/calibration` | Read and strictly validate the fixed calibration JSON |
| `PUT /api/calibration` | Validate request body as a calibration document and atomically replace only `maps/marseille-2026.calibration.json`; returns `{saved: "maps/marseille-2026.calibration.json"}` |

No browser-supplied filename/path is used. The same local Host/Origin restrictions, 1 MiB body limit, path/link checks and JSON error responses apply. Partial/nonfinite/out-of-range coordinates, invalid map/page or scale, nonconvex/degenerate geographic controls are rejected with 422; old scale-only documents remain accepted. The API writes an exclusive temporary file beside the fixed target, flushes it and renames it. Other calibration paths are 404 and DELETE is 405. The static loader intentionally tolerates invalid geography by retaining usable scale; the API validates strictly before accepting writes. Tests save synthetic geography only in temporary fixture workspaces, never in the real map file.

## Waypoint structure and navigation mathematics

```js
{
  id: "UUID",                 // persisted when present; generated for legacy routes
  name: "WP1",                // trimmed on creation
  altitude: 2500,              // planned numeric value, or null when unspecified
  altitudeReference: "QNH",    // QNH, QFE, FL, AMSL or ASFC; null only for legacy unknown-reference data
  x: 208, y: 1277,             // scale-1 viewport coordinates
  legDistance: null,           // derived NM
  cumulativeDistance: null,    // derived NM
  time: "--:--",              // derived elapsed passage time
  latitude: null, longitude: null, // derived decimal degrees
  trueTrack: null,             // outbound initial bearing to next waypoint, degrees True
  geographicExtrapolated: false,
  geographicLegDistance: null // validation-only great-circle NM
}
```

Array order is the authoritative normal route order; CODEX-015 can traverse its effective reverse without reordering it. Creation, altitude/name editing, insertion and deletion exist. The current implementation has no active pointer-drag handler or general reorder interface; `moveWaypointPosition()` is a position-only helper that preserves altitude/reference for future drag integration.

## CODEX-011 waypoint altitude and vertical reference

Every new waypoint stores separate `altitude` and `altitudeReference` properties. Supported references are exactly `QNH`, `QFE`, `FL`, `AMSL`, and `ASFC`. The numeric field is optional and accepts any finite number; no arbitrary operational altitude ceiling is applied. A new waypoint starts with a blank altitude and QNH selected, so no physical altitude is silently assigned.

`js/waypoint-altitude.mjs` is the shared validator/formatter used by the route list, map labels and printable navigation snapshot. QNH/QFE/AMSL/ASFC display as `value ft REFERENCE`; FL stores the flight-level number and displays with at least three digits (`65` -> `FL065`, `115` -> `FL115`). A missing numeric value or an unknown legacy reference displays `—`. No pressure, temperature, terrain, standard-atmosphere or vertical-reference conversion is performed. Altitude remains descriptive and has no effect on route geometry, RV/CV/CM/VS, distance, time or fuel.

Route waypoint JSON now stores `{ name, altitude, altitudeReference, x, y }`. Existing version-1 files containing `altitudeFt` remain accepted. Their numeric value is retained, `altitudeReference` becomes `null`, and the UI displays `—` because assigning QNH, QFE, AMSL or another reference would invent meaning. Newly saved data always uses the structured fields; derived display strings are never persisted.

Route saves write a temporary file in `nav/saved-routes`, flush it, and atomically rename it to the final JSON filename. Unexpected server errors are logged with the HTTP method and URL while the API continues returning a generic JSON HTTP 500 response. The running server process must have write permission to the project directory; a server started inside a read-restricted automation sandbox can serve files but fail route writes with `EPERM`.

`calculateNavigation()` measures adjacent legs with `hypot(dx, dy) * nmPerPdfUnit` and accumulates unrounded values. The first waypoint always gets zero leg/cumulative distance and `+00:00`. Subsequent values are unavailable without a truthy calibration scale. Altitude does not affect distance or timing. CODEX-008 changed elapsed time to use the ground speed calculated independently for each leg, as documented below.

Elapsed passage values are relative times from the first waypoint, not clock ETAs. `formatFlightTime()` rounds to whole seconds and returns `+MM:SS` below one hour, then `+H:MM:SS`. Total time removes the plus sign. Distances display one decimal place. With calibration and at least one waypoint, totals show accumulated distance/time; otherwise they show placeholders. An invalid or unachievable leg leaves its and subsequent cumulative times unavailable, except the first waypoint's fixed `+00:00`.

## CODEX-005 distance/speed units and base factor

Navigation geometry and calculation units remain unchanged: waypoint leg/cumulative distances are canonical NM, `nmPerPdfUnit` remains NM per scale-1 PDF unit, and `canonicalSpeedKt` is the active full-precision aircraft TAS in knots. Per-leg time and fuel use wind-derived VS; neither displayed kilometres nor the rounded Fb field participates in those calculations.

`distanceUnit` and `speedUnit` are independent display preferences, defaulting to `NM` and `kt`. CODEX-016 persists them with routes, but not aircraft profiles; legacy routes retain current selectors. Distance display converts with exactly `km = NM * 1.852` in waypoint cards, route totals, and the print table/header. Speed display converts with exactly `km/h = kt * 1.852`. Switching speed units converts from `canonicalSpeedKt`, never from the previously rounded input, so repeated switching does not accumulate conversion drift. Loading converts canonical TAS for the restored/current UI unit.

Fb is minutes per unit of the selected speed representation: `Fb = 60 / displayedSpeed`. It uses `min/NM` for kt and `min/km` for km/h. Editing speed updates Fb to three displayed decimals while retaining the unrounded canonical speed. Editing a finite positive Fb computes full-precision displayed speed as `60 / Fb`, then converts that value to canonical knots. Invalid/nonpositive Fb leaves the last valid speed/navigation state intact and reports a validation error; it never introduces Infinity or NaN. Fb is derived and is not persisted.

`js/navigation-sheet.mjs` owns the exact 1.852 conversions, Fb helpers, compact editable-number formatting, and unit-aware print snapshot wrapper. The printed header includes speed and Fb with their selected units. Its leg/cumulative column headings and values use the selected distance unit. Fuel remains L/h and consumed liters; planned altitude uses the shared vertical-reference formatter, and route true-track behavior is unchanged.

## Aircraft consumed fuel and printable navigation

`fuelConsumption` is the numeric L/h input beside the TAS input. It starts blank: no aircraft-specific rate is assumed. `fuelConsumptionError` shows validation; a valid rate is a finite number strictly greater than zero. `totalFuel` displays consumed fuel, and each `.waypointFuel` card displays cumulative consumption, rounded to one decimal L. There is no onboard, remaining, usable or reserve fuel, and no endurance calculation.

`js/navigation-sheet.mjs` exports `isValidFuelConsumption`, `formatFuelLiters`, `updateFuelConsumption` and `buildNavigationSheet`. It is explicitly served by the Node static allowlist; the server shares its rate validator. `calculateNavigation()` calls the fuel helper after the existing distance/time calculations. Each waypoint gains derived `legTimeHours`, `cumulativeTimeHours`, `legFuelLiters` and `cumulativeFuelLiters`:

```text
legTimeHours = legDistance / previousWaypoint.groundSpeedKt
cumulativeTimeHours = sum(all available legTimeHours)
legFuelLiters = legTimeHours * fuelConsumptionLph
cumulativeFuelLiters = cumulativeTimeHours * fuelConsumptionLph
```

Calculations use unrounded distances/time. The first waypoint always has zero consumed fuel. Invalid/missing speed, rate or distance makes later fuel unavailable rather than retaining stale values. The last waypoint supplies total fuel. Input events, route loading and all existing navigation recalculations update fuel immediately; geometry and geographic formulas are unchanged.

Version 1 route JSON accepts optional numeric `fuelConsumptionLph` alongside `speedKt`. Supplied values must be finite and > 0; numeric strings and null are rejected. New UI saves require a valid rate and include it. Legacy files/imports without the field remain valid. With no selected aircraft, loading one clears consumption to blank, with unavailable fuel shown as `-- L` (except departure 0.0 L); CODEX-016 retains aircraft performance when a profile is active. There is no invented fallback rate. No derived time or fuel fields are persisted. Existing API endpoints and format/version identifiers are unchanged.

The planner's `printNavigation` action refreshes the sheet with `prepareNavigationSheet()` and opens the in-app NavLog Preview; the preview toolbar's **Imprimer** action invokes `window.print()`. `beforeprint` refreshes the same sheet for native browser printing. `navigationPrintSheet` is nested in `navLogPreview`; print rules must keep that ancestor visible, hide its toolbar, and hide the other body children. IDs `printRouteName`, `printSpeed`, `printWindText`, `printMagneticDeclination`, `printConsumption`, `printDistance`, `printTime`, `printFuel`, `printWaypointRows` and `printNavigationNote` receive text safely via `textContent`. `printWind` contains the shared wind text and rotated SVG arrow.

The header contains MyNavAI, route name, TAS, Fb, wind, DM, consumption and totals. The twelve-column table preserves waypoint order: number, name, altitude, outbound RV/CV/CM/VS, inbound leg/cumulative distance, inbound leg time, passage and cumulative consumed fuel. The final row has dashes for every outbound value. The first row may have outbound values, while its inbound leg distance/time remain dashes; cumulative distance is 0.0, passage +00:00 and fuel 0.0. Distances/fuel use one decimal; unavailable values use a dash. The note identifies extrapolated geography when applicable.

CSS requests A4 landscape with 12 mm margins, compact 9 pt table text, a full-width fixed-layout table, repeating table headers and no row splitting. Numeric/navigation cells avoid unnecessary wrapping; waypoint names may wrap when needed. App/calibration controls, map, dialogs and sidebars are excluded, and print remains explicitly white with black text. No PDF library or dependency was added. Browser/printer settings can override page sizing, margins and page headers; pagination and visual legibility still need a real-browser print-preview check, especially for long names and unusually long routes.

## CODEX-008 wind and magnetic navigation

The aircraft profile and route field `speedKt` is now explicitly TAS in canonical knots. `aircraftSpeed` is labeled **Vitesse vraie (TAS)**. Selecting an aircraft supplies this TAS and its existing fuel flow. CODEX-005 `speedUnit` converts displayed TAS, wind speed and per-leg VS with exactly `1 kt = 1.852 km/h`; `canonicalSpeedKt` and `canonicalWindSpeedKt` retain full-precision knots. Fb remains `60 / displayed TAS` and is not redefined as a per-leg factor.

Global inputs are `windDirection` (meteorological direction the wind comes **FROM**, true degrees in `[0,360)`), `windSpeed` (nonnegative, displayed in the selected speed unit, canonical knots), and `magneticDeclination` (DM from -180° to +180°). DM uses **East positive, West negative**. Thus `CM = normalize360(CV - DM)`. DM changes only CM.

Outbound leg data belongs to its originating waypoint. RV (`trueTrack`) is the desired geographic track over the ground; CV (`trueHeading`) is the aircraft's true heading through the air; CM (`magneticHeading`) is CV corrected by DM; VS (`groundSpeedKt`) is the resulting speed along RV. The final waypoint has no outbound RV/CV/CM/VS.

`js/wind-navigation.mjs` converts wind FROM to its velocity bearing with `windTo = normalize360(windFrom + 180)`. With unit course vector `c` and wind vector `w`, it solves `|VS*c - w| = TAS`: `VS = dot(w,c) + sqrt(TAS² - cross(w,c)²)`. The air vector is `VS*c - w`; its bearing gives CV. Tests reconstruct `airVector(CV,TAS) + windVector(windTo,W) = groundVector(RV,VS)` rather than relying on a sign-sensitive approximation. If crosswind exceeds TAS or forward VS is nonpositive, the leg is unachievable and derived values are null/dashes; NaN and Infinity are not propagated.

Zero wind yields CV = RV, VS = TAS, and CM = `normalize360(CV - DM)`. Where geographic RV is unavailable, zero-wind timing still uses TAS for compatibility, but headings remain unavailable. Nonzero-wind navigation requires RV.

Each destination waypoint stores the inbound `legTimeHours = legDistance / originatingWaypoint.groundSpeedKt`; cumulative time is the sum of full-precision leg times. Fuel uses these new times, so headwind increases time/fuel and tailwind reduces them. Changing TAS, either wind input, DM, route order/geometry, or loading a route invokes the existing recalculation path. Geometry, calibration, PDF coordinates and true-track derivation are unchanged.

## Persistent aircraft profiles

Aircraft are independent UTF-8 JSON files in **C:\MyNacAI\nav\aircraft\**, resolved from the server root. `createServer()` automatically creates this directory. No localStorage is used. The implementation stays in `server.js` and the existing browser `js/app.js`; no dependency was added.

```json
{
  "format": "MyNavAI-aircraft",
  "version": 1,
  "name": "KR2S",
  "registration": "F-JABC",
  "speedKt": 90,
  "fuelConsumptionLph": 18
}
```

The format is case-sensitive. Name is a trimmed NFC-normalized nonempty string, maximum 80 characters. Registration is a string, may be empty, maximum 80 characters; control characters are rejected. Both numbers must be finite and > 0. Numeric strings, missing fields and null are rejected. Unknown properties are discarded. Aircraft validation deliberately follows these positive-number requirements; the existing route schema still limits saved route speed to 1–500 kt. No capacity, reserve, endurance or remaining-fuel fields are added.

| Method/path | Behavior |
| --- | --- |
| `GET /api/aircraft` | `{aircraft: [{filename, name, registration}], warnings: [...]}`, sorted by French name |
| `GET /api/aircraft/:filename` | Validated profile JSON |
| `POST /api/aircraft` | Profile JSON directly as body; creates a file; returns `{filename, name, registration}` |
| `PUT /api/aircraft/:filename` | Profile JSON directly as body; updates an existing valid profile in the same file; same response |
| `DELETE /api/aircraft/:filename` | Deletes only that file; returns `{deleted: filename}` |

POST/PUT require application/json. All success/error responses are JSON; unknown endpoints never serve index.html. Existing local Host/Origin restrictions, 1 MiB limit and path/link protections apply. Identifiers use the same restricted filename syntax as routes. `aircraftPath()` always resolves within nav/aircraft; browser paths are never accepted. Invalid files are skipped with warnings on list. Updates to missing files return 404; invalid fields return 422.

Creation uses registration, or name when registration is blank, passed through the existing server-side slug sanitizer (accent removal, safe ASCII letters/digits/hyphens, 60-character stem, Windows reserved-name protection). F-JABC becomes F-JABC.json. If occupied case-insensitively, an eight-character random UUID suffix is added; a further collision is rejected. Creation never overwrites another profile. Updating name/registration retains the original filename. Writes use exclusive temporary files, flush and atomic rename, consistent with routes. No cross-process coordination or defense against a hostile local filesystem race is promised.

UI IDs: `savedAircraft`, `aircraftName`, `aircraftRegistration`, `newAircraft`, `saveAircraft`, `deleteAircraft`, and `aircraftStorageStatus`. Existing `aircraftSpeed` and `fuelConsumption` remain the active navigation inputs. `selectedAircraftFilename` identifies the loaded/saved file. Selection fetches all four fields and calls the existing `calculateNavigation()` and `updateWaypointList()`; it introduces no new navigation formulas. `aircraftAction()` serializes profile actions and blocks overlapping route load/save operations, showing JSON/network errors in the aircraft panel.

Nouvel avion clears selection and identity but retains current speed/consumption as initial values. Enregistrer creates when unselected, updates when selected; editing fields is not an automatic disk save. Supprimer asks for confirmation, refreshes the list, clears selection/identity, and preserves current numeric settings and all route files. No profile is automatically selected at startup. Switching profiles can replace unsaved profile edits; no autosave or cross-tab synchronization is implemented.

CODEX-016 adds the stable aircraft filename reference and display units to routes. Existing `speedKt` and `fuelConsumptionLph` remain manual/no-profile fallbacks; a resolved aircraft's current profile data takes precedence. Editing/deleting a profile does not rewrite route JSON, but editing its performance affects subsequent loads of routes referencing it. Missing profiles preserve the current aircraft, and old routes keep current selections. Explicit `selectedAircraftId: null` restores no-profile manual settings. Aircraft profiles still contain canonical `speedKt`; their schema and Fb behavior are unchanged.

Printing uses the selected profile's current name/registration fields in `printAircraftName` and `printAircraftRegistration`. `printAircraftBlock` is hidden when no aircraft is selected; `printRegistrationBlock` is also hidden for empty registration. Existing numeric totals and waypoint table calculations are unchanged. The header can reflect unsaved edits, consistently with current speed/consumption used for the printed navigation.

## Route persistence: project JSON files

The authoritative storage is **C:\MyNacAI\nav\saved-routes\**, resolved relative to `server.js`, never from a browser-supplied path. Each route occupies one UTF-8 JSON file. The server automatically creates `nav` and `nav/saved-routes` if missing.

### Version 1 JSON format

```json
{
  "format": "mynavai-route",
  "version": 1,
  "name": "Candillargues - Nîmes",
  "map": "marseille-2026.pdf",
  "page": 3,
  "speedKt": 90,
  "fuelConsumptionLph": 18,
  "windDirectionTrueDeg": 10,
  "windSpeedKt": 10,
  "magneticDeclinationDeg": 2,
  "reverseRoute": false,
  "selectedAircraftId": "KR2S.json",
  "speedUnit": "kt",
  "distanceUnit": "NM",
  "waypoints": [
    { "name": "Départ", "altitude": 150, "altitudeReference": "QNH", "x": 208, "y": 1277 },
    { "name": "Arrivée", "altitude": 65, "altitudeReference": "FL", "x": 207, "y": 645 }
  ]
}
```

`speedKt` is canonical TAS in knots regardless of the current UI speed unit. Wind direction is true meteorological FROM direction, wind speed is canonical knots, and magnetic declination is degrees with East positive. Waypoint `altitude` is a numeric planned value or null and `altitudeReference` identifies its vertical reference. x/y retain the existing scale-1 PDF.js viewport convention. Array order is the normal route order. CODEX-016 stores the selected aircraft reference and display-unit preferences. Formatted altitude strings and derived Fb/CV/CM/VS/time/fuel are not stored. CODEX-012 adds optional waypoint IDs and timer configuration; CODEX-015 adds reverse traversal. Zoom, calibration and timestamps are not stored. Extra submitted properties are discarded by constructing a fresh validated document. Loading retains supplied IDs or creates legacy UUIDs, restores navigation context, then recalculates all derived navigation.

Validation is applied before writing and when reading files:

- Exact format/version above; fixed map `marseille-2026.pdf` and page 3.
- Trimmed NFC-normalized display name: 1–50 characters; waypoint names: 1–20. Control characters are rejected. Spaces and accents remain supported.
- Finite numeric TAS from 1–500 kt; optional wind direction from 0 inclusive to less than 360°T, wind speed from 0–500 kt, and DM from -180° to +180°. Numeric strings and null are rejected.
- Legacy routes without wind/DM fields remain valid. The browser supplies defaults 000°T, 0 kt and 0° DM when loading them.
- Optional Boolean `reverseRoute`; missing means normal (`false`) on loading. Waypoints are always saved in normal/original order.
- Optional `selectedAircraftId` is a safe aircraft profile filename or null; optional `speedUnit` and `distanceUnit` use the existing unit enums. See CODEX-016 above for fallback and restoration semantics.
- Finite x from 0–2863 and y from 0–1871, matching the current page's scale-1 bounds.
- 1–2000 waypoint objects. Numeric strings, nulls, and missing required fields are rejected.
- Maximum request/file size: 1 MiB. Altitude step 100 remains an HTML entry constraint, not a file-schema requirement.

### API

| Method/path | Input and response |
| --- | --- |
| `GET /api/routes` | `{routes: [{filename, name}], warnings: [...]}`, sorted by French display name |
| `GET /api/routes/:filename` | Validated version-1 route document |
| `POST /api/routes` | JSON body `{route: <document>, overwrite: false}`; returns `{filename, name}` |
| `DELETE /api/routes/:filename` | Deletes one route file; returns `{deleted: filename}` |

Save returns 409 when a route with the same normalized display name exists, unless `overwrite: true`. The UI asks before retrying with overwrite. Saving reuses the existing file for that display name, including safe manually named files. Duplicate on-disk display names are rejected as ambiguous. Route creation and replacement both return 200.

Errors use JSON `{error: message}`: 400 malformed JSON/identifier/path, 403 forbidden host/origin/link, 404 missing resource, 405 unsupported method, 409 overwrite/collision conflict, 413 request too large, 415 wrong content type, 422 invalid route schema, 500 unexpected server failure. POST requires `Content-Type: application/json`. Responses are not cached. Invalid/inaccessible JSON files are skipped by listing with visible warnings; their contents are not silently replaced.

### Filename generation and filesystem boundaries

Names are normalized to NFC for display/identity. Filename generation decomposes accents, removes combining marks, turns runs of non-ASCII-alphanumeric characters into hyphens, trims edge hyphens, and limits the stem to 60 characters. An empty result becomes `Route`. Windows reserved stems (CON, PRN, AUX, NUL, COM0–9, LPT0–9) receive a `Route-` prefix. Append `.json`.

For example, `Candillargues - Nîmes` becomes `Candillargues-Nimes.json`; `Tour Camargue` becomes `Tour-Camargue.json`. If the candidate is already occupied by a different route or invalid file, a 12-hex-character SHA-256 suffix of the normalized display name is added. Occupancy comparisons are case-insensitive even on case-sensitive systems. A further collision is rejected rather than overwriting unrelated data.

API filenames must match `[A-Za-z0-9][A-Za-z0-9_-]{0,119}.json` (with a literal dot), excluding reserved Windows device names. No slashes, backslashes, colons, nulls, arbitrary extensions, or dot segments are accepted. The API never uses a request-body filename/path to choose a target. Static serving uses an exact URL allowlist and does not expose route storage, server source, package metadata, or arbitrary project files.

All served/stored path components are checked for symlinks/junctions; linked files and nonregular route files are rejected. The server requires local Host headers, rejects foreign Origin/cross-site browser requests, and exposes no CORS policy. It is intended for a trusted local machine, not public hosting. This is not a defense against another local process with filesystem access racing to replace directories.

Route filesystem operations are synchronous and serialized within the single Node process. Writes create an exclusive randomly named temporary file in the route directory, flush/close it, then rename it into place. Normal error paths clean up temporary files; a process crash can leave a harmless `.save-*.tmp` file ignored by listing. No multi-process coordination, backups, or undo is implemented.

### Browser flow and migration

`routeRequest()` reads response text and checks Content-Type/JSON before parsing. Errors include method, URL, HTTP status, content type and up to 1000 response characters (full response text is retained on the error object). Non-JSON conflicts do not trigger overwrite confirmation. `routeAction()` disables route controls while a request runs and reports errors in `routeStorageStatus`. `updateSavedRouteList()` uses filenames as option values and display names as text. `persistRoute()` handles save conflicts and confirmation.

Save requires a name and waypoints. Load replaces the current route, recomputes navigation, and automatically frames it in the map viewport. Delete confirms, deletes only the file, optionally clears the matching name input, and leaves active waypoints/speed intact. Dropdown selection copies the display name without loading. There is no autosave or automatic last-route restoration.

Existing localStorage is **never written, cleared, or deleted**. Expand **Importer des routes**:

1. On the same browser profile and origin as the old app (usually `http://localhost:3000`), choose **Importer depuis ce navigateur**. It reads `mynavai.routes.v1`, converts legacy speed/altitude fields to the current canonical fields with an unknown (`null`) vertical reference, and submits each route through server validation. Conflicting names ask before replacement.
2. The JSON-file picker accepts either one version-1 route document or the old object keyed by route name. It reports imported, skipped, and failed counts, including per-route errors. Partial successful imports are retained; this is not an all-or-nothing transaction.
3. For routes stored on another hostname, port, or browser profile, open that original origin/profile and export the old value from browser DevTools. This read-only snippet downloads a copy without deleting anything:

```js
const raw = localStorage.getItem("mynavai.routes.v1");
if (!raw) throw new Error("No legacy routes on this origin");
const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
const link = document.createElement("a");
link.href = url;
link.download = "mynavai-legacy-routes.json";
link.click();
setTimeout(() => URL.revokeObjectURL(url), 1000);
```

Then choose that downloaded file in the new app's import control. A generic static server on a different port is not needed for normal operation. If the original origin is no longer available, restore access to that origin to export its browser storage; the new origin cannot read it automatically.

Malformed or out-of-range legacy routes are reported and remain in localStorage for manual correction. Do not delete the original browser data until the user has verified their imported files. The server itself cannot inspect browser localStorage.

## Discrepancies and remaining limitations

The chart path, selected page and vertical-side model match the original heads-up. Saved calibration points have since been updated by the user and include geography; do not restore the original example over them. Coordinates mean scale-1 viewport coordinates; passage times are elapsed times; manual calibration has an explicit fixed-file save button. Naming differs between UI (`MyNavAI`), workspace (`MyNacAI`), and npm package (`mynacai`). The launcher runs the Node server.

Issues for later consideration, not authorization for unrelated changes:

- Loading a route replaces unsaved route work without confirmation and does not reset creation/calibration modes. Refresh loses unsaved route work or a completed calibration that has not been saved. Draft calibration itself now preserves the prior active calibration.
- The waypoint-creation dialog's Escape cancellation still has no dedicated cleanup handler; the new calibration dialog does handle Escape safely.
- Routes have no calibration snapshot/version; later calibration changes alter calculations for saved geometry.
- Waypoint-mode canvas clicks are not explicitly blocked during an active PDF render; their coordinate conversion uses the canvas tile currently positioned on screen.
- The 100 px selector and 310 px contextual panel remain permanently visible and may be awkward on small screens; the structure can support a later collapsible context panel.
- Route lists do not automatically synchronize between tabs. No automatic backup, undo, or application export/download button exists; route files can be copied from disk.
- File validation deliberately supports only the current map/page. Legacy routes outside the current field limits need correction before import.
- Displayed navigation distance is still a local planar estimate. Geographic conversion/true bearings are approximate as detailed above. Wind is one global constant vector; vertical-flight modeling and absolute departure times are absent.

Waypoint names loaded from files now use `textContent` in sidebar cards, as SVG labels already did, so imported names are not interpreted as HTML. This targeted change accompanies file import; navigation and calibration code were not refactored.

## Verification and future work

Run `npm test` (or `npm.cmd test` in restricted PowerShell). All **84 tests** passed after CODEX-009 reorganized the desktop UI domains. Coverage includes:

- Degrees/minutes conversion, point/comma parsing, N/S/E/W, bounds and invalid minutes, display rounding/carry.
- Analytically known affine positions, all-four-control influence, rotated chart north, extrapolation, degeneracy, and longitude unwrapping.
- Cardinal bearings, zero/360 normalization, undefined bearings, and analytic equatorial great-circle distance.
- A fixed legacy scale-only calibration fixture, unchanged PDF distance/time results, existing route-file compatibility and waypoint ordering. Tests do not depend on the user's mutable saved calibration.
- Calibration API fixed-target writes, strict validation, readback, protected linked paths, and preservation of existing data on rejected writes.
- The manual dialog's four clicks at zoom 2, validation errors, cancellation, no silent autosave, failed-save retry, successful save and reload, using a DOM stub.
- Existing route HTTP/disk/UI/migration tests and non-JSON response diagnostics.
- Single-leg and cumulative fuel, zero fuel at departure, speed/rate input recalculation, invalid inputs, JSON/disk save/load of the rate, omitted derived fuel and legacy routes without a rate.
- Default NM/kt behavior, exact 1.852 NM/km and kt/km/h conversions, drift-free repeated switching, bidirectional speed/Fb edits, invalid Fb protection, independent distance/speed choices, canonical time/fuel calculations, and unit-aware print output.
- Printed waypoint order, existing true-track formatting, first-row conventions, precision, print-button invocation and beforeprint refresh after order/position changes, using a DOM stub.
- Route PDF bounds and 10% per-side padding; wide/tall and flat routes; single/coincident/empty points; min/max zoom; unchanged waypoint data; scroll clamping and scrollbar remeasurement; prior zoom/scroll independence and subsequent manual zoom.
- Successful saved-route loading invokes the shared centering path only after waypoint/navigation setup; failed loading does not center or replace the active route. Render-in-progress centering waits for idle before framing and requesting the newly visible tile.
- Visible tile calculation and page-edge clipping, 50% overscan coverage, scroll rerender boundaries, visual-center preservation across zoom, min/max zoom regressions, and tile-local clicks mapped back to canonical PDF coordinates.
- PDF master/subgroup defaults and all-enabled bypass; image dimension grouping; stateful fill/stroke/text color grouping across save/restore; master override with remembered child selection; image/vector/text/other suppression; mandatory clip/state retention; actual page-3 family counts; and filter-triggered tile rerender with unchanged zoom, scroll and waypoint state.
- Empty/current dialog choices and default append selection; insertion before first/middle/last; UUID resolution with duplicate names; stale-target refusal; recalculated leg/cumulative time/fuel order; unchanged route JSON schema/order; and insertion from a panned CODEX-001 tile.
- Outbound tracks for empty, single, two-point and multi-point routes; last-waypoint null; acquiring/losing a track when the route end changes; both sides of a CODEX-002 insertion; unchanged bearing normalization; outbound print tracks with unchanged inbound leg columns; and derivation from legacy saved routes without schema changes.
- Aircraft disk creation/list/load/update/delete; safe filename collisions, traversal and hard-link rejection, positive finite speed/fuel validation, JSON errors, selection-driven recalculation, print identity/empty registration, deletion confirmation, unchanged route snapshots and legacy loading. Files are isolated in temporary test workspaces and cleaned up.
- Zero/head/tail/crosswind triangles, vector reconstruction, the 80 kt / RV 050° / wind 010° at 10 kt example, impossible crosswind, angle normalization, East/West DM, unit conversion, per-leg timing/fuel, multiple courses, final-waypoint semantics, persistence validation and pre-CODEX-008 defaults.
- Default ROUTE selection, exclusive ROUTE/AIRCRAFT/METEO switching, control ownership/single DOM instances, and preservation of representative map/navigation state during presentation-only switching.

Representative **synthetic equatorial** comparison (not geographic values of Marseille; these data exist only in tests):

| Leg | Primary PDF NM | Geographic NM | Difference NM | Difference % |
| --- | ---: | ---: | ---: | ---: |
| North | 30.000000 | 30.020270 | +0.020270 | +0.0676 |
| East | 20.000000 | 20.013513 | +0.013513 | +0.0676 |
| Diagonal | 36.055513 | 36.079733 | +0.024221 | +0.0672 |

These compare a synthetic rectangle calibrated at 30 NM per 0.5 degree against the declared mean-radius sphere. They are not evidence of real-chart accuracy; the current user-saved controls have not been independently validated.

Syntax and DOM-ID checks passed. CODEX-008 intentionally changes timing/fuel to use per-leg VS; distance, geographic, calibration and PDF geometry calculations are unchanged. No dependencies were added. Tests use isolated temporary files. A direct PDF.js/@napi-rs canvas check previously rendered center tiles successfully at zoom 0.5, 1, 2, 3, 4 and 5; the 500% logical page was 14315 × 9355 while its 800 × 600 viewer tile with overscan was only 1601 × 1201.

No real-browser visual or pilot-coordinate validation was performed; the dialog tests use a DOM stub. Restart the local Node server after changing its code so that it serves the new module/API, then refresh the browser. Only the MyNavAI Node server should serve port 3000: a previously running `npx serve` process once returned HTML 404s on localhost while the Node API worked on 127.0.0.1; that conflicting process was removed.

Useful checks:

```powershell
node --check server.js
node --check js/geography.mjs
node --check test/geography.test.js
node --check test/routes.test.js
Get-Content js/app.js -Raw -Encoding UTF8 | node --input-type=module --check
npm.cmd test
```

For future relevant changes, verify chart rendering, zoom independence, waypoint flows, legacy/geographic calibration, NM/time calculations, true tracks, calibration save/reload, and route-file persistence. Keep the local approximation isolated so a full Lambert inverse can replace it without changing canonical x/y or the approved primary distance method.
