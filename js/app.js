import * as pdfjsLib
    from "../node_modules/pdfjs-dist/build/pdf.mjs";
import { visibleMapPrintPlan, printOverlayCopy, renderVisibleMap, buildMapPrintDocument } from "./map-print.mjs";
import { installPrintComposer, buildAircraftPrintSummary, buildNotamPrintDocument } from "./print-composer.mjs";
import { APPLICATION_TITLE, buildNavigationDocumentTitle, setTemporaryPrintTitle } from "./document-title.mjs";
import { installMapInteraction, mapPointToPdf } from "./map-interaction.mjs";
import { createMapMeasurement } from "./map-measurement.mjs";
import { installWaypointDragging, previewWaypointDrag } from "./waypoint-drag.mjs";
import { installAromeView } from "./arome-view.mjs";

let weatherSubmode = "tafMetar";
let aromeController = null;

import { parseCalibration, pdfToGeographic, degreesMinutesToDecimal, formatCoordinate,
    formatTrueBearing, updateWaypointGeography } from "./geography.mjs";
import { isValidFuelConsumption, formatFuelLiters, updateFuelConsumptionFromTimes,
    buildNavigationSheetWithUnits, distanceFromNM, speedFromKt, speedToKt,
    baseFactorFromSpeed, speedFromBaseFactor, formatEditableNumber, formatWindIndicator } from "./navigation-sheet.mjs";
import { applyWindNavigation } from "./wind-navigation.mjs";
import { buildCalculationWorksheet, renderCalculationWorksheet } from "./calculation-worksheet.mjs";
import { timerConfiguration, routeTimeMarkers, timerTickGeometry } from "./route-time-markers.mjs";
import { DEFAULT_SIDEBAR_DOMAIN, selectSidebarDomain } from "./sidebar-domains.mjs";
import { createTileRenderer } from "./pdf-tile-renderer.mjs";
import { zoomCenterPosition, canvasPointToPdf }
    from "./viewport-render.mjs";
import { APPEND_WAYPOINT, waypointInsertionChoices, insertWaypoint, effectiveRouteOrder }
    from "./waypoint-order.mjs";
import { formatWaypointAltitude, parseWaypointAltitude, updateWaypointAltitude,
    DEFAULT_WAYPOINT_QNH_HPA, isValidWaypointQnh, waypointQnh, formatWaypointQnh }
    from "./waypoint-altitude.mjs";
import { calculateFuelPlan, formatFuelPlan, calculateAvailablePassengerWeightKg,
    formatAvailablePassengerWeightKg } from "./fuel-plan.mjs";
import { buildSofiaRouteRequest, notamRouteKey, isNotamRouteStale, retainNotamAfterRefreshFailure } from "./notam.mjs";
import { createDefaultNotamFilters as createDefaultNotamFiltersImported, createPermissiveNotamFilters as createPermissiveNotamFiltersImported, applyNotamFilters as applyNotamFiltersImported } from "./notam-filter.mjs";
import { aggregateSiaPublicationReferences as aggregateSiaPublicationReferencesImported } from "./notam-publications.mjs";
import { loadSiaModel, serializeSiaStatus } from "./sia-loader.mjs";
import { boundaryGeoJson } from "./sia-geometry.mjs";
import { createRouteAirspaceCache, recalculateNavLog, navLogRadioAndAirspace, atisMetadataForAerodrome, endpointAerodromeRadio }
    from "./sia-navlog.mjs";
import { DEFAULT_PDF_FILTERS, createPdfOperationClassifier,
    DEFAULT_PDF_SUBGROUPS, analyzePdfOperatorList,
    createDetailedPdfFilterState, createDetailedPdfOperationsFilter,
    detailedPdfFilterSignature, summarizePdfOperators } from "./pdf-content-filter.mjs";
import { relevantAerodromes, resolveReportingStations, WEATHER_CACHE_MS, WEATHER_ROUTE_CORRIDOR_NM, decodeMetar, decodeTaf, navLogEndpointWeather } from "./weather.mjs";


pdfjsLib.GlobalWorkerOptions.workerSrc =
    "../node_modules/pdfjs-dist/build/pdf.worker.mjs";

let siaModel = null;
let siaLoadPromise = null;
let siaRouteCache = typeof createRouteAirspaceCache === "function" ? createRouteAirspaceCache() : null;
let siaNavLogAnalysis = { legs: [] };

function showSiaStatus(text, state = "") {
    const element = document.getElementById("siaDataStatus");
    if (!element) return;
    element.textContent = text;
    element.dataset.state = state;
}

function ensureSiaLoaded({ reload = false } = {}) {
    if (siaModel && !reload) return Promise.resolve(siaModel);
    if (siaLoadPromise && !reload) return siaLoadPromise;
    showSiaStatus("Données SIA : chargement de la paire AIRAC…", "loading");
    siaLoadPromise = loadSiaModel().then(model => {
        siaModel = model;
        siaRouteCache = typeof createRouteAirspaceCache === "function" ? createRouteAirspaceCache() : null;
        siaNavLogAnalysis = { legs: [] };
        const info = serializeSiaStatus(model);
        const sourceInfo = document.getElementById("siaSourceInfo");
        if (sourceInfo) sourceInfo.textContent = [
            `AIRAC effectif : ${info.effectiveDate}`,
            `AIXM : ${info.sources.aixm.filename} · version ${info.sources.aixm.version} · ${info.sources.aixm.bytes} octets`,
            `XML-SIA : ${info.sources.xmlSia.filename} · version ${info.sources.xmlSia.version} · ${info.sources.xmlSia.bytes} octets`,
            `Découverte : ${info.discoveryMilliseconds.toFixed(1)} ms · parse + index : ${(info.loadMilliseconds / 1000).toFixed(1)} s`,
            `Objets : ${info.airspaces} espaces · ${info.parts} composants · ${info.volumes} volumes · ${info.services} services`,
            `Géométries à interprétation non vérifiée : ${info.diagnostics.unsupportedGeometry} · fréquences XML-SIA sans service résolu : ${info.diagnostics.danglingXmlFrequencyRefs}`
        ].join("\n");
        showSiaStatus(`SIA ${info.effectiveDate} · AIXM ${model.metadata.aixm.attributes.version} · XML-SIA ${model.metadata.xmlSia.attributes.Version} · chargé (${(info.loadMilliseconds / 1000).toFixed(1)} s)`, "ready");
        calculateNavigation();
        updateWaypointList();
        return model;
    }).catch(error => {
        siaModel = null;
        showSiaStatus(`Données SIA indisponibles : ${error.message}`, "error");
        throw error;
    }).finally(() => { siaLoadPromise = null; });
    return siaLoadPromise;
}


const PDF_URL =
    "/maps/marseille-2026.pdf";

const CALIBRATION_URL =
    "/maps/marseille-2026.calibration.json";

const MAP_PAGE = 3;


// ==================================================
// CONSTANTS
// ==================================================

const DEFAULT_CALIBRATION_VERTICAL_NM = 30;


// ==================================================
// DOM
// ==================================================

const canvas =
    document.getElementById("pdfCanvas");



const overlay =
    document.getElementById("waypointOverlay");

const mapContainer =
    document.getElementById("mapContainer");

const viewer =
    document.getElementById("viewer");

const status =
    document.getElementById("status");

const zoomIndicator =
    document.getElementById("zoomIndicator");

const pdfFilterControls = {
    images: document.getElementById("pdfFilterImages"),
    vectors: document.getElementById("pdfFilterVectors"),
    text: document.getElementById("pdfFilterText"),
    other: document.getElementById("pdfFilterOther")
};
const pdfSubfilterControls = {
    "image-tiles": document.getElementById("pdfSubImageTiles"),
    "image-large": document.getElementById("pdfSubImageLarge"),
    "vector-neutral": document.getElementById("pdfSubVectorNeutral"),
    "vector-blue": document.getElementById("pdfSubVectorBlue"),
    "vector-red": document.getElementById("pdfSubVectorRed"),
    "vector-green": document.getElementById("pdfSubVectorGreen"),
    "vector-other": document.getElementById("pdfSubVectorOther"),
    "text-neutral": document.getElementById("pdfSubTextNeutral"),
    "text-blue-green": document.getElementById("pdfSubTextBlueGreen"),
    "text-warm": document.getElementById("pdfSubTextWarm")
};
const pdfSubgroupsByFamily = {
    images: ["image-tiles", "image-large"],
    vectors: ["vector-neutral", "vector-blue", "vector-red", "vector-green", "vector-other"],
    text: ["text-neutral", "text-blue-green", "text-warm"], other: []
};

const waypointList =
    document.getElementById("waypointList");

const dialog =
    document.getElementById("waypointDialog");

const waypointForm =
    document.getElementById("waypointForm");

const waypointName =
    document.getElementById("waypointName");

const waypointAltitude =
    document.getElementById("waypointAltitude");
const waypointQnhInput = document.getElementById("waypointQnh");

const waypointAltitudeReference = document.getElementById("waypointAltitudeReference");
const waypointAltitudeError = document.getElementById("waypointAltitudeError");
const waypointDialogTitle = document.getElementById("waypointDialogTitle");
const saveWaypointButton = document.getElementById("saveWaypoint");

const waypointInsertion =
    document.getElementById("waypointInsertion");

const waypointInsertionError =
    document.getElementById("waypointInsertionError");

const aircraftSpeed =
    document.getElementById("aircraftSpeed");

const distanceUnit = document.getElementById("distanceUnit");
const speedUnit = document.getElementById("speedUnit");
const speedUnitLabel = document.getElementById("speedUnitLabel");
const baseFactor = document.getElementById("baseFactor");
const baseFactorUnit = document.getElementById("baseFactorUnit");
const baseFactorError = document.getElementById("baseFactorError");

if (!['NM', 'km'].includes(distanceUnit.value)) distanceUnit.value = 'NM';
if (!['kt', 'km/h'].includes(speedUnit.value)) speedUnit.value = 'kt';

const fuelConsumption = document.getElementById("fuelConsumption");
const fuelConsumptionError = document.getElementById("fuelConsumptionError");
const totalFuelElement = document.getElementById("totalFuel");
const windDirection = document.getElementById("windDirection");
const windSpeed = document.getElementById("windSpeed");
const windSpeedUnitLabel = document.getElementById("windSpeedUnitLabel");
const magneticDeclination = document.getElementById("magneticDeclination");
const windError = document.getElementById("windError");
const magneticDeclinationError = document.getElementById("magneticDeclinationError");

const totalDistanceElement =
    document.getElementById("totalDistance");

const totalTimeElement =
    document.getElementById("totalTime");

const domainButtons = Object.fromEntries([...document.querySelectorAll(".domainButton")]
    .map(button => [button.dataset.domain, button]));
const domainPanels = Object.fromEntries([...document.querySelectorAll(".domainPanel")]
    .map(panel => [panel.dataset.domainPanel, panel]));
let selectedSidebarDomain = selectSidebarDomain(DEFAULT_SIDEBAR_DOMAIN, domainButtons, domainPanels);
let weatherSnapshot = null;
let weatherLoading = false;
let weatherPending = null;
let weatherLastRouteKey = "";
let weatherLastOrderKey = "";
let preservedMapScroll = null;
let printMapContext = null;
let printComposer = null;
let currentCalculationModel = null;
let notamResult = null;
let notamResultKey = "";
let notamResultStale = false;
let notamBusy = false;
let notamViewMode = "notam";
const createLocalNotamFilters = () => typeof createDefaultNotamFiltersImported === "function" ? createDefaultNotamFiltersImported() : {
    allAltitudes: false, altitudeMin: 0, altitudeMax: 50, allDistances: false, distanceNm: 20, vfr: true, ifr: false,
    perm: false, obstacles: true, obstacleMinFt: 500,
    categories: { airspace: true, warnings: true, ats: true, aerodrome: true, obstacles: true, navaids: true, lighting: true, ifrProcedures: false, generalFir: false, transitGround: false }
};
const createPermissiveLocalNotamFilters = () => typeof createPermissiveNotamFiltersImported === "function" ? createPermissiveNotamFiltersImported() : {
    ...createLocalNotamFilters(), allAltitudes: true, altitudeMin: 0, altitudeMax: 999, allDistances: true,
    vfr: true, ifr: true, perm: true, obstacles: true, obstacleMinFt: 0,
    categories: { airspace: true, warnings: true, ats: true, aerodrome: true, obstacles: true, navaids: true, lighting: true, ifrProcedures: true, generalFir: true, transitGround: true }
};
const applyLocalNotamFilters = (...args) => typeof applyNotamFiltersImported === "function" ? applyNotamFiltersImported(...args) : {
    visible: [], hidden: [], uncertain: [], counts: { raw: 0, source: 0, visible: 0, hidden: 0, uncertain: 0 }
};
const aggregateLocalSiaPublications = (...args) => typeof aggregateSiaPublicationReferencesImported === "function" ? aggregateSiaPublicationReferencesImported(...args) : [];
let notamFilterState = createLocalNotamFilters();
let notamFilterResult = null;
const calculationSources = { speedKt: "Valeur initiale par défaut (90 kt)",
    windDirectionTrueDeg: "Valeur initiale par défaut (000°T)", windSpeedKt: "Valeur initiale par défaut (0 kt)",
    magneticDeclinationDeg: "Valeur initiale par défaut (0°)", includeReturnFuel: "Valeur initiale par défaut (désactivé)",
    fuelConsumptionLph: "Saisie manuelle — aucune valeur par défaut",
    fuelReserveL: "Non renseignée — aucune valeur par défaut", taxiFuelReserveL: "Non renseignée — aucune valeur par défaut" };
for (const [id, key] of Object.entries({ aircraftSpeed: "speedKt", baseFactor: "speedKt",
    fuelConsumption: "fuelConsumptionLph", windDirection: "windDirectionTrueDeg", windSpeed: "windSpeedKt",
    magneticDeclination: "magneticDeclinationDeg", fuelReserveL: "fuelReserveL", taxiFuelReserveL: "taxiFuelReserveL",
    includeReturnFuel: "includeReturnFuel" })) {
    document.getElementById(id).addEventListener(id === "includeReturnFuel" ? "change" : "input", () => {
        calculationSources[key] = "Valeur saisie / modifiée par l’utilisateur";
    }, { capture: true });
}
let cachedWeatherRoute = null;
function currentNotamRouteKey() {
    if (typeof getEffectiveWaypoints !== "function") return "";
    return notamRouteKey(getEffectiveWaypoints(), typeof reverseRoute !== "undefined" && reverseRoute.checked);
}
function markNotamRouteChanged() {
    if (!notamResult || notamBusy) return;
    const key = currentNotamRouteKey();
    if (isNotamRouteStale(notamResultKey, key)) {
        notamResultStale = true;
        document.getElementById("notamStatus").textContent = "Trajet modifié — actualisation nécessaire";
        document.getElementById("notamSidebarStatus").textContent = "Trajet modifié — actualisation nécessaire";
        if (notamViewMode === "supAip") renderSupAipView();
    }
}
function notamText(value) {
    return value === null || value === undefined || value === "" ? "—" : String(value);
}
function notamFilterContext() {
    const routePolyline = typeof getEffectiveWaypoints === "function" ? getEffectiveWaypoints()
        .filter(point => Number.isFinite(point?.latitude) && Number.isFinite(point?.longitude))
        .map(point => ({ latitude: point.latitude, longitude: point.longitude })) : [];
    const aerodromes = siaModel?.aerodromes || null;
    const waypoints = typeof getEffectiveWaypoints === "function" ? getEffectiveWaypoints() : [];
    const endpointId = waypoint => siaModel ? endpointAerodromeRadio(siaModel, waypoint)?.identifier || waypoint?.name || "" : waypoint?.name || "";
    return { routePolyline, aerodromes,
        departure: endpointId(waypoints[0]), destination: endpointId(waypoints.at(-1)) };
}
function readNotamFilterControls() {
    const byId = id => document.getElementById(id);
    const number = (id, fallback) => { const value = Number(byId(id)?.value); return Number.isFinite(value) ? value : fallback; };
    const categories = {};
    document.querySelectorAll(".notamCategoryFilter").forEach(control => { categories[control.dataset.notamCategory] = control.checked; });
    return { allAltitudes: Boolean(byId("notamAllAltitudes")?.checked), altitudeMin: number("notamAltitudeMin", 0), altitudeMax: number("notamAltitudeMax", 50),
        allDistances: Boolean(byId("notamAllDistances")?.checked), distanceNm: number("notamDistanceNm", 20),
        vfr: Boolean(byId("notamVfr")?.checked), ifr: Boolean(byId("notamIfr")?.checked), perm: Boolean(byId("notamPerm")?.checked),
        obstacles: Boolean(byId("notamObstacles")?.checked), obstacleMinFt: number("notamObstacleMinFt", 500), categories };
}
function writeNotamFilterControls(filters) {
    const set = (id, value) => { const node = document.getElementById(id); if (node) node.checked = Boolean(value); };
    const setValue = (id, value) => { const node = document.getElementById(id); if (node) node.value = String(value); };
    setValue("notamAltitudeMin", filters.altitudeMin); setValue("notamAltitudeMax", filters.altitudeMax); set("notamAllAltitudes", filters.allAltitudes);
    setValue("notamDistanceNm", filters.distanceNm); set("notamAllDistances", filters.allDistances); set("notamVfr", filters.vfr); set("notamIfr", filters.ifr);
    set("notamPerm", filters.perm); set("notamObstacles", filters.obstacles); setValue("notamObstacleMinFt", filters.obstacleMinFt);
    document.querySelectorAll(".notamCategoryFilter").forEach(control => { control.checked = Boolean(filters.categories[control.dataset.notamCategory]); });
}
function updateNotamFilterCounters(counts) {
    const values = { notamTotalCount: counts.source, notamVisibleCount: counts.visible, notamHiddenCount: counts.hidden, notamUncertainCount: counts.uncertain };
    for (const [id, value] of Object.entries(values)) { const node = document.getElementById(id); if (node) node.textContent = String(value); }
}
function appendNotamArticle(parent, evaluation, hidden = false) {
    const item = evaluation.item, article = document.createElement("article"); article.className = hidden ? "notamHiddenItem" : "notamItem";
    const heading = document.createElement("h4"); heading.textContent = item.officialId || "NOTAM sans identifiant";
    if (!hidden && evaluation.status === "uncertain") {
        const badge = document.createElement("span"); badge.className = "notamUncertainBadge"; badge.textContent = "Conservé par prudence"; heading.append(" ", badge);
        const reason = document.createElement("p"); reason.className = "notamUncertainReason"; reason.textContent = evaluation.reasons.join(" · "); article.append(heading, reason);
    } else article.append(heading);
    if (hidden) { const reasons = document.createElement("p"); reasons.className = "notamHiddenReasons"; reasons.textContent = evaluation.reasons.join(" · "); article.append(reasons); }
    if (evaluation.publicationReferences?.length) {
        const links = document.createElement("div"); links.className = "notamPublicationLinks";
        for (const reference of evaluation.publicationReferences) {
            const link = document.createElement("a"); link.className = "notamPublicationLink";
            link.href = reference.url; link.target = "_blank"; link.rel = "noopener noreferrer";
            link.textContent = `Rechercher le ${reference.label} sur le SIA`;
            link.title = "Recherche Google limitée au domaine officiel SIA";
            links.append(link);
        }
        article.append(links);
    }
    const pre = document.createElement("pre"); pre.textContent = item.rawText; article.append(pre); parent.append(article);
}
function supAipSourceStatus(status) {
    if (status === "hidden") return "NOTAM masqué par les filtres";
    if (status === "uncertain") return "NOTAM conservé par prudence";
    return "NOTAM visible";
}
function updateSupAipSidebarSummary(publications) {
    const publicationCount = document.getElementById("supAipPublicationCount");
    const sourceCount = document.getElementById("supAipSourceCount");
    if (publicationCount) publicationCount.textContent = String(publications.length);
    if (sourceCount) sourceCount.textContent = String(new Set(publications.flatMap(publication => publication.sources.map(source => source.id))).size);
}
function renderSupAipView() {
    const content = document.getElementById("supAipContent");
    if (!content) return;
    content.replaceChildren();
    const title = document.createElement("h1"); title.textContent = "Publications SUP AIP"; content.append(title);
    if (notamResultStale) {
        const stale = document.createElement("p"); stale.className = "supAipStaleWarning";
        stale.textContent = "Trajet modifié — actualisation NOTAM nécessaire."; content.append(stale);
    }
    if (!notamResult) {
        const empty = document.createElement("p"); empty.className = "supAipEmptyState";
        empty.textContent = "Aucun briefing NOTAM chargé."; content.append(empty);
        const hint = document.createElement("p"); hint.textContent = "Actualisez les NOTAM pour rechercher les publications SUP AIP référencées."; content.append(hint);
        updateSupAipSidebarSummary([]); return;
    }
    const publications = aggregateLocalSiaPublications(notamResult, { evaluations: notamFilterResult?.evaluations || [] });
    updateSupAipSidebarSummary(publications);
    const summary = document.createElement("p"); summary.textContent = `${publications.length} publication${publications.length === 1 ? "" : "s"} référencée${publications.length === 1 ? "" : "s"} par le briefing courant`;
    content.append(summary);
    if (!publications.length) {
        const empty = document.createElement("p"); empty.className = "supAipEmptyState";
        empty.textContent = "Aucun SUP AIP référencé dans les NOTAM du briefing courant."; content.append(empty); return;
    }
    for (const publication of publications) {
        const card = document.createElement("article"); card.className = "supAipCard";
        const heading = document.createElement("h2"); heading.textContent = publication.displayReference || publication.label; card.append(heading);
        const sourceLabel = document.createElement("p"); sourceLabel.textContent = "Référencé par :"; card.append(sourceLabel);
        const sourceList = document.createElement("ul");
        for (const source of publication.sources) {
            const sourceItem = document.createElement("li"); sourceItem.textContent = `${source.id} — ${supAipSourceStatus(source.status)}`;
            if (source.category) sourceItem.title = source.category;
            sourceList.append(sourceItem);
        }
        card.append(sourceList);
        const allHidden = publication.sources.length > 0 && publication.sources.every(source => source.status === "hidden");
        if (allHidden) { const note = document.createElement("p"); note.className = "supAipHiddenNote"; note.textContent = "Référencé uniquement par des NOTAM actuellement masqués"; card.append(note); }
        const link = document.createElement("a"); link.className = "notamPublicationLink"; link.href = publication.url;
        link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = "Rechercher sur le SIA";
        card.append(link); content.append(card);
    }
}
function setNotamSubtab(mode) {
    notamViewMode = mode === "supAip" ? "supAip" : "notam";
    const notamButton = document.getElementById("notamSubtab");
    const supAipButton = document.getElementById("supAipSubtab");
    notamButton?.classList?.toggle("selected", notamViewMode === "notam");
    supAipButton?.classList?.toggle("selected", notamViewMode === "supAip");
    notamButton?.setAttribute?.("aria-selected", String(notamViewMode === "notam"));
    supAipButton?.setAttribute?.("aria-selected", String(notamViewMode === "supAip"));
    const filters = document.getElementById("notamFilterPanel");
    const summary = document.getElementById("supAipSidebarSummary");
    if (filters) filters.hidden = notamViewMode !== "notam";
    if (summary) summary.hidden = notamViewMode !== "supAip";
    const notamView = document.getElementById("notamView");
    const supAipView = document.getElementById("supAipView");
    const domainActive = selectedSidebarDomain === "notam";
    if (notamView) notamView.hidden = !(domainActive && notamViewMode === "notam");
    if (supAipView) supAipView.hidden = !(domainActive && notamViewMode === "supAip");
    if (notamViewMode === "supAip") renderSupAipView();
}
function renderNotamResult(result) {
    const content = document.getElementById("notamContent");
    content.replaceChildren();
    notamFilterResult = applyLocalNotamFilters(result, notamFilterState, notamFilterContext());
    updateNotamFilterCounters(notamFilterResult.counts);
    if (notamViewMode === "supAip") renderSupAipView();
    const summary = document.createElement("dl");
    summary.className = "notamSummary";
    const fields = [
        ["Source", result.source], ["Mode", "brut SOFIA — filtrage local LoloNavLog"],
        ["Récupéré", result.fetchedAt], ["Départ", result.sofiaSummary.departure],
        ["Destination", result.sofiaSummary.destination], ["Départ UTC", result.request.requestedDepartureUtc],
        ["Points tournants", result.sofiaSummary.turningPoints || result.request.turningPoints.join(", ") || "Aucun"],
        ["Plancher", "FL" + String(result.sofiaSummary.lowerFL || result.request.lowerFL).padStart(3, "0")],
        ["Plafond", "FL" + String(result.sofiaSummary.upperFL || result.request.upperFL).padStart(3, "0")],
        ["Rayon", notamText(result.sofiaSummary.radiusNm || result.request.radiusNm) + " NM"],
        ["Demi-couloir", notamText(result.sofiaSummary.halfCorridorNm || result.request.halfCorridorNm) + " NM"],
        ["Règles", result.sofiaSummary.rules], ["SOFIA", String(result.reportedCount ?? "inconnu") + " NOTAM"],
        ["LoloNavLog", result.parsedCount + " NOTAM analysés"], ["Affichés", notamFilterResult.counts.visible],
        ["Masqués", notamFilterResult.counts.hidden], ["Prudence", notamFilterResult.counts.uncertain]
    ];
    for (const [label, value] of fields) {
        const row = document.createElement("div"), term = document.createElement("dt"), detail = document.createElement("dd");
        term.textContent = label; detail.textContent = notamText(value); row.append(term, detail); summary.append(row);
    }
    content.append(summary);
    if (result.warnings.length) {
        const warning = document.createElement("p"); warning.className = "notamWarning";
        warning.textContent = result.warnings.join(" "); content.append(warning);
    }
    const visibleBySection = new Map();
    for (const evaluation of notamFilterResult.visible) {
        if (!visibleBySection.has(evaluation.section)) visibleBySection.set(evaluation.section, new Map());
        const categories = visibleBySection.get(evaluation.section);
        if (!categories.has(evaluation.category)) categories.set(evaluation.category, []);
        categories.get(evaluation.category).push(evaluation);
    }
    for (const [section, categoryMap] of visibleBySection) {
        const sectionDetails = document.createElement("details"); sectionDetails.open = true;
        const sectionTitle = document.createElement("summary");
        sectionTitle.textContent = section.heading + (section.airport ? " — " + section.airport : "");
        sectionDetails.append(sectionTitle);
        for (const [category, evaluations] of categoryMap) {
            const categoryDetails = document.createElement("details"); categoryDetails.className = "notamCategory";
            const categoryTitle = document.createElement("summary");
            categoryTitle.textContent = category.heading + " (" + evaluations.length + ")";
            categoryDetails.append(categoryTitle);
            for (const evaluation of evaluations) appendNotamArticle(categoryDetails, evaluation);
            sectionDetails.append(categoryDetails);
        }
        content.append(sectionDetails);
    }
}
function updateNotamFilterView() {
    notamFilterState = readNotamFilterControls();
    if (notamResult) renderNotamResult(notamResult);
    if (printComposer) printComposer.invalidateDocument("notam");
}
function setNotamFilterProfile(factory) {
    notamFilterState = factory();
    writeNotamFilterControls(notamFilterState);
    updateNotamFilterView();
}
async function loadNotam(force = false) {
    if (notamBusy || (!force && notamResult && !notamResultStale)) return;
    const statusNode = document.getElementById("notamStatus");
    const sidebarStatus = document.getElementById("notamSidebarStatus");
    notamBusy = true; statusNode.className = ""; statusNode.textContent = "Connexion à SOFIA… Préparation du trajet…"; sidebarStatus.textContent = statusNode.textContent;
    try {
        const route = getEffectiveWaypoints();
        const request = buildSofiaRouteRequest(route, {
            resolveEndpoint: waypoint => {
                const exact = siaModel ? endpointAerodromeRadio(siaModel, waypoint) : null;
                return exact?.identifier || waypoint?.name || "";
            }
        });
        statusNode.textContent = "Recherche des NOTAM…"; sidebarStatus.textContent = "Recherche des NOTAM…";
        const response = await fetch("/api/notam/sofia", { method: "POST", cache: "no-store",
            headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Acquisition SOFIA impossible");
        statusNode.textContent = "Lecture du PIB…"; sidebarStatus.textContent = statusNode.textContent;
        notamResult = payload; notamResultKey = currentNotamRouteKey(); notamResultStale = false;
        renderNotamResult(payload);
        if (printComposer) printComposer.invalidateDocument("notam");
        statusNode.textContent = payload.complete ? "Terminé" : "Terminé — avertissement de complétude";
        sidebarStatus.textContent = statusNode.textContent;
    } catch (error) {
        statusNode.className = "error"; statusNode.textContent = "Erreur : " + error.message;
        sidebarStatus.className = "error"; sidebarStatus.textContent = statusNode.textContent;
        if (notamResult) {
            notamResultStale = retainNotamAfterRefreshFailure(notamResult).stale;
            statusNode.textContent += " — ancienne donnée conservée";
        }
        throw error;
    } finally { notamBusy = false; }
}
function weatherOrderKey(locations) {
    return locations.map(a => `${a.identifier}:${a.isDeparture ? "S" : a.isDestination ? "D" : a.routeEndpoint ? "E" : "R"}`).join(",");
}
function setWeatherMode(active) {
    const aromeActive = active && typeof weatherSubmode !== "undefined" && weatherSubmode === "arome";
    const map = document.getElementById("mapContainer"), weather = document.getElementById("weatherView");
    const refresh = document.getElementById("weatherRefresh");
    const calculations = document.getElementById("calculationsView");
    const notam = document.getElementById("notamView");
    const notamRefresh = document.getElementById("notamRefresh");
    const worksheetActive = selectedSidebarDomain === "calculs";
    const printActive = selectedSidebarDomain === "imprimer";
    const notamActive = selectedSidebarDomain === "notam";
    const documentActive = active || notamActive || worksheetActive || printActive;
    if (documentActive && !map.hidden && typeof visibleMapPrintPlan === "function") {
        printMapContext = { plan: visibleMapPrintPlan(viewer, map, zoom) };
    }
    if (documentActive && !map.hidden && !preservedMapScroll) preservedMapScroll = { left: viewer.scrollLeft, top: viewer.scrollTop };
    map.hidden = documentActive;
    weather.hidden = !active;
    if (aromeActive) weather.hidden = true;
    const aromeView = document.getElementById("aromeView");
    if (aromeView) aromeView.hidden = !aromeActive;
    viewer.classList?.toggle("aromeActive", aromeActive);
    for (const id of ["zoomIn", "zoomOut", "zoomReset", "centerRoute", "zoomIndicator"]) {
        const control = document.getElementById(id);
        if (control) control.hidden = aromeActive;
    }
    if (typeof aromeController !== "undefined") aromeController?.setActive(aromeActive);
    calculations.hidden = !worksheetActive;
    if (notam) notam.hidden = !(notamActive && notamViewMode === "notam");
    const supAip = document.getElementById("supAipView");
    if (supAip) supAip.hidden = !(notamActive && notamViewMode === "supAip");
    document.getElementById("printComposerView").hidden = !printActive;
    refresh.hidden = !active;
    if (aromeActive) refresh.hidden = true;
    if (notamRefresh) notamRefresh.hidden = !notamActive;
    if (!documentActive && preservedMapScroll) {
        const position = preservedMapScroll;
        requestAnimationFrame(() => {
            if (map.hidden) return;
            viewer.scrollLeft = position.left;
            viewer.scrollTop = position.top;
            preservedMapScroll = null;
            scheduleVisibleRegionRender();
        });
    }
    if (documentActive) document.getElementById("mapContextMenu").hidden = true;
    if (worksheetActive && currentCalculationModel) renderCalculationWorksheet(document.getElementById("calculationWorksheet"), currentCalculationModel);
    if (active && !aromeActive) loadRouteWeather(false).catch(() => {});
    if (notamActive && notamViewMode === "notam" && (!notamResult || notamResultStale) && typeof loadNotam === "function") loadNotam(false).catch(() => {});
}
function routeWeatherLocations() {
    if (!siaModel) return [];
    const route = getEffectiveWaypoints().map(wp => ({ ...wp }));
    updateWaypointGeography(route, geographicTransform);
    const geometryKey = route.map(wp => `${String(wp.name || "").trim().toUpperCase()}:${wp.latitude},${wp.longitude}`).join(";");
    if (cachedWeatherRoute?.model === siaModel && cachedWeatherRoute.key === geometryKey) return cachedWeatherRoute.locations;
    const aerodromes = [];
    for (const [identifier, keys] of siaModel.aerodromesByIdentifier) {
        const candidates = keys.map(key => siaModel.aerodromes.get(key)).filter(Boolean);
        const xml = candidates.filter(ad => ad.source.dataset === "XML-SIA");
        const preferred = xml.length ? xml : candidates;
        if (preferred.length !== 1) continue;
        const ad = preferred[0];
        aerodromes.push({ identifier, name: ad.name || ad.nameLocal || "", latitude: ad.latitude, longitude: ad.longitude });
    }
    const endpoints = [route[0]?.name, route.at(-1)?.name];
    const locations = relevantAerodromes(aerodromes, route, WEATHER_ROUTE_CORRIDOR_NM, endpoints);
    cachedWeatherRoute = { model: siaModel, key: geometryKey, locations };
    return locations;
}
function weatherUtc(value) {
    if (value === null || value === undefined || value === "") return "";
    const numeric = Number(value);
    const date = Number.isFinite(numeric) && String(value).trim() !== "" ? new Date(Math.abs(numeric) < 1e12 ? numeric * 1000 : numeric) : new Date(value);
    return Number.isNaN(date.getTime()) ? "" : `${date.toISOString().replace("T", " ").slice(0,16)} UTC`;
}
function renderRouteWeather(locations = routeWeatherLocations(), target = null) {
    const status = target?.status || document.getElementById("weatherStatus"), cards = target?.cards || document.getElementById("weatherCards");
    status.textContent = weatherLoading ? "Chargement des données météo…" : weatherSnapshot?.error ? `Impossible d’actualiser les données météo : ${weatherSnapshot.error}` : "";
    cards.replaceChildren();
    if (!target) weatherLastOrderKey = weatherOrderKey(locations);
    if (!locations.length) { if (!weatherLoading) status.textContent = "Aucun aérodrome SIA proche de la route ou coordonnées indisponibles."; return; }
    if (!weatherSnapshot) return;
    const byId = new Map((weatherSnapshot.stations || []).map(row => [row.id, row]));
    const groups = resolveReportingStations(locations, weatherSnapshot.stations);
    for (const group of groups) {
        const article = document.createElement("article"); article.className = "weatherCard";
        const heading = document.createElement("h2");
        const stationAd = group.station ? locations.find(a => a.identifier === group.station) : null;
        heading.textContent = group.station ? `${group.station} — ${stationAd?.name || ""}` : "Météo indisponible";
        article.append(heading);
        const used = document.createElement("p"); used.className = "weatherUsedFor";
        used.textContent = `Station météo utilisée pour : ${group.locations.map(a => `${a.identifier}${a.name ? ` — ${a.name}` : ""}`).join(", ")}`; article.append(used);
        if (group.station) {
            const row = byId.get(group.station), products = document.createElement("div"); products.className = "weatherProducts";
            for (const [label, raw, time, decode] of [["METAR", row?.metar?.[0]?.rawOb, row?.metar?.[0]?.obsTime, decodeMetar], ["TAF", row?.taf?.[0]?.rawTAF, row?.taf?.[0]?.validTimeFrom, decodeTaf]]) {
                const panel = document.createElement("section"); panel.className = "weatherProduct";
                const h = document.createElement("h3"); h.textContent = label; panel.append(h);
                if (!raw) { const missing = document.createElement("p"); missing.className = "weatherUnavailable"; missing.textContent = `${label} indisponible pour cette station.`; panel.append(missing); }
                else {
                    if (time) { const timing = document.createElement("p");
                        const end = label === "TAF" ? row?.taf?.[0]?.validTimeTo : null;
                        timing.textContent = label === "METAR" ? `Observation : ${weatherUtc(time)}` : `Validité : ${weatherUtc(time)}${end ? ` → ${weatherUtc(end)}` : ""}`;
                        panel.append(timing); }
                    const rawLabel = document.createElement("div"); rawLabel.className = "weatherRawLabel"; rawLabel.textContent = "Message brut (source faisant foi)"; panel.append(rawLabel);
                    const pre = document.createElement("pre"); pre.textContent = raw; panel.append(pre);
                    const decodeLabel = document.createElement("div"); decodeLabel.className = "weatherRawLabel"; decodeLabel.textContent = "Décodage indicatif"; panel.append(decodeLabel);
                    const decoded = document.createElement("p"); decoded.className = "weatherDecoded"; decoded.textContent = decode(raw); panel.append(decoded);
                }
                products.append(panel);
            }
            article.append(products);
        }
        cards.append(article);
    }
    if (weatherSnapshot.fetchedAt) { const stamp = document.createElement("p"); stamp.textContent = `Dernière actualisation LoloNavLog : ${weatherUtc(weatherSnapshot.fetchedAt)}`; status.append(stamp); }
}
function loadRouteWeather(force) {
    if (weatherPending) return force ? weatherPending.then(() => loadRouteWeather(true)) : weatherPending;
    weatherPending = performRouteWeatherLoad(force).finally(() => { weatherPending = null; });
    return weatherPending;
}
async function performRouteWeatherLoad(force) {
    const locations = routeWeatherLocations(), key = locations.map(a => a.identifier).sort().join(",");
    if (!key) { renderRouteWeather(locations); return; }
    if (!force && key === weatherLastRouteKey && weatherSnapshot && Date.now() - Date.parse(weatherSnapshot.fetchedAt) < WEATHER_CACHE_MS) { renderRouteWeather(locations); return; }
    if (weatherLoading) return;
    weatherLoading = true; weatherLastRouteKey = key; renderRouteWeather(locations);
    try {
        const ids = locations.map(a => a.identifier);
        const batches = [];
        for (let i = 0; i < ids.length; i += 30) batches.push(ids.slice(i, i + 30));
        const results = await Promise.all(batches.map(async batch => {
            const response = await fetch(`/api/weather?ids=${encodeURIComponent(batch.join(","))}`);
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
            return result;
        }));
        weatherSnapshot = { fetchedAt: new Date().toISOString(), stations: results.flatMap(result => result.stations) };
    } catch (error) { weatherSnapshot = { ...(weatherSnapshot || {}), error: error.message }; }
    finally {
        weatherLoading = false;
        const currentLocations = routeWeatherLocations();
        const currentKey = currentLocations.map(a => a.identifier).sort().join(",");
        renderRouteWeather(currentLocations);
        if (typeof printComposer !== "undefined" && printComposer) printComposer.invalidate();
        if (selectedSidebarDomain === "meteo" && currentKey && currentKey !== weatherLastRouteKey)
            await performRouteWeatherLoad(false);
    }
}
document.getElementById("weatherRefresh").addEventListener("click", () => loadRouteWeather(true));
document.getElementById("notamRefresh")?.addEventListener("click", () => loadNotam(true).catch(() => {}));
for (const control of document.querySelectorAll("#notamFilterPanel input, #notamFilterPanel select")) {
    control.addEventListener("input", updateNotamFilterView);
    control.addEventListener("change", updateNotamFilterView);
}
document.getElementById("notamResetFilters")?.addEventListener("click", () => setNotamFilterProfile(createLocalNotamFilters));
document.getElementById("notamClearAllFilters")?.addEventListener("click", () => setNotamFilterProfile(createPermissiveLocalNotamFilters));
writeNotamFilterControls(notamFilterState);
document.getElementById("notamSubtab")?.addEventListener("click", () => setNotamSubtab("notam"));
document.getElementById("supAipSubtab")?.addEventListener("click", () => setNotamSubtab("supAip"));
setNotamSubtab("notam");
for (const [domain, button] of Object.entries(domainButtons)) {
    button.addEventListener("click", () => {
        selectedSidebarDomain = selectSidebarDomain(domain, domainButtons, domainPanels);
        if (domain === "calculs") calculateNavigation();
        setWeatherMode(domain === "meteo");
        if (domain === "imprimer" && printComposer) printComposer.enter();
    });
}

if (typeof installAromeView === "function") {
    aromeController = installAromeView({
        getRoute: () => getEffectiveWaypoints().map(wp => {
            const geo = pdfToGeographic(geographicTransform, wp.x, wp.y);
            return { x: wp.x, y: wp.y, lat: geo?.latitude ?? null, lon: geo?.longitude ?? null };
        }),
        ready: async () => { await mapLoadPromise; await initializePdfRendering(); },
        getMapContext: () => {
            const state = createDetailedPdfFilterState(pdfOperatorAnalysis);
            state.masters = { images: true, vectors: false, text: false, other: false };
            return { page: pdfPage, transform: geographicTransform,
                operationsFilter: createDetailedPdfOperationsFilter(pdfOperatorAnalysis, state) };
        }
    });
    for (const [id, mode] of [["tafMetarSubtab", "tafMetar"], ["aromeSubtab", "arome"]]) {
        document.getElementById(id).addEventListener("click", () => {
            weatherSubmode = mode;
            for (const [buttonId, selected] of [["tafMetarSubtab", mode === "tafMetar"], ["aromeSubtab", mode === "arome"]]) {
                const button = document.getElementById(buttonId);
                button.classList.toggle("selected", selected); button.setAttribute("aria-pressed", String(selected));
            }
            document.getElementById("aromeControls").hidden = mode !== "arome";
            document.getElementById("tafMetarControls").hidden = mode !== "tafMetar";
            setWeatherMode(selectedSidebarDomain === "meteo");
        });
    }
}

const calibrateBtn =
    document.getElementById("calibrateBtn");

// These are the existing controls, moved once into the map-specific sidebar.
// Keeping the same nodes preserves all calibration and PDF-filter listeners.
const cartePanel = document.getElementById("cartePanel");
if (cartePanel?.prepend) cartePanel.prepend(calibrateBtn, document.getElementById("pdfDisplayFilters"));


// ==================================================
// STATE
// ==================================================

let pdfPage = null;
let pdfRenderOperatorList = null;
let pdfOperatorAnalysis = null;
let pdfDetailedFilterState = null;
const pdfColorControls = { fills: new Map(), strokes: new Map(), text: new Map() };
let pendingPdfFilterProfileState = null;

let zoom = 1.0;
let canonicalSpeedKt = 90;
let canonicalWindSpeedKt = 0;

const MIN_ZOOM = 0.50;
const MAX_ZOOM = 5.00;
const ZOOM_FACTOR = 1.25;

let rendering = false;
const canvasRegion = null; // Bitmap layer spans the logical map.
let mapLoadPromise = null;
let tileRenderer = null;
let pdfInitialization = null;
let renderVersion = 0;

// --------------------------------------------------
// WAYPOINT STATE
// --------------------------------------------------

let waypoints = [];

const measurement = createMapMeasurement({
    overlay: document.getElementById('measurementOverlay'), button: document.getElementById('mapMeasure'),
    getTransform: () => geographicTransform, getUnit: () => distanceUnit.value, getZoom: () => zoom
});

let addWaypointMode = false;
let pendingPoint = null;
let editingWaypointId = null;


// --------------------------------------------------
// CALIBRATION STATE
// --------------------------------------------------

let calibrationMode = false;
let calibrationStep = 0;

let calibrationPoints = [];

const calibrationNames =
    ["A", "B", "C", "D"];

let calibrationVerticalNM =
    DEFAULT_CALIBRATION_VERTICAL_NM;

let nmPerPdfUnit = null;
let geographicTransform = null;
let calibrationDocument = null;
let calibrationDraft = [];
let pendingCalibrationPoint = null;
let calibrationDirty = false;
let calibrationSaving = false;
const calibrationDialog = document.getElementById("calibrationDialog");
const calibrationForm = document.getElementById("calibrationForm");
const calibrationMessage = document.getElementById("calibrationMessage");
const saveCalibrationButton = document.getElementById("saveCalibration");
const cancelCalibrationButton = document.getElementById("cancelCalibration");

function updateCalibrationInfo(warning = "") {
    document.getElementById("calibrationInfo").textContent = geographicTransform
        ? "Géographie locale approximative — écart maximal aux contrôles : " +
            geographicTransform.maxResidualNM.toFixed(3) + " NM (RMS " +
            geographicTransform.rmsResidualNM.toFixed(3) + " NM)."
        : "Coordonnées et route vraie indisponibles : renseigne les quatre points géographiques.";
    if (warning) calibrationMessage.textContent = warning;
    saveCalibrationButton.disabled = !calibrationDirty || calibrationMode || calibrationSaving;
    cancelCalibrationButton.hidden = !calibrationMode;
    calibrateBtn.disabled = calibrationSaving;
}


// ==================================================
// LOAD CALIBRATION FILE
// ==================================================

async function loadCalibration() {
    try {
        const response = await fetch(CALIBRATION_URL, { cache: "no-store" });
        if (!response.ok) throw new Error("Chargement calibration : HTTP " + response.status);
        const parsed = parseCalibration(await response.json());
        calibrationDocument = parsed.document;
        calibrationPoints = parsed.points;
        calibrationVerticalNM = parsed.document.verticalDistanceNM;
        geographicTransform = parsed.transform;
        calibrationDirty = false;
        updateCalibrationInfo(parsed.warning);
        return calculateCalibrationScale();
    } catch (error) {
        console.error(error);
        calibrationPoints = [];
        nmPerPdfUnit = null;
        geographicTransform = null;
        calibrationDocument = null;
        updateCalibrationInfo(error.message);
        return false;
    }
}


// ==================================================
// CALCULATE CALIBRATION SCALE
// ==================================================

function calculateCalibrationScale() {

    if (
        calibrationPoints.length !== 4
    ) {

        nmPerPdfUnit = null;

        return false;
    }


    const A =
        calibrationPoints[0];

    const B =
        calibrationPoints[1];

    const C =
        calibrationPoints[2];

    const D =
        calibrationPoints[3];


    // Left vertical side A -> B

    const leftSide =
        Math.hypot(
            B.x - A.x,
            B.y - A.y
        );


    // Right vertical side D -> C

    const rightSide =
        Math.hypot(
            C.x - D.x,
            C.y - D.y
        );


    const averageVertical =
        (
            leftSide +
            rightSide
        ) / 2;


    if (averageVertical <= 0) {

        nmPerPdfUnit = null;

        return false;
    }


    nmPerPdfUnit =
        calibrationVerticalNM /
        averageVertical;


    console.log(
        "AB:",
        leftSide.toFixed(3),
        "PDF units"
    );


    console.log(
        "DC:",
        rightSide.toFixed(3),
        "PDF units"
    );


    console.log(
        "Moyenne:",
        averageVertical.toFixed(3),
        "PDF units"
    );


    console.log(
        "Calibration:",
        nmPerPdfUnit.toFixed(8),
        "NM / PDF unit"
    );


    return true;
}


// ==================================================
// LOAD MAP
// ==================================================

async function loadMap() {
    if (tileRenderer) await tileRenderer.clearTileCache();
    pdfInitialization = null;
    pdfRenderOperatorList = null;
    pdfOperatorAnalysis = null;
    pdfDetailedFilterState = null;
    measurement.clear();

    status.textContent =
        "Chargement PDF...";


    const loadingTask =
        pdfjsLib.getDocument({
            url: PDF_URL
        });


    loadingTask.onProgress =
        progress => {

            if (progress.total) {

                const percent =
                    Math.round(
                        progress.loaded /
                        progress.total *
                        100
                    );


                status.textContent =
                    `Chargement : ${percent}%`;
            }
        };


    const pdf =
        await loadingTask.promise;


    pdfPage =
        await pdf.getPage(
            MAP_PAGE
        );


    // ----------------------------------------------
    // Load map calibration
    // ----------------------------------------------

    const calibrationLoaded =
        await loadCalibration();


    if (calibrationLoaded) {

        calculateNavigation();

        updateWaypointList();
    }


    await renderMap();
    ensureSiaLoaded().catch(error => console.error("SIA load failed", error));
}


// ==================================================
// PDF RENDER
// ==================================================

function getTileRenderer() {
    return tileRenderer ??= createTileRenderer({
        renderTile(spec) {
            const tile = document.createElement("canvas");
            tile.width = spec.renderWidth; tile.height = spec.renderHeight;
            tile.style.left = spec.renderLeft + "px"; tile.style.top = spec.renderTop + "px";
            tile.dataset.tileKey = spec.key;
            const task = spec.pdfPage.render({ canvasContext: tile.getContext("2d"),
                viewport: spec.pdfPage.getViewport({ scale: spec.zoom }),
                transform: [1, 0, 0, 1, -spec.renderLeft, -spec.renderTop],
                operationsFilter: spec.operationsFilter });
            return { resource: tile, promise: task.promise, cancel: () => task.cancel() };
        },
        show: tile => canvas.appendChild(tile), hide: tile => tile.remove(),
        onError(error) { console.error(error); status.textContent = "Erreur de rendu"; }
    });
}

function initializePdfRendering() {
    return pdfInitialization ??= (async () => {
        // Seed exact display indexes, never the differently indexed public list.
        const probe = document.createElement("canvas");
        probe.width = probe.height = 1;
        try {
            const task = pdfPage.render({ canvasContext: probe.getContext("2d"),
                viewport: pdfPage.getViewport({ scale: 1 }) });
            pdfRenderOperatorList = task._internalRenderTask.operatorList;
            await task.promise;
            pdfOperatorAnalysis = analyzePdfOperatorList(pdfRenderOperatorList,
                createPdfOperationClassifier(pdfjsLib.OPS), imageId => {
                    try { return pdfPage.objs.get(imageId); } catch { return null; }
                });
            initializeDetailedPdfControls(pdfOperatorAnalysis);
        } finally { probe.width = probe.height = 0; }
    })();
}

function updatePdfTiles() {
    if (!pdfPage || !pdfOperatorAnalysis || mapContainer.hidden) return;
    const viewport = pdfPage.getViewport({ scale: zoom });
    getTileRenderer().update({ documentId: PDF_URL, page: MAP_PAGE, zoom,
        width: Math.floor(viewport.width), height: Math.floor(viewport.height),
        left: viewer.scrollLeft, top: viewer.scrollTop,
        clientWidth: viewer.clientWidth, clientHeight: viewer.clientHeight,
        filterKey: detailedPdfFilterSignature(currentPdfFilters()), operationsFilter: getCurrentPdfOperationsFilter(), pdfPage });
}

async function renderMap({ centerPdf = null, cursorAnchor = null } = {}) {
    if (!pdfPage) return;
    const version = ++renderVersion;
    rendering = true;
    status.textContent = "Rendu...";
    const viewport =
        pdfPage.getViewport({
            scale: zoom
        });

    const mapWidth = Math.floor(viewport.width);
    const mapHeight = Math.floor(viewport.height);
    mapContainer.style.width = `${mapWidth}px`;
    mapContainer.style.height = `${mapHeight}px`;


    overlay.setAttribute(
        "width",
        mapWidth
    );


    overlay.setAttribute(
        "height",
        mapHeight
    );


    overlay.setAttribute(
        "viewBox",
        `0 0 ${mapWidth} ${mapHeight}`
    );

    if (cursorAnchor) {
        const rect = viewer.getBoundingClientRect();
        viewer.scrollLeft = cursorAnchor.point.x * zoom - (cursorAnchor.clientX - rect.left - viewer.clientLeft);
        viewer.scrollTop = cursorAnchor.point.y * zoom - (cursorAnchor.clientY - rect.top - viewer.clientTop);
    } else if (centerPdf) {
        viewer.scrollLeft = Math.max(0, Math.min(mapWidth - viewer.clientWidth,
            centerPdf.x * zoom - viewer.clientWidth / 2));
        viewer.scrollTop = Math.max(0, Math.min(mapHeight - viewer.clientHeight,
            centerPdf.y * zoom - viewer.clientHeight / 2));
    }


    drawOverlay();
    try {
        await initializePdfRendering();
        if (version !== renderVersion) return;
        updatePdfTiles();
        await getTileRenderer().waitForVisible();
        if (version !== renderVersion) return;
        zoomIndicator.textContent = "Zoom : " + Math.round(zoom * 100) + "%";
        status.textContent = nmPerPdfUnit ? "Carte prête — calibration chargée" : "Carte prête — calibration nécessaire";
    } catch (error) {
        console.error(error); status.textContent = "Erreur de rendu";
    } finally {
        if (version === renderVersion) rendering = false;
    }
}

function currentPdfFilters() {
    if (!pdfDetailedFilterState && pdfOperatorAnalysis) {
        pdfDetailedFilterState = createDetailedPdfFilterState(pdfOperatorAnalysis);
    }
    if (!pdfDetailedFilterState) return {
        masters: { ...DEFAULT_PDF_FILTERS }, subgroups: { ...DEFAULT_PDF_SUBGROUPS },
        fills: {}, strokes: {}, text: {}
    };
    pdfDetailedFilterState.masters = Object.fromEntries(Object.entries(pdfFilterControls)
        .map(([family, control]) => [family, control.checked]));
    pdfDetailedFilterState.subgroups = Object.fromEntries(Object.entries(pdfSubfilterControls)
        .map(([group, control]) => [group, control.checked]));
    return pdfDetailedFilterState;
}

function initializeDetailedPdfControls(analysis) {
    pdfDetailedFilterState = createDetailedPdfFilterState(analysis);
    pdfDetailedFilterState.masters = Object.fromEntries(Object.entries(pdfFilterControls)
        .map(([family, control]) => [family, control.checked]));
    pdfDetailedFilterState.subgroups = Object.fromEntries(Object.entries(pdfSubfilterControls)
        .map(([group, control]) => [group, control.checked]));
    const containers = {
        fills: document.getElementById("pdfFillColors"),
        strokes: document.getElementById("pdfStrokeColors"),
        text: document.getElementById("pdfTextColors")
    };
    for (const kind of Object.keys(containers)) {
        const counts = analysis.paintCounts[kind];
        const container = containers[kind];
        const controls = pdfColorControls[kind];
        container.replaceChildren();
        controls.clear();
        const colors = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b));
        for (const color of colors) {
            const row = document.createElement("label");
            row.className = "pdfColorRow";
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.checked = true;
            checkbox.dataset.color = color;
            const swatch = document.createElement("span");
            swatch.className = "pdfColorSwatch";
            swatch.style.backgroundColor = color;
            swatch.setAttribute("aria-hidden", "true");
            const hex = document.createElement("code");
            hex.textContent = color;
            const count = document.createElement("span");
            count.className = "pdfColorCount";
            count.textContent = String(counts[color]);
            row.append(checkbox, swatch, hex, count);
            container.append(row);
            controls.set(color, checkbox);
            checkbox.addEventListener("change", () => {
                pdfDetailedFilterState[kind][color] = checkbox.checked;
                rerenderPdfFilters();
            });
        }
    }
    if (pendingPdfFilterProfileState) {
        const savedState = pendingPdfFilterProfileState;
        pendingPdfFilterProfileState = null;
        applyPdfFilterState(savedState, false);
    }
}

function getPdfOperatorAnalysis() {
    if (!pdfRenderOperatorList || !pdfOperatorAnalysis) {
        throw new Error("Le premier rendu PDF normal n'est pas encore terminÃ©");
    }
    return { operatorList: pdfRenderOperatorList, ...pdfOperatorAnalysis };
}

function getCurrentPdfOperationsFilter() {
    const enabled = currentPdfFilters();
    if (!pdfOperatorAnalysis) return null;
    return createDetailedPdfOperationsFilter(pdfOperatorAnalysis, enabled);
}

window.MyNavAIPdfDiagnostics = Object.freeze({
    tiles: () => getTileRenderer().diagnostics(),
    waitForTiles: () => getTileRenderer().waitForIdle(),
    clearTileCache: () => getTileRenderer().clearTileCache(),
    async summarizePage3() {
        if (!pdfPage) throw new Error("La page PDF 3 n'est pas encore chargÃ©e");
        await waitForRenderIdle();
        const { operatorList, families, counts, styles } = getPdfOperatorAnalysis();
        const summary = summarizePdfOperators(operatorList, families, pdfjsLib.OPS);
        console.table({ total: summary.total, images: summary.images, vectors: summary.vectors,
            text: summary.text, other: summary.other, support: summary.support });
        console.table(Object.fromEntries(Object.entries(counts).map(([group, count]) =>
            [group, { count, styles: styles[group].join(", ") }])));
        return { ...summary, subgroups: counts, subgroupStyles: styles };
    }
});

async function waitForRenderIdle() {
    if (pdfInitialization) await pdfInitialization;
    if (tileRenderer) await tileRenderer.waitForVisible();
}

function scheduleVisibleRegionRender() { updatePdfTiles(); }
viewer.addEventListener("scroll", scheduleVisibleRegionRender, { passive: true });
window.addEventListener("resize", scheduleVisibleRegionRender);

function rerenderPdfFilters() { renderMap(); }

for (const [family, control] of Object.entries(pdfFilterControls)) {
    control.checked = DEFAULT_PDF_FILTERS[family];
    control.addEventListener("change", () => {
        for (const subgroup of pdfSubgroupsByFamily[family]) {
            pdfSubfilterControls[subgroup].disabled = !control.checked;
        }
        rerenderPdfFilters();
    });
}
for (const [subgroup, control] of Object.entries(pdfSubfilterControls)) {
    control.checked = DEFAULT_PDF_SUBGROUPS[subgroup];
    control.addEventListener("change", rerenderPdfFilters);
}

async function changeZoom(newZoom) {
    if (rendering || newZoom === zoom) return;
    const oldZoom = zoom;
    zoom = newZoom;
    const baseViewport = pdfPage?.getViewport({ scale: 1 });
    const target = baseViewport && zoomCenterPosition({
        scrollLeft: viewer.scrollLeft, scrollTop: viewer.scrollTop,
        clientWidth: viewer.clientWidth, clientHeight: viewer.clientHeight,
        oldZoom, newZoom: zoom,
        mapWidth: Math.floor(baseViewport.width * zoom),
        mapHeight: Math.floor(baseViewport.height * zoom)
    });
    await renderMap({ centerPdf: target ? {
        x: (target.left + viewer.clientWidth / 2) / zoom,
        y: (target.top + viewer.clientHeight / 2) / zoom
    } : null });
}


// ==================================================
// ZOOM
// ==================================================

document
    .getElementById("zoomIn")
    .addEventListener(
        "click",
        async () => {

            if (rendering)
                return;


            await changeZoom(
                Math.min(
                    MAX_ZOOM,
                    zoom * ZOOM_FACTOR
                )
            );
        }
    );


document
    .getElementById("zoomOut")
    .addEventListener(
        "click",
        async () => {

            if (rendering)
                return;


            await changeZoom(
                Math.max(
                    MIN_ZOOM,
                    zoom / ZOOM_FACTOR
                )
            );
        }
    );


document
    .getElementById("zoomReset")
    .addEventListener(
        "click",
        async () => {

            if (rendering)
                return;


            await changeZoom(1.0);
        }
    );


// ==================================================
// ROUTE VIEWPORT FIT (PDF coordinates only; no navigation state is changed)
// ==================================================

function routeViewportFit(points, width, height, minZoom, maxZoom) {
    if (!points.length || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const point of points) {
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
        minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
        minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
    }
    const paddingX = (maxX - minX) * 0.10, paddingY = (maxY - minY) * 0.10;
    const left = minX - paddingX, right = maxX + paddingX;
    const top = minY - paddingY, bottom = maxY + paddingY;
    // A single location (including coincident waypoints) uses 100%. A flat
    // axis imposes no fit constraint; short routes remain capped by maxZoom.
    const requiredZoom = right === left && bottom === top ? 1 : Math.min(
        right > left ? width / (right - left) : Infinity,
        bottom > top ? height / (bottom - top) : Infinity
    );
    return { left, right, top, bottom, centerX: (minX + maxX) / 2, centerY: (minY + maxY) / 2,
        zoom: Math.max(minZoom, Math.min(maxZoom, requiredZoom)), limited: requiredZoom < minZoom };
}

function routeViewportScroll(fit, scale, width, height, mapWidth, mapHeight) {
    const clamp = (value, maximum) => Math.max(0, Math.min(Math.max(0, maximum), value));
    return {
        left: clamp(fit.centerX * scale - width / 2, mapWidth - width),
        top: clamp(fit.centerY * scale - height / 2, mapHeight - height)
    };
}

async function centerRouteViewport({ waitForMap = false } = {}) {
    if (waitForMap && mapLoadPromise) await mapLoadPromise;
    await waitForRenderIdle();
    if (!pdfPage || !waypoints.length) return;
    let fit = routeViewportFit(waypoints, viewer.clientWidth, viewer.clientHeight, MIN_ZOOM, MAX_ZOOM);
    if (!fit) return;
    zoom = fit.zoom;
    await renderMap({ centerPdf: { x: fit.centerX, y: fit.centerY } });
    // Rendering can introduce scrollbars. Re-measure the real available area
    // and only reduce zoom if needed, avoiding scrollbar appearance oscillation.
    const adjusted = routeViewportFit(waypoints, viewer.clientWidth, viewer.clientHeight, MIN_ZOOM, MAX_ZOOM);
    if (!adjusted) return;
    fit = adjusted;
    if (fit.zoom < zoom) {
        zoom = fit.zoom;
        await renderMap({ centerPdf: { x: fit.centerX, y: fit.centerY } });
    }
    const scroll = routeViewportScroll(fit, zoom, viewer.clientWidth, viewer.clientHeight,
        Number.parseFloat(mapContainer.style.width), Number.parseFloat(mapContainer.style.height));
    viewer.scrollLeft = scroll.left;
    viewer.scrollTop = scroll.top;
    scheduleVisibleRegionRender();
    if (fit.limited) status.textContent = "Zoom minimal atteint : agrandis la fenêtre pour afficher toute la route avec ses marges.";
}

document.getElementById("centerRoute").addEventListener("click", () => centerRouteViewport());

// ==================================================
// ADD WAYPOINT MODE
// ==================================================

document
    .getElementById("addWaypoint")
    .addEventListener(
        "click",
        () => {

            if (calibrationMode) cancelManualCalibration();

            addWaypointMode =
                true;


            canvas.style.cursor = "";


            status.textContent =
                "Clic droit sur la carte, puis « Créer un waypoint »";
        }
    );


// ==================================================
// CALIBRATION MODE
// ==================================================

const calibrationPositions = ["bas gauche", "haut gauche", "haut droit", "bas droit"];

function calibrationPrompt() {
    status.textContent = "CALIBRATION — clique " + calibrationNames[calibrationStep] +
        " (" + calibrationPositions[calibrationStep] + ")";
}

function cancelManualCalibration() {
    calibrationMode = false;
    calibrationDraft = [];
    pendingCalibrationPoint = null;
    if (calibrationDialog.open) calibrationDialog.close();
    canvas.style.cursor = "";
    calibrationMessage.textContent = "Calibration annulée — calibration précédente conservée.";
    updateCalibrationInfo();
    drawOverlay();
}

calibrateBtn.addEventListener("click", () => {
    if (!pdfPage || rendering || calibrationSaving) {
        status.textContent = "Attends la fin du chargement de la carte";
        return;
    }
    addWaypointMode = false;
    pendingPoint = null;
    calibrationMode = true;
    calibrationStep = 0;
    calibrationDraft = [];
    pendingCalibrationPoint = null;
    canvas.style.cursor = "crosshair";
    calibrationMessage.textContent = "Clique A, B, C, D et saisis les coordonnées exactes. La calibration active reste utilisée jusqu'à validation des quatre points.";
    updateCalibrationInfo();
    calibrationPrompt();
    drawOverlay();
});

cancelCalibrationButton.addEventListener("click", cancelManualCalibration);
document.getElementById("cancelCalibrationPoint").addEventListener("click", cancelManualCalibration);
calibrationDialog.addEventListener("cancel", event => {
    event.preventDefault();
    cancelManualCalibration();
});

calibrationForm.addEventListener("submit", event => {
    event.preventDefault();
    if (!pendingCalibrationPoint) return;
    try {
        const point = {
            ...pendingCalibrationPoint,
            latitude: degreesMinutesToDecimal(
                document.getElementById("latitudeDegrees").value,
                document.getElementById("latitudeMinutes").value,
                document.getElementById("latitudeHemisphere").value, "latitude"),
            longitude: degreesMinutesToDecimal(
                document.getElementById("longitudeDegrees").value,
                document.getElementById("longitudeMinutes").value,
                document.getElementById("longitudeHemisphere").value, "longitude")
        };
        const candidate = [...calibrationDraft, point];
        // Validate the whole geometry before replacing the active calibration.
        if (candidate.length === 4) finishCalibration(candidate);
        else calibrationDraft = candidate;
        pendingCalibrationPoint = null;
        calibrationDialog.close();
        calibrationStep = candidate.length;
        if (calibrationMode) calibrationPrompt();
        drawOverlay();
    } catch (error) {
        document.getElementById("calibrationPointError").textContent = error.message;
    }
});

saveCalibrationButton.addEventListener("click", async () => {
    if (!calibrationDirty || calibrationMode || calibrationSaving || !calibrationDocument) return;
    calibrationSaving = true;
    updateCalibrationInfo();
    try {
        await routeRequest("/api/calibration", {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify(calibrationDocument)
        });
        calibrationDirty = false;
        calibrationMessage.textContent = "Calibration enregistrée dans maps/marseille-2026.calibration.json.";
    } catch (error) {
        console.error(error);
        calibrationMessage.textContent = "Non enregistrée — " + error.message;
    } finally {
        calibrationSaving = false;
        updateCalibrationInfo();
    }
});


// ==================================================
// MAP CLICK
// ==================================================

function populateWaypointInsertion() {
    waypointInsertion.replaceChildren(...waypointInsertionChoices(effectiveRouteOrder(waypoints, reverseRoute.checked))
        .map(choice => new Option(choice.label, choice.value)));
    waypointInsertion.value = APPEND_WAYPOINT;
}

function openWaypointEditor(waypoint) {
    editingWaypointId = waypoint.id;
    pendingPoint = null;
    waypointDialogTitle.textContent = "Modifier le waypoint";
    saveWaypointButton.textContent = "Enregistrer";
    waypointName.value = waypoint.name;
    waypointAltitude.value = Number.isFinite(waypoint.altitude) ? waypoint.altitude : "";
    waypointQnhInput.value = waypointQnh(waypoint.qnh);
    waypointAltitudeReference.value = waypoint.altitudeReference || "QNH";
    waypointInsertion.closest("label").hidden = true;
    waypointInsertionError.textContent = "";
    waypointAltitudeError.textContent = "";
    dialog.showModal();
    waypointName.select();
}

function prepareNewWaypointDialog() {
    editingWaypointId = null;
    waypointDialogTitle.textContent = "Nouveau waypoint";
    saveWaypointButton.textContent = "Ajouter";
    waypointAltitude.value = "";
    waypointQnhInput.value = DEFAULT_WAYPOINT_QNH_HPA;
    waypointAltitudeReference.value = "QNH";
    waypointInsertion.closest("label").hidden = false;
    waypointAltitudeError.textContent = "";
}

canvas.addEventListener(
    "click",
    event => {

        const rect =
            canvas.getBoundingClientRect();


        const screenX =
            event.clientX -
            rect.left;


        const screenY =
            event.clientY -
            rect.top;


        const pdfPoint = canvasPointToPdf(screenX, screenY, canvasRegion, zoom);
        if (!pdfPoint) return;
        const pdfX = pdfPoint.x;
        const pdfY = pdfPoint.y;


        // ==========================================
        // CALIBRATION CLICK
        // ==========================================

        if (calibrationMode) {
            if (rendering || calibrationDialog.open) return;
            pendingCalibrationPoint = { name: calibrationNames[calibrationStep], x: pdfX, y: pdfY };
            calibrationForm.reset();
            document.getElementById("calibrationPointTitle").textContent =
                "Point " + pendingCalibrationPoint.name + " — " + calibrationPositions[calibrationStep];
            document.getElementById("calibrationPointError").textContent = "";
            calibrationDialog.showModal();
            document.getElementById("latitudeDegrees").focus();
            drawOverlay();
            return;
        }


        // Empty-map left clicks intentionally do nothing outside calibration.
    }
);

function createWaypointAt(point) {
    pendingPoint = { ...point };
    addWaypointMode = true;
    waypointName.value = `WP${waypoints.length + 1}`;
    prepareNewWaypointDialog();
    populateWaypointInsertion();
    waypointInsertionError.textContent = "";
    dialog.showModal();
    waypointName.select();
}


// ==================================================
// FINISH MANUAL CALIBRATION
// ==================================================

function finishCalibration(points) {
    const parsed = parseCalibration({
        map: "marseille-2026.pdf",
        page: MAP_PAGE,
        calibrationType: "latitude-scale",
        latitudeSpanDegrees: calibrationDocument?.latitudeSpanDegrees ?? 0.5,
        verticalDistanceNM: calibrationVerticalNM,
        points: Object.fromEntries(points.map(({ name, ...point }) => [name, point]))
    }, { strict: true });
    calibrationPoints = parsed.points;
    calibrationDocument = parsed.document;
    geographicTransform = parsed.transform;
    measurement.clear();
    calibrationMode = false;
    calibrationDraft = [];
    calibrationDirty = true;
    canvas.style.cursor = "";
    calculateCalibrationScale();
    calculateNavigation();
    updateWaypointList();
    updateCalibrationInfo();
    calibrationMessage.textContent = "Calibration appliquée, non enregistrée. Clique « Enregistrer la calibration » pour la conserver.";
    status.textContent = "Calibration géographique prête";
    console.log("JSON calibration:", JSON.stringify(calibrationDocument, null, 4));
}


// ==================================================
// SAVE WAYPOINT
// ==================================================

waypointForm.addEventListener(
    "submit",
    event => {

        event.preventDefault();


        if (!pendingPoint && !editingWaypointId)
            return;

        let plannedAltitude;
        try {
            plannedAltitude = parseWaypointAltitude(waypointAltitude.value, waypointAltitudeReference.value);
            waypointAltitude.setCustomValidity("");
            waypointAltitudeError.textContent = "";
        } catch (error) {
            waypointAltitude.setCustomValidity(error.message);
            waypointAltitudeError.textContent = error.message;
            waypointAltitude.reportValidity();
            return;
        }
        const enteredQnh = Number(waypointQnhInput.value);
        if (!waypointQnhInput.value.trim() || !isValidWaypointQnh(enteredQnh)) {
            waypointQnhInput.setCustomValidity("QNH : nombre de 800 à 1100 hPa requis.");
            waypointQnhInput.reportValidity();
            return;
        }
        waypointQnhInput.setCustomValidity("");

        if (editingWaypointId) {
            const waypoint = waypoints.find(wp => wp.id === editingWaypointId);
            if (!waypoint) {
                waypointAltitudeError.textContent = "Ce waypoint n'existe plus.";
                return;
            }
            waypoint.name = waypointName.value.trim();
            updateWaypointAltitude(waypoint, plannedAltitude.altitude, plannedAltitude.altitudeReference);
            waypoint.qnh = enteredQnh;
            editingWaypointId = null;
            dialog.close();
            calculateNavigation();
            drawOverlay();
            updateWaypointList();
            status.textContent = "Waypoint modifié";
            return;
        }


        const waypoint = {

            id:
                crypto.randomUUID(),

            name:
                waypointName
                    .value
                    .trim(),

            altitude: plannedAltitude.altitude,

            altitudeReference: plannedAltitude.altitudeReference,
            qnh: enteredQnh,

            x:
                pendingPoint.x,

            y:
                pendingPoint.y,

            legDistance:
                null,

            cumulativeDistance:
                null,

            time:
                "--:--"
        };

        if (!insertWaypoint(waypoints, waypoint, waypointInsertion.value, reverseRoute.checked)) {
            populateWaypointInsertion();
            waypointInsertionError.textContent =
                "Le waypoint cible n'existe plus. Choisis une nouvelle position d'insertion.";
            return;
        }


        pendingPoint =
            null;

        addWaypointMode =
            false;


        canvas.style.cursor =
            "";


        dialog.close();


        calculateNavigation();

        drawOverlay();

        updateWaypointList();


        status.textContent =
            nmPerPdfUnit
                ? "Waypoint ajouté"
                : "Waypoint ajouté — calibration nécessaire";
    }
);


// ==================================================
// CANCEL WAYPOINT
// ==================================================

document
    .getElementById("cancelWaypoint")
    .addEventListener(
        "click",
        () => {

            pendingPoint =
                null;

            editingWaypointId =
                null;

            addWaypointMode =
                false;


            canvas.style.cursor =
                "";


            dialog.close();


            status.textContent =
                nmPerPdfUnit
                    ? "Carte prête — calibrée"
                    : "Carte prête — calibration nécessaire";
        }
    );


// ==================================================
// NAVIGATION CALCULATION
// ==================================================

function displayedDistance(distanceNM) {
    return distanceFromNM(distanceNM, distanceUnit.value);
}

function syncSpeedControls() {
    const displayedSpeed = speedFromKt(canonicalSpeedKt, speedUnit.value);
    aircraftSpeed.value = formatEditableNumber(displayedSpeed);
    speedUnitLabel.textContent = speedUnit.value;
    baseFactorUnit.textContent = speedUnit.value === "kt" ? "min/NM" : "min/km";
    const factor = baseFactorFromSpeed(displayedSpeed);
    baseFactor.value = factor === null ? "" : factor.toFixed(3);
    baseFactor.setCustomValidity("");
    baseFactorError.textContent = "";
    windSpeed.value = formatEditableNumber(speedFromKt(canonicalWindSpeedKt, speedUnit.value));
    windSpeedUnitLabel.textContent = speedUnit.value;
}

function setCanonicalSpeedKt(speedKt) {
    canonicalSpeedKt = Number.isFinite(speedKt) && speedKt > 0 ? speedKt : null;
    syncSpeedControls();
}

function updateWindIndicator() {
    const indicator = document.getElementById("windIndicator");
    const arrow = document.getElementById("windIndicatorArrow");
    const rotation = document.getElementById("windIndicatorRotation");
    const text = document.getElementById("windIndicatorText");
    renderWindIndicator(indicator, arrow, rotation, text,
        formatWindIndicator(windDirection.value, canonicalWindSpeedKt, speedUnit.value));
}

function renderWindIndicator(indicator, arrow, rotation, text, display) {
    text.textContent = display.text;
    indicator.setAttribute("aria-label", display.label);
    arrow.setAttribute("visibility", display.toward === null ? "hidden" : "visible");
    // North-pointing SVG, clockwise rotation: meteorological FROM + 180 = TO.
    if (display.toward !== null)
        rotation.setAttribute("transform", `rotate(${display.toward} 12 12)`);
}

function calculateNavigation() {

    if (typeof markNotamRouteChanged === "function") markNotamRouteChanged();
    updateWindIndicator();

    const routeWaypoints = effectiveRouteOrder(waypoints, reverseRoute.checked);
    returnWaypoints = reverseRoute.checked ? routeWaypoints : [];
    updateWaypointGeography(routeWaypoints, geographicTransform);

    const speed = canonicalSpeedKt;
    const windDirectionDeg = Number(windDirection.value);
    const declinationDeg = Number(magneticDeclination.value);
    const validWindDirection = Number.isFinite(windDirectionDeg) && windDirectionDeg >= 0 && windDirectionDeg < 360;
    const validWindSpeed = Number.isFinite(canonicalWindSpeedKt) && canonicalWindSpeedKt >= 0;
    const validDeclination = Number.isFinite(declinationDeg) && declinationDeg >= -180 && declinationDeg <= 180;
    const navigationConditionsValid = validWindDirection && validWindSpeed && validDeclination;
    const windMessage = !validWindDirection ? "Direction du vent : valeur de 0 à moins de 360°T requise." :
        !validWindSpeed ? "Vitesse du vent : nombre fini positif ou nul requis." : "";
    const declinationMessage = validDeclination ? "" : "DM : valeur finie de -180° à +180° requise.";
    windError.textContent = windMessage;
    magneticDeclinationError.textContent = declinationMessage;
    windDirection.setCustomValidity(validWindDirection ? "" : windMessage);
    windSpeed.setCustomValidity(validWindSpeed ? "" : windMessage);
    magneticDeclination.setCustomValidity(declinationMessage);


    let cumulativeDistance =
        0;


    routeWaypoints.forEach(
        (wp, index) => {

            if (index === 0) {

                wp.legDistance =
                    0;

                wp.cumulativeDistance =
                    0;

                wp.time =
                    "+00:00";


                return;
            }


            if (!nmPerPdfUnit) {

                wp.legDistance =
                    null;

                wp.cumulativeDistance =
                    null;

                wp.time =
                    "--:--";


                return;
            }


            const previous =
                routeWaypoints[
                    index - 1
                ];


            const dx =
                wp.x -
                previous.x;


            const dy =
                wp.y -
                previous.y;


            const pdfDistance =
                Math.hypot(
                    dx,
                    dy
                );


            const distanceNM =
                pdfDistance *
                nmPerPdfUnit;


            cumulativeDistance +=
                distanceNM;


            wp.legDistance =
                distanceNM;


            wp.cumulativeDistance =
                cumulativeDistance;


        }
    );

    const totalTimeHours = applyWindNavigation(routeWaypoints, {
        tasKt: speed,
        windDirectionTrueDeg: navigationConditionsValid ? windDirectionDeg : NaN,
        windSpeedKt: navigationConditionsValid ? canonicalWindSpeedKt : NaN,
        magneticDeclinationDeg: navigationConditionsValid ? declinationDeg : NaN
    });
    routeWaypoints.forEach((wp, index) => {
        wp.time = index === 0 ? "+00:00" : Number.isFinite(wp.cumulativeTimeHours)
            ? formatFlightTime(wp.cumulativeTimeHours * 3600) : "--:--";
    });


    if (
        nmPerPdfUnit &&
        waypoints.length > 0
    ) {

        totalDistanceElement.textContent =
            `${displayedDistance(cumulativeDistance).toFixed(1)} ${distanceUnit.value}`;


        if (Number.isFinite(totalTimeHours)) {
            totalTimeElement.textContent = formatFlightTime(totalTimeHours * 3600).replace("+", "");

        }

        else {

            totalTimeElement.textContent =
                "--:--";
        }
    }

    else {

        totalDistanceElement.textContent =
            `-- ${distanceUnit.value}`;


        totalTimeElement.textContent =
            "--:--";
    }

    const consumptionLph = Number(fuelConsumption.value);
    refreshTimerMarkers();
    if (typeof siaModel !== "undefined" && siaModel && typeof recalculateNavLog === "function")
        siaNavLogAnalysis = recalculateNavLog(siaModel, routeWaypoints, siaRouteCache);
    const fuelError = isValidFuelConsumption(consumptionLph)
        ? "" : "Saisis une consommation finie strictement supérieure à 0 L/h.";
    fuelConsumption.setCustomValidity(fuelError);
    fuelConsumptionError.textContent = fuelError;
    totalFuelElement.textContent = formatFuelLiters(
        updateFuelConsumptionFromTimes(routeWaypoints, consumptionLph)
    );

    if (typeof document === "undefined" || typeof calculateFuelPlan !== "function" ||
        !document.getElementById("includeReturnFuel")) return;

    const calculateFuelDirectionTime = reverse => {
        if (!nmPerPdfUnit || !waypoints.length) return null;
        const points = effectiveRouteOrder(waypoints, reverse).map(wp => ({ ...wp }));
        updateWaypointGeography(points, geographicTransform);
        let distance = 0;
        points.forEach((wp, index) => {
            if (index === 0) {
                wp.legDistance = 0;
                wp.cumulativeDistance = 0;
                return;
            }
            const previous = points[index - 1];
            wp.legDistance = Math.hypot(wp.x - previous.x, wp.y - previous.y) * nmPerPdfUnit;
            distance += wp.legDistance;
            wp.cumulativeDistance = distance;
        });
        return applyWindNavigation(points, {
            tasKt: speed,
            windDirectionTrueDeg: navigationConditionsValid ? windDirectionDeg : NaN,
            windSpeedKt: navigationConditionsValid ? canonicalWindSpeedKt : NaN,
            magneticDeclinationDeg: navigationConditionsValid ? declinationDeg : NaN
        });
    };
    const includeReturn = document.getElementById("includeReturnFuel").checked;
    const optionalNumber = input => String(input.value).trim() === "" ? NaN : Number(input.value);
    const outboundTimeHours = calculateFuelDirectionTime(false);
    const returnTimeHours = includeReturn ? calculateFuelDirectionTime(true) : null;
    const fuelPlan = calculateFuelPlan({ outboundTimeHours, returnTimeHours,
        fuelConsumptionLph: consumptionLph,
        fuelReserveL: optionalNumber(document.getElementById("fuelReserveL")),
        taxiFuelReserveL: optionalNumber(document.getElementById("taxiFuelReserveL")),
        includeReturnFuel: includeReturn });
    const display = document.getElementById("fuelPlanDisplay");
    display.hidden = !fuelPlan;
    display.textContent = fuelPlan ? `Devis carburant : ${formatFuelPlan(fuelPlan)}` : "";
    const availableWeightKg = calculateAvailablePassengerWeightKg({
        aircraftSelected: Boolean(document.getElementById("savedAircraft").value),
        maxTakeoffWeightKg: optionalNumber(document.getElementById("maxTakeoffWeightKg")),
        emptyWeightKg: optionalNumber(document.getElementById("emptyWeightKg")),
        fuelPlan
    });
    const passengerDisplay = document.getElementById("passengerWeightDisplay");
    passengerDisplay.hidden = availableWeightKg === null;
    passengerDisplay.textContent = availableWeightKg === null ? "" :
        `Poids disponible passagers : ${formatAvailablePassengerWeightKg(availableWeightKg)}`;
    passengerDisplay.className = availableWeightKg !== null && availableWeightKg < 0 ? "danger" : "";
    if (typeof aromeController !== "undefined") aromeController?.routeChanged();
    if (typeof selectedSidebarDomain !== "undefined" && selectedSidebarDomain === "meteo" && siaModel &&
        (typeof weatherSubmode === "undefined" || weatherSubmode === "tafMetar")) {
        const weatherLocations = routeWeatherLocations();
        const weatherKey = weatherLocations.map(a => a.identifier).sort().join(",");
        if (weatherKey !== weatherLastRouteKey) loadRouteWeather(false).catch(() => {});
        else if (weatherOrderKey(weatherLocations) !== weatherLastOrderKey) renderRouteWeather(weatherLocations);
    }
    if (typeof buildCalculationWorksheet === "function") {
        currentCalculationModel = buildCalculationWorksheet({ name: document.getElementById("routeName").value,
            aircraftLabel: document.getElementById("aircraftName").value,
            speedKt: speed, fuelConsumptionLph: consumptionLph, windDirectionTrueDeg: windDirectionDeg,
            windSpeedKt: canonicalWindSpeedKt, magneticDeclinationDeg: declinationDeg,
            nmPerPdfUnit, waypoints: routeWaypoints, distanceUnit: distanceUnit.value, speedUnit: speedUnit.value,
            totalDistance: totalDistanceElement.textContent, totalTime: totalTimeElement.textContent,
            totalFuel: totalFuelElement.textContent, sources: { ...calculationSources },
            fuelPlanText: fuelPlan ? formatFuelPlan(fuelPlan) : "",
            massContext: { maxTakeoffWeightKg: optionalNumber(document.getElementById("maxTakeoffWeightKg")),
                emptyWeightKg: optionalNumber(document.getElementById("emptyWeightKg")), availableWeightKg,
                availableWeightText: availableWeightKg === null ? "" : formatAvailablePassengerWeightKg(availableWeightKg) },
            fuelContext: { outboundTimeHours, returnTimeHours, fuelConsumptionLph: consumptionLph,
                fuelReserveL: optionalNumber(document.getElementById("fuelReserveL")),
                taxiFuelReserveL: optionalNumber(document.getElementById("taxiFuelReserveL")),
                includeReturnFuel: includeReturn, plan: fuelPlan }
        }, formatFlightTime);
        if (selectedSidebarDomain === "calculs") renderCalculationWorksheet(document.getElementById("calculationWorksheet"), currentCalculationModel);
    }
    if (typeof printComposer !== "undefined" && printComposer) printComposer.invalidate();
}


// ==================================================
// FORMAT TIME
// ==================================================

function formatFlightTime(
    totalSeconds
) {

    totalSeconds =
        Math.round(
            totalSeconds
        );


    const hours =
        Math.floor(
            totalSeconds /
            3600
        );


    const minutes =
        Math.floor(
            (
                totalSeconds %
                3600
            ) /
            60
        );


    const seconds =
        totalSeconds %
        60;


    if (hours === 0) {

        return "+" +
            String(minutes)
                .padStart(2, "0") +
            ":" +
            String(seconds)
                .padStart(2, "0");
    }


    return "+" +
        hours +
        ":" +
        String(minutes)
            .padStart(2, "0") +
        ":" +
        String(seconds)
            .padStart(2, "0");
}


// ==================================================
// SPEED CHANGE
// ==================================================

aircraftSpeed.addEventListener(
    "input",
    () => {

        const displayedSpeed = Number(aircraftSpeed.value);
        canonicalSpeedKt = Number.isFinite(displayedSpeed) && displayedSpeed > 0
            ? speedToKt(displayedSpeed, speedUnit.value) : null;
        const speedError = canonicalSpeedKt === null
            ? "Saisis une vitesse finie strictement supÃ©rieure Ã  0." : "";
        aircraftSpeed.setCustomValidity(speedError);
        const factor = baseFactorFromSpeed(displayedSpeed);
        baseFactor.value = factor === null ? "" : factor.toFixed(3);
        baseFactor.setCustomValidity("");
        baseFactorError.textContent = "";

        calculateNavigation();

        updateWaypointList();
    }
);

baseFactor.addEventListener("input", () => {
    const displayedSpeed = speedFromBaseFactor(Number(baseFactor.value));
    const error = displayedSpeed === null
        ? "Saisis un Fb fini strictement supÃ©rieur Ã  0." : "";
    baseFactor.setCustomValidity(error);
    baseFactorError.textContent = error;
    if (displayedSpeed === null) return;
    canonicalSpeedKt = speedToKt(displayedSpeed, speedUnit.value);
    aircraftSpeed.value = formatEditableNumber(displayedSpeed);
    aircraftSpeed.setCustomValidity("");
    calculateNavigation();
    updateWaypointList();
});

speedUnit.addEventListener("change", () => {
    syncSpeedControls();
    calculateNavigation();
    updateWaypointList();
});

windDirection.addEventListener("input", () => { calculateNavigation(); updateWaypointList(); });
windSpeed.addEventListener("input", () => {
    const displayed = Number(windSpeed.value);
    canonicalWindSpeedKt = Number.isFinite(displayed) && displayed >= 0
        ? speedToKt(displayed, speedUnit.value) : null;
    calculateNavigation(); updateWaypointList();
});
magneticDeclination.addEventListener("input", () => { calculateNavigation(); updateWaypointList(); });

distanceUnit.addEventListener("change", () => {
    calculateNavigation();
    updateWaypointList();
});


// ==================================================
// DRAW OVERLAY
// ==================================================

fuelConsumption.addEventListener("input", () => {
    calculateNavigation();
    updateWaypointList();
});

function drawOverlay() {
    measurement.render();

    overlay.innerHTML =
        "";


    drawRoute();
    drawTimerMarkers();

    drawWaypoints();

    drawCalibration();
}


// ==================================================
// DRAW ROUTE
// ==================================================

function drawRoute() {

    if (
        waypoints.length < 2
    )
        return;


    const points =
        getEffectiveWaypoints()
            .map(
                wp =>
                    `${wp.x * zoom},${wp.y * zoom}`
            )
            .join(" ");


    const route =
        document.createElementNS(
            "http://www.w3.org/2000/svg",
            "polyline"
        );


    route.setAttribute(
        "points",
        points
    );


    route.setAttribute(
        "fill",
        "none"
    );


    route.setAttribute(
        "stroke",
        "#d00000"
    );


    route.setAttribute(
        "stroke-width",
        "3"
    );


    route.setAttribute("data-waypoint-route", "");
    overlay.appendChild(
        route
    );
}


// ==================================================
// DRAW WAYPOINTS
// ==================================================

function drawWaypoints() {

    waypoints.forEach(
        wp => {

            const x =
                wp.x * zoom;

            const y =
                wp.y * zoom;


            const circle =
                document.createElementNS(
                    "http://www.w3.org/2000/svg",
                    "circle"
                );


            circle.setAttribute(
                "cx",
                x
            );


            circle.setAttribute(
                "cy",
                y
            );


            circle.setAttribute(
                "r",
                7
            );


            circle.setAttribute(
                "fill",
                "#ff0000"
            );


            circle.setAttribute(
                "stroke",
                "white"
            );


            circle.setAttribute(
                "stroke-width",
                "2"
            );


            circle.setAttribute("data-waypoint-id", wp.id);
            overlay.appendChild(
                circle
            );


            const text =
                document.createElementNS(
                    "http://www.w3.org/2000/svg",
                    "text"
                );


            text.setAttribute(
                "x",
                x + 10
            );


            text.setAttribute(
                "y",
                y - 10
            );


            text.setAttribute(
                "font-size",
                "16"
            );


            text.setAttribute(
                "font-weight",
                "bold"
            );


            text.setAttribute(
                "fill",
                "#d00000"
            );


            text.setAttribute(
                "paint-order",
                "stroke"
            );


            text.setAttribute(
                "stroke",
                "white"
            );


            text.setAttribute(
                "stroke-width",
                "3"
            );


            text.textContent =
                `${wp.name} — ${formatWaypointAltitude(wp.altitude, wp.altitudeReference)}`;

            text.setAttribute("data-waypoint-id", wp.id);


            overlay.appendChild(
                text
            );
        }
    );
}


// ==================================================
// DRAW CALIBRATION
// ==================================================

function drawCalibration() {
    const displayedPoints = calibrationMode
        ? [...calibrationDraft, ...(pendingCalibrationPoint ? [pendingCalibrationPoint] : [])]
        : calibrationPoints;

    displayedPoints.forEach(
        point => {

            const x =
                point.x * zoom;

            const y =
                point.y * zoom;


            const circle =
                document.createElementNS(
                    "http://www.w3.org/2000/svg",
                    "circle"
                );


            circle.setAttribute(
                "cx",
                x
            );


            circle.setAttribute(
                "cy",
                y
            );


            circle.setAttribute(
                "r",
                7
            );


            circle.setAttribute(
                "fill",
                "#0066ff"
            );


            circle.setAttribute(
                "stroke",
                "white"
            );


            circle.setAttribute(
                "stroke-width",
                "2"
            );


            overlay.appendChild(
                circle
            );


            const text =
                document.createElementNS(
                    "http://www.w3.org/2000/svg",
                    "text"
                );


            text.setAttribute(
                "x",
                x + 10
            );


            text.setAttribute(
                "y",
                y - 10
            );


            text.setAttribute(
                "font-size",
                "18"
            );


            text.setAttribute(
                "font-weight",
                "bold"
            );


            text.setAttribute(
                "fill",
                "#0066ff"
            );


            text.setAttribute(
                "paint-order",
                "stroke"
            );


            text.setAttribute(
                "stroke",
                "white"
            );


            text.setAttribute(
                "stroke-width",
                "3"
            );


            text.textContent =
                point.name;


            overlay.appendChild(
                text
            );
        }
    );


    if (
        displayedPoints.length > 1
    ) {

        const points =
            displayedPoints
                .map(
                    point =>
                        `${point.x * zoom},${point.y * zoom}`
                )
                .join(" ");


        const shape =
            document.createElementNS(
                "http://www.w3.org/2000/svg",

                displayedPoints.length === 4
                    ? "polygon"
                    : "polyline"
            );


        shape.setAttribute(
            "points",
            points
        );


        shape.setAttribute(
            "fill",
            "none"
        );


        shape.setAttribute(
            "stroke",
            "#0066ff"
        );


        shape.setAttribute(
            "stroke-width",
            "2"
        );


        shape.setAttribute(
            "stroke-dasharray",
            "6 4"
        );


        overlay.insertBefore(
            shape,
            overlay.firstChild
        );
    }
}


// ==================================================
// WAYPOINT SIDEBAR
// ==================================================

function updateWaypointList() {

    waypointList.innerHTML =
        "";


    getEffectiveWaypoints().forEach(
        (wp, index) => {

            const item =
                document.createElement(
                    "div"
                );


            item.className =
                "waypointItem";


            let legText;


            if (index === 0) {

                legText =
                    "Départ";

            }

            else if (
                wp.legDistance === null
            ) {

                legText =
                    `-- ${distanceUnit.value}`;

            }

            else {

                legText =
                    `${displayedDistance(wp.legDistance).toFixed(1)} ${distanceUnit.value}`;
            }


            let cumulativeText;


            if (index === 0) {

                cumulativeText =
                    `0.0 ${distanceUnit.value}`;

            }

            else if (
                wp.cumulativeDistance === null
            ) {

                cumulativeText =
                    `-- ${distanceUnit.value}`;

            }

            else {

                cumulativeText =
                    `${displayedDistance(wp.cumulativeDistance).toFixed(1)} ${distanceUnit.value}`;
            }


            item.innerHTML = `

                <div class="waypointTitle">
                    ${index + 1}. <span class="waypointNameText"></span>
                </div>

                <div class="waypointAltitude">
                    Altitude :
                    ${formatWaypointAltitude(wp.altitude, wp.altitudeReference)}
                </div>

                <div class="waypointDistance">
                    Branche :
                    ${legText}
                </div>

                <div class="waypointDistance">
                    Cumul :
                    ${cumulativeText}
                </div>

                <div class="waypointCoordinates">
                    ${formatCoordinate(wp.latitude, "latitude")}<br>
                    ${formatCoordinate(wp.longitude, "longitude")}
                    ${wp.geographicExtrapolated ? "<br>Hors zone de contrôle — extrapolation" : ""}
                </div>
                <div class="waypointTrack">
                    RV : ${formatTrueBearing(wp.trueTrack)}<br>
                    CV : ${formatTrueBearing(wp.trueHeading)}<br>
                    CM : ${Number.isFinite(wp.magneticHeading)
                        ? `${String(Math.round(wp.magneticHeading) % 360).padStart(3, "0")}°M` : "—"}<br>
                    VS : ${Number.isFinite(wp.groundSpeedKt)
                        ? `${Math.round(speedFromKt(wp.groundSpeedKt, speedUnit.value))} ${speedUnit.value}` : "—"}
                </div>

                <div class="waypointTiming">
                    Passage :
                    ${wp.time}
                </div>

                <div class="waypointFuel">
                    Carburant : ${formatFuelLiters(wp.cumulativeFuelLiters)}
                </div>

                <div class="waypointActions">
                    <button class="editWaypoint" data-id="${wp.id}">Modifier</button>
                    <button class="deleteWaypoint" data-id="${wp.id}">Supprimer</button>
                </div>
            `;


            item.querySelector(".waypointNameText").textContent = wp.name;

            waypointList.appendChild(
                item
            );
        }
    );


    document
        .querySelectorAll(".editWaypoint")
        .forEach(button => button.addEventListener("click", () => {
            const waypoint = waypoints.find(wp => wp.id === button.dataset.id);
            if (waypoint) openWaypointEditor(waypoint);
        }));

    document
        .querySelectorAll(
            ".deleteWaypoint"
        )
        .forEach(
            button => {

                button.addEventListener(
                    "click",
                    () => {

                        const id =
                            button.dataset.id;


                        waypoints =
                            waypoints.filter(
                                wp =>
                                    wp.id !== id
                            );


                        calculateNavigation();

                        updateWaypointList();

                        drawOverlay();


                        status.textContent =
                            "Waypoint supprimé";
                    }
                );
            }
        );
}

// ==================================================
// ROUTE STORAGE
// ==================================================

let routeTimer = { timerIntervalMinutes: 0, timerStartWaypointId: null };
const reverseRoute = document.getElementById("reverseRoute");
const includeReturnFuel = document.getElementById("includeReturnFuel");
let returnWaypoints = [];
function getEffectiveWaypoints() {
    return reverseRoute.checked ? returnWaypoints : waypoints;
}
reverseRoute.addEventListener("change", () => {
    // The checkbox already contains the new direction when change fires.
    const previousRoute = effectiveRouteOrder(waypoints, !reverseRoute.checked);
    if (previousRoute.length && routeTimer.timerStartWaypointId === previousRoute[0].id) {
        const nextRoute = effectiveRouteOrder(waypoints, reverseRoute.checked);
        routeTimer.timerStartWaypointId = nextRoute[0].id;
    }
    calculateNavigation();
    updateWaypointList();
});
includeReturnFuel.addEventListener("change", calculateNavigation);
let timerMarkers = [];
const timerInterval = document.getElementById("timerInterval");
const timerStart = document.getElementById("timerStart");
function refreshTimerMarkers() {
    const routeWaypoints = getEffectiveWaypoints();
    routeTimer = timerConfiguration(routeWaypoints, routeTimer);
    timerInterval.value = String(routeTimer.timerIntervalMinutes);
    timerStart.replaceChildren(...routeWaypoints.map((wp, index) =>
        new Option(`${index + 1}. ${wp.name}`, wp.id)));
    timerStart.disabled = !waypoints.length;
    timerStart.value = routeTimer.timerStartWaypointId ?? "";
    timerMarkers = routeTimer.timerIntervalMinutes ? routeTimeMarkers(routeWaypoints, routeTimer) : [];
    drawOverlay();
}
for (const control of [timerInterval, timerStart]) {
    control.addEventListener("change", () => {
        routeTimer = { timerIntervalMinutes: Number(timerInterval.value),
            timerStartWaypointId: timerStart.value };
        refreshTimerMarkers();
    });
}
function drawTimerMarkers() {
    for (const [index, marker] of timerMarkers.entries()) {
        const emphasized = (index + 1) % 5 === 0;
        const geometry = timerTickGeometry(marker, getEffectiveWaypoints(), zoom, emphasized);
        if (!geometry) continue;
        const tick = document.createElementNS("http://www.w3.org/2000/svg", "line");
        tick.setAttribute("class", emphasized ? "routeTimerTick routeTimerMajorTick" : "routeTimerTick");
        for (const key of ["x1", "y1", "x2", "y2"]) tick.setAttribute(key, geometry[key]);
        overlay.appendChild(tick);
        if (!emphasized) continue;
        const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
        label.setAttribute("class", "routeTimerLabel");
        label.setAttribute("x", geometry.labelX);
        label.setAttribute("y", geometry.labelY);
        label.setAttribute("text-anchor", geometry.labelAnchor);
        label.textContent = `t=${marker.elapsedMinutes}`;
        overlay.appendChild(label);
    }
}

const LEGACY_ROUTE_STORAGE_KEY = "mynavai.routes.v1";
const routeName = document.getElementById("routeName");
const savedRoutes = document.getElementById("savedRoutes");
const saveRouteButton = document.getElementById("saveRoute");
const loadRouteButton = document.getElementById("loadRoute");
const deleteRouteButton = document.getElementById("deleteRoute");
const importBrowserRoutes = document.getElementById("importBrowserRoutes");
const importRouteFile = document.getElementById("importRouteFile");
const routeStorageStatus = document.getElementById("routeStorageStatus");
const migrationStatus = document.getElementById("migrationStatus");
let routeBusy = false;

async function routeRequest(url, options = {}) {
    const response = await fetch(url, { cache: "no-store", ...options });
    const responseText = await response.text();
    const contentType = response.headers.get("content-type") || "absent";
    const request = `${options.method || "GET"} ${response.url || url} — HTTP ${response.status}`;
    const responseError = (message, apiResponse = false) => Object.assign(
        new Error(`${request} (${contentType}) : ${message}. Réponse : ${responseText.slice(0, 1000) || "(vide)"}${responseText.length > 1000 ? "…" : ""}`),
        { status: response.status, contentType, responseText, apiResponse }
    );
    const mediaType = contentType.split(";")[0].trim().toLowerCase();
    if (mediaType !== "application/json" && !/^application\/[\w.+-]+\+json$/.test(mediaType)) {
        throw responseError("Réponse non JSON. Vérifie l’adresse et relance le serveur LoloNavLog après avoir fermé l’ancien serveur");
    }
    let data;
    try {
        data = JSON.parse(responseText);
    } catch {
        throw responseError("JSON invalide reçu du serveur");
    }
    if (!response.ok) {
        throw responseError(data?.error || "Erreur du serveur de routes", true);
    }
    return data;
}

async function updateSavedRouteList(selectedFilename = savedRoutes.value) {
    const data = await routeRequest("/api/routes");
    savedRoutes.replaceChildren(new Option("-- Choisir une route --", ""));
    for (const route of data.routes) {
        savedRoutes.add(new Option(route.name, route.filename, false, route.filename === selectedFilename));
    }
    routeStorageStatus.textContent = data.warnings.join(" ");
}

async function routeAction(action) {
    if (routeBusy || aircraftBusy) return;
    routeBusy = true;
    const controls = [routeName, savedRoutes, saveRouteButton, loadRouteButton,
        deleteRouteButton, importBrowserRoutes, importRouteFile, includeReturnFuel];
    controls.forEach(control => { control.disabled = true; });
    try {
        await action();
    } catch (error) {
        console.error(error);
        routeStorageStatus.textContent = error.message;
        status.textContent = "Erreur de route — voir le panneau Route";
    } finally {
        routeBusy = false;
        controls.forEach(control => { control.disabled = false; });
    }
}

async function persistRoute(route) {
    const send = overwrite => routeRequest("/api/routes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ route, overwrite })
    });
    try {
        return await send(false);
    } catch (error) {
        if (error.status !== 409 || !error.apiResponse) throw error;
        if (!window.confirm(error.message + "\nRoute : " + route.name)) return null;
        return send(true);
    }
}

saveRouteButton.addEventListener("click", () => routeAction(async () => {
    const name = routeName.value.trim();
    if (!name) throw new Error("Donne un nom à la route");
    if (!waypoints.length) throw new Error("Aucun waypoint à sauvegarder");
    const consumptionLph = Number(fuelConsumption.value);
    if (!isValidFuelConsumption(consumptionLph)) throw new Error("Consommation (L/h) : nombre fini strictement positif requis");
    const result = await persistRoute({
        format: "mynavai-route",
        version: 1,
        name,
        map: "marseille-2026.pdf",
        page: MAP_PAGE,
        speedKt: canonicalSpeedKt,
        fuelConsumptionLph: consumptionLph,
        selectedAircraftId: selectedAircraftFilename || null,
        speedUnit: speedUnit.value,
        distanceUnit: distanceUnit.value,
        windDirectionTrueDeg: Number(windDirection.value),
        windSpeedKt: canonicalWindSpeedKt,
        magneticDeclinationDeg: Number(magneticDeclination.value),
        ...routeTimer,
        reverseRoute: reverseRoute.checked,
        includeReturnFuel: includeReturnFuel.checked,
        waypoints: waypoints.map(wp => ({
            id: wp.id, name: wp.name, altitude: wp.altitude ?? null,
            altitudeReference: wp.altitudeReference ?? null, qnh: waypointQnh(wp.qnh), x: wp.x, y: wp.y
        }))
    });
    if (!result) return;
    await updateSavedRouteList(result.filename);
    status.textContent = 'Route "' + result.name + '" sauvegardée';
}));

loadRouteButton.addEventListener("click", () => routeAction(async () => {
    if (!savedRoutes.value) throw new Error("Choisis une route");
    const route = await routeRequest("/api/routes/" + encodeURIComponent(savedRoutes.value));
    // Resolve asynchronous dependencies before replacing any active route state.
    let profile = null;
    let aircraftWarning = "";
    if (route.selectedAircraftId) {
        try {
            profile = await routeRequest("/api/aircraft/" + encodeURIComponent(route.selectedAircraftId));
        } catch (error) {
            if (error.status !== 404 || !error.apiResponse) throw error;
            aircraftWarning = "Avion enregistré introuvable ; sélection actuelle conservée.";
        }
    }
    waypoints = route.waypoints.map(wp => ({
        id: wp.id ?? crypto.randomUUID(),
        name: wp.name,
        altitude: wp.altitude ?? wp.altitudeFt ?? null,
        altitudeReference: wp.altitudeReference ?? null,
        qnh: waypointQnh(wp.qnh),
        x: wp.x,
        y: wp.y,
        legDistance: null,
        cumulativeDistance: null,
        time: "--:--"
    }));
    measurement.clear();
    if (route.selectedAircraftId === null) clearAircraftSelection();
    if (profile) applyAircraftProfile(route.selectedAircraftId, profile);
    if (!selectedAircraftFilename) {
        canonicalSpeedKt = route.speedKt;
        fuelConsumption.value = route.fuelConsumptionLph ?? "";
    }
    if (route.speedUnit !== undefined) speedUnit.value = route.speedUnit;
    if (route.distanceUnit !== undefined) distanceUnit.value = route.distanceUnit;
    reverseRoute.checked = route.reverseRoute ?? false;
    includeReturnFuel.checked = route.includeReturnFuel ?? false;
    routeTimer = timerConfiguration(effectiveRouteOrder(waypoints, reverseRoute.checked), route);
    windDirection.value = route.windDirectionTrueDeg ?? 0;
    canonicalWindSpeedKt = route.windSpeedKt ?? 0;
    magneticDeclination.value = route.magneticDeclinationDeg ?? 0;
    if (typeof calculationSources !== "undefined") {
        for (const key of ["windDirectionTrueDeg", "windSpeedKt", "magneticDeclinationDeg", "includeReturnFuel"])
            calculationSources[key] = route[key] === undefined ? "Valeur par défaut pour route ancienne (0 / désactivé)" : "Valeur du fichier route";
        if (!selectedAircraftFilename) {
            calculationSources.speedKt = "Valeur du fichier route";
            calculationSources.fuelConsumptionLph = route.fuelConsumptionLph === undefined ? "Non renseignée — aucun défaut" : "Valeur du fichier route";
        }
    }
    syncSpeedControls();
    routeName.value = route.name;
    calculateNavigation();
    updateWaypointList();
    drawOverlay();
    await centerRouteViewport({ waitForMap: true });
    routeStorageStatus.textContent = aircraftWarning;
    status.textContent = 'Route "' + route.name + '" chargée';
}));

deleteRouteButton.addEventListener("click", () => routeAction(async () => {
    const filename = savedRoutes.value;
    if (!filename) throw new Error("Choisis une route à supprimer");
    const name = savedRoutes.selectedOptions[0].textContent;
    if (!window.confirm('Supprimer la route "' + name + '" ?')) return;
    await routeRequest("/api/routes/" + encodeURIComponent(filename), { method: "DELETE" });
    if (routeName.value.trim() === name) routeName.value = "";
    await updateSavedRouteList("");
    status.textContent = 'Route "' + name + '" supprimée';
}));

savedRoutes.addEventListener("change", () => {
    if (savedRoutes.value) routeName.value = savedRoutes.selectedOptions[0].textContent;
});

// Temporary migration only: never write to or remove legacy browser storage.
async function importRoutes(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error("Fichier d'import invalide");
    }
    const entries = data.format === "mynavai-route"
        ? [[data.name, data]]
        : Object.entries(data);
    if (entries.length > 2000) throw new Error("Trop de routes dans cet import");
    let imported = 0, skipped = 0;
    const errors = [];
    for (const [name, legacy] of entries) {
        try {
            const route = legacy?.format ? legacy : {
                format: "mynavai-route",
                version: 1,
                name,
                map: legacy?.map,
                page: legacy?.page,
                speedKt: legacy?.speed,
                ...(legacy?.fuelConsumptionLph !== undefined ? { fuelConsumptionLph: legacy.fuelConsumptionLph } : {}),
                windDirectionTrueDeg: legacy?.windDirectionTrueDeg ?? 0,
                windSpeedKt: legacy?.windSpeedKt ?? 0,
                magneticDeclinationDeg: legacy?.magneticDeclinationDeg ?? 0,
                waypoints: Array.isArray(legacy?.waypoints) ? legacy.waypoints.map(wp => ({
                    name: wp?.name, altitude: wp?.altitude ?? wp?.altitudeFt ?? null,
                    altitudeReference: wp?.altitudeReference ?? null, qnh: waypointQnh(wp?.qnh), x: wp?.x, y: wp?.y
                })) : null
            };
            const result = await persistRoute(route);
            if (result) imported++;
            else skipped++;
        } catch (error) {
            errors.push(name + " : " + error.message);
        }
    }
    migrationStatus.textContent = imported + " importée(s), " + skipped + " ignorée(s), " +
        errors.length + " en erreur. Les données d'origine sont conservées. " + errors.join(" ; ");
    await updateSavedRouteList();
}

importBrowserRoutes.addEventListener("click", () => routeAction(async () => {
    const raw = localStorage.getItem(LEGACY_ROUTE_STORAGE_KEY);
    if (!raw) {
        migrationStatus.textContent = "Aucune ancienne route sur cette adresse. Pour une autre adresse ou un autre port, exporte puis importe le JSON (voir CODEX.md).";
        return;
    }
    await importRoutes(JSON.parse(raw));
}));

importRouteFile.addEventListener("change", () => routeAction(async () => {
    const file = importRouteFile.files[0];
    try {
        if (!file) return;
        if (file.size > 1024 * 1024) throw new Error("Fichier d'import trop volumineux (maximum 1 Mio)");
        await importRoutes(JSON.parse(await file.text()));
    } finally {
        importRouteFile.value = "";
    }
}));

// Aircraft profiles are independent of route snapshots; reuse the route API diagnostics.
const savedAircraft = document.getElementById("savedAircraft");
const aircraftName = document.getElementById("aircraftName");
const aircraftRegistration = document.getElementById("aircraftRegistration");
const emptyWeightKg = document.getElementById("emptyWeightKg");
const fuelReserveL = document.getElementById("fuelReserveL");
const taxiFuelReserveL = document.getElementById("taxiFuelReserveL");
const maxTakeoffWeightKg = document.getElementById("maxTakeoffWeightKg");
const aircraftStorageStatus = document.getElementById("aircraftStorageStatus");
let selectedAircraftFilename = "";
let aircraftBusy = false;
for (const control of [emptyWeightKg, fuelReserveL, taxiFuelReserveL, maxTakeoffWeightKg])
    control.addEventListener("input", calculateNavigation);

function clearAircraftSelection() {
    selectedAircraftFilename = "";
    savedAircraft.value = "";
    aircraftName.value = "";
    aircraftRegistration.value = "";
    emptyWeightKg.value = "";
    fuelReserveL.value = "";
    taxiFuelReserveL.value = "";
    maxTakeoffWeightKg.value = "";
    aircraftStorageStatus.textContent = "Réglages de navigation indépendants d'un avion enregistré.";
    if (typeof calculationSources !== "undefined") {
        for (const key of ["speedKt", "fuelConsumptionLph"]) calculationSources[key] = "Réglage manuel conservé";
        for (const key of ["fuelReserveL", "taxiFuelReserveL"]) calculationSources[key] = "Non renseignée — aucun défaut";
    }
}

async function refreshAircraftList() {
    const data = await routeRequest("/api/aircraft");
    savedAircraft.replaceChildren(new Option("Aucun avion sélectionné", ""));
    for (const item of data.aircraft) {
        const label = item.name + (item.registration ? ` (${item.registration})` : "");
        savedAircraft.add(new Option(label, item.filename));
    }
    savedAircraft.value = selectedAircraftFilename;
    aircraftStorageStatus.textContent = data.warnings.join(" ");
}

async function aircraftAction(action) {
    if (aircraftBusy || routeBusy) { savedAircraft.value = selectedAircraftFilename; return; }
    aircraftBusy = true;
    const controls = [savedAircraft, aircraftName, aircraftRegistration, aircraftSpeed, fuelConsumption,
        emptyWeightKg, fuelReserveL, taxiFuelReserveL, maxTakeoffWeightKg,
        windDirection, windSpeed, magneticDeclination,
        distanceUnit, speedUnit, baseFactor,
        ...["newAircraft", "saveAircraft", "deleteAircraft", "loadRoute", "saveRoute"].map(id => document.getElementById(id))];
    controls.forEach(control => { control.disabled = true; });
    aircraftStorageStatus.className = "";
    try { await action(); }
    catch (error) {
        savedAircraft.value = selectedAircraftFilename;
        aircraftStorageStatus.textContent = error.message;
        aircraftStorageStatus.className = "error";
    } finally {
        aircraftBusy = false;
        controls.forEach(control => { control.disabled = false; });
    }
}

savedAircraft.addEventListener("change", () => aircraftAction(async () => {
    const filename = savedAircraft.value;
    if (!filename) { clearAircraftSelection(); return; }
    const profile = await routeRequest("/api/aircraft/" + encodeURIComponent(filename));
    applyAircraftProfile(filename, profile);
    syncSpeedControls();
    calculateNavigation();
    updateWaypointList();
    aircraftStorageStatus.textContent = "Avion chargé. Modifications enregistrées uniquement avec Enregistrer.";
}));

// Selection and canonical performance only: callers synchronize units and recalculate.
function applyAircraftProfile(filename, profile) {
    selectedAircraftFilename = filename;
    if (!Array.from(savedAircraft.options).some(option => option.value === filename))
        savedAircraft.add(new Option(profile.name, filename));
    savedAircraft.value = filename;
    aircraftName.value = profile.name;
    aircraftRegistration.value = profile.registration;
    canonicalSpeedKt = profile.speedKt;
    fuelConsumption.value = profile.fuelConsumptionLph;
    emptyWeightKg.value = profile.emptyWeightKg ?? "";
    fuelReserveL.value = profile.fuelReserveL ?? "";
    taxiFuelReserveL.value = profile.taxiFuelReserveL ?? "";
    maxTakeoffWeightKg.value = profile.maxTakeoffWeightKg ?? "";
    aircraftStorageStatus.textContent = "Avion chargé.";
    if (typeof calculationSources !== "undefined") {
        for (const key of ["speedKt", "fuelConsumptionLph", "fuelReserveL", "taxiFuelReserveL"])
            calculationSources[key] = profile[key] === undefined ? "Absente du profil — aucun défaut" : `Profil avion : ${profile.name}`;
    }
}

document.getElementById("newAircraft").addEventListener("click", () => aircraftAction(async () => {
    clearAircraftSelection(); // Keep current speed/consumption as the new profile's initial settings.
    calculateNavigation();
}));

document.getElementById("saveAircraft").addEventListener("click", () => aircraftAction(async () => {
    const optionalNonNegative = (input, label) => {
        if (String(input.value).trim() === "") return undefined;
        const value = Number(input.value);
        if (!Number.isFinite(value) || value < 0)
            throw new Error(`${label} : nombre fini positif ou nul requis`);
        return value;
    };
    const profile = { format: "MyNavAI-aircraft", version: 1,
        name: aircraftName.value.trim(), registration: aircraftRegistration.value.trim(),
        speedKt: speedToKt(Number(aircraftSpeed.value), speedUnit.value),
        fuelConsumptionLph: Number(fuelConsumption.value),
        ...Object.fromEntries([
            ["emptyWeightKg", optionalNonNegative(emptyWeightKg, "Poids à vide")],
            ["fuelReserveL", optionalNonNegative(fuelReserveL, "Réserve de carburant")],
            ["taxiFuelReserveL", optionalNonNegative(taxiFuelReserveL, "Réserve de roulage")],
            ["maxTakeoffWeightKg", optionalNonNegative(maxTakeoffWeightKg, "Poids maximum au décollage")]
        ].filter(([, value]) => value !== undefined)) };
    if (!profile.name) throw new Error("Donne un nom / type à l'avion");
    if (!Number.isFinite(profile.speedKt) || profile.speedKt <= 0) throw new Error("Vitesse : nombre fini strictement positif requis");
    if (!isValidFuelConsumption(profile.fuelConsumptionLph)) throw new Error("Consommation : nombre fini strictement positif requis");
    const result = await routeRequest("/api/aircraft" + (selectedAircraftFilename ? "/" + encodeURIComponent(selectedAircraftFilename) : ""), {
        method: selectedAircraftFilename ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(profile)
    });
    selectedAircraftFilename = result.filename;
    aircraftName.value = result.name;
    aircraftRegistration.value = result.registration;
    await refreshAircraftList();
    aircraftStorageStatus.textContent = "Avion enregistré.";
}));

document.getElementById("deleteAircraft").addEventListener("click", () => aircraftAction(async () => {
    if (!selectedAircraftFilename) throw new Error("Choisis un avion à supprimer");
    if (!window.confirm(`Supprimer l'avion « ${aircraftName.value} » ?`)) return;
    await routeRequest("/api/aircraft/" + encodeURIComponent(selectedAircraftFilename), { method: "DELETE" });
    clearAircraftSelection();
    calculateNavigation();
    await refreshAircraftList();
    aircraftStorageStatus.textContent = "Avion supprimé. Réglages actuels et routes conservés.";
}));

function prefillNavLogWeather() {
    const endpoints = getEffectiveWaypoints();
    const locations = routeWeatherLocations();
    for (const [selector, endpoint] of [[".printAtisDeparture", endpoints[0]], [".printAtisArrival", endpoints.at(-1)]]) {
        const row = document.querySelector(`${selector} .atisWriting`);
        if (!row) continue;
        const { fields, station } = navLogEndpointWeather(locations, weatherSnapshot, endpoint?.name);
        const atis = typeof atisMetadataForAerodrome === "function" ? atisMetadataForAerodrome(siaModel, station) : null;
        const phone = atis?.phone?.replaceAll(" ", " ");
        row.cells[0].textContent = station ? [`ATIS (${station})`, phone && `☎ ${phone}`].filter(Boolean).join("\n") : "ATIS";
        for (const [index, field] of [[2, "time"], [6, "dewPoint"], [7, "wind"], [8, "visibility"], [9, "temperature"], [10, "qnh"]]) {
            row.cells[index].textContent = fields[field];
            row.cells[index].title = fields[field] && station ? `METAR ${station}` : "";
        }
    }
}

function prepareNavigationSheet() {
    calculateNavigation();
    if (typeof prefillNavLogWeather === "function") prefillNavLogWeather();
    document.getElementById("printReturnRoute").hidden = !reverseRoute.checked;
    document.getElementById("printAircraftRegistration").textContent = aircraftRegistration.value.trim();
    document.getElementById("printRegistrationBlock").hidden = !selectedAircraftFilename || !aircraftRegistration.value.trim();
    const fuelPlanText = document.getElementById("fuelPlanDisplay").textContent.replace(/^Devis carburant : /, "");
    document.getElementById("printFuelPlanBlock").hidden = !fuelPlanText;
    document.getElementById("printFuelPlan").textContent = fuelPlanText;
    const passengerDisplay = document.getElementById("passengerWeightDisplay");
    const passengerText = passengerDisplay.textContent.replace(/^Poids disponible passagers : /, "");
    const printPassengerBlock = document.getElementById("printPassengerWeightBlock");
    const printPassenger = document.getElementById("printPassengerWeight");
    printPassengerBlock.hidden = passengerDisplay.hidden || !passengerText;
    printPassenger.textContent = printPassengerBlock.hidden ? "" : passengerText;
    printPassenger.className = passengerDisplay.className === "danger" ? "danger" : "";
    const effectiveWaypoints = getEffectiveWaypoints();
    const sheet = buildNavigationSheetWithUnits({
        name: routeName.value,
        speedKt: canonicalSpeedKt,
        fuelConsumptionLph: Number(fuelConsumption.value),
        windDirectionTrueDeg: windDirection.value,
        windSpeedKt: canonicalWindSpeedKt,
        magneticDeclinationDeg: Number(magneticDeclination.value),
        waypoints: effectiveWaypoints,
        distanceUnit: distanceUnit.value,
        speedUnit: speedUnit.value,
        totalDistance: totalDistanceElement.textContent,
        totalTime: totalTimeElement.textContent,
        totalFuel: totalFuelElement.textContent
    }, formatFlightTime);
    const siaPresentation = typeof siaModel !== "undefined" && siaModel &&
        typeof navLogRadioAndAirspace === "function"
        ? navLogRadioAndAirspace(siaModel, effectiveWaypoints, siaNavLogAnalysis)
        : { waypointRadio: effectiveWaypoints.map(() => []), legRadio: [], legAirspace: [] };
    const { waypointRadio, legRadio, legAirspace } = siaPresentation;
    const airspaceLegend = document.getElementById("printAirspaceLegend");
    if (airspaceLegend) airspaceLegend.hidden = !legAirspace.some(entries => entries?.some(entry => entry.endsWith(" *")));
    const radioCell = index => [...new Set(waypointRadio[index] ?? [])].join("\n");
    for (const [id, text] of Object.entries({
        printRouteName: sheet.name, printSpeed: sheet.speed,
        printNavigationType: includeReturnFuel.checked ? "ALLER-RETOUR" : "ALLER SIMPLE",
        printMagneticDeclination: sheet.magneticDeclination,
        printFuel: sheet.totalFuel
    })) document.getElementById(id).textContent = text;
    renderWindIndicator(document.getElementById("printWind"),
        document.getElementById("printWindArrow"), document.getElementById("printWindRotation"),
        document.getElementById("printWindText"), sheet.windIndicator);
    document.getElementById("printLeftLegDistanceUnit").textContent = sheet.distanceUnit;
    const body = document.getElementById("printWaypointRows");
    body.replaceChildren();
    for (const [index, values] of sheet.rows.entries()) {
        const row = document.createElement("tr");
        row.className = "navigationWaypointRow";
        const waypointValues = [values[0], values[1], "F", "A", radioCell(index),
            `${values[2]} (${formatWaypointQnh(effectiveWaypoints[index].qnh)})`, values[10], values[11]];
        waypointValues.forEach((value, cellIndex) => {
            const cell = document.createElement("td");
            cell.textContent = value;
            if (cellIndex === 1) {
                cell.colSpan = 3;
                cell.className = "navigationWaypointName";
            }
            if (cellIndex === 2) cell.className = "navigationHandwritingCell navigationFtaCell";
            if (cellIndex === 3) cell.className = "navigationHandwritingCell navigationAtaCell";
            if (cellIndex === 4) cell.className = "navigationHandwritingCell navigationRadioCell";
            if (cellIndex === 5) cell.className = "navigationAltitudeCell";
            if (cellIndex === 6 || cellIndex === 7) cell.className = "navigationCompactCell";
            row.appendChild(cell);
        });
        body.appendChild(row);
        if (index < sheet.legRows.length) {
            const legRow = document.createElement("tr");
            legRow.className = "navigationLegRow";
            ["", ...sheet.legRows[index], "", "", (legRadio[index] ?? []).join("\n"),
                (legAirspace[index] ?? []).join(" · ")].forEach((value, cellIndex) => {
                const cell = document.createElement("td");
                cell.textContent = value;
                if (cellIndex === 6) cell.className = "navigationRadioCell";
                if (cellIndex === 7) cell.className = "navigationAltitudeCell";
                legRow.appendChild(cell);
            });
            body.appendChild(legRow);
        }
    }
    if (sheet.rows.length) {
        const totalRow = document.createElement("tr");
        totalRow.className = "navigationTotalRow";
        ["", "TOTAL", sheet.totalDistance, sheet.totalTime, "", "", "", ""].forEach(value => {
            const cell = document.createElement("td");
            cell.textContent = value;
            totalRow.appendChild(cell);
        });
        body.appendChild(totalRow);
    }
}

function navigationDocumentTitle() {
    if (typeof buildNavigationDocumentTitle !== "function") return "LoloNavLog";
    return buildNavigationDocumentTitle({
        waypoints: getEffectiveWaypoints(),
        registration: aircraftRegistration.value,
        resolveAerodrome: waypoint => siaModel ? endpointAerodromeRadio(siaModel, waypoint) : null
    });
}

let restorePrintDocumentTitle = null;
window.addEventListener("beforeprint", () => {
    prepareNavigationSheet();
    restorePrintDocumentTitle?.();
    restorePrintDocumentTitle = typeof setTemporaryPrintTitle === "function"
        ? setTemporaryPrintTitle(document, navigationDocumentTitle()) : null;
    if (typeof printComposer !== "undefined" && printComposer && selectedSidebarDomain === "imprimer")
        printComposer.activateNativePrint();
});
window.addEventListener("afterprint", () => {
    if (typeof printComposer !== "undefined" && printComposer) printComposer.deactivateNativePrint();
    restorePrintDocumentTitle?.();
    restorePrintDocumentTitle = null;
    document.title = typeof APPLICATION_TITLE === "string" ? APPLICATION_TITLE : "LoloNavLog";
});
document.getElementById("openPrintComposer").addEventListener("click", () => domainButtons.imprimer.click());

document.getElementById("routeName").addEventListener("input", calculateNavigation);
document.getElementById("aircraftName").addEventListener("input", calculateNavigation);

syncSpeedControls();

updateWindIndicator();

routeAction(() => updateSavedRouteList());
const waypointDrag = installWaypointDragging({ surface: mapContainer, getWaypoints: () => waypoints, getZoom: () => zoom,
    enabled: () => !!pdfPage && !calibrationMode && !dialog.open && !calibrationDialog.open,
    toPdf: event => {
        const rect = canvas.getBoundingClientRect();
        return canvasPointToPdf(event.clientX - rect.left, event.clientY - rect.top, canvasRegion, zoom);
    },
    getBounds: () => pdfPage?.getViewport({ scale: 1 }),
    preview: (id, point) => previewWaypointDrag(overlay, getEffectiveWaypoints(), id, point, zoom),
    redraw: drawOverlay,
    commit: () => { calculateNavigation(); updateWaypointList(); drawOverlay(); }
});

let pendingWheelZoom = null;
let wheelZoomRunning = false;
async function zoomMapWheel(event) {
    const target = pendingWheelZoom?.zoom ?? zoom;
    pendingWheelZoom = { zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM,
        event.deltaY < 0 ? target * ZOOM_FACTOR : target / ZOOM_FACTOR)),
        point: mapPointToPdf(event, mapContainer.getBoundingClientRect(), zoom),
        clientX: event.clientX, clientY: event.clientY };
    if (wheelZoomRunning) return;
    wheelZoomRunning = true;
    try {
        while (pendingWheelZoom) {
            await waitForRenderIdle();
            const request = pendingWheelZoom;
            pendingWheelZoom = null;
            if (!request) continue;
            if (request.zoom === zoom || waypointDrag.isActive()) continue;
            zoom = request.zoom;
                    await renderMap({ cursorAnchor: request });
        }
    } finally { wheelZoomRunning = false; }
}
window.addEventListener('pointerdown', () => { pendingWheelZoom = null; }, true);
window.addEventListener('keydown', event => { if (event.key === 'Escape') pendingWheelZoom = null; });

installMapInteraction({ surface: mapContainer, viewer,
    measurement, measureButton: document.getElementById('mapMeasure'),
    menu: document.getElementById('mapContextMenu'),
    createButton: document.getElementById('mapCreateWaypoint'), waypointDrag,
    enabled: () => !!pdfPage && !calibrationMode && !dialog.open && !calibrationDialog.open,
    toPdf: event => mapPointToPdf(event, mapContainer.getBoundingClientRect(), zoom),
    zoomWheel: zoomMapWheel, createWaypoint: createWaypointAt });

// Named filter profiles persist only logical user choices. Renderer/tile state stays transient.
const pdfFilterProfileName = document.getElementById("pdfFilterProfileName");
const savedPdfFilterProfiles = document.getElementById("savedPdfFilterProfiles");
const pdfFilterProfileStatus = document.getElementById("pdfFilterProfileStatus");
function pdfFilterStateSnapshot() {
    const state = currentPdfFilters();
    return { masters: { ...state.masters }, subgroups: { ...state.subgroups },
        fills: { ...state.fills }, strokes: { ...state.strokes }, text: { ...state.text } };
}
function applyPdfFilterState(savedState, rerender = true) {
    if (!savedState || typeof savedState !== "object") return;
    for (const [family, control] of Object.entries(pdfFilterControls)) {
        if (typeof savedState.masters?.[family] === "boolean") control.checked = savedState.masters[family];
        for (const subgroup of pdfSubgroupsByFamily[family]) pdfSubfilterControls[subgroup].disabled = !control.checked;
    }
    for (const [group, control] of Object.entries(pdfSubfilterControls))
        if (typeof savedState.subgroups?.[group] === "boolean") control.checked = savedState.subgroups[group];
    if (!pdfDetailedFilterState) pendingPdfFilterProfileState = structuredClone(savedState);
    else {
        for (const kind of ["fills", "strokes", "text"]) {
            for (const [color, control] of pdfColorControls[kind]) {
                if (typeof savedState[kind]?.[color] !== "boolean") continue;
                control.checked = savedState[kind][color];
                pdfDetailedFilterState[kind][color] = control.checked;
            }
        }
        currentPdfFilters();
    }
    if (rerender) rerenderPdfFilters();
}
async function pdfFilterProfileRequest(url, options) {
    const response = await fetch(url, options), body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "Erreur de filtre PDF");
    return body;
}
function setPdfFilterProfileStatus(message, error = false) {
    pdfFilterProfileStatus.textContent = message;
    pdfFilterProfileStatus.classList.toggle("error", error);
}
async function refreshPdfFilterProfiles(selected = savedPdfFilterProfiles.value) {
    const result = await pdfFilterProfileRequest("/api/pdf-filter-profiles");
    savedPdfFilterProfiles.replaceChildren(new Option("Aucun filtre sélectionné", ""));
    for (const profile of result.profiles) savedPdfFilterProfiles.add(new Option(profile.name, profile.filename));
    savedPdfFilterProfiles.value = result.profiles.some(profile => profile.filename === selected) ? selected : "";
    return result;
}
async function savePdfFilterProfile() {
    const name = pdfFilterProfileName.value.trim();
    if (!name) throw new Error("Saisissez un nom de filtre PDF.");
    const result = await pdfFilterProfileRequest("/api/pdf-filter-profiles", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile: {
            format: "mynavai-pdf-filter-profile", version: 1, name, filterState: pdfFilterStateSnapshot() } }) });
    await refreshPdfFilterProfiles(result.filename);
    setPdfFilterProfileStatus(`Filtre « ${result.name} » sauvegardé.`);
}
async function loadPdfFilterProfile() {
    const filename = savedPdfFilterProfiles.value;
    if (!filename) throw new Error("Sélectionnez un filtre PDF.");
    const profile = await pdfFilterProfileRequest(`/api/pdf-filter-profiles/${encodeURIComponent(filename)}`);
    applyPdfFilterState(profile.filterState);
    pdfFilterProfileName.value = profile.name;
    setPdfFilterProfileStatus(`Filtre « ${profile.name} » chargé.`);
}
async function updatePdfFilterProfile() {
    const filename = savedPdfFilterProfiles.value;
    if (!filename) throw new Error("Sélectionnez un filtre PDF.");
    const name = savedPdfFilterProfiles.selectedOptions[0].textContent;
    const result = await pdfFilterProfileRequest(`/api/pdf-filter-profiles/${encodeURIComponent(filename)}`, { method: "PUT",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile: {
            format: "mynavai-pdf-filter-profile", version: 1, name, filterState: pdfFilterStateSnapshot() } }) });
    pdfFilterProfileName.value = result.name;
    setPdfFilterProfileStatus(`Filtre « ${result.name} » mis à jour.`);
}
async function deletePdfFilterProfile() {
    const filename = savedPdfFilterProfiles.value;
    if (!filename) throw new Error("Sélectionnez un filtre PDF.");
    const name = savedPdfFilterProfiles.selectedOptions[0].textContent;
    await pdfFilterProfileRequest(`/api/pdf-filter-profiles/${encodeURIComponent(filename)}`, { method: "DELETE" });
    await refreshPdfFilterProfiles();
    setPdfFilterProfileStatus(`Filtre « ${name} » supprimé.`);
}
function profileAction(action) { return () => action().catch(error => setPdfFilterProfileStatus(error.message, true)); }
document.getElementById("savePdfFilterProfile").addEventListener("click", profileAction(savePdfFilterProfile));
document.getElementById("loadPdfFilterProfile").addEventListener("click", profileAction(loadPdfFilterProfile));
document.getElementById("updatePdfFilterProfile").addEventListener("click", profileAction(updatePdfFilterProfile));
document.getElementById("deletePdfFilterProfile").addEventListener("click", profileAction(deletePdfFilterProfile));
refreshPdfFilterProfiles().catch(error => setPdfFilterProfileStatus(error.message, true));

// Printing composes the existing document DOMs; it does not own any planner data.
function printContextKey() {
    return JSON.stringify({ route: waypoints.map(wp => [wp.id, wp.name, wp.x, wp.y, wp.altitude, wp.altitudeReference, wp.qnh]),
        routeName: routeName.value, reverse: reverseRoute.checked, timer: routeTimer,
        aircraft: [selectedAircraftFilename, aircraftName.value, aircraftRegistration.value, canonicalSpeedKt,
            fuelConsumption.value, emptyWeightKg.value, fuelReserveL.value, taxiFuelReserveL.value, maxTakeoffWeightKg.value],
        units: [distanceUnit.value, speedUnit.value], wind: [windDirection.value, canonicalWindSpeedKt, magneticDeclination.value],
        returnFuel: includeReturnFuel.checked, calibration: calibrationDocument,
        weather: weatherSnapshot, sources: calculationSources, map: printMapContext?.plan,
        activeFilter: pdfFilterStateSnapshot() });
}

async function buildComposedMap(item) {
    await waitForRenderIdle();
    if (!pdfPage || !printMapContext) throw new Error("Carte indisponible. Ouvrez la carte avant de préparer son impression.");
    getPdfOperatorAnalysis();
    const plan = { ...printMapContext.plan, transform: [...printMapContext.plan.transform] };
    let operationsFilter = getCurrentPdfOperationsFilter();
    if (item.profile) {
        const response = await fetch(`/api/pdf-filter-profiles/${encodeURIComponent(item.profile.filename)}`);
        if (response.status === 404) {
            const error = new Error("Le profil de filtre a été supprimé."); error.missingProfile = true; throw error;
        }
        const profile = await response.json();
        if (!response.ok) throw new Error(profile.error || "Profil de filtre indisponible.");
        // Build a private logical state. Do not apply it to controls, tiles or saved JSON.
        const printState = createDetailedPdfFilterState(pdfOperatorAnalysis);
        for (const kind of Object.keys(printState))
            for (const [key, enabled] of Object.entries(profile.filterState[kind] || {}))
                if (Object.hasOwn(printState[kind], key)) printState[kind][key] = enabled;
        operationsFilter = createDetailedPdfOperationsFilter(pdfOperatorAnalysis, printState);
    }
    const viewport = pdfPage.getViewport({ scale: plan.zoom });
    const canvas = await renderVisibleMap({ page: pdfPage, plan, operationsFilter,
        overlayCopy: printOverlayCopy(overlay, plan), mapWidth: Math.floor(viewport.width), mapHeight: Math.floor(viewport.height) });
    const title = `NAVIGATION — ${routeName.value.trim() || "Route sans nom"}` +
        (reverseRoute.checked ? " — ROUTE RETOUR" : "") + (item.profile ? ` — Filtre « ${item.profile.name} »` : "");
    const node = buildMapPrintDocument(canvas, plan, title);
    canvas.width = canvas.height = 0;
    return node;
}

printComposer = installPrintComposer({ getKey: printContextKey, getPrintTitle: navigationDocumentTitle,
    listProfiles: () => pdfFilterProfileRequest("/api/pdf-filter-profiles"), builders: {
        async navlog() {
            if (!waypoints.length) throw new Error("Aucun waypoint. Préparez une route ou retirez le NavLog.");
            await ensureSiaLoaded();
            if (weatherPending) await weatherPending;
            prepareNavigationSheet();
            return document.getElementById("navigationPrintSheet").cloneNode(true);
        },
        weather() {
            const node = document.createElement("section"); node.className = "printWeather";
            const heading = document.createElement("h1"); heading.textContent = "MÉTÉO METAR / TAF"; node.appendChild(heading);
            const weatherStatus = document.createElement("div"), cards = document.createElement("div");
            node.append(weatherStatus, cards);
            renderRouteWeather(routeWeatherLocations(), { status: weatherStatus, cards });
            if (!cards.querySelector("pre")) throw new Error("Aucune donnée METAR / TAF disponible pour la route. Actualisez la météo ou retirez ce document.");
            return node;
        },
        notam() {
            const filtered = notamResult
                ? applyLocalNotamFilters(notamResult, readNotamFilterControls(), notamFilterContext())
                : null;
            return buildNotamPrintDocument(document, { evaluations: filtered?.visible || [], stale: notamResultStale,
                emptyMessage: notamResult ? "Aucun NOTAM correspondant aux filtres actifs." : "Aucun briefing NOTAM chargé." });
        },
        aircraft() {
            const optional = (input, unit) => String(input.value).trim() === "" ? "Non renseigné" : `${input.value} ${unit}`;
            return buildAircraftPrintSummary(document, selectedAircraftFilename ? {
                "Nom / type": aircraftName.value, "Immatriculation": aircraftRegistration.value,
                "Vitesse vraie (TAS)": `${formatEditableNumber(speedFromKt(canonicalSpeedKt, speedUnit.value))} ${speedUnit.value}`,
                "Consommation horaire": optional(fuelConsumption, "L/h"), "Poids à vide": optional(emptyWeightKg, "kg"),
                "Réserve carburant": optional(fuelReserveL, "L"), "Réserve roulage": optional(taxiFuelReserveL, "L"),
                "Poids maximum au décollage": optional(maxTakeoffWeightKg, "kg")
            } : null);
        },
        map: buildComposedMap, profile: buildComposedMap,
        calculations() {
            calculateNavigation();
            renderCalculationWorksheet(document.getElementById("calculationWorksheet"), currentCalculationModel);
            return document.getElementById("calculationWorksheet").cloneNode(true);
        }
    }
});
document.getElementById("refreshPrintWeather").addEventListener("click", async () => {
    const button = document.getElementById("refreshPrintWeather"); button.disabled = true;
    try { await ensureSiaLoaded(); await loadRouteWeather(true); await printComposer.refresh({ force: true }); }
    catch (error) { document.getElementById("printCompositionStatus").textContent = `Météo : ${error.message}`; }
    finally { button.disabled = false; }
});
for (const control of [aircraftRegistration, savedAircraft]) control.addEventListener("input", () => printComposer.invalidate());
for (const control of [...Object.values(pdfFilterControls), ...Object.values(pdfSubfilterControls)])
    control.addEventListener("change", () => printComposer.invalidate());
for (const id of ["pdfFillColors", "pdfStrokeColors", "pdfTextColors"])
    document.getElementById(id).addEventListener("change", () => printComposer.invalidate());
// Independent startup read; does not apply any profile or change navigation inputs.
refreshAircraftList().catch(error => { aircraftStorageStatus.textContent = error.message; });

mapLoadPromise = loadMap().catch(error => {
    console.error(error);
    status.textContent = "ERREUR — F12 > Console";
});

window.MyNavAISiaDiagnostics = {
    status: () => siaModel ? serializeSiaStatus(siaModel) : { state: siaLoadPromise ? "loading" : "unloaded" },
    routeAnalysis: () => siaNavLogAnalysis,
    boundaryGeoJson: identity => siaModel ? boundaryGeoJson(siaModel.boundaries.find(part => part.source?.uid === String(identity))) : null,
    reload: () => ensureSiaLoaded({ reload: true })
};
