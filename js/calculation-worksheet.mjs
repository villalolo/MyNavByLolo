import { buildNavigationSheetWithUnits, formatFuelLiters, formatEditableNumber, distanceFromNM,
    speedFromKt, baseFactorFromSpeed } from "./navigation-sheet.mjs";
import { FUEL_MARGIN_FACTOR, FUEL_DENSITY_KG_PER_L, formatFuelPlan, formatAvailablePassengerWeightKg } from "./fuel-plan.mjs";
import { APPLICATION_TITLE } from "./document-title.mjs";

const number = (value, digits = 4) => Number.isFinite(value) ? formatEditableNumber(value, digits) : "—";
const close = (a, b) => a === b || (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));

// Read the authoritative, already calculated effective route. No navigation is solved here.
export function buildCalculationWorksheet(options, formatFlightTime) {
    const sheet = buildNavigationSheetWithUnits(options, formatFlightTime);
    // F3: Fb = 60 / displayed TAS (min/NM for kt, min/km for km/h, as in AIRCRAFT);
    // Fv = leg ETE minutes / leg distance in the selected distance unit (as the printed Fv moyen).
    const distanceUnit = options.distanceUnit || "NM", speedUnit = options.speedUnit || "kt";
    const displayedSpeed = speedFromKt(options.speedKt, speedUnit);
    const baseFactor = baseFactorFromSpeed(displayedSpeed);
    const baseFactorUnit = speedUnit === "km/h" ? "min/km" : "min/NM";
    const legs = options.waypoints.slice(1).map((end, index) => {
        const start = options.waypoints[index];
        const distance = Number.isFinite(end.legDistance) ? distanceFromNM(end.legDistance, distanceUnit) : NaN;
        const minutes = Number.isFinite(end.legTimeHours) ? end.legTimeHours * 60 : NaN;
        const windFactor = Number.isFinite(minutes) && minutes >= 0 && distance > 0 ? minutes / distance : null;
        return { start, end, distanceNM: end.legDistance, timeHours: end.legTimeHours,
            fuelL: end.legFuelLiters, trueTrack: start.trueTrack, trueHeading: start.trueHeading,
            magneticHeading: start.magneticHeading, groundSpeedKt: start.groundSpeedKt,
            wind: start.windCalculation, baseFactor, windFactor, legMinutes: minutes, legDistanceInUnit: distance,
            display: { rv: sheet.rows[index][3], cv: sheet.rows[index][4],
                cm: sheet.rows[index][5], gs: sheet.rows[index][6], distance: sheet.rows[index + 1][7],
                ete: sheet.rows[index + 1][9], fuel: formatFuelLiters(end.legFuelLiters),
                fb: baseFactor === null ? "—" : `${baseFactor.toFixed(3)} ${baseFactorUnit}`,
                fv: windFactor === null ? "—" : `${windFactor.toFixed(3)} min/${distanceUnit}` } };
    });
    const last = options.waypoints.at(-1);
    const checks = [];
    for (const [key, totalKey, label] of [["distanceNM", "cumulativeDistance", "distance"],
        ["timeHours", "cumulativeTimeHours", "temps"], ["fuelL", "cumulativeFuelLiters", "carburant"]]) {
        if (legs.length && legs.every(leg => Number.isFinite(leg[key])) && Number.isFinite(last?.[totalKey]))
            checks.push({ label, ok: close(legs.reduce((sum, leg) => sum + leg[key], 0), last[totalKey]) });
    }
    const fp = options.fuelContext;
    if (Number.isFinite(last?.cumulativeDistance) && options.nmPerPdfUnit)
        checks.push({ label: "affichage distance NavLog", ok: options.totalDistance === `${distanceFromNM(last.cumulativeDistance, options.distanceUnit).toFixed(1)} ${options.distanceUnit}` });
    if (Number.isFinite(last?.cumulativeTimeHours) && options.nmPerPdfUnit)
        checks.push({ label: "affichage temps NavLog", ok: options.totalTime === formatFlightTime(last.cumulativeTimeHours * 3600).replace(/^\+/, "") });
    if (last) checks.push({ label: "affichage carburant navigation", ok: options.totalFuel === formatFuelLiters(last.cumulativeFuelLiters) });
    if (fp?.plan) checks.push({ label: "devis carburant", ok: options.fuelPlanText === formatFuelPlan(fp.plan) });
    if (Number.isFinite(options.massContext?.availableWeightKg)) checks.push({ label: "disponible équipage + bagages",
        ok: options.massContext.availableWeightText === formatAvailablePassengerWeightKg(options.massContext.availableWeightKg) });
    return { ...options, sheet, legs, checks, displayedSpeed, speedUnit, baseFactorUnit };
}

export function renderCalculationWorksheet(container, model) {
    const doc = container.ownerDocument;
    const node = (tag, text, parent, className) => {
        const element = doc.createElement(tag);
        if (text !== undefined) element.textContent = text;
        if (className) element.className = className;
        parent.appendChild(element);
        return element;
    };
    const block = (title, parent = container, printSection = "navigation") => {
        const section = node("section", undefined, parent, "calculationBlock");
        section.dataset.calculationPrintSection = printSection;
        node("h2", title, section);
        return section;
    };
    const table = section => {
        const table = node("table", undefined, section, "calculationTable");
        const head = node("tr", undefined, node("thead", undefined, table));
        for (const title of ["Donnée / calcul", "Méthode et valeurs", "Résultat"]) node("th", title, head);
        return node("tbody", undefined, table);
    };
    const row = (body, label, method, result) => {
        const tr = node("tr", undefined, body);
        node("th", label, tr).scope = "row";
        node("td", method, tr);
        node("td", result, tr, "calculationResult");
    };
    const origin = key => model.sources?.[key] || "Réglage courant";
    container.replaceChildren();
    const navigationNode = (tag, text, className) => {
        const element = node(tag, text, container, className);
        element.dataset.calculationPrintSection = "navigation";
        return element;
    };
    navigationNode("h1", "CALCULS DE NAVIGATION");
    navigationNode("p", `${model.sheet.name} · ${model.waypoints.map(wp => wp.name).join(" → ") || "Aucun waypoint"}`);
    navigationNode("p", `Avion : ${model.aircraftLabel || "Aucun profil sélectionné"} · TAS : ${model.sheet.speed} · Vent FROM : ${model.sheet.wind} · DM : ${model.sheet.magneticDeclination}`);
    navigationNode("p", "Résultats issus du moteur LoloNavLog. Les substitutions sont arrondies pour la lecture ; le moteur et les totaux conservent la pleine précision. Les caps, VS, distances et ETE utilisent les formats du NavLog.", "calculationNote");
    const inputs = table(block("Données actuelles"));
    row(inputs, "TAS", origin("speedKt"), model.sheet.speed);
    row(inputs, "Vent FROM / vitesse", `${origin("windDirectionTrueDeg")} / ${origin("windSpeedKt")}`, model.sheet.wind);
    row(inputs, "Déclinaison", `${origin("magneticDeclinationDeg")} ; Est positif, Ouest négatif`, model.sheet.magneticDeclination);
    row(inputs, "Consommation horaire", origin("fuelConsumptionLph"), model.sheet.consumption);
    row(inputs, "Échelle distance", "Calibration active · NM par unité PDF à l’échelle 1", number(model.nmPerPdfUnit, 8));
    if (!model.legs.length) node("p", "Ajouter au moins deux waypoints pour afficher les branches.", container);
    model.legs.forEach((leg, index) => {
        const section = block(`BRANCHE ${index + 1} — ${leg.start.name} → ${leg.end.name}`);
        section.dataset.legIndex = String(index);
        const body = table(section);
        row(body, "Distance", `hypot(Δx, Δy) × échelle = hypot(${number(leg.end.x - leg.start.x)}, ${number(leg.end.y - leg.start.y)}) × ${number(model.nmPerPdfUnit, 8)} NM`, `${leg.display.distance} ${model.sheet.distanceUnit}`);
        row(body, "Route vraie RV", `Cap initial sphérique : atan2(sin Δλ × cos φB, cos φA × sin φB − sin φA × cos φB × cos Δλ), normalisé [0°, 360°). A (${number(leg.start.latitude)}, ${number(leg.start.longitude)}) ; B (${number(leg.end.latitude)}, ${number(leg.end.longitude)})`, leg.display.rv);
        if (leg.start.geographicExtrapolated || leg.end.geographicExtrapolated)
            node("p", "Géographie extrapolée hors de la zone de contrôle de calibration.", section, "calculationNote");
        row(body, "Vent / TAS", `FROM ${number(Number(model.windDirectionTrueDeg))}°T · ${number(model.windSpeedKt)} kt ; TAS ${number(model.speedKt)} kt (unités internes)`, model.sheet.wind);
        if (leg.wind) {
            const w = leg.wind;
            row(body, "Triangle des vents", "c = (sin RV, cos RV) ; vent TO = normaliser(FROM + 180°) ; w = W × (sin TO, cos TO)", `TO ${number(w.windToDeg)}°T`);
            row(body, "Vecteurs Est / Nord", `c = (${number(w.courseEast)}, ${number(w.courseNorth)}) ; w = (${number(w.windEast)}, ${number(w.windNorth)}) kt`, "Vecteurs du moteur");
            row(body, "Vent longitudinal", "w · c = wEst × cEst + wNord × cNord ; positif = arrière", `${number(w.alongWind)} kt`);
            row(body, "Vent transversal", "wEst × cos RV − wNord × sin RV", `${number(w.crossWind)} kt`);
            row(body, "Vitesse sol VS", `|VS × c − w| = TAS ; VS = vent longitudinal + √max(0, TAS² − vent transversal²) = ${number(w.alongWind)} + √max(0, ${number(model.speedKt)}² − ${number(w.crossWind)}²)`, leg.display.gs);
            row(body, "Cap vrai CV", `a = VS × c − w = (${number(w.airEast)}, ${number(w.airNorth)}) kt ; CV = normaliser(atan2(aEst, aNord))`, leg.display.cv);
            row(body, "Correction de cap / dérive", "Correction = CV − RV, ramenée à [−180°, +180°) ; dérive = RV − CV (signe opposé)", `${number(w.correctionDeg, 2)}° / ${number(-w.correctionDeg, 2)}°`);
        } else {
            row(body, "Triangle des vents", Number.isFinite(leg.groundSpeedKt) ? "RV indisponible et vent nul : compatibilité existante VS = TAS ; caps indisponibles" : "Données indisponibles ou route non tenable : vent transversal > TAS (tolérance numérique du moteur) ou VS ≤ 0", leg.display.gs);
        }
        row(body, "Cap magnétique CM", `CM = normaliser(CV − DM) ; ${number(leg.trueHeading)}° − (${number(model.magneticDeclinationDeg)}°). DM Est positive / Ouest négative`, leg.display.cm);
        row(body, "Temps ETE", `Distance NM / VS kt = ${number(leg.distanceNM, 6)} / ${number(leg.groundSpeedKt, 6)} = ${number(leg.timeHours, 6)} h ; affichage arrondi à la seconde`, leg.display.ete);
        if (!Number.isFinite(leg.timeHours)) node("p", "ETE indisponible : le moteur ne propage plus les temps après une branche invalide.", section, "calculationNote");
        row(body, "Facteur de base Fb", `Fb = 60 / TAS = 60 / ${number(model.displayedSpeed)} ${model.speedUnit} (sans vent)`, leg.display.fb);
        row(body, "Facteur vent Fv", `Fv = ETE min / distance = ${number(leg.legMinutes, 4)} min / ${number(leg.legDistanceInUnit, 4)} ${model.sheet.distanceUnit} (avec vent)`, leg.display.fv);
        row(body, "Carburant branche", `ETE h × consommation L/h = ${number(leg.timeHours, 6)} × ${number(model.fuelConsumptionLph)}`, leg.display.fuel);
    });
    const totals = table(block("TOTAL NAVIGATION"));
    row(totals, "Distance totale", "Somme des distances non arrondies des branches", model.sheet.totalDistance);
    row(totals, "Temps total", "Somme des ETE non arrondis des branches", model.sheet.totalTime);
    row(totals, "Fv moyen", `Somme des ETE non arrondis (min) / distance totale (${model.sheet.distanceUnit}) ; même valeur que le NavLog imprimé`, model.sheet.averageWindFactor);
    row(totals, "Carburant navigation", "Temps cumulé effectif × consommation ; peut différer de l’aller du devis lorsque Route inverse est active", model.sheet.totalFuel);
    const section = block("DEVIS CARBURANT", container, "fuel");
    node("p", "L’aller suit toujours l’ordre enregistré ; le retour suit son inverse. Route inverse change la navigation affichée, pas le devis. Chaque durée est résolue par le même moteur avec le vent actuel.", section, "calculationNote");
    const fp = model.fuelContext;
    const fuel = table(section);
    if (fp) {
        const p = fp.plan;
        row(fuel, "Consommation", origin("fuelConsumptionLph"), `${number(fp.fuelConsumptionLph)} L/h`);
        row(fuel, "Carburant aller", `Durée issue de la route enregistrée × consommation = ${number(fp.outboundTimeHours, 6)} h × ${number(fp.fuelConsumptionLph)} L/h`, formatFuelLiters(p?.outboundFuelL));
        row(fuel, "Retour", `${origin("includeReturnFuel")} ; ${fp.includeReturnFuel ? `activé : durée du retour × consommation = ${number(fp.returnTimeHours, 6)} h × ${number(fp.fuelConsumptionLph)} L/h` : "désactivé : aucun carburant retour ajouté"}`, p ? formatFuelLiters(p.returnFuelL) : "—");
        row(fuel, "Roulage départ", `${origin("taxiFuelReserveL")} ; réserve existante, inchangée`, Number.isFinite(fp.taxiFuelReserveL) ? formatFuelLiters(fp.taxiFuelReserveL) : "Non renseignée — aucun défaut");
        row(fuel, "Roulage retour", fp.includeReturnFuel ? "Prévoir le retour activé : ajout fixe de 3,0 L au devis après la marge existante" : "Prévoir le retour désactivé : aucun roulage retour ajouté", p ? formatFuelLiters(p.returnTaxiFuelL) : "—");
        row(fuel, "Réserve sécurité", `${origin("fuelReserveL")} ; ajout unique en litres, jamais doublé pour le retour`, Number.isFinite(fp.fuelReserveL) ? formatFuelLiters(fp.fuelReserveL) : "Non renseignée — aucun défaut");
        row(fuel, "Marge", "Constante de l’application (valeur par défaut fixe, non saisie)", `× ${FUEL_MARGIN_FACTOR} (+5 %)`);
        row(fuel, "TOTAL CARBURANT REQUIS", `(navigation aller + navigation retour + roulage départ + réserve sécurité) × ${FUEL_MARGIN_FACTOR} + roulage retour = (${number(p?.outboundFuelL, 6)} + ${number(p?.returnFuelL, 6)} + ${number(fp.taxiFuelReserveL)} + ${number(fp.fuelReserveL)}) × ${FUEL_MARGIN_FACTOR} + ${number(p?.returnTaxiFuelL)}`, formatFuelLiters(p?.fuelDepartureL));
        row(fuel, "Masse carburant", `Densité fixe de l’application : ${FUEL_DENSITY_KG_PER_L} kg/L ; ${number(p?.fuelDepartureL, 6)} L × ${FUEL_DENSITY_KG_PER_L}`, p ? `${p.fuelMassKg.toFixed(1)} kg` : "—");
        if (!p) node("p", "Devis indisponible : durée, consommation ou réserves manquantes / invalides. Une réserve absente n’est pas remplacée par zéro.", section, "calculationNote");
        const mass = model.massContext;
        const massBody = table(block("MASSE AU DÉCOLLAGE", section, "fuel"));
        const kg = value => Number.isFinite(value) ? `${value.toFixed(1)} kg` : "Non renseignée — aucun défaut";
        row(massBody, "Masse maxi au décollage", "Valeur courante de l’appareil", kg(mass?.maxTakeoffWeightKg));
        row(massBody, "Poids à vide de l’avion", "Valeur courante de l’appareil", kg(mass?.emptyWeightKg));
        row(massBody, "Carburant retenu", "Total du devis carburant ci-dessus, marge et roulage retour inclus", formatFuelLiters(p?.fuelDepartureL));
        row(massBody, "Masse du carburant", `${number(p?.fuelDepartureL, 6)} L × ${FUEL_DENSITY_KG_PER_L} kg/L ; résultat du devis existant`, p ? kg(p.fuelMassKg) : "—");
        row(massBody, "Disponible équipage + bagages", `Masse maxi − poids à vide − masse carburant = ${number(mass?.maxTakeoffWeightKg, 6)} − ${number(mass?.emptyWeightKg, 6)} − ${number(p?.fuelMassKg, 6)} kg ; résultat partagé avec le NavLog`, Number.isFinite(mass?.availableWeightKg) ? formatAvailablePassengerWeightKg(mass.availableWeightKg) : "Indisponible");
        if (!Number.isFinite(mass?.availableWeightKg)) node("p", "Masse disponible indisponible : sélectionner un appareil et renseigner ses masses ainsi qu’un devis carburant complet.", section, "calculationNote");
    }
    const failed = model.checks.filter(check => !check.ok);
    navigationNode("p", failed.length ? `ÉCART D’AUDIT : ${failed.map(c => c.label).join(", ")}` : `Rapprochement : ${model.checks.map(c => c.label).join(", ") || "données incomplètes"}. Résultats affichés directement depuis le NavLog / l’application.`, failed.length ? "calculationError" : "calculationNote");
}

// Isolated browser-print document, like map printing; the same worksheet DOM is cloned.
export async function printCalculationWorksheet(worksheet, documentTitle = APPLICATION_TITLE) {
    const doc = worksheet.ownerDocument;
    const frame = doc.createElement("iframe");
    frame.title = "Impression des calculs";
    frame.style.cssText = "position:fixed;width:1px;height:1px;left:-10000px;border:0";
    doc.body.appendChild(frame);
    try {
        const printDoc = frame.contentDocument;
        printDoc.documentElement.lang = "fr";
        printDoc.title = documentTitle;
        const css = printDoc.createElement("link");
        css.rel = "stylesheet";
        css.href = new URL("/css/calculations.css", doc.baseURI).href;
        const loaded = new Promise((resolve, reject) => { css.onload = resolve; css.onerror = () => reject(new Error("Styles d’impression indisponibles")); });
        printDoc.head.appendChild(css);
        printDoc.body.appendChild(worksheet.cloneNode(true));
        await loaded;
        await printDoc.fonts.ready;
        frame.contentWindow.addEventListener("afterprint", () => frame.remove(), { once: true });
        frame.contentWindow.focus();
        frame.contentWindow.print();
    } catch (error) { frame.remove(); throw error; }
}
