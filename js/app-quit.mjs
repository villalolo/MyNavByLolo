// CODEX-090/091: "Quitter" stops the local Node server, then closes the tab when the browser allows it.

export const QUIT_CONFIRM_MESSAGE =
    "Quitter LoloNavLog ? Le serveur sera arrêté. Les modifications non enregistrées seront perdues.";
export const STOPPED_MESSAGE = "LoloNavLog est arrêté. Vous pouvez fermer cet onglet.";
export const QUIT_ACTIONS = ["save", "discard", "cancel"];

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

// Fallback when no dialog is supplied: a plain confirm meaning "quit without saving".
const confirmQuitAction = window => async () => window.confirm(QUIT_CONFIRM_MESSAGE) ? "discard" : "cancel";

// Returns "cancelled", "save-failed", "stopped" or "error"; exported for DOM-stub tests.
// chooseQuitAction() → "save" | "discard" | "cancel"; saveSession() → true only when the route was saved.
export async function quitApplication({ window, document, fetchImpl = window.fetch.bind(window), status,
    chooseQuitAction = confirmQuitAction(window), saveSession = async () => false }) {
    const action = await chooseQuitAction();
    if (!QUIT_ACTIONS.includes(action) || action === "cancel") return "cancelled";
    if (action === "save" && !(await saveSession())) return "save-failed";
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
    status = document.getElementById("status"), fetchImpl, chooseQuitAction, saveSession } = {}) {
    if (!button) return null;
    const handler = () => quitApplication({ window, document, status, ...(fetchImpl ? { fetchImpl } : {}),
        ...(chooseQuitAction ? { chooseQuitAction } : {}), ...(saveSession ? { saveSession } : {}) });
    button.addEventListener("click", handler);
    return handler;
}

// Opens the native quit <dialog> in its dirty or clean variant; resolves with the chosen action.
export function openQuitDialog({ dialog, dirty, routeName }) {
    const part = name => dialog.querySelector(`[data-quit="${name}"]`);
    part("unsaved").hidden = !dirty;
    part("route").hidden = !dirty;
    part("route").textContent = `Route : ${routeName || "Route sans nom"}`;
    part("clean").hidden = dirty;
    part("save").hidden = !dirty;
    part("discard").textContent = dirty ? "Quitter sans sauver" : "Quitter";
    dialog.returnValue = "";
    return new Promise(resolve => {
        dialog.addEventListener("close", () => {
            resolve(["save", "discard"].includes(dialog.returnValue) ? dialog.returnValue : "cancel");
        }, { once: true });
        dialog.showModal();
        part("cancel").focus?.();
    });
}
