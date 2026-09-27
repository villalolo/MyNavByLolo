function normalized(value) {
    return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .toUpperCase().replace(/[^A-Z0-9.]+/g, " ").trim();
}
function sectorNumbers(remark) {
    const numbers = new Set();
    const text = String(remark ?? "");
    for (const match of text.matchAll(/\bSIV\s+(\d+(?:\.\d+)?(?:\s*(?:,|et\/and|et|and|\/|&)\s*\d+(?:\.\d+)?)*)/gi)) {
        for (const number of match[1].match(/\d+(?:\.\d+)?/g) ?? []) numbers.add(number);
    }
    return numbers;
}
function frequencyForPart(service, number) {
    const frequencies = service.frequencies ?? [];
    const explicit = frequencies.filter(frequency => sectorNumbers(frequency.remarks).has(number));
    if (explicit.length) return explicit;
    if (frequencies.length === 1 && !/\bSIV\s+\d/i.test(frequencies[0].remarks ?? "")) return frequencies;
    return [];
}
function display(service, frequency) {
    const place = String(service.locationLabel ?? "").trim().toUpperCase();
    if (!place || !/^\d{3}\.\d{3}$/.test(String(frequency.value ?? ""))) return null;
    return `SIV ${frequency.value}`;
}
export function buildRasAssociations(model) {
    const siv = [...model.xmlAirspaceByPk.values()].filter(space => space.type === "SIV");
    const associations = new Map();
    for (const ras of model.aixmAirspaceByMid.values()) {
        if (ras.type !== "RAS") continue;
        const base = { ras: ras.key, code: ras.code, name: ras.name, localType: ras.localType,
            state: "unresolved", reason: "no-explicit-fis-sector-link", matches: [], radio: [] };
        if (ras.localType !== "FLIGHT INFORMATION SECTOR") {
            base.reason = "not-flight-information-sector";
            associations.set(ras.key, base); continue;
        }
        const matches = siv.flatMap(space => space.parts.filter(part =>
            normalized(ras.name) === normalized(`${space.name} ${part.name}`))
            .map(part => ({ space, part })));
        if (matches.length !== 1) {
            base.reason = matches.length ? "ambiguous-siv-part" : "no-matching-siv-part";
            base.state = matches.length ? "ambiguous" : "unresolved";
            base.matches = matches.map(({ space, part }) => ({ espacePk: space.identity, partiePk: part.identity }));
            associations.set(ras.key, base); continue;
        }
        const { space, part } = matches[0];
        base.matches = [{ espacePk: space.identity, partiePk: part.identity,
            espaceLk: space.source.lk, partieLk: part.source.lk }];
        const services = (space.services ?? []).map(key => model.services.get(key)).filter(service => service?.type === "FIS");
        const candidates = services.flatMap(service => frequencyForPart(service, String(part.name).trim())
            .filter(frequency => !/\bhors\b|\boutside\b|\bsauf\b|\bexcept\b/i.test(frequency.remarks ?? ""))
            .map(frequency => ({ service, frequency, radio: display(service, frequency) })).filter(item => item.radio));
        const distinct = [...new Set(candidates.map(item => item.radio))];
        if (distinct.length === 1) {
            base.state = "resolved"; base.reason = "typed-siv-fis-frequency-sector"; base.radio = distinct;
            base.evidence = candidates.map(({ service, frequency }) => ({ servicePk: service.id,
                frequencyPk: frequency.source.pk, frequency: frequency.value, remark: frequency.remarks ?? "",
                source: service.source.lk }));
        } else if (distinct.length > 1) {
            base.state = "ambiguous"; base.reason = "multiple-applicable-frequencies";
            base.evidence = candidates.map(({ service, frequency }) => ({ servicePk: service.id,
                frequencyPk: frequency.source.pk, frequency: frequency.value, remark: frequency.remarks ?? "" }));
        } else base.reason = services.length ? "no-applicable-frequency" : "no-linked-fis-service";
        associations.set(ras.key, base);
    }
    model.rasAssociations = associations;
    return associations;
}

function overlaps(a, b) {
    return a && b && a.minLat <= b.maxLat && a.maxLat >= b.minLat &&
        a.minLon <= b.maxLon && a.maxLon >= b.minLon;
}
function ctrPartMatch(aixm, xml) {
    return aixm.parts.some(a => xml.parts.some(b => overlaps(a.bbox, b.bbox) &&
        (normalized(aixm.name) === normalized(`${xml.name} ${b.name}`) ||
            (xml.parts.length === 1 && normalized(aixm.name) === normalized(xml.name)))));
}
export function buildCtrAssociations(model) {
    const xmlCtr = [...model.xmlAirspaceByPk.values()].filter(space => space.type === "CTR");
    const associations = new Map();
    for (const ctr of model.aixmAirspaceByMid.values()) {
        if (ctr.type !== "CTR") continue;
        const base = { ctr: ctr.key, state: "unresolved", reason: "no-matching-xml-ctr",
            matches: [], radio: [], evidence: [] };
        const matches = xmlCtr.filter(space => ctrPartMatch(ctr, space));
        base.matches = matches.map(space => ({ espacePk: space.identity, espaceLk: space.source.lk }));
        if (matches.length > 1) { base.state = "ambiguous"; base.reason = "multiple-matching-xml-ctr"; }
        else if (matches.length === 1) {
            const services = matches[0].services.map(key => model.services.get(key)).filter(service =>
                service?.type === "TWR" && /^(tour|tower)$/i.test(String(service.operationalLabel ?? "").trim()));
            const frequencies = services.flatMap(service => service.frequencies.map(frequency => ({ service, frequency })))
                .filter(item => /^\d{3}\.\d{3}$/.test(String(item.frequency.value ?? "")));
            const values = [...new Set(frequencies.map(item => item.frequency.value))];
            base.evidence = frequencies.map(({ service, frequency }) => ({ servicePk: service.id,
                frequencyPk: frequency.source.pk, frequency: frequency.value,
                operationalLabel: service.operationalLabel, remarks: frequency.remarks ?? "",
                sectorSituation: frequency.sectorSituation ?? "" }));
            if (values.length) {
                base.state = "resolved";
                base.reason = values.length > 1 ? "multiple-published-tour-frequencies" : "typed-ctr-tour-frequency";
                base.radio = [`TWR ${values.join(" / ")}`];
            } else base.reason = "no-linked-tour-frequency";
        }
        associations.set(ctr.key, base);
    }
    model.ctrAssociations = associations;
    return associations;
}
