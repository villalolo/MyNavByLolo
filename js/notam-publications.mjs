// Individual SIA download URLs contain opaque IDs. Search Google with an
// explicit SIA site restriction instead of guessing a document path.
export const GOOGLE_SIA_SEARCH_ORIGIN = "https://www.google.fr/search";
export const OFFICIAL_SIA_DOMAIN = "sia.aviation-civile.gouv.fr";

const SUP_AIP_REFERENCE = /\bSUP\s+AIP\s+(?:(AIRAC)\s+)?(\d{1,3})\s*\/\s*(\d{2}|\d{4})\b/giu;

function textOf(value) { return String(value ?? ""); }

export function buildSiaGoogleSearchUrl(displayReference) {
    const url = new URL(GOOGLE_SIA_SEARCH_ORIGIN);
    url.searchParams.set("as_q", textOf(displayReference).trim());
    url.searchParams.set("as_sitesearch", OFFICIAL_SIA_DOMAIN);
    return url.toString();
}

function eFieldFromRaw(rawText) {
    const raw = textOf(rawText);
    const match = raw.match(/(?:^|\n)\s*E\)\s*([\s\S]*?)(?=\n\s*(?:[A-D]\)|Q\)|F\)|G\)|AU\s*:|DU\s*:)|$)/i);
    return match?.[1]?.trim() || "";
}

export function officialNotamEField(item) {
    return textOf(item?.e ?? item?.parsed?.e) || eFieldFromRaw(item?.rawText);
}

export function parseSiaPublicationReferences(itemOrEText) {
    const source = typeof itemOrEText === "string" ? itemOrEText : officialNotamEField(itemOrEText);
    const references = [];
    const seen = new Set();
    SUP_AIP_REFERENCE.lastIndex = 0;
    for (const match of source.matchAll(SUP_AIP_REFERENCE)) {
        const number = match[2].padStart(3, "0");
        const year = match[3];
        const airac = Boolean(match[1]);
        const key = `${number}/${year}/${airac ? "AIRAC" : "REGULAR"}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const displayReference = `SUP AIP ${airac ? "AIRAC " : ""}${number}/${year}`;
        references.push({ type: "SUP_AIP", number, year, airac, displayReference, label: displayReference,
            url: buildSiaGoogleSearchUrl(displayReference), strategy: "google-site-restricted", exact: false });
    }
    return references;
}

function sourceNotamId(item) {
    return String(item?.officialId || item?.sourceId || "NOTAM sans identifiant").trim() || "NOTAM sans identifiant";
}

export function aggregateSiaPublicationReferences(result, { evaluations = [] } = {}) {
    const evaluationByItem = new Map(evaluations.map(evaluation => [evaluation.item, evaluation]));
    const publications = new Map();
    for (const section of result?.sections || []) {
        for (const category of section.categories || []) {
            for (const item of category.notams || []) {
                const evaluation = evaluationByItem.get(item);
                const status = evaluation?.status || "visible";
                const references = evaluation?.publicationReferences || parseSiaPublicationReferences(item);
                for (const reference of references) {
                    const key = `${reference.type}|${reference.airac ? "AIRAC" : "REGULAR"}|${reference.number}|${reference.year}`;
                    if (!publications.has(key)) publications.set(key, { ...reference, sources: new Map() });
                    const publication = publications.get(key);
                    const id = sourceNotamId(item);
                    if (!publication.sources.has(id)) publication.sources.set(id, { id, status,
                        category: category.heading || null, section: section.heading || null, airport: section.airport || null });
                }
            }
        }
    }
    return [...publications.values()].map(publication => ({ ...publication, sources: [...publication.sources.values()] }));
}

export function isOfficialSiaUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === "https:" && url.hostname === "www.sia.aviation-civile.gouv.fr";
    } catch { return false; }
}

export function isRestrictedSiaGoogleSearchUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === "https:" && url.hostname === "www.google.fr" &&
            url.pathname === "/search" && Boolean(url.searchParams.get("as_q")) &&
            url.searchParams.get("as_sitesearch") === OFFICIAL_SIA_DOMAIN;
    } catch { return false; }
}
