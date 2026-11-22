export const DEFAULT_SIDEBAR_DOMAIN = "route";
export const SIDEBAR_DOMAINS = Object.freeze(["route", "aircraft", "meteo", "notam", "carte", "poi", "calculs", "imprimer"]);

export function selectSidebarDomain(domain, buttons, panels) {
    const selected = SIDEBAR_DOMAINS.includes(domain) ? domain : DEFAULT_SIDEBAR_DOMAIN;
    for (const [name, button] of Object.entries(buttons)) {
        const active = name === selected;
        button.classList.toggle("selected", active);
        button.setAttribute("aria-selected", String(active));
    }
    for (const [name, panel] of Object.entries(panels)) panel.hidden = name !== selected;
    return selected;
}
