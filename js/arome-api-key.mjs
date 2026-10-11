import { apiKeyValidityLabel, utcDateLabel } from './arome.mjs';

export const API_KEY_VALIDITY_SECONDS = '94608000';

export function installAromeApiKeyControls({
    document = globalThis.document,
    request = globalThis.fetch?.bind(globalThis),
    clipboard = globalThis.navigator?.clipboard,
    formatValidity = apiKeyValidityLabel,
    formatDate = utcDateLabel
} = {}) {
    const el = id => document.getElementById(id);
    const status = el('aromeApiKeyStatus');
    const expiry = el('aromeApiKeyExpiry');
    const message = el('aromeApiKeyMessage');
    const paste = el('aromeApiKeyPaste');
    const save = el('aromeApiKeySave');
    const portal = el('aromeApiKeyPortal');

    function setMessage(value, kind = 'info') {
        message.textContent = value;
        message.dataset.kind = kind;
    }
    function showMetadata(value) {
        status.textContent = formatValidity(value);
        expiry.textContent = value.expiresAt ? `Expire le ${formatDate(value.expiresAt)}` : '';
    }
    async function refresh() {
        const response = await request('/api/arome/api-key');
        const value = await response.json();
        if (!response.ok) throw new Error(value.error?.message || 'Statut de la clé API indisponible.');
        showMetadata(value);
        return value;
    }

    portal.addEventListener('click', async () => {
        portal.disabled = true;
        setMessage('Ouverture du portail Météo-France…');
        try {
            const response = await request('/api/arome/api-key/portal', { method: 'POST' });
            const value = await response.json();
            if (!response.ok) throw new Error(value.error?.message || 'Impossible d’ouvrir le portail Météo-France.');
            if (value.destination === 'login') setMessage('Connexion Météo-France à effectuer dans la fenêtre ouverte.');
            else if (value.destination === 'configuration') setMessage('Portail Météo-France ouvert sur la génération de clé API.');
            else throw new Error('Le portail Météo-France a atteint un état inattendu.');
        } catch (error) {
            setMessage(error.message || 'Impossible d’ouvrir le portail Météo-France.', 'error');
        } finally {
            portal.disabled = false;
        }
    });
    el('aromeApiKeyCopyValidity').addEventListener('click', async () => {
        try {
            if (!clipboard?.writeText) throw new Error('Clipboard unavailable');
            await clipboard.writeText(API_KEY_VALIDITY_SECONDS);
            setMessage('94608000 copié.');
        } catch {
            setMessage('Impossible de copier la valeur. Entrez 94608000 secondes dans le portail.', 'error');
        }
    });
    save.addEventListener('click', async () => {
        const apiKey = String(paste.value || '').trim();
        if (!apiKey) {
            setMessage('Collez une clé API Météo-France avant de l’enregistrer.', 'error');
            return;
        }
        save.disabled = true;
        setMessage('Validation et enregistrement de la clé API…');
        try {
            const response = await request('/api/arome/api-key', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey })
            });
            const value = await response.json();
            if (!response.ok) {
                const code = value.error?.code;
                if (code === 'API_KEY_EXPIRED') throw new Error('Clé API expirée.');
                if (code === 'API_KEY_INVALID') throw new Error('Clé API invalide.');
                throw new Error(value.error?.message || 'Impossible d’enregistrer la clé API.');
            }
            showMetadata(value);
            paste.value = '';
            setMessage('Clé API enregistrée.');
        } catch (error) {
            setMessage(error.message || 'Impossible d’enregistrer la clé API.', 'error');
        } finally {
            save.disabled = false;
        }
    });
    return { refresh, showMetadata };
}
