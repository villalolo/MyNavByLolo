2026-11-28 08:33 | nav-advisor | START | Task C brief: Quitter button (POST /api/shutdown + window.close) sent to nav-coder | nav-coder
2026-11-28 08:33 | nav-advisor | DECISION | User rule: every UI change gets a preview-pane visual + console check before DONE | -
2026-11-28 08:33 | nav-coder | START | Task C: Quitter button, POST /api/shutdown with job guard, tests, browser check | -
2026-11-28 08:38 | nav-coder | DONE | Task C: Quitter button + POST /api/shutdown (409 job guard, onShutdown), 12 new tests pass, suite 693/12 known drift/5 skip, preview-pane + Chrome checks OK (server exit 0) | nav-advisor review
2026-11-28 08:47 | nav-advisor | START | Task D brief: quit dialog with Sauver / Quitter sans sauver | nav-coder
2026-11-28 08:47 | nav-coder | START | Task D: quit dialog, currentRouteDocument refactor, dirty detection, tests, preview check | -
2026-11-28 08:56 | nav-coder | DONE | Task D: quit dialog (Sauver et quitter / Quitter sans sauver / Annuler), dirty rule on route document; suite 717/700/12 known drift/5 skip; preview-pane checks OK, test route removed | nav-advisor review
2026-11-28 08:45 | map-startup | START | Startup map speed: show a 100% JPEG of the PDF chart while PDF.js tiles render | -
2026-11-28 09:05 | map-startup | DECISION | Browser-generated JPEG, cached server-side in runtime/map-preview/ per startup background, invalidated by PDF size/mtime, page/scale and filter signature; hidden when live filter differs | -
2026-11-28 09:22 | map-startup | DONE | CODEX-092 startup JPEG preview: chart visible 0.6 s vs 8.9 s, tiles unchanged; 8 new tests, suite 719 pass / 12 known drift; preview-pane checks OK (alignment, zoom/pan, filter, satellite, console) | nav-advisor review
2026-11-28 09:42 | AG2_affichage | START | Task G: zoom/pan responsive during startup render, JPEG fades out when visible tiles done, JPEG generation deferred while interacting | -
2026-11-28 09:44 | nav-advisor | START | Tasks E (test drift) + F (quick wins) sent to AG1 | AG1
2026-11-28 09:44 | AG1 | START | Task E: fix 12 drifting tests (test files only) | -
2026-11-28 09:46 | AG1 | DONE | Task E: test drift fixed (notam-cache clock, routes harness currentCalculationModel, sidebar regex); suite 725/720/0 fail/5 skip | nav-advisor review
2026-11-28 09:46 | AG1 | START | Task F: F1 TAF/METAR trend wording, F2 POI engine-failure field, F3 Fb/Fv per leg in CALCULS | -
2026-11-28 09:51 | AG2_affichage | DECISION | Zoom applied synchronously in renderMap (renderVersion coalesces tiles, rendering gate removed from zoom controls/wheel); JPEG retires via tile completion (300 ms fade), no timer cap; generation waits for idle + 2 s quiet and is cancelled by interaction | -
2026-11-28 09:51 | AG2_affichage | DONE | Task G / CODEX-093: + responds in 3 ms at startup, 195% after 3 clicks, one tile render at final zoom, JPEG removed at 14.8 s once tiles cover the view; 10 new tests, suite 718 pass / 12 known drift; preview-pane checks OK | nav-advisor review
2026-11-28 09:54 | AG1 | DONE | Task F: F1 trends (4717a1b), F2 POI engine-failure-field (ee0d8ca), F3 Fb/Fv CALCULS (8764e18); suite 732/727/0 fail/5 skip; pane + Playwright visual OK, no console errors | nav-advisor review
2026-11-28 09:55 | AG1 | DONE | Task F fix: CODEX entry renumbered 092 → 094 (092 = AG2 startup preview, 093 reserved for Task G) | nav-advisor
2026-11-28 10:05 | nav-advisor | START | Task H POI corridor fix sent to AG1 | AG1
2026-11-28 10:05 | AG1 | START | Task H: POI corridor tolerant of extrapolated route points, 5 km default, N/M count | -
2026-11-28 10:16 | AG1 | DONE | Task H: corridor accepts extrapolated route points (approximate message), 5 km default, N/M count, readable status; no 2nd bug on inside routes; suite 0 fail | nav-advisor review
2026-11-28 11:40 | nav-advisor | START | Task I print POI on PDF maps + Cm x3 sent to AG1 | AG1
2026-11-28 11:40 | AG1 | START | Task I: POIs on PDF print maps (crop culling), Cm labels x3 | -
2026-11-28 11:43 | AG1 | DONE | Task I: PDF print POIs fixed (crop-origin culling), Cm labels x3 (CM_LABEL_SCALE); suite 753/748/0 fail/5 skip; Playwright visual OK, no console errors | nav-advisor review
2026-11-28 11:44 | nav-advisor | START | Task J Google Maps context-menu item sent to AG2_affichage | AG2_affichage
2026-11-28 11:44 | AG2_affichage | START | Task J: « Ouvrir dans Google Maps » context-menu item using the captured right-click WGS84 point | -
2026-11-28 11:52 | AG2_affichage | DONE | Task J / CODEX-097: « Ouvrir dans Google Maps » under Copier GPS (same captured point), extrapolated positions accepted with « ≈ position extrapolée » hint; 7+2 tests, suite 752 pass / 0 fail; preview-pane checks OK | nav-advisor review
2026-11-28 11:52 | AG2_affichage | START | Task K: extrapolated geographic positions valid everywhere (app.js, poi-projection, arome-view, route-map-viewport, print), based on main 320c16d + J | -
2026-11-28 11:56 | nav-advisor | START | Task L Cm label value-only at leg midpoint | AG1
2026-11-28 11:56 | AG1 | START | Task L: printed Cm label value only (99°), centred on the leg midpoint | -
2026-11-28 12:02 | AG2_affichage | DONE | Task K / CODEX-098: extrapolated positions valid everywhere (POI PDF/print markers, IGN route+print, PDF↔IGN transfer, AROME, offline corridor, context menu); 5 tests updated, suite 757 pass / 0 fail; Bezier-Candi preview checks OK | nav-advisor review
2026-11-28 12:10 | AG1 | DONE | Task L: printed Cm label value only (99°), centred on the leg midpoint; suite 753/748/0 fail/5 skip; Playwright SIA/sans-aero/IGN OK, no console errors | nav-advisor review
2026-11-28 12:20 | nav-advisor | START | Task M satellite Centrer sur la route sent to AG2_affichage | AG2_affichage
2026-11-28 12:21 | AG2_affichage | START | Task M: Centrer sur la route on IGN satellite fits the route bounding box (branch fix/satellite-center-route) | -
2026-11-28 12:25 | AG2_affichage | DECISION | Task M: new fitSatelliteRouteView() in route-map-viewport.mjs instead of calling print fitSatelliteView(): that one throws below zoom 6 and uses a fixed pixel padding, and print stays unchanged; same 10 % margin rule as PDF routeViewportFit; routeGeographicCenter() left for the initial satellite view | nav-advisor
2026-11-28 12:38 | AG2_affichage | DONE | Task M / CODEX-100: satellite Centrer sur la route frames the route bbox with 10 % margins (button and route load); 9 new tests, suite 766 pass / 0 fail / 5 skip; preview lfng-lfme, tour-de-CTR, Bezier-Candi framed, PDF↔IGN view kept, no console errors | nav-advisor review
2026-11-28 12:40 | nav-advisor | START | Task N startup Fond always Carte aviation PDF | AG2_affichage
2026-11-28 12:41 | AG2_affichage | START | Task N: startup Fond always Carte aviation PDF (branch fix/startup-background-pdf) | -
2026-11-28 12:50 | AG2_affichage | DECISION | Task N: stop both reading and writing lolonavlog.map-background.v1 (the stored value is left untouched); AROME selector rebuild takes its value from app getBackgroundValue() | nav-advisor
2026-11-28 12:56 | AG2_affichage | DONE | Task N / CODEX-101: startup always on Carte aviation PDF; 6 new tests, suite 777 tests 772 pass / 0 fail / 5 skip; preview reloads with IGN and sans-aero keys stored all show PDF, AROME round trip consistent, no IGN request at startup | nav-advisor review
2026-11-28 12:58 | nav-advisor | START | Task O Centrer sur la route in IMPRIMER updates print map | AG2_affichage
2026-11-28 12:59 | AG2_affichage | START | Task O: Centrer sur la route in IMPRIMER re-frames the printed map (branch fix/print-center-route from fix/startup-background-pdf) | -
2026-11-28 13:03 | AG2_affichage | DECISION | Task O: the captured map view leaves the global print key and gets its own map key (getMapKey), so only Carte SIA and saved-profile maps rebuild; IGN centring only moves the interactive view because every printed map is route-fitted there | nav-advisor
2026-11-28 13:10 | AG2_affichage | DONE | Task O / CODEX-102: centring in IMPRIMER re-frames PDF print maps and the interactive PDF/IGN view; 5 new tests, suite 782 tests 777 pass / 0 fail / 5 skip; preview PDF and IGN checks OK | nav-advisor review
2026-11-28 13:11 | AG2_affichage | START | Task P: IGN → PDF switch clamps to the page edge instead of refusing (branch fix/ign-to-pdf-edge from fix/print-center-route) | -
2026-11-28 13:13 | AG2_affichage | DECISION | Task P: root cause is the viewer being one scrollbar wider in IGN mode plus a 1e-5 check on the edge-clamped centre; drop that check, clamp an off-page centre to the page with « Vue ajustée au bord de la carte PDF. », refuse only without a PDF position | nav-advisor
2026-11-28 13:15 | AG2_affichage | DONE | Task P / CODEX-103: IGN → PDF never refused for a page edge; 3 new tests + 1 updated, suite 785 tests 780 pass / 0 fail / 5 skip; preview startup case and far-off pan OK | nav-advisor review
2026-11-28 13:18 | AG2_affichage | START | Task Q: PDF → IGN uses the actual viewport centre beyond the page (branch fix/pdf-to-ign-edge from 8eab0e1) | -
2026-11-28 13:24 | AG2_affichage | DONE | Task Q / CODEX-104: readPdfGeographicViewport no longer refuses an off-page centre; « adjusted » now means the visible centre moved by more than a quarter of the viewport; 2 new tests, suite 787 tests 782 pass / 0 fail / 5 skip; preview 50 % in a 3600×2400 window PDF → IGN → PDF OK | nav-advisor review
2026-11-28 13:25 | nav-advisor | START | Task R +/−/100% zoom the printed map in IMPRIMER | AG2_affichage
2026-11-28 13:26 | AG2_affichage | START | Task R: +, − and 100 % zoom the printed map in IMPRIMER (branch feature/print-zoom from 55d525a) | -
2026-11-28 13:28 | AG2_affichage | DECISION | Task R: IGN steps reuse the screen buttons' ±0.5 satellite level (100 % → level 13) so print and screen behave alike | nav-advisor
2026-11-28 13:36 | AG2_affichage | DONE | Task R / CODEX-105: print zoom anchored on the printed view centre, one deferred refresh per burst, ROUTE returns to the printed view; IGN zooms the hidden view with the route-fitted status; 5 new tests, suite 792 tests 787 pass / 0 fail / 5 skip; preview PDF and IGN OK | nav-advisor review
2026-11-28 13:38 | nav-advisor | START | Task S print outbound+return NavLog and maps | AG2_affichage
2026-11-28 13:40 | AG2_affichage | START | Task S: « Imprimer l'aller et le retour » in IMPRIMER (branch feature/print-return from 83b510e) | -
2026-11-28 13:45 | nav-advisor | START | Task T two-row toolbar | AG1
2026-11-28 13:45 | AG1 | START | Task T: two-row top toolbar (map controls / flight info), --toolbar-height | -
2026-11-28 13:55 | AG2_affichage | DECISION | Task S: return copies built through a guarded synchronous Route inverse switch (withPrintDirection), so the return NavLog is the app's own reverse computation; pairs keep the existing document order (IGN before profile maps) so an unticked box prints exactly as today | nav-advisor
2026-11-28 14:12 | AG1 | DONE | Task T / CODEX-107: two-row toolbar, 85 px, workspace flex-fills; no JS height assumptions; suite 794/789/0 fail/5 skip (sequential); preview ROUTE/IGN/MÉTÉO/IMPRIMER/narrow/Quitter OK, no console errors | nav-advisor review
2026-11-28 14:12 | AG2_affichage | DONE | Task S / CODEX-106: NavLog and each selected map print outbound then return; return NavLog/maps recomputed in reverse with ROUTE RETOUR, return Cm and timing; live state untouched; only the return copies rebuild on toggle; 14 new tests, suite 806 tests 801 pass / 0 fail / 5 skip; preview lfng-lfme and Bezier-Candi OK | nav-advisor review
2026-11-28 14:25 | AG2_affichage | DONE | Task S follow-up: direction rule confirmed by the user; 3 tests for Route inverse on + box off (single return NavLog/map with ROUTE RETOUR); suite 809 tests 804 pass / 0 fail / 5 skip | nav-advisor review
2026-11-28 14:40 | nav-advisor | DONE | Task S reviewed and approved (dad983e + cd3296d); base order kept with pairs in place | -
2026-11-28 14:32 | nav-advisor | START | Task U merge print-return before GitHub push | AG1
2026-11-28 14:40 | AG1 | DONE | Task U: merged feature/print-return into branch merge/print-return (docs conflicts kept both sides; main checkout not writable from this session); suite 811/806/0 fail/5 skip; preview toolbar + IMPRIMER aller/retour OK | nav-advisor
