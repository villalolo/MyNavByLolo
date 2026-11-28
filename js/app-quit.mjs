// CODEX-090: "Quitter" stops the local Node server, then closes the tab when the browser allows it.

export const QUIT_CONFIRM_MESSAGE =
    "Quitter LoloNavLog ? Le serveur sera arrêté. Les modifications non enregistrées seront perdues.";
export const STOPPED_MESSAGE = "LoloNavLog est arrêté. Vous pouvez fermer cet onglet.";

async function postShutdown(fetchImpl, force) {
    const response = await fetchImpl("/api/shutdown", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(force ? { force: true } : {})
    });
    let data = null;
    try { data = await response.json(); } catch {}
    return { status: response.status, ok: response.ok, data };
}

function errorText(result) {
    const error = result.data?.error;
    const message = typeof error === "string" ? error : error?.message;
    return `Arrêt impossible (HTTP ${result.status})${message ? ` : ${message}` : ""}`;
}

export function showStoppedPage(document) {
    const body = document.body;
    body.replaceChildren();
    body.setAttribute("style", "margin:0;height:100vh;display:flex;align-items:center;justify-content:center;"
        + "background:#09090d;color:#f3f3f5;font:18px Arial, sans-serif;text-align:center;padding:16px;box-sizing:border-box;");
    const message = document.createElement("p");
    message.id = "appStoppedMessage";
    message.textContent = STOPPED_MESSAGE;
    body.append(message);
}

// Returns "cancelled", "stopped" or "error"; exported for DOM-stub tests.
export async function quitApplication({ window, document, fetchImpl = window.fetch.bind(window), status }) {
    if (!window.confirm(QUIT_CONFIRM_MESSAGE)) return "cancelled";
    try {
        let result = await postShutdown(fetchImpl, false);
        if (result.status === 409) {
            const jobs = Array.isArray(result.data?.activeJobs) ? result.data.activeJobs : [];
            const list = jobs.map(job => `• ${job}`).join("\n");
            if (!window.confirm(`Des traitements sont en cours :\n${list}\n\nLes interrompre et quitter quand même ?`)) return "cancelled";
            result = await postShutdown(fetchImpl, true);
        }
        if (result.status !== 202) {
            if (status) status.textContent = errorText(result);
            return "error";
        }
    } catch (error) {
        if (status) status.textContent = `Arrêt impossible : ${error.message}`;
        return "error";
    }
    showStoppedPage(document);
    // Chrome/Edge allow this for a tab with a single history entry; Firefox keeps the message instead.
    try { window.close(); } catch {}
    return "stopped";
}

export function installQuitButton({ window, document, button = document.getElementById("quitApp"),
    status = document.getElementById("status"), fetchImpl } = {}) {
    if (!button) return null;
    const handler = () => quitApplication({ window, document, status, ...(fetchImpl ? { fetchImpl } : {}) });
    button.addEventListener("click", handler);
    return handler;
}
