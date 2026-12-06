// --- RESTAURATION DES AJOUTS FAITS VIA L'ADMIN (personnages, armes, artéfacts) ---
// Les ajouts sont gardés dans le navigateur tant que data.js n'a pas été remplacé par la
// version téléchargée. Dès qu'un élément est présent dans data.js, il est retiré de la
// sauvegarde du navigateur (pas de doublon).
// Chaque ligne ajoutée par l'Admin porte ce commentaire : « Réinitialiser » peut alors la retrouver.
// (Défini ici, avant le chargement des ajouts en attente, qui s'en sert dès le démarrage.)
const ADMIN_TAG = '// ajouté via Admin';
const ADMIN_TAG_RE = /[ \t]*\/\/[ \t]*ajouté via Admin[ \t]*$/;

const CUSTOM_STORAGE_KEYS = {
    characters: 'genshin_custom_chars',
    weapons: 'genshin_custom_weapons',
    artifacts: 'genshin_custom_artifacts',
    effects: 'genshin_custom_effects'   // effets globaux (valables pour tous les personnages)
};

// Noms portés par plusieurs personnages (Aether et Lumine : un par élément) : pour eux, l'identité inclut l'élément.
const characterDuplicateNames = new Set();
function refreshDuplicateNames(data) {
    characterDuplicateNames.clear();
    const count = {};
    ((data && data.characters) || []).forEach(item => {
        const name = (item.name || '').trim().toLowerCase();
        count[name] = (count[name] || 0) + 1;
    });
    Object.entries(count).forEach(([name, n]) => { if (n > 1) characterDuplicateNames.add(name); });
}

// Clé d'identité : un artéfact existe en 4★ et en 5★ avec le même nom, donc nom + type + rareté ;
// les 7 « Aether » (et 7 « Lumine ») se distinguent par leur élément.
function itemKey(category, item) {
    const name = (item.name || '').trim().toLowerCase();
    if (category === 'artifacts') return [name, (item.type || '').trim().toLowerCase(), item.rarity].join('|');
    if (category === 'characters' && characterDuplicateNames.has(name)) return name + '|' + String(getCharacterElement(item) || '').trim().toLowerCase();
    return name;
}

// Nom affiché dans les listes : « Aether (Cryo) » quand plusieurs personnages portent le même nom
function displayName(category, item) {
    const name = item.name || '';
    if (category === 'characters' && characterDuplicateNames.has(name.trim().toLowerCase())) {
        const element = getCharacterElement(item);
        return element ? `${name} (${element})` : name;
    }
    return name;
}

if (typeof LOCAL_GENSHIN_DATA !== 'undefined') refreshDuplicateNames(LOCAL_GENSHIN_DATA);

// data.js au nouveau format : « const LOCAL_GENSHIN_SOURCE = () => ({ ... }) ». Son texte (commentaires
// « //Pour Claude » compris) est lisible avec .toString(), ce qui permet d'insérer les ajouts aux marqueurs.
const HAS_SOURCE = typeof LOCAL_GENSHIN_SOURCE === 'function';
// Texte de data.js servant de base (remplacé après une réinitialisation, avant que le fichier soit remplacé)
let sourceBaseText = HAS_SOURCE ? LOCAL_GENSHIN_SOURCE.toString() : '';
// Texte de data.js tel qu'il a été chargé (sert à savoir si le fichier en ligne est plus récent)
let loadedSourceText = sourceBaseText;

const customItems = { characters: [], weapons: [], artifacts: [], effects: [] };

// Modifications en attente d'éléments DÉJÀ présents dans data.js : { originalKey, item }
const CUSTOM_EDITS_KEY = 'genshin_custom_edits';
const customEdits = { characters: [], weapons: [], artifacts: [], effects: [] };

// Deux éléments identiques (l'ordre des clés n'a pas d'importance)
// Ajouts en attente que vous avez choisi de garder définitivement : insérés SANS l'étiquette « ajouté via Admin »
const CUSTOM_KEEP_KEY = 'genshin_custom_keep';
const customKeep = new Set();
function saveCustomKeep() {
    try {
        if (customKeep.size) localStorage.setItem(CUSTOM_KEEP_KEY, JSON.stringify([...customKeep]));
        else localStorage.removeItem(CUSTOM_KEEP_KEY);
    } catch (e) {}
}

// Décisions « garder définitivement » / « effacer » prises sur des éléments DÉJÀ dans data.js.
// Elles restent appliquées après actualisation tant que le data.js chargé (copie locale pas encore remplacée,
// cache de GitHub Pages…) ne les reflète pas : sans cela, l'ancienne copie ferait « revenir » les éléments.
const CUSTOM_FILEOPS_KEY = 'genshin_custom_fileops';
const customFileOps = { untag: new Set(), remove: new Set() };
function saveCustomFileOps() {
    try {
        if (customFileOps.untag.size || customFileOps.remove.size) {
            localStorage.setItem(CUSTOM_FILEOPS_KEY, JSON.stringify({ untag: [...customFileOps.untag], remove: [...customFileOps.remove] }));
        } else {
            localStorage.removeItem(CUSTOM_FILEOPS_KEY);
        }
    } catch (e) {}
}
function applyFileOps(text) {
    return untagAdminItems(removeAdminItems(text, customFileOps.remove), customFileOps.untag);
}

// Suivi des changements en attente déjà publiés sur GitHub (pour dire clairement ce qui n'est visible que chez vous)
const CUSTOM_PUBLISHED_KEY = 'genshin_custom_published';
const customPublished = new Set();
let publishing = false;
function saveCustomPublished() {
    try {
        if (customPublished.size) localStorage.setItem(CUSTOM_PUBLISHED_KEY, JSON.stringify([...customPublished]));
        else localStorage.removeItem(CUSTOM_PUBLISHED_KEY);
    } catch (e) {}
}

// Signature d'un changement : change si son contenu change (une nouvelle modification = à republier)
function changeSignature(kind, category, item) {
    const json = JSON.stringify(Object.keys(item).sort().map(k => [k, item[k]]));
    let hash = 5381;
    for (let i = 0;i < json.length;i++) hash = ((hash << 5) + hash + json.charCodeAt(i)) | 0;
    return `${kind}|${category}|${itemKey(category, item)}|${hash}`;
}

function listPendingChanges() {
    const list = [];
    Object.keys(customItems).forEach(category => customItems[category].forEach(item =>
        list.push({ kind: 'add', category, name: displayName(category, item), key: itemKey(category, item), item, sig: changeSignature('add', category, item) })));
    Object.keys(customEdits).forEach(category => customEdits[category].forEach(edit =>
        list.push({ kind: 'edit', category, name: displayName(category, edit.item), key: itemKey(category, edit.item), item: edit.item, sig: changeSignature('edit', category, edit.item) })));
    return list;
}

function markPendingPublished(includeEdits) {
    listPendingChanges().forEach(change => { if (change.kind === 'add' || includeEdits) customPublished.add(change.sig); });
    saveCustomPublished();
}

// Une modification en attente créée avant ce correctif pointe sur « aether » (ambigu) : on retrouve la bonne variante
function migrateLegacyEdit(category, edit) {
    if (category !== 'characters' || !edit || !edit.item || typeof edit.originalKey !== 'string') return edit;
    if (edit.originalKey.includes('|') || !characterDuplicateNames.has(edit.originalKey)) return edit;
    const element = String(getCharacterElement(edit.item) || '').trim().toLowerCase();
    const candidates = (LOCAL_GENSHIN_DATA.characters || []).filter(item => (item.name || '').trim().toLowerCase() === edit.originalKey);
    const chosen = candidates.find(item => String(getCharacterElement(item) || '').trim().toLowerCase() === element) || candidates[0];
    return chosen ? Object.assign({}, edit, { originalKey: itemKey('characters', chosen) }) : edit;
}

function sameItem(a, b) {
    const norm = o => JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]]));
    return norm(a) === norm(b);
}

function saveCustomEdits() {
    try {
        if (Object.values(customEdits).some(list => list.length)) localStorage.setItem(CUSTOM_EDITS_KEY, JSON.stringify(customEdits));
        else localStorage.removeItem(CUSTOM_EDITS_KEY);
    } catch (e) {}
}
if (typeof LOCAL_GENSHIN_DATA !== 'undefined') {
    if (!Array.isArray(LOCAL_GENSHIN_DATA.effects)) LOCAL_GENSHIN_DATA.effects = [];   // data.js sans tableau « effects » : il sera créé au premier ajout
    Object.keys(CUSTOM_STORAGE_KEYS).forEach(category => {
        if (!LOCAL_GENSHIN_DATA[category]) return;
        let saved = [];
        try { saved = JSON.parse(localStorage.getItem(CUSTOM_STORAGE_KEYS[category])) || []; } catch (e) {}
        const known = new Set(LOCAL_GENSHIN_DATA[category].map(item => itemKey(category, item)));
        const pending = saved.filter(item => item && item.name && !known.has(itemKey(category, item)));
        if (pending.length !== saved.length) {
            try {
                if (pending.length) localStorage.setItem(CUSTOM_STORAGE_KEYS[category], JSON.stringify(pending));
                else localStorage.removeItem(CUSTOM_STORAGE_KEYS[category]);
            } catch (e) {}
        }
        customItems[category] = pending;
    });
    // Ajouts gardés définitivement : on ne conserve que ceux qui sont encore en attente
    let savedKeep = [];
    try { savedKeep = JSON.parse(localStorage.getItem(CUSTOM_KEEP_KEY)) || []; } catch (e) {}
    const pendingKeys = new Set();
    Object.keys(customItems).forEach(category => customItems[category].forEach(item => pendingKeys.add(category + '|' + itemKey(category, item))));
    savedKeep.filter(key => pendingKeys.has(key)).forEach(key => customKeep.add(key));
    saveCustomKeep();

    if (HAS_SOURCE) {
        // Décisions « garder » / « effacer » : conservées tant que l'élément est encore étiqueté dans le data.js chargé
        let savedOps = {};
        try { savedOps = JSON.parse(localStorage.getItem(CUSTOM_FILEOPS_KEY)) || {}; } catch (e) {}
        const taggedNow = new Set(scanAdminLines(sourceBaseText).found.map(f => f.category + '|' + f.key));
        (savedOps.untag || []).filter(key => taggedNow.has(key)).forEach(key => customFileOps.untag.add(key));
        (savedOps.remove || []).filter(key => taggedNow.has(key)).forEach(key => customFileOps.remove.add(key));
        saveCustomFileOps();
        if (customFileOps.untag.size || customFileOps.remove.size) sourceBaseText = applyFileOps(sourceBaseText);
    }

    if (HAS_SOURCE) {
        // Modifications en attente : on retire celles que data.js contient déjà
        let savedEdits = {};
        try { savedEdits = JSON.parse(localStorage.getItem(CUSTOM_EDITS_KEY)) || {}; } catch (e) {}
        Object.keys(customEdits).forEach(category => {
            const baseMap = new Map((LOCAL_GENSHIN_DATA[category] || []).map(item => [itemKey(category, item), item]));
            customEdits[category] = (savedEdits[category] || []).map(edit => migrateLegacyEdit(category, edit)).filter(edit => {
                if (!edit || !edit.item || !edit.item.name) return false;
                const current = baseMap.get(itemKey(category, edit.item));
                return !(current && sameItem(current, edit.item));
            });
        });
        saveCustomEdits();
    }
    if (HAS_SOURCE) {
        let savedPublished = [];
        try { savedPublished = JSON.parse(localStorage.getItem(CUSTOM_PUBLISHED_KEY)) || []; } catch (e) {}
        const currentSigs = new Set(listPendingChanges().map(change => change.sig));
        savedPublished.filter(sig => currentSigs.has(sig)).forEach(sig => customPublished.add(sig));
        saveCustomPublished();
    }
    if (!rebuildDataFromSource()) {
        // Ancien format de data.js (sans marqueurs) : ajout en fin de liste
        Object.keys(customItems).forEach(category => {
            if (LOCAL_GENSHIN_DATA[category]) LOCAL_GENSHIN_DATA[category] = [...LOCAL_GENSHIN_DATA[category], ...customItems[category]];
        });
    }
}



// --- CONNEXION ADMINISTRATEUR VIA CLOUDFLARE WORKER ---
const WORKER_URL = 'https://genshin-site-api.azoulayilan23.workers.dev';
const ADMIN_SESSION_KEY = 'genshin_admin_session';
const ADMIN_REVEAL_KEY = 'genshin_admin_reveal';

function getAdminSession() {
    try {
        return sessionStorage.getItem(ADMIN_SESSION_KEY) || '';
    } catch (e) {
        return '';
    }
}

function isAdminMode() {
    return !!getAdminSession();
}

// L'adresse ?admin=1 fait apparaître le bouton Admin
(function activateAdminFromUrl() {
    try {
        const params = new URLSearchParams(location.search);
        if (!params.has('admin')) return;

        sessionStorage.setItem(ADMIN_REVEAL_KEY, '1');

        params.delete('admin');
        const query = params.toString();
        history.replaceState(
            null,
            '',
            location.pathname + (query ? '?' + query : '') + location.hash
        );
    } catch (e) {}
})();


async function loginAdmin() {
    const SITE_KEY = '0x4AAAAAAGhTgPt_oT1MTSLA';

    if (!window.turnstile) {
        alert('Le contrôle de sécurité Turnstile n’est pas encore chargé. Réessaie dans quelques secondes.');
        return;
    }

    const modal = document.createElement('div');
    modal.style.cssText = `
        position: fixed;
        inset: 0;
        z-index: 99999;
        display: flex;
        align-items: center;
        justify-content: center;
        background: rgba(0,0,0,0.75);
        padding: 20px;
    `;

    modal.innerHTML = `
        <div style="
            background: #222;
            color: white;
            padding: 25px;
            border-radius: 12px;
            width: 100%;
            max-width: 380px;
            text-align: center;
        ">
            <h2>Connexion administrateur</h2>
            <input
                id="adminLoginPassword"
                type="password"
                placeholder="Mot de passe"
                autocomplete="new-password"
                style="
                    box-sizing: border-box;
                    width: 100%;
                    padding: 12px;
                    margin: 15px 0;
                "
            >
            <div id="adminTurnstile" style="margin: 15px 0;"></div>
            <p id="adminLoginError" style="color: #ff7777;"></p>
            <button id="adminLoginSubmit" disabled>Se connecter</button>
            <button id="adminLoginCancel" type="button">Annuler</button>
        </div>
    `;

    document.body.appendChild(modal);

    const passwordInput = modal.querySelector('#adminLoginPassword');
    const submitButton = modal.querySelector('#adminLoginSubmit');
    const cancelButton = modal.querySelector('#adminLoginCancel');
    const errorMessage = modal.querySelector('#adminLoginError');

    let turnstileToken = '';
    let widgetId = null;

    cancelButton.addEventListener('click', () => {
        if (widgetId !== null) window.turnstile.remove(widgetId);
        modal.remove();
    });

    widgetId = window.turnstile.render('#adminTurnstile', {
        sitekey: SITE_KEY,
        callback: (token) => {
            turnstileToken = token;
            submitButton.disabled = false;
        },
        'expired-callback': () => {
            turnstileToken = '';
            submitButton.disabled = true;
        },
        'error-callback': () => {
            turnstileToken = '';
            submitButton.disabled = true;
            errorMessage.textContent = 'Erreur avec le contrôle de sécurité.';
        }
    });

    submitButton.addEventListener('click', async () => {
        const password = passwordInput.value;

        if (!password || !turnstileToken) return;

        submitButton.disabled = true;
        errorMessage.textContent = 'Connexion en cours…';

        try {
            const response = await fetch(`${WORKER_URL}/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    password,
                    turnstileToken
                })
            });

            const data = await response.json();

            if (!response.ok || !data.token) {
                errorMessage.textContent = data.error || 'Mot de passe incorrect.';
                turnstileToken = '';
                window.turnstile.reset(widgetId);
                return;
            }

            sessionStorage.setItem(ADMIN_SESSION_KEY, data.token);
            location.reload();

        } catch (e) {
            errorMessage.textContent = 'Impossible de contacter le serveur de connexion.';
            turnstileToken = '';
            window.turnstile.reset(widgetId);
        } finally {
            submitButton.disabled = !turnstileToken;
        }
    });

    passwordInput.focus();
}

// Le bouton reste caché sauf après utilisation de ?admin=1
(function configureAdminTabVisibility() {
    const adminTab = document.querySelector('.tab-btn[data-tab="admin"]');
    if (!adminTab) return;

    let revealed = false;
    try {
        revealed = sessionStorage.getItem(ADMIN_REVEAL_KEY) === '1';
    } catch (e) {}

    if (!revealed) {
        adminTab.style.display = 'none';
        return;
    }

    // Capture le clic avant le gestionnaire général des onglets
    adminTab.addEventListener('click', async (event) => {
        if (isAdminMode()) return;

        event.preventDefault();
        event.stopImmediatePropagation();
        await loginAdmin();
    }, true);
})();


let currentTab = 'characters';
let currentElementFilter = 'all';
let currentWeaponTypeFilter = 'all';
let currentRarityFilter = 'all';
let alphaDirection = 'asc';

function escapeHtml(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Nettoie le HTML tout en conservant les mises en forme autorisées
function sanitizeHtml(html) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(String(html), 'text/html');

    const allowedTags = ['B', 'STRONG', 'I', 'EM', 'U', 'S', 'BR', 'SPAN'];

    function clean(node) {
        let result = '';

        node.childNodes.forEach(child => {
            if (child.nodeType === Node.TEXT_NODE) {
                result += escapeHtml(child.textContent);
                return;
            }

            if (child.nodeType !== Node.ELEMENT_NODE) return;

            const tag = child.tagName;

            // Supprime complètement les scripts et les styles
            if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'SVG'].includes(tag)) return;

            const content = clean(child);

            // Les autres balises sont conservées uniquement comme texte
            if (!allowedTags.includes(tag)) {
                result += content;
                return;
            }

            if (tag === 'BR') {
                result += '<br>';
                return;
            }

            let attributes = '';

            if (tag === 'SPAN') {
                if (child.classList.contains('kw')) {
                    attributes += ' class="kw"';
                }

                const colorMatch = (child.getAttribute('style') || '').match(
                    /(?:^|;)\s*color\s*:\s*(#[0-9a-f]{3,8})\s*(?:;|$)/i
                );

                if (colorMatch) {
                    attributes += ` style="color:${colorMatch[1]}"`;
                }
            }

            const name = tag.toLowerCase();
            result += `<${name}${attributes}>${content}</${name}>`;
        });

        return result;
    }

    return clean(doc.body);
}

// Boîte de choix : on coche les éléments, puis on les efface ou on les garde définitivement
function showResetDialog(entries, noteHtml, onChoose) {
    const stateLabel = e => e.edit ? (e.published ? 'modification déjà publiée' : 'modification en attente') + (e.kept ? ', gardée définitivement' : '') : e.state === 'pending' ? (e.kept ? 'en attente, gardé définitivement' : 'en attente, pas encore publié') : 'déjà enregistré dans data.js';
    const keptCount = entries.filter(e => e.kept).length;
    const visibleCount = entries.length - keptCount;
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `<div class="confirm-box reset-box">
        <p><strong>Éléments ajoutés ou modifiés via l'Admin</strong><br><small>Cochez ceux qui vous intéressent (rien n'est coché par défaut). Ceux que vous avez déjà gardés définitivement sont masqués.</small></p>
        <div class="reset-tools">
            <button type="button" class="admin-btn small" data-act="all">Tout cocher</button>
            <button type="button" class="admin-btn small" data-act="none">Tout décocher</button>
            ${keptCount ? `<button type="button" class="admin-btn small" data-act="toggle-kept">Afficher les ${keptCount} déjà gardé(s)</button>` : ''}
        </div>
        ${visibleCount ? '' : '<p class="reset-empty"><small>Rien à réinitialiser : tout ce qui a été ajouté ou modifié est déjà validé.</small></p>'}
        <div class="reset-list">${entries.map((e, i) => `<label class="reset-item${e.kept ? ' reset-kept' : ''}">
            <input type="checkbox" data-idx="${i}"><span>${e.edit ? '✏️ ' : ''}${escapeHtml(e.name)}</span>
            <small>${escapeHtml(ADMIN_CATEGORIES[e.category].switchLabel)} · ${stateLabel(e)}</small></label>`).join('')}</div>
        <p class="reset-note"><small>🗑️ <strong>Effacer</strong> : supprime l'ajout, ou annule la modification (l'élément reprend sa version d'origine).<br>
        ✅ <strong>Garder définitivement</strong> : valide l'ajout (l'étiquette « ajouté via Admin » est retirée) ou la modification ; « Réinitialiser » ne la touchera plus.${sanitizeHtml(noteHtml || '')}</small></p>
        <div class="confirm-actions reset-actions">
            <button type="button" class="admin-btn primary" data-act="erase" disabled>🗑️ Effacer les éléments cochés</button>
            <button type="button" class="admin-btn" data-act="keep" disabled>✅ Garder définitivement</button>
            <button type="button" class="admin-btn" data-act="cancel">Annuler</button>
        </div></div>`;
    const boxes = () => [...overlay.querySelectorAll('input[type="checkbox"]')];
    const isShown = c => overlay.classList.contains('show-kept') || !c.closest('.reset-item').classList.contains('reset-kept');
    const selected = () => boxes().filter(c => c.checked && isShown(c)).map(c => entries[Number(c.getAttribute('data-idx'))]);
    const refresh = () => {
        const chosen = selected();
        const eraseBtn = overlay.querySelector('[data-act="erase"]');
        const keepBtn = overlay.querySelector('[data-act="keep"]');
        eraseBtn.disabled = !chosen.length;
        eraseBtn.textContent = chosen.length ? `🗑️ Effacer les ${chosen.length} élément(s) coché(s)` : '🗑️ Effacer les éléments cochés';
        const keepable = chosen.filter(e => !e.kept);
        keepBtn.disabled = !keepable.length;
        keepBtn.textContent = keepable.length ? `✅ Garder définitivement (${keepable.length})` : '✅ Garder définitivement';
    };
    overlay.addEventListener('change', refresh);
    overlay.addEventListener('click', (e) => {
        const act = e.target.getAttribute && e.target.getAttribute('data-act');
        if (act === 'all' || act === 'none') { boxes().filter(isShown).forEach(c => { c.checked = act === 'all'; }); refresh(); }
        else if (act === 'toggle-kept') {
            const on = overlay.classList.toggle('show-kept');
            e.target.textContent = on ? `Masquer les ${keptCount} déjà gardé(s)` : `Afficher les ${keptCount} déjà gardé(s)`;
            if (!on) boxes().filter(c => !isShown(c)).forEach(c => { c.checked = false; });
            refresh();
        }
        else if (act === 'erase' || act === 'keep') { const chosen = selected(); overlay.remove(); onChoose(act, chosen); }
        else if (act === 'cancel' || e.target === overlay) overlay.remove();
    });
    document.body.appendChild(overlay);
}

// Boîte de confirmation dans la page (les confirm()/alert() natifs peuvent être bloqués par le navigateur)
function showConfirmBox(messageHtml, confirmLabel, onConfirm) {
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `<div class="confirm-box">
        <p>${sanitizeHtml(messageHtml)}</p>
        <div class="confirm-actions">
            <button type="button" class="admin-btn primary" data-act="ok">${escapeHtml(confirmLabel)}</button>
            <button type="button" class="admin-btn" data-act="cancel">Annuler</button>
        </div></div>`;
    overlay.addEventListener('click', (e) => {
        const act = e.target.getAttribute && e.target.getAttribute('data-act');
        if (act === 'ok') { overlay.remove(); onConfirm(); }
        else if (act === 'cancel' || e.target === overlay) overlay.remove();
    });
    document.body.appendChild(overlay);
}

function showToast(message, isError = false, duration = 3000) {
    const toast = document.createElement('div');
    toast.textContent = message;
    toast.style.cssText = 'position:fixed; bottom:30px; right:30px; max-width:420px; background:' + (isError ? '#e74c3c' : '#2ecc71') + '; color:#fff; padding:14px 22px; border-radius:8px; font-weight:bold; box-shadow:0 4px 15px rgba(0,0,0,0.4); z-index:2000; transition:opacity 0.4s;';
    document.body.appendChild(toast);
    setTimeout(() => { toast.style.opacity = '0'; }, duration - 500);
    setTimeout(() => toast.remove(), duration);
}

function getCharacterElement(item) {
    return item.divin || item.gnosis || item.lunaire || item.stellaire || item.serpent || item.trilunaire || item.autorité || item.coeur;
}

// --- EXPORT DE data.js ---
function serializeKey(k) {
    return /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(k) ? k : JSON.stringify(k);
}

function serializeItem(obj) {
    return '{ ' + Object.entries(obj).map(([k, v]) => `${serializeKey(k)}: ${JSON.stringify(v)}`).join(', ') + ' }';
}

// Ancien format : data.js entièrement régénéré à partir des données (les commentaires sont perdus)
function buildDataJsLegacy() {
    const body = Object.keys(LOCAL_GENSHIN_DATA).map(cat => {
        const lines = LOCAL_GENSHIN_DATA[cat].map(item => '        ' + serializeItem(item) + ',').join('\n');
        return `    ${cat}: [\n${lines}\n    ]`;
    }).join(',\n');
    return `const LOCAL_GENSHIN_DATA = {\n${body}\n};\n`;
}

// --- INSERTION AUX MARQUEURS « //Pour Claude » ---
const DATA_JS_HEADER = "// Les lignes « //Pour Claude » indiquent où le panneau Admin insère les nouveaux éléments (il les décale d'un cran vers le bas).\n"
    + "// Ne changez pas la structure « LOCAL_GENSHIN_SOURCE » : app.js lit son texte pour conserver ces commentaires.\n";


// Éléments marqués « ajouté via Admin » dans un texte source
// Lignes étiquetées « ajouté via Admin » : position, catégorie, nom et clé d'identité exacte
function scanAdminLines(text) {
    const lines = text.split(/\r?\n/);
    const found = [];
    let category = null;
    lines.forEach((line, index) => {
        const start = line.match(/^\s*(characters|weapons|artifacts|effects)\s*:\s*\[/);
        if (start) { category = start[1]; return; }
        if (!category || !ADMIN_TAG_RE.test(line)) return;
        let item = null;
        const m = line.match(/^(\s*)(\{.*\})(\s*,?)((?:\s*\/\/.*)?)\s*$/);
        if (m) { try { item = JSON5.parse(m[2]); } catch (e) {} }
        const name = item && item.name ? String(item.name) : '(sans nom)';
        found.push({ index, category, name, display: item ? displayName(category, item) : name, key: item ? itemKey(category, item) : name.trim().toLowerCase() });
    });
    return { lines, found };
}

function findAdminItems(text) {
    return scanAdminLines(text).found.map(({ category, name, display, key }) => ({ category, name: display || name, key }));
}

// keys : ensemble de « catégorie|clé » à traiter (sans argument : toutes les lignes étiquetées)
function removeAdminItems(text, keys) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const { lines, found } = scanAdminLines(text);
    const drop = new Set(found.filter(f => !keys || keys.has(f.category + '|' + f.key)).map(f => f.index));
    return lines.filter((_, i) => !drop.has(i)).join(eol);
}

// Garde définitivement : retire seulement le commentaire d'étiquette, la ligne reste
function untagAdminItems(text, keys) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const { lines, found } = scanAdminLines(text);
    found.filter(f => !keys || keys.has(f.category + '|' + f.key)).forEach(f => { lines[f.index] = lines[f.index].replace(ADMIN_TAG_RE, ''); });
    return lines.join(eol);
}


function wrapSourceAsFile(sourceText) {
    return `${DATA_JS_HEADER}const LOCAL_GENSHIN_SOURCE = ${sourceText};\nconst LOCAL_GENSHIN_DATA = LOCAL_GENSHIN_SOURCE();\n`;
}

// Lit les données au format JSON5 sans exécuter de JavaScript
function parseSourceData(sourceText) {
    const match = String(sourceText).match(/^\s*\(\s*\)\s*=>\s*\(\s*([\s\S]*)\s*\)\s*;?\s*$/);

    if (!match) {
        throw new Error('Format des données invalide.');
    }

    return JSON5.parse(match[1]);
}

// Remplace les données en mémoire par celles d'un texte source
function applyBaseText(text) {
    const data = parseSourceData(text);
    Object.keys(data).forEach(category => {
        LOCAL_GENSHIN_DATA[category] = data[category];
    });
}

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Le marqueur (texte du commentaire) correspond-il à cet élément ? « 5 étoiles » + type d'arme / d'artéfact
function markerAccepts(markerText, category, item) {
    const text = markerText.toLowerCase();
    const stars = text.match(/(\d)\s*étoile/);
    if (stars && Number(stars[1]) !== Number(item.rarity)) return false;
    if (category === 'characters') return text.includes('personnage');
    const type = (item.type || '').trim().toLowerCase();
    if (!type) return false;
    return new RegExp(`(?<![\\p{L}])${escapeRegExp(type)}(?![\\p{L}])`, 'u').test(text);
}

// Où insérer ? Juste avant le marqueur correspondant, sinon en fin de tableau
function locateInsertion(lines, category, item) {
    const start = lines.findIndex(l => new RegExp(`^\\s*${category}\\s*:\\s*\\[`).test(l));
    if (start === -1) return null;
    let end = -1;
    for (let i = start + 1;i < lines.length;i++) {
        if (/^\s*\]\s*,?\s*$/.test(lines[i])) { end = i; break; }
    }
    if (end === -1) return null;

    for (let i = start + 1;i < end;i++) {
        const m = lines[i].match(/^(\s*)\/\/\s*Pour Claude\b(.*)$/i);
        if (m && markerAccepts(m[2], category, item)) return { index: i, indent: m[1], marker: lines[i].trim(), fixCommaAt: -1 };
    }

    let prev = end - 1;
    while (prev > start && (lines[prev].trim() === '' || /^\s*\/\//.test(lines[prev]))) prev--;
    const indent = prev > start ? lines[prev].match(/^(\s*)/)[1] : '        ';
    return { index: end, indent, marker: null, fixCommaAt: prev > start ? prev : -1 };
}

// data.js sans tableau « effects » : on le crée juste avant la fin de l'objet
function ensureEffectsArray(text) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    if (lines.some(l => /^\s*effects\s*:\s*\[/.test(l))) return text;
    let close = -1;
    for (let i = lines.length - 1;i >= 0;i--) { if (/^\s*\}\)\s*;?\s*$/.test(lines[i])) { close = i; break; } }
    if (close < 0) return text;
    let prev = close - 1;
    while (prev >= 0 && (lines[prev].trim() === '' || /^\s*\/\//.test(lines[prev]))) prev--;
    if (prev >= 0 && !/,\s*$/.test(lines[prev])) lines[prev] = lines[prev].replace(/\s+$/, '') + ',';
    lines.splice(close, 0, '    effects: [', '    ]');
    return lines.join(eol);
}

function insertItemIntoSource(text, category, item) {
    if (category === 'effects') text = ensureEffectsArray(text);
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    const spot = locateInsertion(lines, category, item);
    if (!spot) throw new Error(`Tableau « ${category} » introuvable dans data.js`);
    if (spot.fixCommaAt >= 0) {
        const prevLine = lines[spot.fixCommaAt];
        const bare = prevLine.replace(ADMIN_TAG_RE, '').replace(/[ \t]+$/, '');
        if (!/,$/.test(bare)) lines[spot.fixCommaAt] = bare + ',' + (ADMIN_TAG_RE.test(prevLine) ? ' ' + ADMIN_TAG : '');
    }
    const kept = customKeep.has(category + '|' + itemKey(category, item));
    lines.splice(spot.index, 0, spot.indent + serializeItem(item) + (kept ? ',' : ', ' + ADMIN_TAG));
    return lines.join(eol);
}

function findMarkerComment(text, category, item) {
    const spot = locateInsertion(text.split(/\r?\n/), category, item);
    return spot ? spot.marker : null;
}

// Texte de data.js d'origine + tous les ajouts en attente, chacun inséré à son marqueur
// Ligne d'un élément (repéré par sa clé d'identité) dans le tableau d'une catégorie
function findItemLine(lines, category, key) {
    const start = lines.findIndex(l => new RegExp(`^\\s*${category}\\s*:\\s*\\[`).test(l));
    if (start === -1) return null;
    const wantedName = key.split('|')[0];
    for (let i = start + 1;i < lines.length;i++) {
        const line = lines[i];
        if (/^\s*\]\s*,?\s*$/.test(line)) break;
        const m = line.match(/^(\s*)(\{.*\})(\s*,?)((?:\s*\/\/.*)?)\s*$/);
        if (!m) continue;
        const nameMatch = m[2].match(/^\{\s*name:\s*("(?:[^"\\]|\\.)*")/);
        if (!nameMatch) continue;
        let name;
        try { name = JSON5.parse(nameMatch[1]); } catch (e) { continue; }
        if (String(name).trim().toLowerCase() !== wantedName) continue;
        let item;
        try { item = JSON5.parse(m[2]); } catch (e) { continue; }
        if (itemKey(category, item) === key) return { index: i, indent: m[1], comment: m[4] || '', item };
    }
    return null;
}

// Remplace la ligne d'un élément en gardant sa place, son indentation et son éventuel commentaire de fin
function replaceItemInSource(text, category, originalKey, newItem) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    const found = findItemLine(lines, category, originalKey);
    if (!found) return null;
    lines[found.index] = found.indent + serializeItem(newItem) + ',' + found.comment;
    return lines.join(eol);
}

// Applique les modifications en attente à un texte source (stats : compteurs facultatifs)
function applyEditsToSource(text, stats) {
    Object.keys(customEdits).forEach(category => {
        customEdits[category].forEach(edit => {
            const lines = text.split(/\r?\n/);
            const located = findItemLine(lines, category, edit.originalKey) || findItemLine(lines, category, itemKey(category, edit.item));
            if (!located) { if (stats) stats.skipped++; return; }
            if (sameItem(located.item, edit.item)) return;   // déjà appliquée
            const replaced = replaceItemInSource(text, category, itemKey(category, located.item), edit.item);
            if (replaced) { text = replaced; if (stats) stats.edited++; }
        });
    });
    return text;
}

// Annule des modifications déjà présentes dans un texte source : l'élément reprend sa version d'origine.
// Si la version du texte a changé depuis (modifiée ailleurs), on n'y touche pas.
function revertEditsInSource(text, reverts) {
    const base = getBaseData();
    reverts.forEach(({ category, edit }) => {
        const original = (base[category] || []).find(item => itemKey(category, item) === edit.originalKey);
        if (!original) return;
        const located = findItemLine(text.split(/\r?\n/), category, itemKey(category, edit.item));
        if (!located || !sameItem(located.item, edit.item)) return;
        const replaced = replaceItemInSource(text, category, itemKey(category, edit.item), original);
        if (replaced) text = replaced;
    });
    return text;
}

// Données d'origine (sans aucune modification en attente), pour comparer
let baseDataCache = { text: null, data: null };
function getBaseData() {
    if (baseDataCache.text !== sourceBaseText) {
        baseDataCache = { text: sourceBaseText, data: parseSourceData(sourceBaseText) };
    }
    return baseDataCache.data;
}

function hasPendingChanges() {
    return Object.values(customItems).some(list => list.length) || Object.values(customEdits).some(list => list.length)
        || customFileOps.untag.size > 0 || customFileOps.remove.size > 0;
}

function buildSourceText() {
    let text = applyEditsToSource(sourceBaseText);
    Object.keys(customItems).forEach(category => {
        customItems[category].forEach(item => { text = insertItemIntoSource(text, category, item); });
    });
    return text;
}

// Recharge les données en mémoire depuis ce texte : l'ordre affiché = l'ordre du futur data.js
function rebuildDataFromSource(force = false) {
    if (!HAS_SOURCE) return false;
    if (!force && !hasPendingChanges()) return true;
    try {
        const data = parseSourceData(buildSourceText());
        Object.keys(data).forEach(category => { LOCAL_GENSHIN_DATA[category] = data[category]; });
        return true;
    } catch (e) {
        console.error('Insertion aux marqueurs impossible, ajout en fin de liste :', e);
        return false;
    }
}

// --- CONVERSION d'un data.js ancien format (avec ses commentaires) vers le format à marqueurs ---
function countMarkers(text) {
    // Seulement les vraies lignes de marqueur (le commentaire d'en-tête du fichier n'en est pas un)
    return (text.match(/^[ \t]*\/\/\s*Pour Claude\b/gim) || []).length;
}

function convertLegacyDataJs(text) {
    const normalized = text.replace(/\r\n/g, '\n');
    const start = /const\s+LOCAL_GENSHIN_DATA\s*=\s*\{/.exec(normalized);
    if (!start || !/\}\s*;?\s*$/.test(normalized)) return null;
    const body = normalized.slice(start.index + start[0].length).replace(/\s*\}\s*;?\s*$/, '');
    const converted = `${DATA_JS_HEADER}const LOCAL_GENSHIN_SOURCE = () => ({${body}\n});\nconst LOCAL_GENSHIN_DATA = LOCAL_GENSHIN_SOURCE();\n`;
    try {
        const sourceOnly = converted.slice(converted.indexOf('const LOCAL_GENSHIN_SOURCE = ') + 'const LOCAL_GENSHIN_SOURCE = '.length, converted.lastIndexOf(';\nconst LOCAL_GENSHIN_DATA'));
        const data = parseSourceData(sourceOnly);
        if (!data || !Array.isArray(data.characters)) return null;
    } catch (e) {
        return null;
    }
    return converted;
}

function handleConvertFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
        const text = String(reader.result);
        if (/LOCAL_GENSHIN_SOURCE/.test(text)) {
            showToast('ℹ️ Ce fichier est déjà au bon format : rien à convertir.', false, 4000);
            return;
        }
        const converted = convertLegacyDataJs(text);
        if (!converted) {
            showToast('❌ Fichier non reconnu : il doit contenir « const LOCAL_GENSHIN_DATA = { … }; ».', true, 5000);
            return;
        }
        downloadTextFile(converted, 'data.js');
        showToast(`✅ data.js converti (${countMarkers(converted)} marqueur(s) « //Pour Claude » conservé(s)). Remplacez votre fichier par celui téléchargé, puis faites Ctrl+F5.`, false, 9000);
    };
    reader.readAsText(file, 'utf-8');
}

function buildDataJs() {
    if (HAS_SOURCE) {
        try {
            return wrapSourceAsFile(buildSourceText());
        } catch (e) {
            console.error('Export avec marqueurs impossible, export classique :', e);
        }
    }
    return buildDataJsLegacy();
}

function downloadTextFile(text, filename) {
    const blob = new Blob([text], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadDataJs() {
    downloadTextFile(buildDataJs(), 'data.js');
}

// --- FORMULAIRE ADMIN (reprend les champs d'un personnage de data.js) ---
const ADMIN_ELEMENTS = ['Pyro', 'Hydro', 'Anémo', 'Électro', 'Dendro', 'Cryo', 'Géo'];
const ADMIN_POWER_KEYS = [
    ['divin', 'Divin (Vision, par défaut)'], ['gnosis', 'Gnosis'], ['autorité', 'Autorité'],
    ['serpent', 'Serpent'], ['lunaire', 'Lunaire'], ['trilunaire', 'Trilunaire'], ['stellaire', 'Stellaire'], ['coeur', 'Coeur']
];
const ADMIN_WEAPONS = ['Épée à une main', 'Épée à deux mains', 'Arme d\'hast', 'Arc', 'Catalyseur'];
const ADMIN_ELEVATIONS = ['ATQ %', 'PV %', 'DÉF %', 'Maîtrise élémentaire', 'Recharge d\'énergie', 'Taux CRIT', 'DGT CRIT',
    'Bonus de soins', 'Bonus de DGT Physique', 'Bonus de DGT Pyro', 'Bonus de DGT Hydro', 'Bonus de DGT Anémo',
    'Bonus de DGT Électro', 'Bonus de DGT Dendro', 'Bonus de DGT Cryo', 'Bonus de DGT Géo'];
const ADMIN_NATIONS = ['Mondstadt', 'Liyue', 'Inazuma', 'Sumeru', 'Fontaine', 'Natlan', 'Nod-Krai', 'Snezhnaya', 'Aucune', 'Autre'];
// [clé du nom, clé de la description, libellé]
const ADMIN_TALENTS = [
    ['normale', 'desc', 'Attaque normale'],
    ['compétence', 'compdesc', 'Compétence élémentaire (E)'],
    ['ultime', 'ultdesc', 'Déchaînement élémentaire (Q)'],
    ['élévation1', 'elevdesc1', 'Aptitude d\'élévation n°1'],
    ['élévation2', 'elevdesc2', 'Aptitude d\'élévation n°2'],
    ['passive1', 'passdesc1', 'Aptitude passive n°1'],
    ['passive2', 'passdesc2', 'Aptitude passive n°2'],
    ['supplémentaire', 'suppdesc', 'Aptitude supplémentaire']
];

function adminOptions(list) {
    return '<option value=""></option>' + list.map(o => `<option value="${o}">${o}</option>`).join('');
}

function adminTextField(key, label, extra = '') {
    return `<div class="admin-field"><label>${label}</label><input type="text" data-key="${key}" ${extra}></div>`;
}

function adminSelectField(key, label, list) {
    return `<div class="admin-field"><label>${label}</label><select data-key="${key}">${adminOptions(list)}</select></div>`;
}

function adminBlock(nameKey, descKey, label, namePlaceholder) {
    return `
        <div class="admin-block">
            <strong>${label}</strong>
            <input type="text" data-key="${nameKey}" placeholder="${namePlaceholder}">
            <textarea data-key="${descKey}" rows="3" placeholder="Description (Entrée = retour à la ligne, HTML accepté)"></textarea>
        </div>`;
}

// --- ADMIN : personnages, armes, artéfacts ---
const ADMIN_CATEGORIES = {
    characters: { icon: '👤', switchLabel: 'Personnage', nameLabel: 'Nom du personnage * :', saveLabel: 'Enregistrer le personnage', the: 'Le personnage' },
    weapons: { icon: '⚔️', switchLabel: 'Arme', nameLabel: 'Nom de l\'arme * :', saveLabel: 'Enregistrer l\'arme', the: 'L\'arme' },
    artifacts: { icon: '🧰', switchLabel: 'Artéfact', nameLabel: 'Nom de l\'artéfact * :', saveLabel: 'Enregistrer l\'artéfact', the: 'L\'artéfact' },
    effects: { icon: '🔖', switchLabel: 'Effet global', nameLabel: 'Nom de l\'effet * :', saveLabel: 'Enregistrer l\'effet global', the: 'L\'effet global' }
};
let adminCategory = 'characters';
let adminMode = 'add';          // 'add' (ajouter) ou 'edit' (modifier un élément existant)
let adminEditTarget = null;     // élément en cours de modification
let adminEditCtx = null;        // valeurs d'origine du formulaire de modification

const ADMIN_ARTIFACT_TYPES = ['Fleur de la vie', 'Plume de la mort', 'Sables du temps', 'Coupe d\'éonothème', 'Diadème de Logos'];
const ADMIN_WEAPON_SUBSTATS = ['ATQ %', 'PV %', 'DÉF %', 'Maîtrise élémentaire', 'Recharge d\'énergie', 'Taux CRIT', 'DGT CRIT', 'Bonus de DGT physiques'];
const ADMIN_WEAPON_OBTENTIONS = ['Voeux', 'Acte 1 Snezhnaya'];

function adminTextareaField(key, label, rows = 3, extra = '') {
    return `<div class="admin-field full"><label>${label}</label><textarea data-key="${key}" rows="${rows}" ${extra}></textarea></div>`;
}

// --- LIEN D'ICÔNE : construit à partir du type choisi + de la partie saisie à la main ---
const MAX_EFFECTS = 6;   // effets associés par personnage (effet1…effet6 / effetdesc1…effetdesc6)
const ADMIN_ICON_BASE = 'https://enka.network/ui/';
const ADMIN_WEAPON_ICON_TOKENS = { 'Épée à une main': 'Sword', 'Épée à deux mains': 'Claymore', 'Arme d\'hast': 'Pole', 'Arc': 'Bow', 'Catalyseur': 'Catalyst' };
const ADMIN_ARTIFACT_ICON_SUFFIX = { 'Coupe d\'éonothème': 1, 'Plume de la mort': 2, 'Diadème de Logos': 3, 'Fleur de la vie': 4, 'Sables du temps': 5 };
const ADMIN_ICON_EXAMPLES = { characters: 'Diluc', weapons: 'Falcon', artifacts: '14001' };

// Début et fin du lien selon la catégorie et le type choisi
function iconParts(category, typeValue) {
    if (category === 'characters') return { prefix: ADMIN_ICON_BASE + 'UI_AvatarIcon_Side_', suffix: '.png', token: '' };
    if (category === 'weapons') {
        const token = ADMIN_WEAPON_ICON_TOKENS[typeValue] || '';
        return { prefix: ADMIN_ICON_BASE + 'UI_EquipIcon_' + (token ? token + '_' : ''), suffix: '.png', token };
    }
    const n = ADMIN_ARTIFACT_ICON_SUFFIX[typeValue];
    return { prefix: ADMIN_ICON_BASE + 'UI_RelicIcon_', suffix: (n ? '_' + n : '') + '.png', token: '' };
}

// Lien complet = début + partie saisie + fin. Un lien complet collé est gardé tel quel.
function buildIconUrl(category, typeValue, part) {
    let p = (part || '').trim();
    if (!p) return '';
    const http = p.lastIndexOf('http');
    if (http >= 0) return p.slice(http);
    const { prefix, suffix, token } = iconParts(category, typeValue);
    if (token && p.toLowerCase().startsWith(token.toLowerCase() + '_')) p = p.slice(token.length + 1);
    return /\.png$/i.test(p) ? prefix + p : prefix + p + suffix;
}

function adminIconField(category) {
    return `<div class="admin-field full" data-icon-category="${category}">
        <label>URL de l'icône : <span class="admin-label-hint">(saisissez seulement la partie variable, le reste se complète selon le type)</span></label>
        <div class="icon-input-group">
            <span class="icon-affix icon-prefix"></span>
            <input type="text" data-key="iconPart">
            <span class="icon-affix icon-suffix"></span>
        </div>
        <div class="icon-preview" style="display:none"><img alt="Aperçu de l'icône"><small></small></div>
        <small class="admin-hint-inline icon-note"></small>
    </div>`;
}

let iconPreviewTimer = null;
function refreshIconField(form) {
    const field = form.querySelector('[data-icon-category]');
    if (!field) return;
    const category = field.getAttribute('data-icon-category');
    const typeEl = form.querySelector('[data-key="type"]');
    const type = typeEl ? typeEl.value : '';
    const parts = iconParts(category, type);
    const input = field.querySelector('[data-key="iconPart"]');
    field.querySelector('.icon-prefix').textContent = parts.prefix;
    field.querySelector('.icon-suffix').textContent = parts.suffix;
    input.placeholder = 'ex : ' + ADMIN_ICON_EXAMPLES[category];
    field.querySelector('.icon-note').textContent = (category !== 'characters' && !type) ? 'Choisissez d\'abord le type : le début et la fin du lien en dépendent.' : '';

    const url = buildIconUrl(category, type, input.value);
    const preview = field.querySelector('.icon-preview');
    const img = preview.querySelector('img');
    preview.style.display = url ? 'flex' : 'none';
    preview.querySelector('small').textContent = url;
    clearTimeout(iconPreviewTimer);
    if (url) {
        // image chargée après une courte pause pour ne pas multiplier les requêtes pendant la frappe
        iconPreviewTimer = setTimeout(() => {
            img.style.visibility = 'visible';
            img.onerror = () => { img.style.visibility = 'hidden'; };
            img.src = url;
        }, 400);
    }
}

function adminRarityField(list) {
    return `<div class="admin-field"><label>Rareté :</label><select data-key="rarity">${list.map(n => `<option value="${n}">${'★'.repeat(n)} (${n} étoiles)</option>`).join('')}</select></div>`;
}

// Champ texte avec suggestions (datalist) et valeur par défaut
function adminListField(key, label, values, defaultValue = '') {
    return `<div class="admin-field"><label>${label}</label>
        <input type="text" data-key="${key}" list="dl-${key}" value="${defaultValue}">
        <datalist id="dl-${key}">${values.map(v => `<option value="${v}"></option>`).join('')}</datalist></div>`;
}

// Les sets sont écrits « Nom du set : » dans data.js
function normalizeSetName(value) {
    const v = (value || '').trim();
    if (!v) return '';
    if (/:\s*$/.test(v)) return v.replace(/\s*:\s*$/, ' :');   // « Nom : » (forme de data.js)
    if (v.includes(':')) return v;                              // déjà un « : » dans le nom : on n'y touche pas
    return v + ' :';
}

function artifactSetNames() {
    return [...new Set((LOCAL_GENSHIN_DATA.artifacts || []).map(a => a.set).filter(v => v && /:$/.test(v)))].sort();
}

// ---------- Personnage ----------
function adminCharacterFormHtml() {
    const talentsHtml = ADMIN_TALENTS.map(([nk, dk, label]) => adminBlock(nk, dk, label, 'Nom')).join('')
        + `<div class="admin-block"><strong>Textes d'ambiance (facultatif)</strong>
            <textarea data-key="infocomp" rows="2" placeholder="Texte d'ambiance de la compétence élémentaire (E), affiché en italique"></textarea>
            <textarea data-key="infoult" rows="2" placeholder="Texte d'ambiance du déchaînement élémentaire (Q), affiché en italique"></textarea></div>`;

    const constellationsHtml = [1, 2, 3, 4, 5, 6]
        .map(n => adminBlock('c' + n, `c${n}desc`, `Constellation niv. ${n}`, 'Nom')).join('');

    const effectsHtml = Array.from({ length: MAX_EFFECTS }, (_, i) =>
        adminBlock('effet' + (i + 1), 'effetdesc' + (i + 1), 'Effet associé n°' + (i + 1))).join('');

    const powerOptions = ADMIN_POWER_KEYS.map(([k, label]) => `<option value="${k}">${label}</option>`).join('');

    return `
        <div class="admin-grid">
            ${adminTextField('name', ADMIN_CATEGORIES.characters.nameLabel, 'required')}
            ${adminSelectField('element', 'Élément :', ADMIN_ELEMENTS)}
            <div class="admin-field"><label>Source de pouvoir :</label><select data-key="powerKey">${powerOptions}</select></div>
            ${adminSelectField('weapon', 'Type d\'arme :', ADMIN_WEAPONS)}
            ${adminRarityField([5, 4])}
            ${adminSelectField('elevation', 'Stat. d\'élévation :', ADMIN_ELEVATIONS)}
            ${adminSelectField('nation', 'Nation / Région :', ADMIN_NATIONS)}
            ${adminTextField('affiliation', 'Affiliation :')}
            ${adminTextField('constellation', 'Nom de la constellation :')}
            ${adminTextField('anniversaire', 'Anniversaire (jour/mois) :', 'placeholder="Ex: 14/3"')}
            ${adminIconField('characters')}
            ${adminTextareaField('description', 'Description :')}
        </div>

        <details class="admin-section">
            <summary>✨ Aptitudes (facultatif)</summary>
            <p class="admin-hint">Visibles dans l'onglet « Aptitudes ».</p>
            <div class="admin-grid">${talentsHtml}</div>
        </details>

        <details class="admin-section">
            <summary>🌟 Constellations (facultatif)</summary>
            <p class="admin-hint">Visibles dans l'onglet « Constellation » (au minimum la niveau 1).</p>
            <div class="admin-grid">${constellationsHtml}</div>
        </details>

        <details class="admin-section">
            <summary>🔖 Effets associés (facultatif)</summary>
            <p class="admin-hint">Comme dans le jeu : des mots en <span class='kw'>jaune souligné</span> dans les textes ouvrent ce panneau au clic. Définissez ici chaque effet (nom + description), puis sélectionnez un mot dans un texte et choisissez l'effet avec « 🔖 Mot-clé » dans la barre d'outils.</p>
            <div class="admin-grid">${effectsHtml}</div>
        </details>`;
}

function collectCharacter(val) {
    // Même ordre de clés que dans data.js
    const item = { name: val('name') };
    item[val('powerKey') || 'divin'] = val('element');
    item.weapon = val('weapon');
    item.rarity = parseInt(val('rarity')) || 5;
    item.elevation = val('elevation');
    item.icon = buildIconUrl('characters', '', val('iconPart')) || 'https://enka.network/ui/UI_AvatarIcon_Side_PlayerBoy.png';
    ['anniversaire', 'nation', 'affiliation', 'constellation', 'description'].forEach(k => { item[k] = val(k); });
    ADMIN_TALENTS.forEach(([nk, dk]) => { item[nk] = val(nk); item[dk] = val(dk); });
    [1, 2, 3, 4, 5, 6].forEach(n => { item['c' + n] = val('c' + n); item[`c${n}desc`] = val(`c${n}desc`); });
    for (let n = 1;n <= MAX_EFFECTS;n++) {
        if (val('effet' + n)) item['effet' + n] = val('effet' + n);
        if (val('effetdesc' + n)) item['effetdesc' + n] = val('effetdesc' + n);
    }
    ['infocomp', 'infoult'].forEach(k => { if (val(k)) item[k] = val(k); });
    return item;
}

// ---------- Arme ----------
function adminWeaponFormHtml() {
    return `
        <div class="admin-grid">
            ${adminTextField('name', ADMIN_CATEGORIES.weapons.nameLabel, 'required')}
            ${adminSelectField('type', 'Type d\'arme :', ADMIN_WEAPONS)}
            ${adminRarityField([5, 4, 3])}
            ${adminListField('obtention', 'Obtention :', ADMIN_WEAPON_OBTENTIONS, 'Voeux')}
            ${adminListField('main', 'Stat. principale :', ['ATQ de base'], 'ATQ de base')}
            ${adminSelectField('sub', 'Stat. secondaire :', ADMIN_WEAPON_SUBSTATS)}
            ${adminTextField('names', 'Nom de l\'effet (passif) :')}
            ${adminIconField('weapons')}
            ${adminTextareaField('effect', 'Effet (passif) :', 5, 'placeholder="• Augmente l\'ATQ de 20 %…"')}
            ${adminTextareaField('description', 'Description :')}
        </div>`;
}

function collectWeapon(val) {
    // Même ordre de clés que dans data.js
    return {
        name: val('name'),
        type: val('type'),
        rarity: parseInt(val('rarity')) || 5,
        icon: buildIconUrl('weapons', val('type'), val('iconPart')),
        obtention: val('obtention'),
        main: val('main'),
        sub: val('sub'),
        names: val('names'),
        effect: val('effect'),
        description: val('description')
    };
}

// ---------- Artéfact ----------
function adminArtifactFormHtml() {
    return `
        <div class="admin-grid">
            ${adminTextField('name', ADMIN_CATEGORIES.artifacts.nameLabel, 'required')}
            ${adminSelectField('type', 'Type d\'artéfact :', ADMIN_ARTIFACT_TYPES)}
            ${adminRarityField([5, 4])}
            ${adminListField('obtention', 'Obtention :', ['Donjon'], 'Donjon')}
            ${adminListField('set', 'Nom du set :', artifactSetNames())}
            ${adminIconField('artifacts')}
            ${adminTextareaField('bonus2', 'Bonus de set (2 pièces) :', 2)}
            ${adminTextareaField('bonus4', 'Bonus de set (4 pièces) :', 2)}
            ${adminTextareaField('description', 'Description :')}
        </div>
        <p class="admin-hint">Le nom du set se termine par « : » dans data.js, c'est ajouté automatiquement. Si le set existe déjà, ses bonus sont préremplis.</p>`;
}

function collectArtifact(val) {
    const parts = [];
    if (val('bonus2')) parts.push(`Set de 2 pièce(s) : ${val('bonus2')}`);
    if (val('bonus4')) parts.push(`Set de 4 pièce(s) : ${val('bonus4')}`);
    // Même ordre de clés que dans data.js
    return {
        name: val('name'),
        rarity: parseInt(val('rarity')) || 5,
        type: val('type'),
        icon: buildIconUrl('artifacts', val('type'), val('iconPart')),
        obtention: val('obtention'),
        set: normalizeSetName(val('set')),
        effect: parts.length ? parts.join(' <br>') : ((val.original && val.original.effect) || ''),
        description: val('description')
    };
}

// ---------- Effet global (valable pour tous les personnages) ----------
function adminEffectFormHtml() {
    return `
        <div class="admin-grid">
            ${adminTextField('name', ADMIN_CATEGORIES.effects.nameLabel, 'required')}
            ${adminTextareaField('desc', 'Description de l\'effet :', 8)}
        </div>
        <p class="admin-hint">Un effet global se définit une seule fois ici. Ensuite, dans n'importe quel texte de personnage, sélectionnez un mot puis cliquez sur le bouton « 🌐 nom de l'effet » de la barre d'outils : le mot devient jaune souligné et ouvre cet effet. Si un personnage possède un effet associé du même nom, c'est le sien qui s'ouvre.</p>`;
}

function collectEffect(val) {
    return { name: val('name'), desc: val('desc') };
}

// ---------- Enregistrement commun ----------
// --- PUBLICATION AUTOMATIQUE SUR GITHUB (API « contents », jeton personnel stocké uniquement dans ce navigateur) ---
const GITHUB_SETTINGS_KEY = 'genshin_github_sync';

function loadGithubSettings() {
    try {
        const settings = JSON.parse(localStorage.getItem(GITHUB_SETTINGS_KEY)) || {};

        // Supprime l'ancien token éventuellement enregistré dans le navigateur
        if (settings.token) {
            delete settings.token;
            localStorage.setItem(GITHUB_SETTINGS_KEY, JSON.stringify(settings));
        }

        return settings;
    } catch (e) {
        return {};
    }
}

function saveGithubSettings(settings) {
    const safeSettings = { ...settings };
    delete safeSettings.token;

    localStorage.setItem(GITHUB_SETTINGS_KEY, JSON.stringify(safeSettings));
}

function githubReady(settings) {
    return !!(settings && settings.enabled && isAdminMode());
}
function utf8ToBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0;i < bytes.length;i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(binary);
}

function base64ToUtf8(base64) {
    const binary = atob(base64.replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
}

function githubErrorMessage(status, json) {
    const details = json && (json.message || json.error)
        ? ` Détail : ${json.message || json.error}`
        : '';

    if (status === 401) {
        const serverError = String(json && (json.error || json.message) || '');

        if (/session administrateur invalide ou expirée/i.test(serverError)) {
            return 'Session administrateur expirée. Reconnectez-vous à l’espace Admin puis relancez la publication.';
        }

        return `Authentification GitHub refusée : vérifiez le jeton GitHub configuré.${details}`;
    }

    if (status === 403) {
        return `Accès refusé : le jeton n'a pas la permission « Contents : Read and write » sur ce dépôt (ou limite de requêtes atteinte).${details}`;
    }

    if (status === 404) {
        return `Dépôt, branche ou fichier introuvable, ou le jeton n'a pas accès à ce dépôt.${details}`;
    }

    return `Erreur GitHub ${status}${details}`;
}

async function githubFetch(settings, method, body, raw = false) {
    const session = getAdminSession();

    if (!session) {
        throw new Error('Session administrateur absente ou expirée. Reconnectez-vous.');
    }

    const workerBody = {
        method,
        raw: !!raw
    };

    if (method === 'PUT' && body) {
        workerBody.message = body.message;
        workerBody.content = body.content;
        workerBody.sha = body.sha;
    }

    let res;

    try {
        res = await fetch(`${WORKER_URL}/github`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${session}`
            },
            body: JSON.stringify(workerBody),
            cache: 'no-store'
        });
    } catch (e) {
        throw new Error('Connexion à Cloudflare impossible. Vérifiez votre connexion Internet.');
    }

    if (raw) {
        const responseText = await res.text();
        let json = null;

        if (!res.ok) {
            try {
                json = JSON.parse(responseText);
            } catch (e) {}
        }

        return {
            ok: res.ok,
            status: res.status,
            text: res.ok ? responseText : '',
            json
        };
    }

    let json = null;

    try {
        json = await res.json();
    } catch (e) {}

    return { ok: res.ok, status: res.status, json };
}
// Lit data.js tel qu'il est sur GitHub (et pas la copie éventuellement en cache du site)
async function githubGetFile(settings) {
    const res = await githubFetch(settings, 'GET');
    if (!res.ok) throw new Error(githubErrorMessage(res.status, res.json));
    const info = res.json || {};
    if (
        typeof info.sha !== 'string' ||
        !/^[a-f0-9]{40}$/i.test(info.sha)
    ) {
        throw new Error('GitHub n’a pas fourni un SHA valide pour le fichier.');
    }
    let text;
    if (info.content && info.encoding === 'base64') {
        text = base64ToUtf8(info.content);
    } else {
        const rawRes = await githubFetch(settings, 'GET', null, true);   // fichier > 1 Mo : contenu brut
        if (!rawRes.ok) throw new Error(githubErrorMessage(rawRes.status, rawRes.json));
        text = rawRes.text;
    }
    return { text, sha: info.sha };
}

// Le texte « LOCAL_GENSHIN_SOURCE » d'un data.js (même format que celui produit par l'Admin)
function extractSource(fileText) {
    const m = fileText.match(/const LOCAL_GENSHIN_SOURCE = ([\s\S]*?);\s*\nconst LOCAL_GENSHIN_DATA = LOCAL_GENSHIN_SOURCE\(\);/);
    return m ? m[1] : null;
}

const GITHUB_FORMAT_ERROR = 'le data.js sur GitHub n\'est pas au format à marqueurs (« LOCAL_GENSHIN_SOURCE »). Mettez d\'abord en ligne le data.js converti.';

// Applique au texte source distant les modifications puis les ajouts en attente qui n'y sont pas encore
function applyPendingToSource(sourceText, stats) {
    const afterOps = applyFileOps(sourceText);
    const known = parseSourceData(afterOps);
    let text = applyEditsToSource(afterOps, stats);
    Object.keys(customItems).forEach(category => {
        const keys = new Set((known[category] || []).map(item => itemKey(category, item)));
        customItems[category].forEach(item => {
            if (!keys.has(itemKey(category, item))) text = insertItemIntoSource(text, category, item);
        });
    });
    return text;
}

// Lit le fichier distant, le transforme (transform reçoit le texte distant et renvoie le nouveau texte) puis l'enregistre
async function publishToGithub(settings, transform, message) {
    for (let attempt = 0;attempt < 2;attempt++) {
        const remote = await githubGetFile(settings);
        const newText = transform(remote.text);
        const put = await githubFetch(settings, 'PUT', {
            message,
            content: utf8ToBase64(newText),
            sha: remote.sha,
            branch: settings.branch || 'main'
        });
        if (put.ok) return { sha: put.json && put.json.commit ? put.json.commit.sha : '', text: newText };
        if (put.status === 409 || put.status === 422) continue;   // fichier modifié entre-temps : on relit et on recommence
        throw new Error(githubErrorMessage(put.status, put.json));
    }
    throw new Error('le fichier a été modifié en même temps ailleurs, réessayez.');
}

async function publishPending(commitMessage, label, verb = 'publié') {
    const settings = loadGithubSettings();
    const stats = { edited: 0, skipped: 0 };
    publishing = true;
    renderSyncBanner();
    try {
        const result = await publishToGithub(settings, remoteText => {
            stats.edited = 0; stats.skipped = 0;   // la transformation peut être rejouée après un conflit
            const source = extractSource(remoteText);
            if (!source) throw new Error(GITHUB_FORMAT_ERROR);
            return wrapSourceAsFile(applyPendingToSource(source, stats));
        }, commitMessage);
        markPendingPublished(stats.skipped === 0);   // si une modification a été ignorée, elle n'est pas publiée
        const warn = stats.skipped ? ` ⚠️ ${stats.skipped} modification(s) ignorée(s) : élément introuvable sur GitHub.` : '';
        showToast(`✅ ${label} ${verb} sur GitHub${result.sha ? ' (commit ' + result.sha.slice(0, 7) + ')' : ''}. Le site se met à jour dans 1 à 2 minutes.${warn}`, false, 10000);
    } catch (e) {
        downloadDataJs();
        showToast('❌ Publication sur GitHub impossible : ' + e.message + ' Le data.js a été téléchargé à la place.', true, 15000);
    } finally {
        publishing = false;
        renderSyncBanner();
    }
}

// Publie tous les changements en attente (bouton du bandeau)
async function publishNow() {
    if (!githubReady(loadGithubSettings())) {
        showToast('❌ La publication automatique n\'est pas activée dans ce navigateur : renseignez le dépôt et le jeton dans « ☁️ Publication automatique sur GitHub ».', true, 8000);
        return;
    }
    showToast('⏳ Publication sur GitHub en cours…', false, 3000);
    await publishPending('Publication des changements en attente via l\'Admin', 'Les changements en attente', 'publiés');
}

async function publishAddition(item) {
    return publishPending(`Ajout via l'Admin : ${item.name}`, `« ${item.name} »`);
}

function commitNewItem(category, item) {
    const info = ADMIN_CATEGORIES[category];
    const key = itemKey(category, item);
    if (LOCAL_GENSHIN_DATA[category].some(existing => itemKey(category, existing) === key)) {
        const detail = category === 'artifacts' ? ` (${item.type || 'type inconnu'}, ${item.rarity}★)` : '';
        showToast(`❌ ${info.the} « ${item.name} »${detail} existe déjà.`, true, 4000);
        return false;
    }

    const marker = HAS_SOURCE ? findMarkerComment(sourceBaseText, category, item) : null;
    customItems[category].push(item);
    if (!rebuildDataFromSource()) LOCAL_GENSHIN_DATA[category].push(item);
    try { localStorage.setItem(CUSTOM_STORAGE_KEYS[category], JSON.stringify(customItems[category])); } catch (err) { console.error(err); }

    if (!HAS_SOURCE) {
        showToast('⚠️ « ' + item.name + ' » ajouté sur le site, mais le téléchargement est bloqué : votre data.js est à l\'ancien format et l\'export effacerait vos commentaires « //Pour Claude ». Utilisez « Convertir mon data.js » dans l\'Admin.', true, 12000);
        document.querySelector(`.tab-btn[data-tab="${category === 'effects' ? 'admin' : category}"]`).click();
        return true;
    }
    const sync = githubReady(loadGithubSettings());
    if (!sync) downloadDataJs();
    const where = !HAS_SOURCE ? '' : marker ? ' à l\'emplacement du marqueur « //Pour Claude »' : ' en fin de liste (aucun marqueur correspondant)';
    if (sync) {
        showToast(`⏳ « ${item.name} » ajouté${where}. Publication sur GitHub en cours…`, false, 3000);
        publishAddition(item);
    } else {
        showToast(`✅ « ${item.name} » ajouté${where} ! Remplacez votre ancien data.js par le fichier téléchargé.`, false, 8000);
    }
    document.querySelector(`.tab-btn[data-tab="${category === 'effects' ? 'admin' : category}"]`).click();
    return true;
}

// Enregistre la modification d'un élément déjà présent (ou ajouté mais pas encore publié)
function commitEditedItem(category, original, newItem) {
    const info = ADMIN_CATEGORIES[category];
    const origKey = itemKey(category, original);
    const newKey = itemKey(category, newItem);
    if (newKey !== origKey && LOCAL_GENSHIN_DATA[category].some(existing => itemKey(category, existing) === newKey)) {
        showToast(`❌ ${info.the} « ${newItem.name} » existe déjà : choisissez un autre nom.`, true, 5000);
        return false;
    }
    if (sameItem(original, newItem)) {
        showToast('ℹ️ Aucune modification à enregistrer.', false, 3500);
        return false;
    }

    const pendingIndex = customItems[category].findIndex(item => itemKey(category, item) === origKey);
    if (pendingIndex >= 0) {
        // Élément ajouté via l'Admin mais pas encore dans data.js : on met simplement à jour l'ajout
        customItems[category][pendingIndex] = newItem;
        try { localStorage.setItem(CUSTOM_STORAGE_KEYS[category], JSON.stringify(customItems[category])); } catch (err) { console.error(err); }
    } else {
        const edits = customEdits[category];
        const index = edits.findIndex(edit => itemKey(category, edit.item) === origKey);
        const baseKey = index >= 0 ? edits[index].originalKey : origKey;
        const baseItem = (getBaseData()[category] || []).find(item => itemKey(category, item) === baseKey);
        if (baseItem && sameItem(baseItem, newItem)) {
            if (index >= 0) edits.splice(index, 1);                       // retour à la version d'origine
        } else if (index >= 0) {
            edits[index] = { originalKey: baseKey, item: newItem };
        } else {
            edits.push({ originalKey: baseKey, item: newItem });
        }
        saveCustomEdits();
    }

    if (!rebuildDataFromSource(true)) {
        showToast('❌ Modification impossible : data.js n\'a pas pu être relu correctement.', true, 6000);
        return false;
    }
    const tab = document.querySelector(`.tab-btn[data-tab="${category === 'effects' ? 'admin' : category}"]`);
    if (!hasPendingChanges()) {
        showToast(`ℹ️ « ${newItem.name} » est revenu à sa version d'origine : rien à enregistrer.`, false, 5000);
        if (tab) tab.click();
        return true;
    }
    const sync = githubReady(loadGithubSettings());
    if (sync) {
        showToast(`⏳ « ${newItem.name} » modifié. Publication sur GitHub en cours…`, false, 3000);
        publishPending(`Modification via l'Admin : ${newItem.name}`, `« ${newItem.name} »`, 'modifié et publié');
    } else {
        downloadDataJs();
        showToast(`✅ « ${newItem.name} » modifié ! Remplacez votre ancien data.js par le fichier téléchargé.`, false, 8000);
    }
    if (tab) tab.click();
    return true;
}

// --- ÉDITEUR DE COULEUR (à la Word) + APERÇU ---
const ADMIN_COLOR_PRESETS = [
    ['#ffa500', 'Orange (titres)'],
    ['#f5a0a0', 'Rose (dégâts élémentaires)']
];
let adminActiveTextarea = null;

// Entrée = retour à la ligne (converti en <br>, sans doubler un <br> déjà tapé en fin de ligne)
function newlinesToBr(value) {
    return value
        .replace(/(<br\s*\/?>)[ \t]*\r?\n/gi, '$1')
        .replace(/\r?\n/g, '<br>');
}

// Retire les <span> qui répondent au test ; le </span> retiré est toujours celui du <span> retiré (les autres restent)
function stripSpans(html, shouldRemove) {
    const re = /<(\/?)span\b[^>]*>/gi;
    const stack = [];
    const parts = [];
    let last = 0, m;
    while ((m = re.exec(html))) {
        parts.push(html.slice(last, m.index));
        last = m.index + m[0].length;
        if (!m[1]) {
            const remove = shouldRemove(m[0]);
            stack.push(remove);
            if (!remove) parts.push(m[0]);
        } else {
            const remove = stack.pop();
            if (remove === undefined || !remove) parts.push(m[0]);
        }
    }
    parts.push(html.slice(last));
    return parts.join('');
}
function stripColorSpans(text) { return stripSpans(text, tag => /style=['"]color:/i.test(tag)); }
function stripKeywordSpans(text) { return stripSpans(text, tag => /class=['"]kw['"]/i.test(tag)); }

// Styles de texte : gras, italique, souligné, barré
const ADMIN_TEXT_STYLES = [
    { tag: 'b', label: 'B', title: 'Gras (Ctrl+B)', css: 'font-weight:bold' },
    { tag: 'i', label: 'I', title: 'Italique (Ctrl+I)', css: 'font-style:italic' },
    { tag: 'u', label: 'U', title: 'Souligné (Ctrl+U)', css: 'text-decoration:underline' },
    { tag: 's', label: 'S', title: 'Barré', css: 'text-decoration:line-through' }
];

function adminToolbarHtml(category) {
    const styleButtons = ADMIN_TEXT_STYLES.map(st =>
        `<button type="button" class="style-btn" data-style="${st.tag}" title="${st.title}" style="${st.css}">${st.label}</button>`
    ).join('');
    const swatches = ADMIN_COLOR_PRESETS.map(([color, label]) =>
        `<button type="button" class="color-swatch" data-color="${color}" title="${label}" style="background:${color}"></button>`
    ).join('');
    return `
        <div class="admin-toolbar">
            <span class="admin-toolbar-label">✍️ Style :</span>
            ${styleButtons}
            <span class="admin-toolbar-sep"></span>
            <span class="admin-toolbar-label">🎨 Couleur du texte :</span>
            ${swatches}
            <label class="color-custom" title="Choisir une autre couleur">Autre
                <input type="color" id="adminColorPicker" value="#4a90e2"></label>
            <button type="button" id="adminColorClear" class="admin-btn small">✖ Retirer la couleur</button>
            ${(category === 'characters' || category === 'effects') ? `<span class="admin-toolbar-sep"></span>
            <span class="admin-toolbar-label">🔖 Mot-clé :</span>
            <span id="adminKeywordButtons" class="kw-buttons"></span>
            <button type="button" id="adminKeywordClear" class="admin-btn small">✖ Retirer le mot-clé</button>` : ''}
            <span class="admin-hint-inline">Sélectionnez du texte dans une zone de texte, puis choisissez un style ou une couleur (un second clic sur un style le retire). Raccourcis : Ctrl+B, Ctrl+I, Ctrl+U.</span>
        </div>`;
}

// Remplace [regionStart, regionEnd[ par `replacement` (historique Ctrl+Z conservé si possible)
function replaceTextareaRegion(ta, regionStart, regionEnd, replacement, selFrom, selTo) {
    ta.focus();
    ta.setSelectionRange(regionStart, regionEnd);
    let done = false;
    try { done = document.execCommand('insertText', false, replacement); } catch (e) {}
    if (!done) ta.setRangeText(replacement, regionStart, regionEnd, 'end');
    ta.setSelectionRange(regionStart + selFrom, regionStart + selTo);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
}

function getColorTarget() {
    const ta = adminActiveTextarea;
    if (!ta || !ta.isConnected) {
        showToast('Cliquez dans une zone de texte, puis sélectionnez le texte à colorer.', true, 3500);
        return null;
    }
    return ta;
}

// Le texte sélectionné est-il déjà entouré d'un <span style='color: …;'> ?
function findColorWrapper(ta) {
    const before = ta.value.slice(0, ta.selectionStart);
    const after = ta.value.slice(ta.selectionEnd);
    const m = before.match(/<span style='color: #[0-9a-fA-F]{3,8};'>$/);
    return (m && after.startsWith('</span>')) ? m[0] : null;
}

function applyTextColor(color) {
    const ta = getColorTarget();
    if (!ta) return;
    if (selectionCutsTag(ta.value, ta.selectionStart, ta.selectionEnd)) { showToast(CUT_TAG_MESSAGE, true, 5000); return; }
    const start = ta.selectionStart, end = ta.selectionEnd;
    const open = `<span style='color: ${color};'>`;
    const wrapper = findColorWrapper(ta);
    if (wrapper) {
        // Déjà coloré : on change seulement la couleur
        const inner = ta.value.slice(start, end);
        replaceTextareaRegion(ta, start - wrapper.length, end + '</span>'.length, open + inner + '</span>', open.length, open.length + inner.length);
    } else {
        const inner = stripColorSpans(ta.value.slice(start, end));
        replaceTextareaRegion(ta, start, end, open + inner + '</span>', open.length, open.length + inner.length);
    }
}

function clearTextColor() {
    const ta = getColorTarget();
    if (!ta) return;
    if (selectionCutsTag(ta.value, ta.selectionStart, ta.selectionEnd)) { showToast(CUT_TAG_MESSAGE, true, 5000); return; }
    const start = ta.selectionStart, end = ta.selectionEnd;
    const wrapper = findColorWrapper(ta);
    if (wrapper) {
        const inner = ta.value.slice(start, end);
        replaceTextareaRegion(ta, start - wrapper.length, end + '</span>'.length, inner, 0, inner.length);
    } else {
        const inner = stripColorSpans(ta.value.slice(start, end));
        replaceTextareaRegion(ta, start, end, inner, 0, inner.length);
    }
}

// --- STYLES DE TEXTE (gras, italique, souligné, barré) ---
function getTextTarget() {
    const ta = adminActiveTextarea;
    if (!ta || !ta.isConnected) {
        showToast('Cliquez dans une zone de texte, puis sélectionnez le texte à mettre en forme.', true, 3500);
        return null;
    }
    return ta;
}

const CUT_TAG_MESSAGE = '❌ La sélection coupe une balise (couleur, style ou mot-clé) : élargissez-la ou réduisez-la pour qu\'elle commence et finisse hors des balises.';

// Le début ou la fin de la sélection tombe-t-il à l'intérieur d'une balise <...> ?
function selectionCutsTag(value, start, end) {
    return [start, end].some(pos => {
        if (pos <= 0) return false;
        return value.lastIndexOf('<', pos - 1) > value.lastIndexOf('>', pos - 1);
    });
}

// Le texte HTML est-il équilibré (chaque balise ouverte est refermée dans le bon ordre) ?
function isBalancedHtml(html) {
    const stack = [];
    const re = /<(\/?)(b|i|u|s|span)(?:\s[^>]*)?>/gi;
    let m;
    while ((m = re.exec(html))) {
        const tag = m[2].toLowerCase();
        if (!m[1]) stack.push(tag);
        else if (stack.pop() !== tag) return false;
    }
    return stack.length === 0;
}

// Balises (b, i, u, s, span) qui entourent exactement la sélection, de la plus proche à la plus éloignée
function findWrapperLayers(value, start, end) {
    const layers = [];
    let b = start, e = end;
    for (;;) {
        const m = value.slice(0, b).match(/<(b|i|u|s|span)(?:\s[^>]*)?>$/i);
        if (!m) break;
        const tag = m[1].toLowerCase();
        const close = `</${tag}>`;
        if (value.slice(e, e + close.length).toLowerCase() !== close) break;
        layers.push({ tag, openText: m[0], openStart: b - m[0].length, openEnd: b, closeStart: e, closeEnd: e + close.length });
        b -= m[0].length;
        e += close.length;
    }
    return layers;
}

// Met / retire un style sur la sélection (sans sélection : insère la balise et place le curseur à l'intérieur)
function toggleTextStyle(tag) {
    const ta = getTextTarget();
    if (!ta) return;
    if (selectionCutsTag(ta.value, ta.selectionStart, ta.selectionEnd)) { showToast(CUT_TAG_MESSAGE, true, 5000); return; }
    const value = ta.value;
    const start = ta.selectionStart, end = ta.selectionEnd;
    const selected = value.slice(start, end);
    const open = `<${tag}>`, close = `</${tag}>`;

    // 1) La sélection est déjà dans ce style (même avec d'autres balises entre les deux) : on le retire
    const layer = findWrapperLayers(value, start, end).find(l => l.tag === tag);
    if (layer) {
        const inner = value.slice(layer.openEnd, layer.closeStart);
        replaceTextareaRegion(ta, layer.openStart, layer.closeEnd, inner, start - layer.openEnd, end - layer.openEnd);
        return;
    }

    // 2) La sélection contient elle-même tout le style (balises comprises) : on le retire
    const whole = selected.match(new RegExp(`^<${tag}>([\\s\\S]*)</${tag}>$`, 'i'));
    if (whole && isBalancedHtml(whole[1])) {
        replaceTextareaRegion(ta, start, end, whole[1], 0, whole[1].length);
        return;
    }

    // 3) Sinon on entoure la sélection (elle ne doit pas couper une balise)
    if (!isBalancedHtml(selected)) {
        showToast('❌ La sélection coupe une balise (couleur ou style) : élargissez-la ou réduisez-la.', true, 4500);
        return;
    }
    const inner = selected.replace(new RegExp(`</?${tag}>`, 'gi'), '');   // pas de balise identique imbriquée
    replaceTextareaRegion(ta, start, end, open + inner + close, open.length, open.length + inner.length);
}

// --- MOTS-CLÉS (jaune souligné, ouvrent le panneau « Effets associés ») ---
function keywordOpenTag(name) {
    return `<span class='kw' data-effet='${String(name).replace(/'/g, '&#39;')}'>`;
}

function isKeywordLayer(layer) {
    return layer.tag === 'span' && /class=['"]kw['"]/i.test(layer.openText);
}

// Marque la sélection comme mot-clé lié à un effet (sans sélection : balise vide, curseur à l'intérieur)
function applyKeyword(name) {
    const ta = getTextTarget();
    if (!ta) return;
    if (selectionCutsTag(ta.value, ta.selectionStart, ta.selectionEnd)) { showToast(CUT_TAG_MESSAGE, true, 5000); return; }
    const value = ta.value;
    const start = ta.selectionStart, end = ta.selectionEnd;
    const selected = value.slice(start, end);
    const open = keywordOpenTag(name);

    const layer = findWrapperLayers(value, start, end).find(isKeywordLayer);
    if (layer) {
        // déjà un mot-clé : on change seulement l'effet visé
        replaceTextareaRegion(ta, layer.openStart, layer.openEnd, open, open.length + (start - layer.openEnd), open.length + (end - layer.openEnd));
        return;
    }
    if (!isBalancedHtml(selected)) {
        showToast('❌ La sélection coupe une balise (couleur, style ou mot-clé) : élargissez-la ou réduisez-la.', true, 4500);
        return;
    }
    const inner = stripKeywordSpans(selected);
    replaceTextareaRegion(ta, start, end, open + inner + '</span>', open.length, open.length + inner.length);
}

function clearKeyword() {
    const ta = getTextTarget();
    if (!ta) return;
    if (selectionCutsTag(ta.value, ta.selectionStart, ta.selectionEnd)) { showToast(CUT_TAG_MESSAGE, true, 5000); return; }
    const value = ta.value;
    const start = ta.selectionStart, end = ta.selectionEnd;
    const layer = findWrapperLayers(value, start, end).find(isKeywordLayer);
    if (layer) {
        const inner = value.slice(layer.openEnd, layer.closeStart);
        replaceTextareaRegion(ta, layer.openStart, layer.closeEnd, inner, start - layer.openEnd, end - layer.openEnd);
        return;
    }
    const inner = stripKeywordSpans(value.slice(start, end));
    replaceTextareaRegion(ta, start, end, inner, 0, inner.length);
}

// Un bouton par effet défini dans le formulaire (noms saisis) : sélectionnez un texte, puis cliquez sur l'effet voulu
function refreshKeywordButtons(form) {
    const holder = form.querySelector('#adminKeywordButtons');
    if (!holder) return;
    const ownNames = [...new Set([...form.querySelectorAll('input[data-key^="effet"]')].map(el => el.value.trim()).filter(Boolean))];
    // effets globaux déjà enregistrés (sauf celui en cours de saisie, pour ne pas se citer lui-même)
    const editedName = (form.querySelector('[data-key="name"]') || {}).value;
    const globalNames = getGlobalEffects().map(e => e.nom).filter(n => !ownNames.includes(n) && !(adminCategory === 'effects' && normalizeText(n) === normalizeText(editedName)));
    const names = [...ownNames.map(n => ({ n, g: false })), ...globalNames.map(n => ({ n, g: true }))];
    holder.innerHTML = '';
    if (!names.length) {
        const hint = document.createElement('span');
        hint.className = 'admin-hint-inline';
        hint.textContent = adminCategory === 'effects' ? 'aucun autre effet global pour le moment' : 'définissez d\'abord un effet (section « 🔖 Effets associés » plus bas) ou créez un effet global';
        holder.appendChild(hint);
        return;
    }
    names.forEach(({ n: name, g }) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'kw-btn';
        button.setAttribute('data-effet', name);
        button.title = 'Rend le texte sélectionné jaune, souligné et cliquable : il ouvre l\'effet ' + (g ? 'global ' : '') + '« ' + name + ' »';
        button.textContent = (g ? '🌐 ' : '') + name;
        holder.appendChild(button);
    });
}

// Aperçu rendu sous la zone de texte (uniquement si elle contient du HTML)
function updateAdminPreview(ta) {
    let box = ta.nextElementSibling;

    if (!box || !box.classList.contains('admin-preview')) {
        box = document.createElement('div');
        box.className = 'admin-preview';
        ta.insertAdjacentElement('afterend', box);
    }

    if (!ta.value.includes('<')) {
        box.style.display = 'none';
        return;
    }

    box.style.display = 'block';

    const content = ta.value.replaceAll('\\n', ' ');
    box.innerHTML = '<span class="admin-preview-label">Aperçu</span>' +
        sanitizeHtml(newlinesToBr(content));
}

function setupAdminToolbar(form) {
    adminActiveTextarea = null;
    form.addEventListener('focusin', (e) => {
        if (e.target.tagName === 'TEXTAREA') adminActiveTextarea = e.target;
    });
    form.addEventListener('input', (e) => {
        if (e.target.tagName === 'TEXTAREA') updateAdminPreview(e.target);
    });

    const toolbar = form.querySelector('.admin-toolbar');
    // Garde la sélection du texte quand on clique sur un bouton de la barre
    toolbar.addEventListener('mousedown', (e) => {
        if (e.target.closest('button')) e.preventDefault();
    });
    toolbar.querySelectorAll('.color-swatch').forEach(btn => {
        btn.addEventListener('click', () => applyTextColor(btn.getAttribute('data-color')));
    });
    document.getElementById('adminColorPicker').addEventListener('change', (e) => applyTextColor(e.target.value));
    document.getElementById('adminColorClear').addEventListener('click', clearTextColor);
    const kwHolder = document.getElementById('adminKeywordButtons');
    if (kwHolder) {
        kwHolder.addEventListener('click', (e) => {
            const button = e.target.closest('.kw-btn');
            if (button) applyKeyword(button.getAttribute('data-effet'));
        });
        form.addEventListener('input', (e) => {
            if (e.target.matches && e.target.matches('input[data-key^="effet"]')) refreshKeywordButtons(form);
        });
        refreshKeywordButtons(form);
    }
    const kwClear = document.getElementById('adminKeywordClear');
    if (kwClear) kwClear.addEventListener('click', clearKeyword);
    toolbar.querySelectorAll('.style-btn').forEach(btn => {
        btn.addEventListener('click', () => toggleTextStyle(btn.getAttribute('data-style')));
    });
    // Raccourcis comme dans Word : Ctrl+B, Ctrl+I, Ctrl+U (Cmd sur Mac) dans une zone de texte
    form.addEventListener('keydown', (e) => {
        if (e.target.tagName !== 'TEXTAREA' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
        const tag = { b: 'b', i: 'i', u: 'u' }[(e.key || '').toLowerCase()];
        if (!tag) return;
        e.preventDefault();
        adminActiveTextarea = e.target;
        toggleTextStyle(tag);
    });
}

// Éléments dont l'identité apparaît plusieurs fois (signe qu'une ligne a pu être écrasée par erreur)
function duplicateIdentities() {
    const out = [];
    Object.keys(LOCAL_GENSHIN_DATA).forEach(category => {
        const seen = new Map();
        (LOCAL_GENSHIN_DATA[category] || []).forEach(item => {
            if (!item.name || item.name === 'Non renseigné') return;
            const key = itemKey(category, item);
            seen.set(key, { n: (seen.get(key) ? seen.get(key).n : 0) + 1, label: displayName(category, item) });
        });
        seen.forEach(({ n, label }) => { if (n > 1) out.push({ category, label, n }); });
    });
    return out;
}

function adminStatusHtml() {
    if (HAS_SOURCE) {
        const n = countMarkers(sourceBaseText);
        const dups = duplicateIdentities();
        const dupHtml = dups.length
            ? `<p class="admin-status warn">⚠️ <strong>Doublon dans data.js</strong> : ${dups.slice(0, 5).map(d => `« ${escapeHtml(d.label)} » (×${d.n})`).join(', ')}.<br><small>Cela arrive quand une ligne a été écrasée par la modification d'un homonyme. Comparez ces lignes à votre sauvegarde.</small></p>`
            : '';
        return (n
            ? `<p class="admin-status ok">✅ Marqueurs « //Pour Claude » actifs : ${n} détecté(s) dans data.js. Les ajouts y sont insérés automatiquement.</p>`
            : `<p class="admin-status warn">⚠️ Aucun marqueur « //Pour Claude » trouvé dans data.js : les ajouts seront placés en fin de liste.</p>`) + dupHtml;
    }
    return `<div class="admin-status warn">
        <p>⚠️ <strong>data.js à l'ancien format</strong> : les marqueurs « //Pour Claude » ne sont pas utilisés, les ajouts vont en fin de liste, et le téléchargement est bloqué pour ne pas effacer vos commentaires.</p>
        <label class="admin-btn small primary">📂 Convertir mon data.js
            <input type="file" id="convertDataInput" accept=".js,text/javascript" style="display:none"></label>
        <span class="admin-hint-inline">Choisissez votre data.js actuel : vous récupérez une version convertie qui garde tous vos commentaires.</span>
    </div>`;
}

function adminGithubHtml() {
    const g = loadGithubSettings();
    return `
        <details class="admin-section" id="githubSection"${githubReady(g) ? ' open' : ''}>
            <summary>☁️ Publication automatique sur GitHub${githubReady(g) ? ' — activée' : ''}</summary>
            <p class="admin-hint">Quand c'est activé, chaque ajout (ou réinitialisation) met à jour data.js directement dans votre dépôt, sans téléchargement ni envoi manuel. Le site GitHub Pages se met à jour 1 à 2 minutes plus tard.<br>
            <strong>Jeton :</strong> GitHub → Settings → Developer settings → Personal access tokens → <em>Fine-grained tokens</em> → « Generate new token » : accès limité à <em>ce seul dépôt</em>, permission <em>Contents : Read and write</em>, avec une date d'expiration. Il reste uniquement dans ce navigateur (jamais dans le code ni sur GitHub).</p>
            <div class="admin-grid">
                <div class="admin-field"><label>Dépôt (pseudo/nom-du-depot) :</label><input type="text" id="ghRepo" value="${escapeHtml(g.repo || '')}" placeholder="monpseudo/mon-site" autocomplete="off" readonly>
                <div class="admin-field"><label>Branche :</label><input type="text" id="ghBranch" value="${escapeHtml(g.branch || 'main')}" autocomplete="off" readonly>
                <div class="admin-field"><label>Fichier :</label><input type="text" id="ghPath" value="${escapeHtml(g.path || 'data.js')}" autocomplete="off" readonly></div>
                <div class="admin-hint">🔒 Le jeton GitHub est désormais stocké exclusivement sur Cloudflare. Aucune saisie n'est nécessaire ici.</div>            </div>
            <label class="admin-check"><input type="checkbox" id="ghEnabled"${g.enabled ? ' checked' : ''}> Publier automatiquement sur GitHub à chaque ajout / réinitialisation</label>
            <div class="admin-actions">
                <button type="button" id="ghSaveBtn" class="admin-btn primary">💾 Enregistrer</button>
                <button type="button" id="ghTestBtn" class="admin-btn">🔌 Tester la connexion</button>
                <button type="button" id="ghForgetBtn" class="admin-btn">🗑️ Oublier ces réglages</button>
            </div>
        </details>`;
}

function readGithubInputs() {
    return {
        repo: 'azoulayilan23-crypto/genshin-site',
        branch: 'main',
        path: 'data.js',
        enabled: document.getElementById('ghEnabled').checked
    };
}

function setupGithubSection(grid) {
    document.getElementById('ghSaveBtn').addEventListener('click', () => {
        const settings = readGithubInputs();

        if (settings.enabled && !settings.repo) {
            showToast('❌ Renseignez le dépôt GitHub avant d’activer la publication.', true, 5000);
            return;
        }

        saveGithubSettings(settings);

        showToast(
            settings.enabled
                ? '✅ Réglages enregistrés : la publication automatique est activée.'
                : '✅ Réglages enregistrés (publication automatique désactivée).',
            false,
            4000
        );

        renderAdmin(grid);
    });

    document.getElementById('ghTestBtn').addEventListener('click', async () => {
        const settings = readGithubInputs();

        if (!settings.repo) {
            showToast('❌ Renseignez le dépôt GitHub avant de tester.', true, 4000);
            return;
        }

        showToast('⏳ Test de la connexion…', false, 2500);

        try {
            const remote = await githubGetFile(settings);
            const source = extractSource(remote.text);

            if (!source) throw new Error(GITHUB_FORMAT_ERROR);

            const markers = countMarkers(source);

            showToast(
                `✅ Connexion OK : « ${settings.path} » trouvé sur ${settings.repo} (${settings.branch}), ${markers} marqueur(s) « //Pour Claude ».`,
                false,
                9000
            );
        } catch (e) {
            showToast('❌ Échec : ' + e.message, true, 10000);
        }
    });

    document.getElementById('ghForgetBtn').addEventListener('click', () => {
        localStorage.removeItem(GITHUB_SETTINGS_KEY);
        showToast('🗑️ Réglages GitHub effacés de ce navigateur.', false, 4000);
        renderAdmin(grid);
    });

    document.getElementById('adminLogoutBtn').addEventListener('click', () => {
        sessionStorage.removeItem(ADMIN_SESSION_KEY);
        location.reload();
    });
}
// ---------- Modification d'un élément existant ----------
// Ce que vous tapez avec Entrée devient <br> ; les « \n » d'origine (affichés tels quels dans la zone) redeviennent des retours internes
function editTextToStored(value) {
    const PLACEHOLDER = '\u0000';
    return newlinesToBr(value.replace(/\\n/g, PLACEHOLDER)).replace(/\u0000/g, '\n');
}

// Lit le formulaire. En modification, un champ NON touché renvoie sa valeur d'origine exacte (rien n'est reformaté).
function makeFormVal(form, ctx) {
    const val = (key) => {
        const el = form.querySelector(`[data-key="${key}"]`);
        if (!el) return '';
        if (ctx && key in ctx.initial && el.value === ctx.initial[key]) {
            if (key !== 'iconPart') return ctx.raw[key];
            const typeEl = form.querySelector('[data-key="type"]');
            if (!typeEl || typeEl.value === ctx.initial.type) return ctx.raw.iconPart;   // lien conservé tant que ni le lien ni le type n'ont changé
        }
        const value = el.value.trim();
        if (el.tagName !== 'TEXTAREA') return value;
        return ctx ? editTextToStored(value) : newlinesToBr(value);
    };
    val.original = ctx ? ctx.original : null;
    return val;
}

// Fusionne le formulaire avec l'élément d'origine : mêmes clés, même ordre, clés inconnues du formulaire conservées
function mergeEditedItem(original, collected) {
    const POWER = ADMIN_POWER_KEYS.map(([k]) => k);
    const OPTIONAL = ['infocomp', 'infoult'];
    for (let n = 1;n <= MAX_EFFECTS;n++) OPTIONAL.push('effet' + n, 'effetdesc' + n);
    const result = {};
    const origPower = POWER.find(k => k in original);
    const newPower = POWER.find(k => k in collected);
    Object.keys(original).forEach(k => {
        if (POWER.includes(k)) {
            if (k === origPower && newPower) result[newPower] = collected[newPower];   // même place, éventuellement une autre clé
            return;
        }
        if (k in collected) result[k] = collected[k];
        else if (!OPTIONAL.includes(k)) result[k] = original[k];                        // clé que le formulaire ne connaît pas : conservée
        // champ facultatif vidé : supprimé
    });
    Object.keys(collected).forEach(k => {
        if (k in result || POWER.includes(k)) return;
        if (collected[k] !== '' && collected[k] !== undefined) result[k] = collected[k];   // nouvelle clé, seulement si remplie
    });
    if (newPower && !(newPower in result) && collected[newPower] !== '') result[newPower] = collected[newPower];
    return result;
}

function buildEditedItem(form, category, original, ctx) {
    const val = makeFormVal(form, ctx);
    if (!val('name')) return null;
    const collected = { characters: collectCharacter, weapons: collectWeapon, artifacts: collectArtifact, effects: collectEffect }[category](val);
    return mergeEditedItem(original, collected);
}

// Partie variable du lien d'icône (ce que vous saisiriez), ou le lien entier s'il ne suit pas la règle habituelle
function deriveIconPart(category, item) {
    const icon = item.icon || '';
    let m = null;
    if (category === 'characters') {
        m = icon.match(/^https:\/\/enka\.network\/ui\/UI_AvatarIcon_Side_(.+)\.png$/);
    } else if (category === 'weapons') {
        const token = ADMIN_WEAPON_ICON_TOKENS[item.type];
        if (token) m = icon.match(new RegExp('^https://enka\\.network/ui/UI_EquipIcon_' + token + '_(.+)\\.png$'));
    } else {
        const n = ADMIN_ARTIFACT_ICON_SUFFIX[item.type];
        if (n) m = icon.match(new RegExp('^https://enka\\.network/ui/UI_RelicIcon_(.+)_' + n + '\\.png$'));
    }
    return m ? m[1] : icon;
}

// Remplit le formulaire avec l'élément choisi et mémorise les valeurs d'origine
function prefillForm(form, category, item) {
    const ctx = { initial: {}, raw: {}, original: item };
    const asText = (value) => (typeof value === 'string' ? value.replace(/\n/g, '\\n') : value);
    const setField = (key, raw, display) => {
        const el = form.querySelector(`[data-key="${key}"]`);
        if (!el) return;
        const shown = display !== undefined ? String(display) : (raw === undefined || raw === null ? '' : String(raw));
        if (el.tagName === 'SELECT' && shown !== '' && ![...el.options].some(o => o.value === shown)) {
            const option = document.createElement('option');   // valeur absente des listes (ex : faute de frappe d'origine) : conservée telle quelle
            option.value = shown;
            option.textContent = shown;
            el.appendChild(option);
        }
        el.value = shown;
        ctx.initial[key] = el.value;
        ctx.raw[key] = raw === undefined || raw === null ? '' : raw;
    };
    const setText = (key) => setField(key, item[key], asText(item[key] === undefined || item[key] === null ? '' : item[key]));

    if (category === 'characters') {
        const powerKey = ADMIN_POWER_KEYS.map(([k]) => k).find(k => k in item) || 'divin';
        setField('name', item.name);
        setField('powerKey', powerKey);
        setField('element', item[powerKey]);
        ['weapon', 'rarity', 'elevation', 'nation', 'affiliation', 'constellation', 'anniversaire'].forEach(k => setField(k, item[k]));
        setText('description');
        ADMIN_TALENTS.forEach(([nk, dk]) => { setField(nk, item[nk]); setText(dk); });
        [1, 2, 3, 4, 5, 6].forEach(n => { setField('c' + n, item['c' + n]); setText(`c${n}desc`); });
        for (let n = 1;n <= MAX_EFFECTS;n++) { setField('effet' + n, item['effet' + n]); setText('effetdesc' + n); }
        setText('infocomp');
        setText('infoult');
    } else if (category === 'weapons') {
        ['name', 'type', 'rarity', 'obtention', 'main', 'sub', 'names'].forEach(k => setField(k, item[k]));
        setText('effect');
        setText('description');
    } else if (category === 'effects') {
        setField('name', item.name);
        setText('desc');
    } else {
        ['name', 'type', 'rarity', 'obtention', 'set'].forEach(k => setField(k, item[k]));
        const m = /^Set de 2 pièce\(s\) : (.*) <br>Set de 4 pièce\(s\) : (.*)$/s.exec(item.effect || '');
        setField('bonus2', m ? m[1] : '', asText(m ? m[1] : ''));
        setField('bonus4', m ? m[2] : '', asText(m ? m[2] : ''));
        setText('description');
    }
    setField('iconPart', item.icon, deriveIconPart(category, item));

    form.querySelectorAll('details.admin-section').forEach(d => { d.open = true; });
    form.querySelectorAll('textarea').forEach(updateAdminPreview);
    return ctx;
}

function describeEditItem(category, item) {
    if (category === 'characters') return `${item.rarity || '?'}★ · ${getCharacterElement(item) || 'élément ?'}`;
    if (category === 'weapons') return `${item.type || 'type ?'} · ${item.rarity || '?'}★`;
    if (category === 'effects') return 'effet global';
    return `${item.type || 'type ?'} · ${item.rarity || '?'}★ · ${(item.set || '').replace(/\s*:\s*$/, '')}`;
}

// Liste filtrable des éléments de la catégorie : un clic charge l'élément dans le formulaire
function setupEditPicker(grid) {
    const search = document.getElementById('editSearch');
    const results = document.getElementById('editResults');
    let shown = [];
    const draw = () => {
        const query = search.value.trim().toLowerCase();
        const items = (LOCAL_GENSHIN_DATA[adminCategory] || [])
            .filter(item => item.name && item.name !== 'Non renseigné' && (!query || item.name.toLowerCase().includes(query)))
            .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
        shown = items.slice(0, 60);
        results.innerHTML = shown.map((item, i) =>
            `<button type="button" class="edit-result" data-idx="${i}">${escapeHtml(item.name)} <small>${escapeHtml(describeEditItem(adminCategory, item))}</small></button>`
        ).join('')
            + (items.length > shown.length ? `<p class="admin-hint">… ${items.length - shown.length} autre(s) : précisez votre recherche.</p>` : '')
            + (!items.length ? '<p class="admin-hint">Aucun résultat.</p>' : '');
    };
    results.addEventListener('click', (e) => {
        const btn = e.target.closest('.edit-result');
        if (!btn) return;
        adminEditTarget = shown[Number(btn.getAttribute('data-idx'))];
        renderAdmin(grid);
    });
    search.addEventListener('input', draw);
    draw();
    search.focus();
}

function renderAdmin(grid) {
    grid.classList.remove('talents-view');
    renderSyncBanner();

    const editing = HAS_SOURCE && adminMode === 'edit';
    if (!editing) adminEditTarget = null;
    const showForm = !editing || !!adminEditTarget;
    const modeHtml = HAS_SOURCE ? `<div class="admin-mode-switch">
            <button type="button" class="admin-mode-btn${adminMode === 'add' ? ' active' : ''}" data-admin-mode="add">➕ Ajouter</button>
            <button type="button" class="admin-mode-btn${adminMode === 'edit' ? ' active' : ''}" data-admin-mode="edit">✏️ Modifier un élément existant</button>
        </div>` : '';
    const pickerHtml = (editing && !adminEditTarget) ? `<div class="edit-picker">
            <label>Quel élément voulezDirigez modifier ? (${escapeHtml(ADMIN_CATEGORIES[adminCategory].switchLabel)})</label>
            <input type="text" id="editSearch" placeholder="Tapez une partie du nom…" autocomplete="off">
            <div id="editResults" class="edit-results"></div>
        </div>` : '';
    // Boutons toujours accessibles (même quand le formulaire est masqué dans le choix d'un élément à modifier)
    const extraButtons = `<button type="button" id="downloadDataBtn" class="admin-btn">⬇️ Télécharger data.js${HAS_SOURCE ? '' : ' (sans commentaires)'}</button>
                    <button type="button" id="resetDataBtn" class="admin-btn">🧹 Réinitialiser / valider les ajouts</button>`;
    const bannerHtml = (editing && adminEditTarget) ? `<div class="edit-banner">✏️ Modification de : <strong>${escapeHtml(adminEditTarget.name)}</strong>
            <button type="button" id="editCancelBtn" class="admin-btn small">↩️ Changer d'élément</button></div>` : '';

    const formHtml = { characters: adminCharacterFormHtml, weapons: adminWeaponFormHtml, artifacts: adminArtifactFormHtml, effects: adminEffectFormHtml }[adminCategory]();
    const switchHtml = Object.entries(ADMIN_CATEGORIES).map(([cat, c]) =>
        `<button type="button" class="admin-switch-btn${cat === adminCategory ? ' active' : ''}" data-admin-cat="${cat}">${c.icon} ${c.switchLabel}</button>`
    ).join('');

    grid.innerHTML = `
        <div class="admin-panel">
            <div class="admin-panel-head">
                <h2>⚙️ Panneau d'Administration - ${editing ? 'Modifier un élément' : 'Ajouter un élément'}</h2>
                <button type="button" id="adminLogoutBtn" class="admin-btn small" title="Masque l'onglet Admin sur ce navigateur">🔒 Quitter le mode admin</button>
            </div>
            ${modeHtml}
            <div class="admin-switch">${switchHtml}</div>
            ${pickerHtml}
            ${showForm ? '' : `<div class="admin-actions" style="margin-bottom: 15px;">${extraButtons}</div>`}
            ${adminStatusHtml()}
            ${githubReady(loadGithubSettings()) ? `<p class="admin-status ok">☁️ Publication automatique activée → ${escapeHtml(loadGithubSettings().repo)} (${escapeHtml(loadGithubSettings().branch || 'main')}) : plus besoin de remplacer data.js à la main.</p>` : ''}
            <p class="admin-hint">Dans les zones de texte, la touche Entrée crée un retour à la ligne (converti automatiquement en &lt;br&gt;). Le HTML reste accepté si vous préférez l'écrire à la main.</p>
            <form id="adminAddForm" class="admin-form"${showForm ? '' : ' style="display:none"'}>
                ${bannerHtml}
                ${adminToolbarHtml(adminCategory)}
                ${formHtml}
                <div class="admin-actions">
                    <button type="submit" class="admin-btn primary">${editing ? '💾 Enregistrer les modifications' : '➕ ' + ADMIN_CATEGORIES[adminCategory].saveLabel}</button>
                    ${showForm ? extraButtons : ''}
                </div>
                ${HAS_SOURCE ? '<p class="admin-hint">Chaque élément ajouté ici porte le commentaire « // ajouté via Admin » dans data.js. Le bouton « Réinitialiser / valider » vous laisse choisir, élément par élément, de les effacer ou de les garder définitivement (le commentaire est alors retiré).</p>' : ''}
            </form>
            ${adminGithubHtml()}
        </div>
    `;

    grid.querySelectorAll('.admin-switch-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            adminCategory = btn.getAttribute('data-admin-cat');
            adminEditTarget = null;
            renderAdmin(grid);
        });
    });

    const form = document.getElementById('adminAddForm');
    setupAdminToolbar(form);
    // Modification : boutons de mode, choix de l'élément, préremplissage du formulaire
    grid.querySelectorAll('.admin-mode-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            adminMode = btn.getAttribute('data-admin-mode');
            adminEditTarget = null;
            renderAdmin(grid);
        });
    });
    adminEditCtx = null;
    if (editing && !adminEditTarget) setupEditPicker(grid);
    if (editing && adminEditTarget) {
        adminEditCtx = prefillForm(form, adminCategory, adminEditTarget);
        refreshKeywordButtons(form);
        const cancelBtn = document.getElementById('editCancelBtn');
        if (cancelBtn) cancelBtn.addEventListener('click', () => { adminEditTarget = null; renderAdmin(grid); });
    }
    // Lien d'icône : se met à jour quand on tape la partie variable ou qu'on change le type
    refreshIconField(form);
    form.addEventListener('input', (e) => { if (e.target.matches('[data-key="iconPart"]')) refreshIconField(form); });
    form.addEventListener('change', (e) => { if (e.target.matches('[data-key="type"]')) refreshIconField(form); });
    const collectors = { characters: collectCharacter, weapons: collectWeapon, artifacts: collectArtifact, effects: collectEffect };

    // Artéfacts : nom de set normalisé + bonus préremplis si le set existe déjà
    const setInput = form.querySelector('[data-key="set"]');
    if (setInput) {
        setInput.addEventListener('change', () => {
            const wanted = normalizeSetName(setInput.value);
            if (!wanted) return;
            setInput.value = wanted;
            const known = LOCAL_GENSHIN_DATA.artifacts.find(a => a.set === wanted && a.effect);
            const m = known && /^Set de 2 pièce\(s\) : (.*) <br>Set de 4 pièce\(s\) : (.*)$/s.exec(known.effect);
            const b2 = form.querySelector('[data-key="bonus2"]');
            const b4 = form.querySelector('[data-key="bonus4"]');
            if (m && b2 && b4) {
                if (!b2.value) b2.value = m[1];
                if (!b4.value) b4.value = m[2];
            }
        });
    }

    form.addEventListener('submit', (e) => {
        e.preventDefault();
        if (editing && adminEditTarget) {
            const edited = buildEditedItem(form, adminCategory, adminEditTarget, adminEditCtx);
            if (edited && commitEditedItem(adminCategory, adminEditTarget, edited)) adminEditTarget = null;
            return;
        }
        const val = makeFormVal(form, null);
        if (!val('name')) return;
        commitNewItem(adminCategory, collectors[adminCategory](val));
    });

    document.getElementById('downloadDataBtn').addEventListener('click', downloadDataJs);
    setupGithubSection(grid);

    const convertInput = document.getElementById('convertDataInput');
    if (convertInput) {
        convertInput.addEventListener('change', () => {
            if (convertInput.files[0]) handleConvertFile(convertInput.files[0]);
            convertInput.value = '';
        });
    }

    document.getElementById('resetDataBtn').addEventListener('click', async () => {
        const settings = loadGithubSettings();
        const sync = HAS_SOURCE && githubReady(settings);

        // Ancien format de data.js : seulement les ajouts en attente dans ce navigateur (tout ou rien)
        if (!HAS_SOURCE) {
            const list = Object.values(customItems).reduce((n, l) => n + l.length, 0);
            if (!list) { showToast('ℹ️ Aucun ajout en attente à effacer.', false, 5000); return; }
            showConfirmBox(`Effacer les <strong>${list}</strong> ajout(s) en attente dans ce navigateur ?`, 'Oui, effacer', () => {
                Object.values(CUSTOM_STORAGE_KEYS).forEach(key => localStorage.removeItem(key));
                location.reload();
            });
            return;
        }

        // 1) Inventaire : ce qui est dans data.js (ou sur GitHub), ce qui est en attente, les modifications en attente
        let inFile = [];
        const remoteKeys = new Set();   // tout ce qui existe déjà sur GitHub (étiqueté ou non)
        const remoteItems = new Map();  // et la version en ligne de chacun
        if (sync) {
            try {
                const remote = await githubGetFile(settings);
                const source = extractSource(remote.text);
                if (!source) throw new Error(GITHUB_FORMAT_ERROR);
                inFile = findAdminItems(applyFileOps(source));
                const remoteData = parseSourceData(source);
                Object.keys(remoteData).forEach(category => remoteData[category].forEach(item => { const id = category + '|' + itemKey(category, item); remoteKeys.add(id); remoteItems.set(id, item); }));
            } catch (e) {
                showToast('❌ Lecture de GitHub impossible : ' + e.message, true, 10000);
                return;
            }
        } else {
            inFile = findAdminItems(sourceBaseText);
        }
        const entries = new Map();
        inFile.forEach(f => entries.set(f.category + '|' + f.key, { category: f.category, key: f.key, name: f.name, state: 'file' }));
        Object.entries(customItems).forEach(([category, list]) => list.forEach(item => {
            const id = category + '|' + itemKey(category, item);
            if (entries.has(id)) entries.get(id).state = 'both';
            else if (sync && remoteKeys.has(id)) return;   // déjà publié et gardé définitivement : plus concerné
            else entries.set(id, { category, key: itemKey(category, item), name: displayName(category, item), state: 'pending', kept: customKeep.has(id) });
        }));
        Object.entries(customEdits).forEach(([category, list]) => list.forEach(edit => {
            const key = itemKey(category, edit.item);
            const online = remoteItems.get(category + '|' + key);
            const published = !!(sync && online && sameItem(online, edit.item));   // la version en ligne est déjà la modifiée
            if (edit.kept && published) return;                                     // validée et déjà publiée : plus concernée
            entries.set('edit|' + category + '|' + key, { category, key, name: displayName(category, edit.item), state: 'edit', edit: true, kept: !!edit.kept, published });
        }));
        const all = [...entries.values()];
        if (!all.length) {
            showToast('ℹ️ Rien à réinitialiser ni à valider : tout ce qui a été ajouté ou modifié via l\'Admin est déjà validé. (Les éléments ajoutés avec une ancienne version de l\'Admin ne sont pas repérables : supprimez leur ligne dans data.js ou restaurez votre sauvegarde.)', false, 10000);
            return;
        }
        const where = sync ? '<br>Les éléments déjà enregistrés seront modifiés <strong>directement sur GitHub</strong> (vos marqueurs sont conservés).'
            : '<br>Si des éléments déjà enregistrés sont concernés, un nouveau <strong>data.js</strong> sera téléchargé : il faudra remplacer votre fichier par celui-ci.';
        const editNote = all.some(e => e.edit) ? '<br>Une modification déjà présente dans votre data.js (fichier remplacé) ne peut plus être annulée ici : restaurez votre sauvegarde.' : '';

        showResetDialog(all, where + editNote, async (action, chosen) => {
            if (!chosen.length) return;
            const fileKeys = new Set(chosen.filter(e => !e.edit && e.state !== 'pending').map(e => e.category + '|' + e.key));
            const pendingChosen = chosen.filter(e => !e.edit && e.state !== 'file');
            const editsChosen = chosen.filter(e => e.edit);
            const erase = action === 'erase';

            // 2) Effets locaux (ajouts en attente, modifications en attente, « gardés »)
            const revertRecords = [];
            if (erase) {
                pendingChosen.forEach(e => {
                    customItems[e.category] = customItems[e.category].filter(item => itemKey(e.category, item) !== e.key);
                    customKeep.delete(e.category + '|' + e.key);
                });
                editsChosen.forEach(e => {
                    const record = customEdits[e.category].find(edit => itemKey(e.category, edit.item) === e.key);
                    if (record && e.published) revertRecords.push({ category: e.category, edit: record });   // déjà en ligne : à annuler aussi sur GitHub
                    customEdits[e.category] = customEdits[e.category].filter(edit => itemKey(e.category, edit.item) !== e.key);
                });
                Object.keys(CUSTOM_STORAGE_KEYS).forEach(category => {
                    try {
                        if (customItems[category].length) localStorage.setItem(CUSTOM_STORAGE_KEYS[category], JSON.stringify(customItems[category]));
                        else localStorage.removeItem(CUSTOM_STORAGE_KEYS[category]);
                    } catch (e) {}
                });
                saveCustomEdits();
            } else {
                pendingChosen.forEach(e => customKeep.add(e.category + '|' + e.key));
                editsChosen.forEach(e => {
                    const record = customEdits[e.category].find(edit => itemKey(e.category, edit.item) === e.key);
                    if (record) record.kept = true;   // modification validée
                });
                saveCustomEdits();
            }
            saveCustomKeep();

            const apply = (text) => erase ? removeAdminItems(text, fileKeys) : untagAdminItems(text, fileKeys);
            // On mémorise la décision : elle survit à l'actualisation tant que data.js ne la reflète pas
            fileKeys.forEach(key => {
                if (erase) { customFileOps.remove.add(key); customFileOps.untag.delete(key); }
                else { customFileOps.untag.add(key); customFileOps.remove.delete(key); }
            });
            saveCustomFileOps();
            const count = chosen.length;
            const verbDone = erase ? 'effacé(s)' : 'gardé(s) définitivement';

            // 3) Effets sur data.js
            try {
                if (fileKeys.size || (sync && revertRecords.length)) {
                    if (sync) {
                        showToast(erase ? '⏳ Suppression sur GitHub en cours…' : '⏳ Validation sur GitHub en cours…', false, 3000);
                        const message = revertRecords.length
                            ? `Annulation de ${revertRecords.length} modification(s)${fileKeys.size ? ` et suppression de ${fileKeys.size} ajout(s)` : ''} via l'Admin`
                            : (erase ? `Suppression de ${fileKeys.size} ajout(s) faits via l'Admin` : `Ajouts validés via l'Admin (${fileKeys.size})`);
                        const result = await publishToGithub(settings, remoteText => {
                            const source = extractSource(remoteText);
                            if (!source) throw new Error(GITHUB_FORMAT_ERROR);
                            return wrapSourceAsFile(revertEditsInSource(apply(source), revertRecords));
                        }, message);
                        showToast(`✅ ${count} élément(s) ${verbDone} sur GitHub${result.sha ? ' (commit ' + result.sha.slice(0, 7) + ')' : ''}. Le site se met à jour dans 1 à 2 minutes.`, false, 10000);
                    }
                    if (fileKeys.size) sourceBaseText = apply(sourceBaseText);
                    if (!sync) {
                        rebuildDataFromSource(true);
                        downloadDataJs();
                        showToast(`✅ ${count} élément(s) ${verbDone}. Remplacez votre data.js par le fichier téléchargé, puis faites Ctrl+F5.`, false, 10000);
                    }
                } else {
                    showToast(`✅ ${count} élément(s) ${verbDone}.`, false, 5000);
                }
                rebuildDataFromSource(true);
                renderAdmin(grid);
            } catch (e) {
                console.error(e);
                sourceBaseText = apply(sourceBaseText);
                rebuildDataFromSource(true);
                downloadDataJs();
                showToast('❌ Publication sur GitHub impossible : ' + e.message + ' Le data.js a été téléchargé à la place.', true, 15000);
                renderAdmin(grid);
            }
        });
    });
}

// --- VÉRIFICATION DE LA MISE EN LIGNE (site ouvert en http/https, ex. github.io) ---
// Le navigateur peut garder une ancienne copie de data.js plusieurs minutes. On recharge donc data.js en contournant ce cache,
// on regarde si vos changements y sont, et on retire de la liste d'attente ceux qui sont déjà en ligne.
let liveCheck = { time: null, states: {}, error: null, running: false };
let liveTimer = null;

function canCheckLive() {
    return /^https?:$/.test(location.protocol);
}

function diffFields(a, b) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

// Adopte le data.js en ligne (plus récent) et retire les changements qu'il contient déjà
function adoptLiveSource(source) {
    const data = parseSourceData(source);
    refreshDuplicateNames(data);
    const taggedNow = new Set(scanAdminLines(source).found.map(f => f.category + '|' + f.key));
    ['untag', 'remove'].forEach(kind => {
        [...customFileOps[kind]].forEach(key => { if (!taggedNow.has(key)) customFileOps[kind].delete(key); });
    });
    saveCustomFileOps();

    Object.keys(customItems).forEach(category => {
        const known = new Set((data[category] || []).map(item => itemKey(category, item)));
        customItems[category] = customItems[category].filter(item => !known.has(itemKey(category, item)));
        try {
            if (customItems[category].length) localStorage.setItem(CUSTOM_STORAGE_KEYS[category], JSON.stringify(customItems[category]));
            else localStorage.removeItem(CUSTOM_STORAGE_KEYS[category]);
        } catch (e) {}
    });
    Object.keys(customEdits).forEach(category => {
        const byKey = new Map((data[category] || []).map(item => [itemKey(category, item), item]));
        customEdits[category] = customEdits[category].filter(edit => {
            const current = byKey.get(itemKey(category, edit.item));
            return !(current && sameItem(current, edit.item));
        });
    });
    saveCustomEdits();

    const pendingKeys = new Set();
    Object.keys(customItems).forEach(category => customItems[category].forEach(item => pendingKeys.add(category + '|' + itemKey(category, item))));
    [...customKeep].forEach(key => { if (!pendingKeys.has(key)) customKeep.delete(key); });
    saveCustomKeep();
    const sigs = new Set(listPendingChanges().map(change => change.sig));
    [...customPublished].forEach(sig => { if (!sigs.has(sig)) customPublished.delete(sig); });
    saveCustomPublished();

    loadedSourceText = source;
    sourceBaseText = applyFileOps(source);
    rebuildDataFromSource(true);
    if (currentTab !== 'admin') render();   // on ne réaffiche pas le formulaire Admin en cours de saisie
}

async function checkLiveData() {
    if (!HAS_SOURCE || !isAdminMode() || !canCheckLive() || liveCheck.running) return;
    if (!listPendingChanges().length) return;
    liveCheck.running = true;
    liveCheck.error = null;
    renderSyncBanner();
    try {
        const res = await fetch('data.js', { cache: 'reload' });   // contourne le cache du navigateur (et le met à jour)
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const source = extractSource(await res.text());
        if (!source) throw new Error('format de data.js non reconnu');
        const live = parseSourceData(source);
        const states = {};
        listPendingChanges().forEach(change => {
            const found = (live[change.category] || []).find(item => itemKey(change.category, item) === change.key);
            if (!found) states[change.sig] = { state: 'missing' };
            else if (sameItem(found, change.item)) states[change.sig] = { state: 'live' };
            else states[change.sig] = { state: 'different', fields: diffFields(found, change.item) };
        });
        liveCheck.states = states;
        liveCheck.time = new Date();
        if (source !== loadedSourceText) adoptLiveSource(source);
    } catch (e) {
        liveCheck.error = e.message;
        liveCheck.time = new Date();
    } finally {
        liveCheck.running = false;
        renderSyncBanner();
    }
}

function startLiveWatch() {
    if (liveTimer || !HAS_SOURCE || !isAdminMode() || !canCheckLive()) return;
    setTimeout(checkLiveData, 1500);
    liveTimer = setInterval(() => { if (document.visibilityState === 'visible') checkLiveData(); }, 60000);
}

// Bandeau en haut du site (mode admin) : dit si des changements ne sont visibles que dans ce navigateur
function renderSyncBanner() {
    const main = document.querySelector('.main-content');
    if (!main) return;
    let banner = document.getElementById('syncBanner');
    const changes = (isAdminMode() && HAS_SOURCE) ? listPendingChanges() : [];
    if (!changes.length && !publishing) { if (banner) banner.remove(); return; }
    if (!banner) {
        banner = document.createElement('div');
        banner.id = 'syncBanner';
        main.insertBefore(banner, main.firstChild);
    }
    const unpublished = changes.filter(change => !customPublished.has(change.sig));
    const names = list => list.slice(0, 4).map(c => '« ' + escapeHtml(c.name) + ' »').join(', ') + (list.length > 4 ? ` … (+${list.length - 4})` : '');

    if (publishing) {
        banner.className = 'sync-banner info';
        banner.innerHTML = '<span>⏳ <strong>Publication sur GitHub en cours…</strong></span>';
    } else if (unpublished.length) {
        const sync = githubReady(loadGithubSettings());
        banner.className = 'sync-banner warn';
        banner.innerHTML = `<span>⚠️ <strong>${unpublished.length} changement(s) visible(s) seulement par vous</strong> : ${names(unpublished)}.<br>
            <small>Ils sont stockés dans ce navigateur : les autres visiteurs (navigation privée, autre compte) ne les voient pas tant qu'ils ne sont pas dans le data.js en ligne.
            ${sync ? '' : 'La publication automatique n\'est pas activée dans ce navigateur (les réglages sont propres à chaque navigateur et à chaque adresse). '}
            Si vous venez de mettre votre data.js en ligne, patientez quelques minutes : ce message disparaît tout seul.</small></span>
            ${sync ? '<button type="button" id="publishNowBtn" class="admin-btn small primary">📤 Publier maintenant sur GitHub</button>'
                : '<button type="button" id="bannerDownloadBtn" class="admin-btn small primary">⬇️ Télécharger data.js</button>'}`;
        const publishBtn = document.getElementById('publishNowBtn');
        if (publishBtn) publishBtn.addEventListener('click', publishNow);
        const downloadBtn = document.getElementById('bannerDownloadBtn');
        if (downloadBtn) downloadBtn.addEventListener('click', downloadDataJs);
    } else {
        const checkable = canCheckLive();
        const differing = changes.filter(c => liveCheck.states[c.sig] && liveCheck.states[c.sig].state === 'different');
        const time = liveCheck.time ? liveCheck.time.toLocaleTimeString('fr-FR') : '';
        const sync = githubReady(loadGithubSettings());
        const checkLine = !checkable
            ? 'Vous ouvrez le site depuis un fichier local : ce message ne disparaîtra qu\'une fois votre data.js local remplacé par celui de GitHub. Ouvrez plutôt l\'adresse github.io.'
            : liveCheck.running ? '🔎 Vérification en cours…'
                : liveCheck.error ? `Dernière vérification (${time}) impossible : ${escapeHtml(liveCheck.error)}.`
                    : time ? `Dernière vérification à ${time} : pas encore en ligne. Nouvelle vérification automatique toutes les minutes.`
                        : 'Vérification automatique toutes les minutes.';
        const differNote = differing.length
            ? `<br>⚠️ <strong>Présent en ligne mais avec un contenu différent</strong> : ${names(differing)} (champs : ${escapeHtml([...new Set(differing.flatMap(c => liveCheck.states[c.sig].fields))].join(', '))}). Republiez pour remplacer la version en ligne.`
            : '';
        banner.className = 'sync-banner info';
        banner.innerHTML = `<span>⏳ <strong>${changes.length} changement(s) publié(s) sur GitHub</strong> : ${names(changes)}.<br>
            <small>Visibles par tous d'ici quelques minutes (GitHub Pages peut garder l'ancienne version jusqu'à ~10 min). Ce message disparaît tout seul quand le site en ligne est à jour.<br>${checkLine}${differNote}</small></span>
            <span class="sync-actions">
            ${checkable && !liveCheck.running ? '<button type="button" id="checkLiveBtn" class="admin-btn small">🔎 Vérifier maintenant</button>' : ''}
            ${differing.length && sync ? '<button type="button" id="publishNowBtn" class="admin-btn small primary">📤 Republier</button>' : ''}</span>`;
        const checkBtn = document.getElementById('checkLiveBtn');
        if (checkBtn) checkBtn.addEventListener('click', checkLiveData);
        const publishBtn = document.getElementById('publishNowBtn');
        if (publishBtn) publishBtn.addEventListener('click', publishNow);
    }
}

// --- MOTS-CLÉS JAUNES SOULIGNÉS ET PANNEAU « EFFETS ASSOCIÉS » ---
function normalizeText(text) {
    return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

// Effets associés d'un personnage : { nom, desc }, jusqu'à MAX_EFFECTS
function getCharacterEffects(item) {
    const list = [];
    for (let n = 1;n <= MAX_EFFECTS;n++) {
        const nom = item['effet' + n];
        if (nom && String(nom).trim()) list.push({ nom: String(nom).trim(), desc: item['effetdesc' + n] || '' });
    }
    return list;
}

function closeEffectsPopup() {
    const popup = document.getElementById('effectsPopup');
    if (popup) popup.remove();
}

// Effets globaux : définis une seule fois (Admin → « Effet global »), valables pour tous les personnages
function getGlobalEffects() {
    return ((typeof LOCAL_GENSHIN_DATA !== 'undefined' && LOCAL_GENSHIN_DATA.effects) || [])
        .filter(effect => effect && effect.name && String(effect.name).trim())
        .map(effect => ({ nom: String(effect.name).trim(), desc: effect.desc || '' }));
}

// Effet portant ce nom : d'abord celui du personnage, sinon un effet global
function findEffectByName(item, name) {
    const wanted = normalizeText(name);
    if (!wanted) return null;
    const own = item ? getCharacterEffects(item) : [];
    return own.find(e => normalizeText(e.nom) === wanted) || getGlobalEffects().find(e => normalizeText(e.nom) === wanted) || null;
}

function effectItemHtml(effect, open) {
    return `<div class="effect-item${open ? ' open' : ''}" data-name="${escapeHtml(normalizeText(effect.nom))}">
            <button type="button" class="effect-head"><span>${escapeHtml(effect.nom)}</span><span class="effect-chevron">⌃</span></button>
            <div class="effect-body">${sanitizeHtml(effect.desc || '<em>Aucune description.</em>')}</div></div>`;
}

// Effets du personnage réellement cités (mots-clés jaunes) dans la page en cours (carte Aptitudes ou Constellation)
function getScopedEffects(item, scopeEl) {
    const own = item ? getCharacterEffects(item) : [];
    if (!scopeEl) return own;
    const used = new Set();
    scopeEl.querySelectorAll('.kw').forEach(kw => {
        const effect = findEffectByName(item, kw.getAttribute('data-effet')) || findEffectByName(item, kw.textContent);
        if (effect) used.add(normalizeText(effect.nom));
    });
    return own.filter(effect => used.has(normalizeText(effect.nom)));
}

// Ouvre le panneau « Effets associés » (item = personnage, ou null pour un effet global seul), avec l'effet demandé déplié.
// scopeEl = carte cliquée : seuls les effets cités dans cette page sont listés, plus les effets globaux
function openEffectsPopup(item, effectName, scopeEl) {
    const effects = getScopedEffects(item, scopeEl);
    if (item) getGlobalEffects().forEach(g => { if (!effects.some(e => normalizeText(e.nom) === normalizeText(g.nom))) effects.push(g); });
    const found = findEffectByName(item, effectName);
    if (found && !effects.some(e => normalizeText(e.nom) === normalizeText(found.nom))) effects.push(found);   // effet global : ajouté à la liste
    if (!effects.length) {
        showToast('Aucun effet associé n\'est défini pour ce personnage.', true, 3500);
        return;
    }
    const index = found ? effects.findIndex(e => normalizeText(e.nom) === normalizeText(found.nom)) : 0;   // sans correspondance : on ouvre sur le premier
    const ownerKey = item ? itemKey('characters', item) : '';

    const existing = document.getElementById('effectsPopup');
    if (existing && existing.querySelector('.effects-box').getAttribute('data-owner-key') === ownerKey) {
        // déjà ouvert pour ce personnage (clic sur un mot-clé dans un effet) : on déplie l'effet visé, en l'ajoutant s'il manque
        const list = existing.querySelector('.effects-list');
        let target = [...list.querySelectorAll('.effect-item')].find(el => el.getAttribute('data-name') === normalizeText(effects[index].nom));
        if (!target) {
            list.insertAdjacentHTML('beforeend', effectItemHtml(effects[index], false));
            target = list.lastElementChild;
        }
        target.classList.add('open');
        target.scrollIntoView({ block: 'nearest' });
        return;
    }
    closeEffectsPopup();
    const overlay = document.createElement('div');
    overlay.id = 'effectsPopup';
    overlay.className = 'effects-overlay';
    overlay.innerHTML = `<div class="effects-box" data-owner-key="${escapeHtml(ownerKey)}">
        <button type="button" class="effects-close" aria-label="Fermer">&times;</button>
        <h3 class="effects-title">Effets associés</h3>
        <div class="effects-list">${effects.map((effect, i) => effectItemHtml(effect, i === index)).join('')}</div></div>`;
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay || e.target.closest('.effects-close')) { closeEffectsPopup(); return; }
        const head = e.target.closest('.effect-head');
        if (head) head.parentElement.classList.toggle('open');
    });
    document.body.appendChild(overlay);
    const opened = overlay.querySelector('.effect-item.open');
    if (opened) opened.scrollIntoView({ block: 'nearest' });
}

// Clic sur un mot-clé (ou une pastille d'effet) : on ouvre le panneau au lieu d'ouvrir la fiche de la carte
document.addEventListener('click', (e) => {
    const target = e.target.closest ? e.target.closest('.kw, .effect-chip') : null;
    if (!target) return;
    const owner = target.closest('[data-owner-key]');
    const ownerKey = owner ? owner.getAttribute('data-owner-key') : '';
    const item = ownerKey ? (LOCAL_GENSHIN_DATA.characters || []).find(c => itemKey('characters', c) === ownerKey) : null;
    // Effet visé : d'abord l'attribut data-effet ; s'il est vide, « … » ou inconnu, on se base sur le texte cliqué
    const attr = target.getAttribute('data-effet');
    const clickedText = target.textContent;
    const resolved = findEffectByName(item, attr) ? attr : (findEffectByName(item, clickedText) ? clickedText : null);
    if (!item && !resolved) return;   // aperçu de l'Admin ou fiche sans effet correspondant : rien à ouvrir
    e.stopPropagation();
    e.preventDefault();
    openEffectsPopup(item, resolved || attr, owner);
}, true);

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeEffectsPopup();
});


// --- QUÊTES D'ARCHONS : bibliothèque et éditeur indépendant ---
let archonChapters = JSON.parse(
    JSON.stringify((LOCAL_GENSHIN_DATA && LOCAL_GENSHIN_DATA.archonQuests) || [])
);
let archonEditTarget = null;
// État d'ouverture des chapitres principaux (uniquement visuel, non enregistré dans data.js).
const collapsedArchonMainChapters = new Set();

// Commentaires récupérés des annotations du document ODT d'origine.
// La migration ne les ajoute qu'une seule fois et ne remplace jamais les notes déjà personnalisées.
const ARCHON_DEFAULT_COMMENTS = {
    "quest-introduction": [
        {
            "anchor": "votre sœur",
            "text": "Au début du jeux, on aura le choix entre 2 personnage principaux identiques.« Lumine » qui est le personnage principale féminin« Aether » qui est le personnageprincipale masculin.En fonction de qui on choisis, le mot « frère » sera remplacé par « sœur » et inversement… Pareilles pour quelques autres dialogues.J’ai donc fait le jeux avec Aether comme personnage principal."
        }
    ],
    "quest-2": [
        {
            "anchor": "Quoi ? « Suspect » ?",
            "text": "Paimon dira cette phrase après avoir choisis le dialogue «Ҫa me parait suspect… »"
        }
    ],
    "quest-3": [
        {
            "anchor": "C’était quoi tout à l’heure ?",
            "text": "Paimon dira cette phrase peut importe lequel des deux dialogues on choisis."
        },
        {
            "anchor": "Bien sûr que non !",
            "text": "Paimon dira cette phares après avoir choisis le dialogue « C’est normal de parler à des dragons chez vous ? »"
        }
    ],
    "quest-4": [
        {
            "anchor": "« Pseudo »",
            "text": "Si vous voyez ça, ça veut juste dire de mettre le pseudo que vous auriez choisis au commencement du jeux"
        },
        {
            "anchor": "Paimon : Ҫa ne fait que deux mois",
            "text": "Si on choisis le dialogue « C’est mon amie » Paimon dira :«Ҫa ne fait que deux mois qu’on voyage ensemble, mais…Nous sommes les meilleures amies du monde ! »Mais par contre, si on choisis le dialogue « C’est mon casse-croûte en cas d’urgence. » Paimon dira juste :« Hé ! C’est pas sympa ! je préfère encore être une mascotte ! »"
        },
        {
            "anchor": "C’est vrai… Pardon.",
            "text": "Amber dira cette phrase peut importe lequel des deux dialogues on choisis."
        }
    ],
    "quest-5": [
        {
            "anchor": "Tant qu’on en parle…",
            "text": "Paimon dira cette phrase peut importe lequel des deux dialogues on choisis."
        }
    ],
    "quest-6": [
        {
            "anchor": "Ah oui ! Avant de vous emmener",
            "text": "Amber dira cette phrase peut importe lequel des deux dialogues on choisis."
        }
    ],
    "quest-7": [
        {
            "anchor": "Hum… Que diriez-vous",
            "text": "Vous aurez ces phrase après avoir choisis le dialogue « Mais de rien ! Où est notre récompense ? »"
        }
    ],
    "quest-8": [
        {
            "anchor": "Hé ! on doit participer",
            "text": "Paimon dira cette phrase après avoir choisis le dialogue « Merci, je vous laisse faire dans ce cas. Où est l’auberge ? »"
        },
        {
            "anchor": "Chevaliers de",
            "text": "Jean dira cette phrase peut importe lequel des deux dialogues on choisis."
        },
        {
            "anchor": "… Oui.",
            "text": "Amber dira cette phrase peut importe lequel des deux dialogues on choisis"
        }
    ],
    "quest-9": [
        {
            "anchor": "C’est ce que Lisa dit toujours",
            "text": "Amber dira cette phrase peut importe lequel des deux dialogues on choisis."
        }
    ],
    "quest-10": [
        {
            "anchor": "Quelque chose a dû se passer dans le temple",
            "text": "Kaeya dira cette phrase peut importe lequel des deux dialogues on choisi."
        },
        {
            "anchor": "Quelle assurance !",
            "text": "Kaeya dira cette phrase après avoir choisis le dialogue « On y trouvera sans doute juste une floppée demonstres pas très futés. »"
        },
        {
            "anchor": "Hahaha, une modestie digne d’un chevalier !",
            "text": "Kaeya dira cette phrase peut importe lequel des deux dialogues on choisis."
        }
    ],
    "quest-11": [
        {
            "anchor": "Ah ! C’est une bonne question.",
            "text": "Lisa dira cette phrase peut importe lequel des deux dialogues on choisis."
        },
        {
            "anchor": "Je disais que c’est un travail",
            "text": "Vous aurez ces phrases si vous choisissez le dialogue « En quoi consiste le travail d’une responsable de la bibliothèque de l’Ordre ? »"
        },
        {
            "anchor": "Tout simplement parce que Jean",
            "text": "Vous aurez ces phrases si vous choisissez le dialogue « Pourquoi laisser la responsable de la bibliothèque de l’Ordre s’aventurer dans des ruines ? »"
        },
        {
            "anchor": "Je pense qu’il est rongé par la haine.",
            "text": "Lisa dira cette phrase peut importe lequel des deux dialogues on choisi"
        }
    ]
};
// Les précisions sur le choix du frère/de la sœur concernent l'introduction entière,
// pas la quête « Sur les traces du nomade ». Migration des anciennes sauvegardes incluse.
const INTRODUCTION_COMMENTS = ARCHON_DEFAULT_COMMENTS["quest-introduction"] || [];
// Migration vers une hiérarchie : chapitre principal > sous-chapitres > quêtes.
// Les anciennes entrées sont regroupées par région sans modifier leurs quêtes.
if (archonChapters.length && !archonChapters[0]?.subchapters) {
    const legacy = archonChapters;
    const grouped = new Map();
    for (const old of legacy) {
        const isIntro = old.id === 'chapter-introduction';
        const mainTitle = isIntro ? 'Introduction' : (old.region || 'Autres chapitres');
        const key = isIntro ? 'introduction' : mainTitle.toLocaleLowerCase('fr');
        if (!grouped.has(key)) grouped.set(key, {
            id: isIntro ? 'main-introduction' : `main-${key.replace(/[^a-z0-9]+/gi, '-')}`,
            title: mainTitle,
            subchapters: [],
            ...(isIntro ? { comments: (old.comments || INTRODUCTION_COMMENTS).map(note => ({ ...note })) } : {})
        });
        const main = grouped.get(key);
        const subchapter = { ...old };
        delete subchapter.region;
        delete subchapter.comments;
        main.subchapters.push(subchapter);
    }
    archonChapters = Array.from(grouped.values());
}
// Les annotations sont réservées au chapitre principal « Introduction ».
for (const main of archonChapters) {
    if (main.title !== 'Introduction') delete main.comments;
    if (!Array.isArray(main.subchapters)) main.subchapters = [];
    for (const sub of main.subchapters) delete sub.comments;
}

function formatArchonCommentsForEditor(comments) {
    return (comments || []).map(note => `ANCRE : ${note.anchor || ''}\nCOMMENTAIRE : ${note.text || ''}`).join('\n\n');
}
function parseArchonCommentsFromEditor(value) {
    return value.split(/\n\s*\n/).map(block => {
        const lines = block.split('\n');
        const anchor = (lines.shift() || '').replace(/^ANCRE\s*:\s*/i, '').trim();
        const text = lines.join('\n').replace(/^COMMENTAIRE\s*:\s*/i, '').trim();
        return { anchor, text };
    }).filter(note => note.text);
}

function replaceArchonQuestsInSource(source, chapters) {
    const match = /\barchonQuests\s*:\s*\[/.exec(source);
    if (!match) throw new Error('Tableau archonQuests introuvable dans data.js');

    const start = match.index + match[0].length - 1;
    let depth = 0;
    let quote = null;
    let escaped = false;
    let lineComment = false;
    let blockComment = false;

    for (let i = start;i < source.length;i++) {
        const c = source[i];
        const next = source[i + 1];

        if (lineComment) {
            if (c === '\n') lineComment = false;
            continue;
        }
        if (blockComment) {
            if (c === '*' && next === '/') {
                blockComment = false;
                i++;
            }
            continue;
        }
        if (quote) {
            if (escaped) escaped = false;
            else if (c === '\\') escaped = true;
            else if (c === quote) quote = null;
            continue;
        }

        if (c === '/' && next === '/') {
            lineComment = true;
            i++;
            continue;
        }
        if (c === '/' && next === '*') {
            blockComment = true;
            i++;
            continue;
        }
        if (c === '"' || c === "'" || c === '`') {
            quote = c;
            continue;
        }

        if (c === '[') depth++;
        if (c === ']') {
            depth--;
            if (depth === 0) {
                const serialized = JSON.stringify(chapters, null, 4);

                const formattedChapters = serialized.length > 2
                    ? serialized.slice(2, -2)
                    : '';

                return source.slice(0, start + 1)
                    + '\n' + formattedChapters.replace(/^\s+/, '    ') + '\n'
                    + source.slice(i);
            }
        }
    }

    throw new Error('Fin du tableau archonQuests introuvable');
}


async function saveArchonChapters() {
    try {
        if (!HAS_SOURCE) {
            throw new Error('Source data.js indisponible');
        }

        // Mise à jour locale
        sourceBaseText = replaceArchonQuestsInSource(
            sourceBaseText,
            archonChapters
        );

        LOCAL_GENSHIN_DATA.archonQuests = JSON.parse(
            JSON.stringify(archonChapters)
        );

        // Publication automatique sur GitHub
        if (githubReady(loadGithubSettings())) {
            publishing = true;
            renderSyncBanner();

            showToast('⏳ Publication des quêtes d’Archons sur GitHub…', false, 3000);

            try {
                const result = await publishToGithub(
                    loadGithubSettings(),
                    remoteText => {
                        const source = extractSource(remoteText);

                        if (!source) {
                            throw new Error(GITHUB_FORMAT_ERROR);
                        }

                        return wrapSourceAsFile(
                            replaceArchonQuestsInSource(source, archonChapters)
                        );
                    },
                    'Modification des quêtes d’Archons'
                );

                showToast(
                    `✅ Quêtes d’Archons publiées sur GitHub${result.sha ? ' (commit ' + result.sha.slice(0, 7) + ')' : ''}. Le site se met à jour dans 1 à 2 minutes.`,
                    false,
                    10000
                );
            } catch (e) {
                console.error(e);
                downloadDataJs();
                showToast(
                    '❌ Publication impossible : ' + e.message + '. Le fichier data.js a été téléchargé en secours.',
                    true,
                    12000
                );
            } finally {
                publishing = false;
                renderSyncBanner();
            }
        } else {
            downloadDataJs();
            showToast(
                '✅ Modifications enregistrées. GitHub n’est pas configuré : data.js a été téléchargé.',
                false,
                8000
            );
        }

    } catch (e) {
        console.error(e);
        showToast('❌ Erreur : ' + e.message, true, 6000);
    }
}
function exportArchonChapters() {
    downloadTextFile(JSON.stringify(archonChapters, null, 2), 'quetes-archons.json');
}
function isLikelyActionObjective(line) {
    const normalized = String(line || '')
        .replace(/[\u00a0\u202f]/g, ' ')
        .trim();

    if (!normalized) return false;

    // On examine le premier mot de la consigne.
    const match = normalized.match(/^([\p{L}][\p{L}'’-]*)\b/u);
    if (!match) return false;

    const firstWord = match[1].toLocaleLowerCase('fr');

    // Formes courantes de l'impératif français :
    // -ez : Suivez, cherchez, examinez...
    // -ons : Allons, continuons...
    // -vous : Échappez-vous, mmontrez-vous...
    return /(?:ez|ons|-vous)$/.test(firstWord);
}

function validateArchonImport(data) {
    if (!Array.isArray(data)) return false;

    const isText = value => typeof value === 'string';

    const isValidQuest = quest => {
        if (!quest || typeof quest !== 'object' || Array.isArray(quest)) return false;
        if (!isText(quest.title) || !quest.title.trim()) return false;

        if (quest.description !== undefined && !isText(quest.description)) return false;
        if (quest.content !== undefined && !isText(quest.content)) return false;

        return true;
    };

    const isValidSubchapter = sub => {
        if (!sub || typeof sub !== 'object' || Array.isArray(sub)) return false;
        if (!isText(sub.title) || !sub.title.trim()) return false;
        if (!Array.isArray(sub.quests)) return false;
        if (!sub.quests.every(isValidQuest)) return false;

        return true;
    };

    // Ancien format : liste directe de sous-chapitres
    if (data[0] && !Object.prototype.hasOwnProperty.call(data[0], 'subchapters')) {
        return data.every(sub => {
            if (!isValidSubchapter(sub)) return false;
            if (sub.region !== undefined && !isText(sub.region)) return false;

            if (sub.comments !== undefined && !Array.isArray(sub.comments)) return false;

            return true;
        });
    }

    // Nouveau format : chapitres principaux
    return data.every(main => {
        if (!main || typeof main !== 'object' || Array.isArray(main)) return false;
        if (!isText(main.title) || !main.title.trim()) return false;
        if (!Array.isArray(main.subchapters)) return false;
        if (!main.subchapters.every(isValidSubchapter)) return false;

        if (main.comments !== undefined) {
            if (!Array.isArray(main.comments)) return false;

            if (!main.comments.every(note =>
                note &&
                typeof note === 'object' &&
                !Array.isArray(note) &&
                (note.anchor === undefined || isText(note.anchor)) &&
                isText(note.text)
            )) return false;
        }

        return true;
    });
}
function renderArchonContent(content) {
    const lines = String(content || '').split('\n');
    const html = [];
    let passageMode = '';
    for (let i = 0;i < lines.length;) {
        const normalizedLine = lines[i].replace(/[\u00a0\u202f]/g, ' ').trim();
        if (!normalizedLine) {
            passageMode = '';
            html.push('<div class="archon-content-spacer"></div>');
            i++;
            continue;
        }
        const parts = lines[i].split(' / ');
        if (parts.length > 1) {
            const group = [];
            while (i < lines.length && lines[i].includes(' / ')) {
                group.push(lines[i].split(' / ').map(value => value.trim()));
                i++;
            }
            const splitSpeaker = value => {
                const match = String(value || '').match(/^([^:：]{1,35}?)\s*[：:]\s*(.*)$/);
                return match ? { speaker: match[1].trim(), text: match[2].trim() } : { speaker: '', text: String(value || '').trim() };
            };
            const initialChoiceCount = group[0].length;
            let nestedChoices = null;
            let labels;

            // Certaines lignes commencent par une réplique suivie de deux choix :
            // « Venti : ... / Yve : choix 1 / choix 2 ». Les lignes suivantes,
            // dont la première colonne est vide, sont alors communes aux deux branches.
            const hasLeadingDialogueAndTwoChoices =
                initialChoiceCount === 3 &&
                group.length > 1 &&
                group.slice(1).every(row =>
                    !String(row[0] || '').trim() && row.slice(1).some(value => String(value || '').trim())
                );

            if (hasLeadingDialogueAndTwoChoices) {
                const leading = splitSpeaker(group[0][0]);
                html.push(`<p class="archon-dialogue-line archon-content-dialogue">${leading.speaker ? `<strong class="archon-dialogue-speaker">${escapeHtml(leading.speaker)} :</strong> ` : ''}${escapeHtml(leading.text)}</p>`);
                labels = group[0].slice(1).map(value => splitSpeaker(value).text);
                const sharedLines = group.slice(1).flatMap(row => row.slice(1).filter(Boolean));
                nestedChoices = {
                    branchResponses: [
                        [group[0][1], ...sharedLines],
                        [group[0][2], ...sharedLines]
                    ]
                };
            }

            const nestedRowIndex = initialChoiceCount === 2
                ? group.findIndex((row, index) => index > 0 && row.length > initialChoiceCount)
                : -1;

            // Dans le format actuel, une troisième colonne apparue plus loin
            // signale un second choix dans la deuxième branche.
            if (!nestedChoices && nestedRowIndex > 0) {
                const nestedRow = group[nestedRowIndex];
                const sharedContinuation = !String(nestedRow[0] || '').trim()
                    ? nestedRow.slice(1).filter(Boolean)
                    : null;
                const nestedLabels = nestedRow.slice(1).map(value => splitSpeaker(value).text);
                if (sharedContinuation && sharedContinuation.length) {
                    // Une ligne à première colonne vide est une suite commune aux deux branches.
                    nestedChoices = {
                        firstBranch: group.slice(1, nestedRowIndex).map(row => row[0] || '').filter(Boolean),
                        secondBranch: group.slice(1, nestedRowIndex).map(row => row[1] || '').filter(Boolean),
                        sharedContinuation
                    };
                } else if (nestedLabels.length > 1 && nestedLabels.every(Boolean)) {
                    nestedChoices = {
                        firstBranch: group.slice(1).map(row => row[0] || '').filter(Boolean),
                        secondBranch: group.slice(1, nestedRowIndex).map(row => {
                            const value = row[1] || '';
                            if (!value || /^([^:：]{1,35}?)\s*[：:]/.test(value)) return value;
                            const parentSpeaker = String(row[0] || '').match(/^([^:：]{1,35}?)\s*[：:]/);
                            return parentSpeaker ? `${parentSpeaker[1].trim()} : ${value}` : value;
                        }).filter(Boolean),
                        nestedLabels,
                        nestedResponses: (() => {
                            const firstResponseRow = group[nestedRowIndex + 1];
                            const sharedResponse = firstResponseRow && !String(firstResponseRow[0] || '').trim()
                                ? firstResponseRow.slice(1).filter(Boolean)
                                : null;

                            return nestedLabels.map((_, choiceIndex) => {
                                // La réplique choisie par Yve doit apparaître avant la suite commune de Venti.
                                const selectedYveLine = nestedRow[choiceIndex + 1];
                                const selectedSpeaker = splitSpeaker(selectedYveLine);
                                const defaultSpeaker = splitSpeaker(nestedRow[1]).speaker;
                                const selectedLineWithSpeaker = selectedSpeaker.speaker || !defaultSpeaker
                                    ? selectedYveLine
                                    : `${defaultSpeaker} : ${selectedSpeaker.text}`;

                                if (sharedResponse && sharedResponse.length) {
                                    return [selectedLineWithSpeaker, ...sharedResponse].filter(Boolean);
                                }

                                const responseRow = group[nestedRowIndex + 1 + choiceIndex];
                                return [selectedLineWithSpeaker, ...(responseRow ? responseRow.slice(1).filter(Boolean) : [])].filter(Boolean);
                            });
                        })()
                    };
                }
            }

            labels = labels || group[0].map(value => splitSpeaker(value).text);
            const choiceData = nestedChoices || group;
            const nestedAttribute = nestedChoices ? ' data-text-choice-nested' : '';
            html.push(`<section class="archon-text-choice-group" data-text-choice-group${nestedAttribute}><p class="archon-text-choice-prompt">Choisissez une réponse :</p><div class="archon-dialogue-choices">${labels.map((label, index) => `<button type="button" class="archon-dialogue-choice" data-text-choice="${index}">${escapeHtml(label || `Réponse ${index + 1}`)}</button>`).join('')}</div><div class="archon-text-choice-result" hidden></div><script type="application/json" class="archon-text-choice-data">${JSON.stringify(choiceData).replace(/</g, '\\u003c')}</script></section>`);
            continue;
        }
        const remembranceMatch = normalizedLine.match(/^REMEMBRANCE\s*:\s*(.*)$/i);
        const narrationMatch = normalizedLine.match(/^(?:NARATION|NARRATION)\s*:\s*(.*)$/i);
        if (remembranceMatch) {
            passageMode = 'remembrance';
            html.push(`<div class="archon-remembrance-line"><span class="archon-remembrance-label">REMEMBRANCE</span>${remembranceMatch[1] ? `<span>${escapeHtml(remembranceMatch[1])}</span>` : ''}</div>`);
            i++;
            continue;
        }
        if (narrationMatch) {
            passageMode = 'narration';
            if (narrationMatch[1]) html.push(`<p class="archon-narration-line archon-marked-narration">${escapeHtml(narrationMatch[1])}</p>`);
            i++;
            continue;
        }
        const speakerMatch = normalizedLine.match(/^([^:：]{1,35}?)\s*[：:]\s*(.*)$/);
        if (speakerMatch) {
            html.push(`<p class="archon-dialogue-line archon-content-dialogue"><strong class="archon-dialogue-speaker">${escapeHtml(speakerMatch[1].trim())} :</strong> ${escapeHtml(speakerMatch[2])}</p>`);
            i++;
            continue;
        }
        // Les objectifs sont prioritaires : un passage REMEMBRANCE ne doit pas
        // masquer une consigne commençant par un verbe d'action.
        if (isLikelyActionObjective(normalizedLine)) {
            html.push(`<div class="archon-objective-line"><span class="archon-objective-label">Objectif</span><span>${escapeHtml(normalizedLine)}</span></div>`);
        } else if (passageMode === 'remembrance') {
            html.push(`<p class="archon-remembrance-line archon-remembrance-text"><span>${escapeHtml(normalizedLine)}</span></p>`);
        } else if (passageMode === 'narration') {
            html.push(`<p class="archon-narration-line archon-marked-narration">${escapeHtml(normalizedLine)}</p>`);
        } else {
            html.push(`<p class="archon-narration-line">${escapeHtml(lines[i])}</p>`);
        }
        i++;
    }
    return html.join('');
}

function renderArchonDialogueNode(node) {
    if (!node || typeof node !== 'object') return '';
    const line = node.text ? `<p class="archon-dialogue-line">${escapeHtml(node.speaker ? node.speaker + ' : ' : '')}${escapeHtml(node.text).replace(/\n/g, '<br>')}</p>` : '';
    const choices = Array.isArray(node.choices) && node.choices.length ? `<div class="archon-dialogue-choices">${node.choices.map((choice, i) => `<button type="button" class="archon-dialogue-choice" data-dialogue-choice="${i}">${escapeHtml(choice.label || 'Continuer')}</button>`).join('')}</div>` : '';
    return `${line}${choices}`;
}
function renderArchonDialogueTree(tree) {
    if (!tree || typeof tree !== 'object') return '';
    return `<section class="archon-interactive-dialogue">${renderArchonDialogueNode(tree)}</section>`;
}

// Lit et vérifie le dialogue interactif saisi dans l'éditeur de quête.
// Chaque choix peut contenir un objet « next » avec ses propres choix : les embranchements sont récursifs.
function parseArchonDialogueTreeEditor(value) {
    const raw = String(value || '').trim();
    if (!raw) return null;

    let tree;
    try {
        tree = JSON.parse(raw);
    } catch (e) {
        throw new Error('Dialogue interactif invalide : vérifie le JSON et la structure des choix.');
    }

    const validateNode = (node, path, depth = 0) => {
        if (!node || typeof node !== 'object' || Array.isArray(node)) {
            throw new Error(`${path} : le dialogue doit être un objet.`);
        }
        if (depth > 40) {
            throw new Error(`${path} : le dialogue comporte trop de niveaux.`);
        }

        ['speaker', 'text'].forEach(key => {
            if (node[key] !== undefined && typeof node[key] !== 'string') {
                throw new Error(`${path} : « ${key} » doit être du texte.`);
            }
        });

        if (node.choices !== undefined) {
            if (!Array.isArray(node.choices)) {
                throw new Error(`${path} : les choix doivent être un tableau.`);
            }

            node.choices.forEach((choice, i) => {
                const choicePath = `${path}, choix ${i + 1}`;
                if (!choice || typeof choice !== 'object' || Array.isArray(choice)) {
                    throw new Error(`${choicePath} : format incorrect.`);
                }
                if (choice.label !== undefined && typeof choice.label !== 'string') {
                    throw new Error(`${choicePath} : « label » doit être du texte.`);
                }
                if (choice.next !== undefined) {
                    validateNode(choice.next, `${choicePath}, suite`, depth + 1);
                }
            });
        }
    };

    validateNode(tree, 'Dialogue interactif');
    return tree;
}

function renderArchonQuests(grid) {
    grid.classList.remove('talents-view');
    const canEdit = isAdminMode();
    const query = (document.getElementById('archonSearch')?.value || '').trim().toLocaleLowerCase('fr');
    const editing = archonEditTarget !== null;
    let editor = '';
    if (editing && canEdit) {
        const t = archonEditTarget;
        let item = t.type === 'main' ? archonChapters[t.mi] : t.type === 'sub' ? archonChapters[t.mi]?.subchapters?.[t.si] : archonChapters[t.mi]?.subchapters?.[t.si]?.quests?.[t.qi];
        if (item) {
            const isMain = t.type === 'main';
            const isSub = t.type === 'sub';
            editor = `<section class="archon-editor">
                <h2>${isMain ? 'Modifier le chapitre principal' : isSub ? 'Modifier le sous-chapitre' : 'Modifier la quête'}</h2>
                <label>Titre<input id="archonEditTitle" type="text" value="${escapeHtml(item.title || '')}" maxlength="180"></label>
                ${t.type === 'quest' ? `<label>Description de la quête<textarea id="archonEditDescription" rows="3">${escapeHtml(item.description || '')}</textarea></label><label>Contenu (objectifs, dialogues, remarques… une ligne par paragraphe)<textarea id="archonEditContent" rows="16">${escapeHtml(item.content || '')}</textarea></label><label>Dialogue interactif (facultatif)<textarea id="archonEditDialogueTree" rows="12" spellcheck="false" placeholder='{"speaker":"Kaeya","text":"Que voulez-vous savoir ?","choices":[{"label":"Une première question","next":{"speaker":"Kaeya","text":"Voici la réponse.","choices":[{"label":"Poser une autre question","next":{"speaker":"Kaeya","text":"Voici une précision supplémentaire."}}]}}]}'>${item.dialogueTree ? escapeHtml(JSON.stringify(item.dialogueTree, null, 4)) : ''}</textarea></label><small class="admin-hint">Pour créer un choix dans un choix, ajoute « next » à ce choix, puis place un nouveau tableau « choices » dans cet objet. Tu peux imbriquer plusieurs niveaux (maximum 40).</small>` : ''}
                ${isMain && item.title === 'Introduction' ? `<label>Commentaires / annotations de l’introduction (modifiables et extensibles)<textarea id="archonEditComments" rows="8" placeholder="ANCRE : passage concerné&#10;COMMENTAIRE : ton commentaire…">${escapeHtml(formatArchonCommentsForEditor(item.comments))}</textarea><small class="admin-hint">Un bloc par commentaire. Tu peux modifier, supprimer ou en ajouter en séparant les blocs par une ligne vide.</small></label>` : ''}
                <div class="admin-actions"><button class="admin-btn primary" id="archonEditSave">💾 Enregistrer</button><button class="admin-btn" id="archonEditCancel">Annuler</button></div>
            </section>`;
        }
    }
    const mainCards = archonChapters.map((main, mi) => {
        const subCards = (main.subchapters || []).map((sub, si) => {
            const matches = (sub.quests || []).map((quest, qi) => ({ quest, qi })).filter(({ quest }) => !query || `${main.title} ${sub.title} ${quest.title} ${quest.description || ''} ${quest.content || ''}`.toLocaleLowerCase('fr').includes(query));
            if (query && !matches.length && !sub.title.toLocaleLowerCase('fr').includes(query) && !main.title.toLocaleLowerCase('fr').includes(query)) return '';
            return `<section class="archon-subchapter">
                <div class="archon-subchapter-head"><h3>${escapeHtml(sub.title || 'Sous-chapitre sans titre')}</h3>
                ${canEdit ? `<div class="archon-chapter-actions"><button class="admin-btn small" data-quest-add="${mi}:${si}">＋ Ajouter une quête</button><button class="admin-btn small" data-sub-edit="${mi}:${si}">✏️ Modifier</button><button class="admin-btn small" data-sub-delete="${mi}:${si}">🗑️ Supprimer</button></div>` : ''}</div>
                ${editing && canEdit && archonEditTarget.type === 'sub' && archonEditTarget.mi === mi && archonEditTarget.si === si ? editor : ''}
                <div class="archon-quest-list">${matches.map(({ quest, qi }) => `<article class="archon-quest-card"><div class="archon-quest-top"><span class="archon-number">${String(qi + 1).padStart(2, '0')}</span><div class="archon-quest-info"><h3>${escapeHtml(quest.title || 'Quête sans titre')}</h3>${quest.description ? `<p>${escapeHtml(quest.description)}</p>` : ''}</div></div><div class="archon-quest-actions"><button class="admin-btn primary small" data-quest-open="${mi}:${si}:${qi}">Lire la quête</button>${canEdit ? `<button class="admin-btn small" data-quest-edit="${mi}:${si}:${qi}">✏️ Modifier</button><button class="admin-btn small" data-quest-delete="${mi}:${si}:${qi}">🗑️</button>` : ''}</div>${editing && canEdit && archonEditTarget.type === 'quest' && archonEditTarget.mi === mi && archonEditTarget.si === si && archonEditTarget.qi === qi ? editor : ''}</article>`).join('') || '<p class="admin-hint">Aucune quête dans ce sous-chapitre.</p>'}</div>
            </section>`;
        }).join('');
        if (query && !subCards && !main.title.toLocaleLowerCase('fr').includes(query)) return '';
        const mainKey = String(main.id || `main-${mi}`);
        const isCollapsed = !query && collapsedArchonMainChapters.has(mainKey);
        return `<section class="archon-chapter${isCollapsed ? ' is-collapsed' : ''}"><div class="archon-chapter-head"><div class="archon-main-heading"><p class="archon-kicker">CHAPITRE PRINCIPAL</p><button type="button" class="archon-main-toggle" data-main-toggle="${mi}" aria-expanded="${!isCollapsed}" aria-controls="archon-main-content-${mi}"><span class="archon-main-chevron" aria-hidden="true">⌄</span><h2>${escapeHtml(main.title)}</h2></button></div><div class="archon-chapter-actions">${canEdit ? `<button class="admin-btn small" data-sub-add="${mi}">＋ Ajouter un sous-chapitre</button><button class="admin-btn small" data-main-edit="${mi}">✏️ Modifier le titre</button><button class="admin-btn small" data-main-delete="${mi}">🗑️ Supprimer</button>` : ''}</div></div><div class="archon-main-content" id="archon-main-content-${mi}" ${isCollapsed ? 'hidden' : ''}>${main.title === 'Introduction' && (main.comments || []).length ? `<section class="archon-comments archon-intro-comments"><h3>💬 Commentaires / annotations</h3>${main.comments.map(note => `<article class="archon-comment">${note.anchor ? `<p class="archon-comment-anchor">${escapeHtml(note.anchor)}</p>` : ''}<p>${escapeHtml(note.text).replace(/\n/g, '<br>')}</p></article>`).join('')}</section>` : ''}${editing && canEdit && archonEditTarget.type === 'main' && archonEditTarget.mi === mi ? editor : ''}<div class="archon-subchapters">${subCards || '<p class="admin-hint">Aucun sous-chapitre trouvé.</p>'}</div></div></section>`;
    }).join('');
    grid.innerHTML = `<div class="archon-page"><header class="archon-page-head"><div><p class="archon-kicker">ARCHIVES DE TEYVAT</p><h1>Quêtes d’Archons</h1><p>Retrouve les chapitres, les objectifs et les dialogues de ton aventure.</p></div><input id="archonSearch" class="archon-search" type="search" placeholder="Rechercher dans les chapitres, quêtes et dialogues…" value="${escapeHtml(query)}"></header><div class="archon-chapters-container">${mainCards || '<p class="archon-empty">Aucun chapitre trouvé. Ajoute un chapitre pour commencer.</p>'}</div><div class="archon-tools archon-tools-bottom">${canEdit ? `<button class="admin-btn primary" id="archonAddChapter">＋ Ajouter un chapitre principal</button><button class="admin-btn" id="archonDownloadData">⬇️ Télécharger data.js</button><button class="admin-btn" id="archonImportBtn">⬆️ Importer</button><input id="archonImportFile" type="file" accept=".json,application/json" hidden>` : ''}<button class="admin-btn" id="archonExport">⬇️ Exporter les quêtes</button></div></div>`;
    if (editing && grid.querySelector('.archon-editor')) requestAnimationFrame(() => grid.querySelector('.archon-editor')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    grid.querySelector('#archonSearch').addEventListener('input', () => { const value = grid.querySelector('#archonSearch').value; renderArchonQuests(grid); const input = grid.querySelector('#archonSearch'); input.focus(); input.setSelectionRange(value.length, value.length); });
    grid.querySelectorAll('[data-main-toggle]').forEach(button => button.addEventListener('click', () => {
        const mi = Number(button.dataset.mainToggle);
        const main = archonChapters[mi];
        if (!main) return;
        const key = String(main.id || `main-${mi}`);
        if (collapsedArchonMainChapters.has(key)) collapsedArchonMainChapters.delete(key);
        else collapsedArchonMainChapters.add(key);
        renderArchonQuests(grid);
    }));
    const addChapterBtn = grid.querySelector('#archonAddChapter');
    if (addChapterBtn) addChapterBtn.addEventListener('click', () => { const mi = archonChapters.length; archonChapters.push({ id: 'main-' + Date.now(), title: 'Nouveau chapitre', subchapters: [] }); archonEditTarget = { type: 'main', mi }; renderArchonQuests(grid); });
    grid.querySelector('#archonExport').addEventListener('click', exportArchonChapters);
    const downloadDataBtn = grid.querySelector('#archonDownloadData'); if (downloadDataBtn) downloadDataBtn.addEventListener('click', () => { try { if (!HAS_SOURCE) throw new Error('Source data.js indisponible'); downloadDataJs(); showToast('✅ data.js téléchargé avec les dernières modifications.', false, 6000); } catch (e) { showToast('❌ Erreur : ' + e.message, true, 6000); } });
    const importBtn = grid.querySelector('#archonImportBtn');
    const importFile = grid.querySelector('#archonImportFile');

    if (importBtn && importFile) {
        importBtn.addEventListener('click', () => importFile.click());
    }
    if (importFile) importFile.addEventListener('change', async e => {
        const file = e.target.files?.[0];
        if (!file) return;

        const isObject = value =>
            value !== null && typeof value === 'object' && !Array.isArray(value);

        const has = (obj, key) =>
            Object.prototype.hasOwnProperty.call(obj, key);

        const checkString = (obj, key, path, required = false) => {
            if (required && (typeof obj[key] !== 'string' || !obj[key].trim())) {
                throw new Error(`${path} : le champ « ${key} » est manquant ou vide.`);
            }
            if (obj[key] !== undefined && typeof obj[key] !== 'string') {
                throw new Error(`${path} : le champ « ${key} » doit être du texte.`);
            }
        };

        const validateComments = (comments, path) => {
            if (!Array.isArray(comments)) {
                throw new Error(`${path} : les commentaires doivent être un tableau.`);
            }

            comments.forEach((note, i) => {
                const p = `${path}, commentaire ${i + 1}`;
                if (!isObject(note)) throw new Error(`${p} : format incorrect.`);
                checkString(note, 'anchor', p);
                checkString(note, 'text', p, true);
            });
        };

        const validateDialogueNode = (node, path, depth = 0) => {
            if (!isObject(node)) {
                throw new Error(`${path} : le dialogue doit être un objet.`);
            }
            if (depth > 40) {
                throw new Error(`${path} : le dialogue comporte trop de niveaux.`);
            }

            checkString(node, 'speaker', path);
            checkString(node, 'text', path);

            if (node.choices !== undefined) {
                if (!Array.isArray(node.choices)) {
                    throw new Error(`${path} : les choix doivent être un tableau.`);
                }

                node.choices.forEach((choice, i) => {
                    const p = `${path}, choix ${i + 1}`;
                    if (!isObject(choice)) {
                        throw new Error(`${p} : format incorrect.`);
                    }
                    checkString(choice, 'label', p);

                    if (choice.next !== undefined) {
                        validateDialogueNode(choice.next, `${p}, suite`, depth + 1);
                    }
                });
            }
        };

        const validateQuest = (quest, path) => {
            if (!isObject(quest)) {
                throw new Error(`${path} : la quête doit être un objet.`);
            }

            checkString(quest, 'id', path);
            checkString(quest, 'title', path, true);
            checkString(quest, 'description', path);
            checkString(quest, 'content', path);

            if (quest.dialogueTree !== undefined) {
                validateDialogueNode(quest.dialogueTree, `${path}, dialogue interactif`);
            }
        };

        const validateSubchapter = (sub, path, legacy = false) => {
            if (!isObject(sub)) {
                throw new Error(`${path} : le sous-chapitre doit être un objet.`);
            }

            checkString(sub, 'id', path);
            checkString(sub, 'title', path, true);
            checkString(sub, 'description', path);

            if (legacy) checkString(sub, 'region', path);

            if (!Array.isArray(sub.quests)) {
                throw new Error(`${path} : la liste des quêtes est manquante ou invalide.`);
            }

            sub.quests.forEach((quest, i) =>
                validateQuest(quest, `${path}, quête ${i + 1}`)
            );

            if (sub.comments !== undefined) {
                validateComments(sub.comments, `${path}, commentaires`);
            }
        };

        const validateMainChapter = (main, i) => {
            const path = `Chapitre principal ${i + 1}`;

            if (!isObject(main)) {
                throw new Error(`${path} : format incorrect.`);
            }

            checkString(main, 'id', path);
            checkString(main, 'title', path, true);

            if (!Array.isArray(main.subchapters)) {
                throw new Error(`${path} : la liste des sous-chapitres est manquante ou invalide.`);
            }

            main.subchapters.forEach((sub, j) =>
                validateSubchapter(sub, `${path}, sous-chapitre ${j + 1}`)
            );

            if (main.comments !== undefined) {
                validateComments(main.comments, `${path}, commentaires`);
            }
        };

        try {
            const parsed = JSON.parse(await file.text());

            if (!Array.isArray(parsed)) {
                throw new Error('Le fichier doit contenir un tableau de chapitres.');
            }

            // Détection de l'ancien format.
            const isLegacy = parsed.length > 0 &&
                !has(parsed[0] || {}, 'subchapters');

            if (isLegacy) {
                parsed.forEach((sub, i) =>
                    validateSubchapter(sub, `Ancien format, élément ${i + 1}`, true)
                );
            } else {
                parsed.forEach(validateMainChapter);
            }

            // Conversion de l'ancien format, uniquement après validation.
            let importedChapters = parsed;

            if (isLegacy) {
                importedChapters = [];

                parsed.forEach(sub => {
                    const title = sub.id === 'chapter-introduction'
                        ? 'Introduction'
                        : (sub.region || 'Autres chapitres');

                    let main = importedChapters.find(chapter => chapter.title === title);

                    if (!main) {
                        main = {
                            id: 'main-' + Date.now() + '-' + importedChapters.length,
                            title,
                            subchapters: []
                        };
                        importedChapters.push(main);
                    }

                    if (title === 'Introduction' && sub.comments) {
                        main.comments = sub.comments;
                    }

                    const migratedSub = { ...sub };
                    delete migratedSub.region;
                    delete migratedSub.comments;

                    main.subchapters.push(migratedSub);
                });
            }

            if (!confirm('Remplacer toutes les quêtes actuelles par le contenu de ce fichier ?')) {
                return;
            }

            // Les données actuelles ne sont remplacées qu'après validation complète.
            archonChapters = importedChapters;
            archonEditTarget = null;

            await saveArchonChapters();
            renderArchonQuests(grid);

        } catch (err) {
            console.error('Erreur lors de l’import des quêtes :', err);
            showToast(
                '❌ Import refusé : ' + err.message,
                true,
                8000
            );
        } finally {
            importFile.value = '';
        }
    });

    grid.querySelectorAll('[data-sub-add]').forEach(b => b.addEventListener('click', () => { const mi = +b.dataset.subAdd; collapsedArchonMainChapters.delete(String(archonChapters[mi].id || `main-${mi}`)); const si = archonChapters[mi].subchapters.length; archonChapters[mi].subchapters.push({ id: 'sub-' + Date.now(), title: 'Nouveau sous-chapitre', quests: [] }); archonEditTarget = { type: 'sub', mi, si }; renderArchonQuests(grid); }));
    grid.querySelectorAll('[data-main-edit]').forEach(b => b.addEventListener('click', () => { const mi = +b.dataset.mainEdit; collapsedArchonMainChapters.delete(String(archonChapters[mi].id || `main-${mi}`)); archonEditTarget = { type: 'main', mi }; renderArchonQuests(grid); }));

    function askDeleteConfirmation(message) {
        return new Promise(resolve => {
            let finished = false;

            const finish = result => {
                if (finished) return;
                finished = true;
                document.removeEventListener('keydown', onKeyDown);
                overlay.remove();
                resolve(result);
            };

            // Ajout du style une seule fois
            if (!document.getElementById('archon-delete-style')) {
                const style = document.createElement('style');
                style.id = 'archon-delete-style';
                style.textContent = `
                .archon-delete-overlay {
                    position: fixed;
                    inset: 0;
                    z-index: 99999;
                    display: grid;
                    place-items: center;
                    padding: 20px;
                    background: rgba(0, 0, 0, 0.75);
                }

                .archon-delete-dialog {
                    width: min(420px, 100%);
                    padding: 25px;
                    border: 1px solid rgba(255,255,255,.15);
                    border-radius: 14px;
                    background: #252525;
                    color: white;
                    box-shadow: 0 15px 50px rgba(0,0,0,.5);
                    text-align: center;
                }

                .archon-delete-dialog h3 {
                    margin: 0 0 15px;
                }

                .archon-delete-dialog p {
                    margin: 0 0 25px;
                    color: #ccc;
                }

                .archon-delete-actions {
                    display: flex;
                    justify-content: center;
                    gap: 12px;
                }

                .archon-delete-actions button {
                    padding: 10px 20px;
                    border: 0;
                    border-radius: 7px;
                    cursor: pointer;
                    font-weight: 600;
                }

                .archon-delete-cancel {
                    background: #555;
                    color: white;
                }

                .archon-delete-confirm {
                    background: #b83b3b;
                    color: white;
                }

                .archon-delete-actions button:hover {
                    filter: brightness(1.15);
                }
            `;
                document.head.appendChild(style);
            }

            // Création de la fenêtre
            const overlay = document.createElement('div');
            overlay.className = 'archon-delete-overlay';

            const dialog = document.createElement('div');
            dialog.className = 'archon-delete-dialog';
            dialog.setAttribute('role', 'alertdialog');
            dialog.setAttribute('aria-modal', 'true');

            const title = document.createElement('h3');
            title.textContent = 'Confirmer la suppression';

            const text = document.createElement('p');
            text.textContent = message;

            const actions = document.createElement('div');
            actions.className = 'archon-delete-actions';

            const cancel = document.createElement('button');
            cancel.className = 'archon-delete-cancel';
            cancel.textContent = 'Annuler';

            const confirm = document.createElement('button');
            confirm.className = 'archon-delete-confirm';
            confirm.textContent = 'Supprimer';

            cancel.addEventListener('click', () => finish(false));
            confirm.addEventListener('click', () => finish(true));

            overlay.addEventListener('click', e => {
                if (e.target === overlay) finish(false);
            });

            function onKeyDown(e) {
                if (e.key === 'Escape') finish(false);
            }

            document.addEventListener('keydown', onKeyDown);

            actions.append(cancel, confirm);
            dialog.append(title, text, actions);
            overlay.appendChild(dialog);
            document.body.appendChild(overlay);

            cancel.focus();
        });
    }


    grid.querySelectorAll('[data-main-delete]').forEach(b => { b.addEventListener('click', async () => { const mi = +b.dataset.mainDelete; if (await askDeleteConfirmation('Supprimer ce chapitre principal et tous ses sous-chapitres et quêtes ?')) { archonChapters.splice(mi, 1); archonEditTarget = null; await saveArchonChapters(); renderArchonQuests(grid); } }); });
    grid.querySelectorAll('[data-sub-edit]').forEach(b => b.addEventListener('click', () => { const [mi, si] = b.dataset.subEdit.split(':').map(Number); archonEditTarget = { type: 'sub', mi, si }; renderArchonQuests(grid); }));
    grid.querySelectorAll('[data-sub-delete]').forEach(b => { b.addEventListener('click', async () => { const [mi, si] = b.dataset.subDelete.split(':').map(Number); if (await askDeleteConfirmation('Supprimer ce sous-chapitre et toutes ses quêtes ?')) { archonChapters[mi].subchapters.splice(si, 1); archonEditTarget = null; await saveArchonChapters(); renderArchonQuests(grid); } }); });
    grid.querySelectorAll('[data-quest-add]').forEach(b => b.addEventListener('click', () => { const [mi, si] = b.dataset.questAdd.split(':').map(Number); const qs = archonChapters[mi].subchapters[si].quests; qs.push({ id: 'quest-' + Date.now(), title: 'Nouvelle quête', description: '', content: '' }); archonEditTarget = { type: 'quest', mi, si, qi: qs.length - 1 }; renderArchonQuests(grid); }));
    grid.querySelectorAll('[data-quest-open]').forEach(b => b.addEventListener('click', () => { const [mi, si, qi] = b.dataset.questOpen.split(':').map(Number); const q = archonChapters[mi].subchapters[si].quests[qi]; const modal = document.getElementById('detailsModal'), body = document.getElementById('modalBody'); body.innerHTML = `<div class="archon-modal"><p class="archon-kicker">${escapeHtml(archonChapters[mi].title)} · ${escapeHtml(archonChapters[mi].subchapters[si].title)}</p><h2>${escapeHtml(q.title)}</h2>${q.description ? `<p>${escapeHtml(q.description)}</p>` : ''}<div class="archon-content">${renderArchonContent(q.content || '')}</div>${q.dialogueTree ? renderArchonDialogueTree(q.dialogueTree) : ''}</div>`; modal.querySelectorAll('[data-text-choice-group]').forEach(group => {
            const data = group.querySelector('.archon-text-choice-data');
            let variants = [];
            try { variants = JSON.parse(data.textContent || '[]'); } catch (e) {}
            const formatLines = lines => lines.map(value => {
                const raw = String(value || '').replace(/[\u00a0\u202f]/g, ' ').trim();
                const parsed = raw.match(/^([^:：]{1,50}?)\s*[：:]\s*(.*)$/);
                const speaker = parsed ? parsed[1].trim() : '';
                const dialogue = parsed ? parsed[2].trim() : raw;
                if (!dialogue) return '';
                return `<p class="archon-text-choice-result-line">${speaker ? `<strong class="archon-dialogue-speaker">${escapeHtml(speaker)} :</strong> ` : ''}${escapeHtml(dialogue)}</p>`;
            }).join('');

            if (group.hasAttribute('data-text-choice-nested')) {
                group.querySelectorAll('[data-text-choice]').forEach(button => button.addEventListener('click', () => {
                    const index = Number(button.dataset.textChoice);
                    const result = group.querySelector('.archon-text-choice-result');
                    const prompt = group.querySelector('.archon-text-choice-prompt');
                    const choices = group.querySelector('.archon-dialogue-choices');
                    result.hidden = false;
                    prompt.textContent = 'Votre réponse :';
                    choices.hidden = true;

                    if (Array.isArray(variants.branchResponses)) {
                        result.innerHTML = formatLines(variants.branchResponses[index] || []);
                        return;
                    }

                    if (index === 0) {
                        result.innerHTML = formatLines(variants.firstBranch || []);
                        return;
                    }

                    result.innerHTML = `${formatLines(variants.secondBranch || [])}<p class="archon-text-choice-prompt">Choisissez une réponse :</p><div class="archon-dialogue-choices archon-nested-text-choices">${(variants.nestedLabels || []).map((label, nestedIndex) => `<button type="button" class="archon-dialogue-choice" data-nested-choice="${nestedIndex}">${escapeHtml(label)}</button>`).join('')}</div><div class="archon-text-choice-result archon-nested-text-result" hidden></div>`;
                    const nestedChoices = result.querySelector('.archon-nested-text-choices');
                    const nestedResult = result.querySelector('.archon-nested-text-result');
                    result.querySelectorAll('[data-nested-choice]').forEach(nestedButton => nestedButton.addEventListener('click', () => {
                        const nestedIndex = Number(nestedButton.dataset.nestedChoice);
                        nestedChoices.hidden = true;
                        nestedResult.hidden = false;
                        nestedResult.innerHTML = formatLines((variants.nestedResponses || [])[nestedIndex] || []);
                    }));
                }));
                return;
            }

            group.querySelectorAll('[data-text-choice]').forEach(button => button.addEventListener('click', () => {
                const index = Number(button.dataset.textChoice), result = group.querySelector('.archon-text-choice-result');
                result.hidden = false;
                const seen = new Set();
                result.innerHTML = variants.map(line => {
                    const raw = String(line[Math.min(index, line.length - 1)] || '').replace(/[\u00a0\u202f]/g, ' ').trim();
                    const original = String(line[0] || '').replace(/[\u00a0\u202f]/g, ' ').trim();
                    const parsed = raw.match(/^([^:：]{1,50}?)\s*[：:]\s*(.*)$/);
                    const originalParsed = original.match(/^([^:：]{1,50}?)\s*[：:]\s*(.*)$/);
                    const speaker = parsed ? parsed[1].trim() : (originalParsed ? originalParsed[1].trim() : '');
                    const dialogue = parsed ? parsed[2].trim() : raw;
                    const key = (speaker + '|' + dialogue).replace(/\s+/g, ' ').toLocaleLowerCase('fr');
                    if (!dialogue || seen.has(key)) return '';
                    seen.add(key);
                    return `<p class="archon-text-choice-result-line">${speaker ? `<strong class="archon-dialogue-speaker">${escapeHtml(speaker)} :</strong> ` : ''}${escapeHtml(dialogue)}</p>`;
                }).join('');
                group.querySelector('.archon-text-choice-prompt').textContent = 'Votre réponse :';
                group.querySelector('.archon-dialogue-choices').hidden = true;
            }));
        });
        modal.querySelectorAll('.archon-interactive-dialogue').forEach(box => { let currentNode = q.dialogueTree; box.addEventListener('click', ev => { const btn = ev.target.closest('[data-dialogue-choice]'); if (!btn) return; const next = currentNode.choices?.[Number(btn.dataset.dialogueChoice)]?.next; if (!next) return; currentNode = next; box.innerHTML = renderArchonDialogueNode(currentNode); }); }); modal.classList.add('open'); }));
    grid.querySelectorAll('[data-quest-edit]').forEach(b => b.addEventListener('click', () => { const [mi, si, qi] = b.dataset.questEdit.split(':').map(Number); archonEditTarget = { type: 'quest', mi, si, qi }; renderArchonQuests(grid); }));
    grid.querySelectorAll('[data-quest-delete]').forEach(b => { b.addEventListener('click', async () => { const [mi, si, qi] = b.dataset.questDelete.split(':').map(Number); if (await askDeleteConfirmation('Supprimer cette quête ?')) { archonChapters[mi].subchapters[si].quests.splice(qi, 1); await saveArchonChapters(); renderArchonQuests(grid); } }); });
    if (editing && grid.querySelector('#archonEditSave')) {
        grid.querySelector('#archonEditCancel').addEventListener('click', () => {
            archonEditTarget = null;
            renderArchonQuests(grid);
        });

        grid.querySelector('#archonEditSave').addEventListener('click', async () => {
            const t = archonEditTarget;
            const item = t.type === 'main'
                ? archonChapters[t.mi]
                : t.type === 'sub'
                    ? archonChapters[t.mi].subchapters[t.si]
                    : archonChapters[t.mi].subchapters[t.si].quests[t.qi];

            let dialogueTree = null;
            if (t.type === 'quest') {
                try {
                    dialogueTree = parseArchonDialogueTreeEditor(
                        grid.querySelector('#archonEditDialogueTree')?.value || ''
                    );
                } catch (e) {
                    alert(e.message);
                    return;
                }
            }

            item.title = grid.querySelector('#archonEditTitle').value.trim() || 'Sans titre';

            if (t.type === 'quest') {
                item.description = grid.querySelector('#archonEditDescription').value;
                item.content = grid.querySelector('#archonEditContent').value;
                const dialogueTree = parseArchonDialogueTreeEditor(
                    grid.querySelector('#archonEditDialogueTree')?.value || ''
                );

                if (dialogueTree) {
                    item.dialogueTree = dialogueTree;
                } else {
                    delete item.dialogueTree;
                }
            }

            if (t.type === 'main' && item.title === 'Introduction') {
                item.comments = parseArchonCommentsFromEditor(grid.querySelector('#archonEditComments')?.value || '');
            } else if (t.type === 'main') {
                delete item.comments;
            }

            archonEditTarget = null;
            await saveArchonChapters();
            renderArchonQuests(grid);
        });
    }
}

function normalizeArtifactSetName(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr').replace(/[^a-z0-9]/g, '');
}

function cleanArtifactSetName(value) {
    return String(value || '').replace(/\s*:\s*/g, ' ').replace(/[\s:;,.]+$/g, '').trim();
}

function renderArtifactSets(grid) {
    const artifacts = LOCAL_GENSHIN_DATA.artifacts || [];
    const groups = new Map();
    artifacts.forEach(item => {
        if (!item || !item.name || item.name === 'Non renseigné' || !item.set) return;
        const key = normalizeArtifactSetName(item.set);
        if (!key) return;
        if (!groups.has(key)) groups.set(key, { name: cleanArtifactSetName(item.set), pieces: [], nameCounts: new Map() });
        const group = groups.get(key);
        group.pieces.push(item);
        const candidate = cleanArtifactSetName(item.set);
        group.nameCounts.set(candidate, (group.nameCounts.get(candidate) || 0) + 1);
    });

    const search = (document.getElementById('searchBox') || document.getElementById('searchInput'))?.value?.trim().toLocaleLowerCase('fr') || '';
    groups.forEach(group => {
        group.name = [...group.nameCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]?.[0] || group.name;
    });
    const sortedGroups = [...groups.values()]
        .filter(group => !search || group.name.toLocaleLowerCase('fr').includes(search) || group.pieces.some(piece => piece.name.toLocaleLowerCase('fr').includes(search)))
        .sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));

    grid.innerHTML = '';
    grid.classList.add('artifact-sets-grid');
    if (!sortedGroups.length) {
        grid.innerHTML = '<p class="artifact-empty">Aucun set d’artéfacts trouvé.</p>';
        return;
    }

    sortedGroups.forEach(group => {
        const five = group.pieces.filter(piece => Number(piece.rarity) === 5).length;
        const four = group.pieces.filter(piece => Number(piece.rarity) === 4).length;
        const cover = group.pieces.find(piece => Number(piece.rarity) === 5) || group.pieces[0];
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'artifact-set-card';
        card.innerHTML = `
            <img src="${escapeHtml(cover.icon || '')}" alt="" loading="lazy">
            <span class="artifact-set-card-info">
                <strong>${escapeHtml(group.name)}</strong>
                <span><b class="artifact-rarity-five">★★★★★</b> ${five}/5 pièces <i>·</i> <b class="artifact-rarity-four">★★★★</b> ${four}/5 pièces</span>
            </span>
            <span class="artifact-set-chevron" aria-hidden="true">›</span>`;
        card.addEventListener('click', () => openArtifactSet(group));
        grid.appendChild(card);
    });
}

function openArtifactSet(group) {
    const modal = document.getElementById('detailsModal');
    const body = document.getElementById('modalBody');
    if (!modal || !body) return;
    const pieceTypes = ['Fleur de la vie', 'Plume de la mort', 'Sables du temps', 'Coupe d’éonothème', 'Diadème de Logos'];
    const rarityMarkup = (rarity, label, className) => {
        const pieces = pieceTypes.map(type => {
            const item = group.pieces.find(piece => Number(piece.rarity) === rarity && normalizeArtifactSetName(piece.type) === normalizeArtifactSetName(type));
            return `<article class="artifact-piece-card ${item ? '' : 'is-missing'}">
                ${item ? `<img src="${escapeHtml(item.icon || '')}" alt="${escapeHtml(item.name)}" loading="lazy">` : '<div class="artifact-piece-placeholder">?</div>'}
                <div class="artifact-piece-info"><span class="artifact-piece-type">${escapeHtml(type)}</span>
                ${item ? `<strong>${escapeHtml(item.name)}</strong><details><summary>Voir la description</summary><p>${sanitizeHtml(item.description || 'Aucune description disponible.')}</p></details>` : '<span class="artifact-piece-missing">Pièce non renseignée</span>'}</div>
            </article>`;
        }).join('');
        return `<section class="artifact-rarity-section"><h3 class="${className}">${label}</h3><div class="artifact-pieces-grid">${pieces}</div></section>`;
    };
    const representative = group.pieces.find(piece => piece.effect) || group.pieces[0];
    body.innerHTML = `<div class="artifact-set-detail"><p class="artifact-detail-kicker">SET D’ARTÉFACTS</p><h2>${escapeHtml(group.name)}</h2>
        ${representative?.effect ? `<div class="artifact-set-effect"><h3>Bonus du set</h3><p>${sanitizeHtml(representative.effect)}</p></div>` : ''}
        ${rarityMarkup(5, '★★★★★ 5 étoiles', 'artifact-rarity-five')}
        ${rarityMarkup(4, '★★★★ 4 étoiles', 'artifact-rarity-four')}
    </div>`;
    modal.classList.add('open');
}

function render() {
    const grid = document.getElementById('mainGrid');
    if (!grid) return;
    const mainContent = document.querySelector('.main-content');
    if (mainContent) mainContent.classList.toggle('archon-fullscreen', currentTab === 'archonQuests');
    renderSyncBanner();
    if (currentTab === 'admin' && !isAdminMode()) currentTab = 'characters';
    const controls = document.getElementById('controlsContainer');
    if (controls) controls.style.display = (currentTab === 'admin') ? 'none' : 'flex';

    grid.innerHTML = '';

    // --- VUE ADMINISTRATEUR ---
    if (currentTab === 'admin') {
        renderAdmin(grid);
        return;
    }
    if (currentTab === 'archonQuests') {
        if (controls) controls.style.display = 'none';
        renderArchonQuests(grid);
        return;
    }
    if (currentTab === 'artifacts') {
        grid.classList.remove('talents-view');
        const rarityFilters = document.getElementById('rarityFilters');
        if (rarityFilters) rarityFilters.style.display = 'none';
        renderArtifactSets(grid);
        return;
    }
    const rarityFilters = document.getElementById('rarityFilters');
    if (rarityFilters) rarityFilters.style.display = 'flex';
    grid.classList.remove('artifact-sets-grid');

    // --- VUES D'ORIGINE DU SITE ---
    if (currentTab === 'talents' || currentTab === 'constellations') {
        grid.classList.add('talents-view');
    } else {
        grid.classList.remove('talents-view');
    }

    let dataSource = (currentTab === 'talents' || currentTab === 'constellations') ? 'characters' : currentTab;
    if (!LOCAL_GENSHIN_DATA || !LOCAL_GENSHIN_DATA[dataSource]) return;

    let filtered = [...LOCAL_GENSHIN_DATA[dataSource]];

    // Récupération dynamique et directe de la valeur de recherche depuis le DOM
    const searchInputElem = document.getElementById('searchBox') || document.getElementById('searchInput');
    const searchQuery = searchInputElem ? searchInputElem.value.toLowerCase().trim() : '';

    if (searchQuery) {
        filtered = filtered.filter(item => item.name && item.name.toLowerCase().includes(searchQuery));
    }

    if (currentRarityFilter !== 'all') {
        filtered = filtered.filter(item => item.rarity === parseInt(currentRarityFilter));
    }

    if ((currentTab === 'characters' || currentTab === 'talents' || currentTab === 'constellations') && currentElementFilter !== 'all') {
        filtered = filtered.filter(char => {
            return getCharacterElement(char) === currentElementFilter;
        });
    }

    if (currentTab === 'weapons' && currentWeaponTypeFilter !== 'all') {
        filtered = filtered.filter(weapon => weapon.type === currentWeaponTypeFilter);
    }

    if (currentTab === 'characters' && currentWeaponTypeFilter !== 'all') {
        filtered = filtered.filter(char => char.weapon === currentWeaponTypeFilter);
    }

    filtered.sort((a, b) => {
        const nameA = a.name || '';
        const nameB = b.name || '';
        return alphaDirection === 'asc' ? nameA.localeCompare(nameB) : nameB.localeCompare(nameA);
    });

    filtered.forEach(item => {
        const card = document.createElement('div');
        card.className = `card stars-${item.rarity || 3}`;
        if (currentTab === 'characters' || currentTab === 'talents' || currentTab === 'constellations') card.setAttribute('data-owner-key', itemKey('characters', item));

        if (currentTab === 'characters') {
            if (!item.name || item.name === 'Non renseigné') {
                card.style.display = 'none';
                return;
            } else {
                card.style.display = 'block';
            }

            const elementValue = getCharacterElement(item);
            card.innerHTML = `
                <div class="media-container">
                    <img src="${escapeHtml(item.icon || '')}" class="item-thumb" alt="${escapeHtml(item.name || '')}">
                    <span class="badge" style="background-color: var(--input-bg)">${escapeHtml(elementValue || '')}</span>
                </div>
                <h3 style="font-size:1.1rem; margin:10px 0 5px 0;">${escapeHtml(item.name || '')}</h3>
                <div class="details">
                    <p style="margin:0; color:#aaa; font-size:0.9rem;">${escapeHtml(item.weapon || '')}</p>
                    <p style="margin:5px 0 0 0; color: var(--rarity-5);">${item.rarity ? '★'.repeat(item.rarity) : ''}</p>
                </div>
            `;
            card.addEventListener('click', () => openDetails(item, 'characters'));
        }
        else if (currentTab === 'weapons') {
            if (!item.name || item.name === 'Non renseigné') {
                card.style.display = 'none';
                return;
            } else {
                card.style.display = 'block';
            }

            card.innerHTML = `
                <div class="media-container">
                    <img src="${escapeHtml(item.icon || '')}" class="item-thumb" alt="${escapeHtml(item.name || '')}">
                    <span class="badge" style="background-color:#111">${escapeHtml(item.type || '')}</span>
                </div>
                <h3 style="font-size:1.1rem; margin:10px 0 5px 0;">${escapeHtml(item.name || '')}</h3>
                <div class="details">
                    <p style="margin:5px 0 0 0; color: var(--rarity-5);">${'★'.repeat(item.rarity || 3)}</p>
                </div>
            `;
            card.addEventListener('click', () => openDetails(item, 'weapons'));
        }
        else if (currentTab === 'talents') {
            const hasTalents = (item.normale && item.normale !== 'Non renseigné') ||
                (item.compétence && item.compétence !== 'Non renseigné') ||
                (item.ultime && item.ultime !== 'Non renseigné');

            if (!hasTalents) {
                card.style.display = 'none';
                return;
            } else {
                card.style.display = 'block';
            }

            const elementValue = getCharacterElement(item);
            let cardHTML = `
                <div class="media-container">
                    <img src="${escapeHtml(item.icon || '')}" class="item-thumb" alt="${escapeHtml(item.name || '')}">
                    <span class="badge" style="background-color: var(--input-bg)">${escapeHtml(elementValue || '')}</span>
                </div>
                <h3 style="font-size:1.2rem; margin:10px 0 5px 0; color: var(--primary-color);">${escapeHtml(item.name || '')}</h3>
            `;

            if (item.normale && item.normale !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">⚔️ Attaque Normale : ${sanitizeHtml(item.normale)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.desc || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.compétence && item.compétence !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">🌀 Compétence élémentaire (E) : ${sanitizeHtml(item.compétence)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.compdesc || 'Aucune description disponible.')}</p>
                        ${item.infocomp ? `<p class="talent-lore">${sanitizeHtml(item.infocomp)}</p>` : ''}
                    </div>
                `;
            }

            if (item.ultime && item.ultime !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">💥 Déchaînement élémentaire (Q) : ${sanitizeHtml(item.ultime)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.ultdesc || 'Aucune description disponible.')}</p>
                        ${item.infoult ? `<p class="talent-lore">${sanitizeHtml(item.infoult)}</p>` : ''}
                    </div>
                `;
            }

            if (item.élévation1 && item.élévation1 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">💥 Aptitude d'élévation n°1 : ${sanitizeHtml(item.élévation1)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.elevdesc1 || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.élévation2 && item.élévation2 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">💥 Aptitude d'élévation n°2 : ${sanitizeHtml(item.élévation2)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.elevdesc2 || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.passive1 && item.passive1 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">💥 Aptitude passive n°1 : ${sanitizeHtml(item.passive1)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.passdesc1 || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.passive2 && item.passive2 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">💥 Aptitude passive n°2 : ${sanitizeHtml(item.passive2)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.passdesc2 || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.supplémentaire && item.supplémentaire !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">💥 Aptitude supplémentaire : ${sanitizeHtml(item.supplémentaire)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.suppdesc || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            card.innerHTML = cardHTML;
            card.addEventListener('click', () => openDetails(item, 'characters'));
        }

        else if (currentTab === 'constellations') {
            const hasConstellations = item.c1 && item.c1 !== 'Non renseigné';

            if (!hasConstellations) {
                card.style.display = 'none';
                return;
            } else {
                card.style.display = 'block';
            }

            const elementValue = getCharacterElement(item);
            let cardHTML = `
                <div class="media-container">
                    <img src="${escapeHtml(item.icon || '')}" class="item-thumb" alt="${escapeHtml(item.name || '')}">
                    <span class="badge" style="background-color: var(--input-bg)">${escapeHtml(elementValue || '')}</span>
                </div>
                <h3 style="font-size:1.2rem; margin:10px 0 5px 0; color: var(--primary-color);">${escapeHtml(item.name || '')}</h3>
            `;

            if (item.c1 && item.c1 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">🌟 Constellation Niv.1 : ${sanitizeHtml(item.c1)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.c1desc || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.c2 && item.c2 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">🌟 Constellation Niv.2 : ${sanitizeHtml(item.c2)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.c2desc || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.c3 && item.c3 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">🌟 Constellation Niv.3 : ${sanitizeHtml(item.c3)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.c3desc || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.c4 && item.c4 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">🌟 Constellation Niv.4 : ${sanitizeHtml(item.c4)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.c4desc || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.c5 && item.c5 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">🌟 Constellation Niv.5 : ${sanitizeHtml(item.c5)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.c5desc || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.c6 && item.c6 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">🌟 Constellation Niv.6 : ${sanitizeHtml(item.c6)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.c6desc || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            card.innerHTML = cardHTML;
            card.addEventListener('click', () => openDetails(item, 'characters'));
        }

        else if (currentTab === 'artifacts') {
            if (!item.name || item.name === 'Non renseigné') {
                card.style.display = 'none';
                return;
            } else {
                card.style.display = 'block';
            }

            card.innerHTML = `
                <div class="media-container">
                    <img src="${escapeHtml(item.icon || '')}" class="item-thumb" alt="${escapeHtml(item.name || '')}">
                    <span class="badge" style="background-color:#111">${escapeHtml(item.type || '')}</span>
                </div>
                <h3 style="font-size:1.1rem; margin:10px 0 5px 0;">${escapeHtml(item.name || '')}</h3>
                <div class="details">
                    <p style="margin:5px 0 0 0; color: var(--rarity-5);">${'★'.repeat(item.rarity || 3)}</p>
                </div>
            `;
            card.addEventListener('click', () => openDetails(item, 'artifacts'));
        }
        grid.appendChild(card);
    });
}

function openDetails(item, type) {
    const modal = document.getElementById('detailsModal');
    const body = document.getElementById('modalBody');
    if (!modal || !body) return;
    if (type === 'characters') body.setAttribute('data-owner-key', itemKey('characters', item));
    else body.removeAttribute('data-owner-key');

    let htmlContent = '';

    if (type === 'characters') {
        const elementValue = getCharacterElement(item);
        htmlContent = `
            <div class="modal-header">
                <img src="${escapeHtml(item.icon || '')}" class="modal-img">
                <div class="modal-title">
                    <h2>${escapeHtml(item.name || '')}</h2>
                    <p>${'★'.repeat(item.rarity || 5)} | Élément : <strong>${escapeHtml(elementValue || 'Inconnu')}</strong> | Arme : <strong>${escapeHtml(item.weapon || 'Inconnue')}</strong> | Élévation : <strong>${escapeHtml(item.elevation || 'N/A')}</strong></p>
                    <p style="font-style: italic; color: #aaa;">"${escapeHtml(item.description || '')}"</p>
                </div>
            </div>
            <div class="section-title">📊 Fiche d'Identité</div>
            <div class="substat-grid">
                <div><strong>Région :</strong> ${escapeHtml(item.nation || 'Inconnue')}</div>
                <div><strong>Affiliation :</strong> ${escapeHtml(item.affiliation || 'Aucune')}</div>
                <div><strong>Constellation :</strong> ${escapeHtml(item.constellation || 'Inconnue')}</div>
                <div><strong>Anniversaire :</strong> ${escapeHtml(item.anniversaire || 'Inconnu')}</div>
            </div>
        `;
    } else if (type === 'weapons') {
        htmlContent = `
            <div class="modal-header">
                <img src="${escapeHtml(item.icon || '')}" class="modal-img">
                <div class="modal-title">
                    <h2>${escapeHtml(item.name || '')}</h2>
                    <p>${'★'.repeat(item.rarity || 3)} | Catégorie : <strong>${escapeHtml(item.type || 'Inconnue')}</strong> | Stat. principale : <strong>${escapeHtml(item.main || 'N/A')}</strong> | Stat. secondaire : <strong>${escapeHtml(item.sub || 'N/A')}</strong></p>
                </div>
            </div>
            <div class="section-title">📊 Propriétés Légendaires</div>
            <div class="substat-grid">
                <div><strong>Rareté :</strong> ${escapeHtml(item.rarity || 3)} Étoiles</div>
                <div><strong>Disponibilité :</strong> ${escapeHtml(item.obtention || 'Inconnue')}</div>
            </div>
            <div class="section-title">📊 Description</div>
            <div class="substat-grid">
                <div style="display: flex; flex-direction: column; align-items: flex-start; gap: 8px;" class="weapon-effect-box">
                    <div class="talent-name">${sanitizeHtml(item.names || 'Non renseigné')}</div>
                    <p class="talent-desc">${sanitizeHtml(item.effect || 'Aucune description disponible.')}</p>
                    <p style="font-style: italic; color: #aaa;">"${sanitizeHtml(item.description || '')}"</p>
                </div>
            </div>
        `;
    } else {
        htmlContent = `
            <div class="modal-header">
                <img src="${escapeHtml(item.icon || '')}" class="modal-img">
                <div class="modal-title">
                    <h2>${escapeHtml(item.name || '')}</h2>
                    <p>${'★'.repeat(item.rarity || 3)} | Catégorie : <strong>${escapeHtml(item.type || 'Inconnue')}</strong></p>
                </div>
            </div>
            <div class="section-title">📊 Propriétés Légendaires</div>
            <div class="substat-grid">
                <div><strong>Rareté :</strong> ${escapeHtml(item.rarity || 3)} Étoiles</div>
                <div><strong>Disponibilité :</strong> ${escapeHtml(item.obtention || 'Inconnue')}</div>
            </div>
            <div class="section-title">📊 Description</div>
            <div class="substat-grid">
                <div style="display: flex; flex-direction: column; align-items: flex-start; gap: 8px;" class="weapon-effect-box">
                    <div class="talent-name">${sanitizeHtml(item.set || 'Non renseigné')}</div>
                    <p class="talent-desc">${sanitizeHtml(item.effect || 'Aucune description disponible.')}</p>
                    <p style="font-style: italic; color: #aaa;">"${sanitizeHtml(item.description || '')}"</p>
                </div>
            </div>
        `;
    }

    body.innerHTML = htmlContent;
    modal.classList.add('open');
}

function resetFilters() {
    currentElementFilter = 'all';
    currentWeaponTypeFilter = 'all';
    currentRarityFilter = 'all';
    const searchBox = document.getElementById('searchBox') || document.getElementById('searchInput');
    if (searchBox) searchBox.value = '';

    document.querySelectorAll('.filter-btn').forEach(btn => {
        if (btn.getAttribute('data-element') === 'all' ||
            btn.getAttribute('data-weapon-type') === 'all' ||
            btn.getAttribute('data-rarity') === 'all') {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });
}

function setupControls() {
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('.tab-btn').forEach(t => t.classList.remove('active'));
            e.target.classList.add('active');
            currentTab = e.target.getAttribute('data-tab');
            window.scrollTo({ top: 0 });   // on revient en haut (bandeau de publication, nouvel élément…)

            const elemFilters = document.getElementById('elementFilters');
            const weaponFilters = document.getElementById('weaponTypeFilters');
            const btnRarity3 = document.getElementById('btnRarity3');

            if (currentTab === 'characters' || currentTab === 'talents' || currentTab === 'constellations') {
                if (elemFilters) elemFilters.style.display = 'flex';
                if (weaponFilters) weaponFilters.style.display = (currentTab === 'characters') ? 'flex' : 'none';
            } else if (currentTab === 'weapons') {
                if (elemFilters) elemFilters.style.display = 'none';
                if (weaponFilters) weaponFilters.style.display = 'flex';
            } else if (currentTab === 'artifacts') {
                if (elemFilters) elemFilters.style.display = 'none';
                if (weaponFilters) weaponFilters.style.display = 'none';
            } else if (currentTab === 'admin' || currentTab === 'archonQuests') {
                if (elemFilters) elemFilters.style.display = 'none';
                if (weaponFilters) weaponFilters.style.display = 'none';
            } else {
                if (elemFilters) elemFilters.style.display = 'none';
                if (weaponFilters) weaponFilters.style.display = 'none';
            }

            if (btnRarity3) {
                if (currentTab === 'weapons') {
                    btnRarity3.style.display = 'inline-block';
                } else {
                    btnRarity3.style.display = 'none';
                }
            }

            resetFilters();
            render();
        });
    });

    // Écouteur de recherche robuste (gère searchBox et searchInput)
    const searchBox = document.getElementById('searchBox') || document.getElementById('searchInput');
    if (searchBox) {
        searchBox.addEventListener('input', () => {
            render();
        });
    }

    const sortAlphaBtn = document.getElementById('sortAlphaBtn');
    if (sortAlphaBtn) {
        sortAlphaBtn.addEventListener('click', () => {
            alphaDirection = (alphaDirection === 'asc') ? 'desc' : 'asc';
            sortAlphaBtn.innerText = `Tri : ${alphaDirection === 'asc' ? 'A-Z' : 'Z-A'}`;
            render();
        });
    }

    document.querySelectorAll('#rarityFilters .filter-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('#rarityFilters .filter-btn').forEach(b => b.classList.remove('active'));
            e.target.classList.add('active');
            currentRarityFilter = e.target.getAttribute('data-rarity');
            render();
        });
    });

    document.querySelectorAll('#elementFilters .filter-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('#elementFilters .filter-btn').forEach(b => b.classList.remove('active'));
            e.target.classList.add('active');
            currentElementFilter = e.target.getAttribute('data-element');
            render();
        });
    });

    document.querySelectorAll('#weaponTypeFilters .filter-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('#weaponTypeFilters .filter-btn').forEach(b => b.classList.remove('active'));
            e.target.classList.add('active');
            currentWeaponTypeFilter = e.target.getAttribute('data-weapon-type');
            render();
        });
    });

    const closeModal = document.getElementById('closeModal');
    if (closeModal) {
        closeModal.addEventListener('click', () => {
            const modal = document.getElementById('detailsModal');
            if (modal) modal.classList.remove('open');
        });
    }

    window.addEventListener('click', (e) => {
        const modal = document.getElementById('detailsModal');
        if (modal && e.target === modal) modal.classList.remove('open');
    });
}

// Initialisation sécurisée
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        setupControls();
        render();
        startLiveWatch();
    });
} else {
    setupControls();
    render();
    startLiveWatch();
}// --- RESTAURATION DES AJOUTS FAITS VIA L'ADMIN (personnages, armes, artéfacts) ---
// Les ajouts sont gardés dans le navigateur tant que data.js n'a pas été remplacé par la
// version téléchargée. Dès qu'un élément est présent dans data.js, il est retiré de la
// sauvegarde du navigateur (pas de doublon).
// Chaque ligne ajoutée par l'Admin porte ce commentaire : « Réinitialiser » peut alors la retrouver.
// (Défini ici, avant le chargement des ajouts en attente, qui s'en sert dès le démarrage.)
const ADMIN_TAG = '// ajouté via Admin';
const ADMIN_TAG_RE = /[ \t]*\/\/[ \t]*ajouté via Admin[ \t]*$/;

const CUSTOM_STORAGE_KEYS = {
    characters: 'genshin_custom_chars',
    weapons: 'genshin_custom_weapons',
    artifacts: 'genshin_custom_artifacts',
    effects: 'genshin_custom_effects'   // effets globaux (valables pour tous les personnages)
};

// Noms portés par plusieurs personnages (Aether et Lumine : un par élément) : pour eux, l'identité inclut l'élément.
const characterDuplicateNames = new Set();
function refreshDuplicateNames(data) {
    characterDuplicateNames.clear();
    const count = {};
    ((data && data.characters) || []).forEach(item => {
        const name = (item.name || '').trim().toLowerCase();
        count[name] = (count[name] || 0) + 1;
    });
    Object.entries(count).forEach(([name, n]) => { if (n > 1) characterDuplicateNames.add(name); });
}

// Clé d'identité : un artéfact existe en 4★ et en 5★ avec le même nom, donc nom + type + rareté ;
// les 7 « Aether » (et 7 « Lumine ») se distinguent par leur élément.
function itemKey(category, item) {
    const name = (item.name || '').trim().toLowerCase();
    if (category === 'artifacts') return [name, (item.type || '').trim().toLowerCase(), item.rarity].join('|');
    if (category === 'characters' && characterDuplicateNames.has(name)) return name + '|' + String(getCharacterElement(item) || '').trim().toLowerCase();
    return name;
}

// Nom affiché dans les listes : « Aether (Cryo) » quand plusieurs personnages portent le même nom
function displayName(category, item) {
    const name = item.name || '';
    if (category === 'characters' && characterDuplicateNames.has(name.trim().toLowerCase())) {
        const element = getCharacterElement(item);
        return element ? `${name} (${element})` : name;
    }
    return name;
}

if (typeof LOCAL_GENSHIN_DATA !== 'undefined') refreshDuplicateNames(LOCAL_GENSHIN_DATA);

// data.js au nouveau format : « const LOCAL_GENSHIN_SOURCE = () => ({ ... }) ». Son texte (commentaires
// « //Pour Claude » compris) est lisible avec .toString(), ce qui permet d'insérer les ajouts aux marqueurs.
const HAS_SOURCE = typeof LOCAL_GENSHIN_SOURCE === 'function';
// Texte de data.js servant de base (remplacé après une réinitialisation, avant que le fichier soit remplacé)
let sourceBaseText = HAS_SOURCE ? LOCAL_GENSHIN_SOURCE.toString() : '';
// Texte de data.js tel qu'il a été chargé (sert à savoir si le fichier en ligne est plus récent)
let loadedSourceText = sourceBaseText;

const customItems = { characters: [], weapons: [], artifacts: [], effects: [] };

// Modifications en attente d'éléments DÉJÀ présents dans data.js : { originalKey, item }
const CUSTOM_EDITS_KEY = 'genshin_custom_edits';
const customEdits = { characters: [], weapons: [], artifacts: [], effects: [] };

// Deux éléments identiques (l'ordre des clés n'a pas d'importance)
// Ajouts en attente que vous avez choisi de garder définitivement : insérés SANS l'étiquette « ajouté via Admin »
const CUSTOM_KEEP_KEY = 'genshin_custom_keep';
const customKeep = new Set();
function saveCustomKeep() {
    try {
        if (customKeep.size) localStorage.setItem(CUSTOM_KEEP_KEY, JSON.stringify([...customKeep]));
        else localStorage.removeItem(CUSTOM_KEEP_KEY);
    } catch (e) {}
}

// Décisions « garder définitivement » / « effacer » prises sur des éléments DÉJÀ dans data.js.
// Elles restent appliquées après actualisation tant que le data.js chargé (copie locale pas encore remplacée,
// cache de GitHub Pages…) ne les reflète pas : sans cela, l'ancienne copie ferait « revenir » les éléments.
const CUSTOM_FILEOPS_KEY = 'genshin_custom_fileops';
const customFileOps = { untag: new Set(), remove: new Set() };
function saveCustomFileOps() {
    try {
        if (customFileOps.untag.size || customFileOps.remove.size) {
            localStorage.setItem(CUSTOM_FILEOPS_KEY, JSON.stringify({ untag: [...customFileOps.untag], remove: [...customFileOps.remove] }));
        } else {
            localStorage.removeItem(CUSTOM_FILEOPS_KEY);
        }
    } catch (e) {}
}
function applyFileOps(text) {
    return untagAdminItems(removeAdminItems(text, customFileOps.remove), customFileOps.untag);
}

// Suivi des changements en attente déjà publiés sur GitHub (pour dire clairement ce qui n'est visible que chez vous)
const CUSTOM_PUBLISHED_KEY = 'genshin_custom_published';
const customPublished = new Set();
let publishing = false;
function saveCustomPublished() {
    try {
        if (customPublished.size) localStorage.setItem(CUSTOM_PUBLISHED_KEY, JSON.stringify([...customPublished]));
        else localStorage.removeItem(CUSTOM_PUBLISHED_KEY);
    } catch (e) {}
}

// Signature d'un changement : change si son contenu change (une nouvelle modification = à republier)
function changeSignature(kind, category, item) {
    const json = JSON.stringify(Object.keys(item).sort().map(k => [k, item[k]]));
    let hash = 5381;
    for (let i = 0;i < json.length;i++) hash = ((hash << 5) + hash + json.charCodeAt(i)) | 0;
    return `${kind}|${category}|${itemKey(category, item)}|${hash}`;
}

function listPendingChanges() {
    const list = [];
    Object.keys(customItems).forEach(category => customItems[category].forEach(item =>
        list.push({ kind: 'add', category, name: displayName(category, item), key: itemKey(category, item), item, sig: changeSignature('add', category, item) })));
    Object.keys(customEdits).forEach(category => customEdits[category].forEach(edit =>
        list.push({ kind: 'edit', category, name: displayName(category, edit.item), key: itemKey(category, edit.item), item: edit.item, sig: changeSignature('edit', category, edit.item) })));
    return list;
}

function markPendingPublished(includeEdits) {
    listPendingChanges().forEach(change => { if (change.kind === 'add' || includeEdits) customPublished.add(change.sig); });
    saveCustomPublished();
}

// Une modification en attente créée avant ce correctif pointe sur « aether » (ambigu) : on retrouve la bonne variante
function migrateLegacyEdit(category, edit) {
    if (category !== 'characters' || !edit || !edit.item || typeof edit.originalKey !== 'string') return edit;
    if (edit.originalKey.includes('|') || !characterDuplicateNames.has(edit.originalKey)) return edit;
    const element = String(getCharacterElement(edit.item) || '').trim().toLowerCase();
    const candidates = (LOCAL_GENSHIN_DATA.characters || []).filter(item => (item.name || '').trim().toLowerCase() === edit.originalKey);
    const chosen = candidates.find(item => String(getCharacterElement(item) || '').trim().toLowerCase() === element) || candidates[0];
    return chosen ? Object.assign({}, edit, { originalKey: itemKey('characters', chosen) }) : edit;
}

function sameItem(a, b) {
    const norm = o => JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]]));
    return norm(a) === norm(b);
}

function saveCustomEdits() {
    try {
        if (Object.values(customEdits).some(list => list.length)) localStorage.setItem(CUSTOM_EDITS_KEY, JSON.stringify(customEdits));
        else localStorage.removeItem(CUSTOM_EDITS_KEY);
    } catch (e) {}
}
if (typeof LOCAL_GENSHIN_DATA !== 'undefined') {
    if (!Array.isArray(LOCAL_GENSHIN_DATA.effects)) LOCAL_GENSHIN_DATA.effects = [];   // data.js sans tableau « effects » : il sera créé au premier ajout
    Object.keys(CUSTOM_STORAGE_KEYS).forEach(category => {
        if (!LOCAL_GENSHIN_DATA[category]) return;
        let saved = [];
        try { saved = JSON.parse(localStorage.getItem(CUSTOM_STORAGE_KEYS[category])) || []; } catch (e) {}
        const known = new Set(LOCAL_GENSHIN_DATA[category].map(item => itemKey(category, item)));
        const pending = saved.filter(item => item && item.name && !known.has(itemKey(category, item)));
        if (pending.length !== saved.length) {
            try {
                if (pending.length) localStorage.setItem(CUSTOM_STORAGE_KEYS[category], JSON.stringify(pending));
                else localStorage.removeItem(CUSTOM_STORAGE_KEYS[category]);
            } catch (e) {}
        }
        customItems[category] = pending;
    });
    // Ajouts gardés définitivement : on ne conserve que ceux qui sont encore en attente
    let savedKeep = [];
    try { savedKeep = JSON.parse(localStorage.getItem(CUSTOM_KEEP_KEY)) || []; } catch (e) {}
    const pendingKeys = new Set();
    Object.keys(customItems).forEach(category => customItems[category].forEach(item => pendingKeys.add(category + '|' + itemKey(category, item))));
    savedKeep.filter(key => pendingKeys.has(key)).forEach(key => customKeep.add(key));
    saveCustomKeep();

    if (HAS_SOURCE) {
        // Décisions « garder » / « effacer » : conservées tant que l'élément est encore étiqueté dans le data.js chargé
        let savedOps = {};
        try { savedOps = JSON.parse(localStorage.getItem(CUSTOM_FILEOPS_KEY)) || {}; } catch (e) {}
        const taggedNow = new Set(scanAdminLines(sourceBaseText).found.map(f => f.category + '|' + f.key));
        (savedOps.untag || []).filter(key => taggedNow.has(key)).forEach(key => customFileOps.untag.add(key));
        (savedOps.remove || []).filter(key => taggedNow.has(key)).forEach(key => customFileOps.remove.add(key));
        saveCustomFileOps();
        if (customFileOps.untag.size || customFileOps.remove.size) sourceBaseText = applyFileOps(sourceBaseText);
    }

    if (HAS_SOURCE) {
        // Modifications en attente : on retire celles que data.js contient déjà
        let savedEdits = {};
        try { savedEdits = JSON.parse(localStorage.getItem(CUSTOM_EDITS_KEY)) || {}; } catch (e) {}
        Object.keys(customEdits).forEach(category => {
            const baseMap = new Map((LOCAL_GENSHIN_DATA[category] || []).map(item => [itemKey(category, item), item]));
            customEdits[category] = (savedEdits[category] || []).map(edit => migrateLegacyEdit(category, edit)).filter(edit => {
                if (!edit || !edit.item || !edit.item.name) return false;
                const current = baseMap.get(itemKey(category, edit.item));
                return !(current && sameItem(current, edit.item));
            });
        });
        saveCustomEdits();
    }
    if (HAS_SOURCE) {
        let savedPublished = [];
        try { savedPublished = JSON.parse(localStorage.getItem(CUSTOM_PUBLISHED_KEY)) || []; } catch (e) {}
        const currentSigs = new Set(listPendingChanges().map(change => change.sig));
        savedPublished.filter(sig => currentSigs.has(sig)).forEach(sig => customPublished.add(sig));
        saveCustomPublished();
    }
    if (!rebuildDataFromSource()) {
        // Ancien format de data.js (sans marqueurs) : ajout en fin de liste
        Object.keys(customItems).forEach(category => {
            if (LOCAL_GENSHIN_DATA[category]) LOCAL_GENSHIN_DATA[category] = [...LOCAL_GENSHIN_DATA[category], ...customItems[category]];
        });
    }
}



// --- CONNEXION ADMINISTRATEUR VIA CLOUDFLARE WORKER ---
const WORKER_URL = 'https://genshin-site-api.azoulayilan23.workers.dev';
const ADMIN_SESSION_KEY = 'genshin_admin_session';
const ADMIN_REVEAL_KEY = 'genshin_admin_reveal';

function getAdminSession() {
    try {
        return sessionStorage.getItem(ADMIN_SESSION_KEY) || '';
    } catch (e) {
        return '';
    }
}

function isAdminMode() {
    return !!getAdminSession();
}

// L'adresse ?admin=1 fait apparaître le bouton Admin
(function activateAdminFromUrl() {
    try {
        const params = new URLSearchParams(location.search);
        if (!params.has('admin')) return;

        sessionStorage.setItem(ADMIN_REVEAL_KEY, '1');

        params.delete('admin');
        const query = params.toString();
        history.replaceState(
            null,
            '',
            location.pathname + (query ? '?' + query : '') + location.hash
        );
    } catch (e) {}
})();


async function loginAdmin() {
    const SITE_KEY = '0x4AAAAAAGhTgPt_oT1MTSLA';

    if (!window.turnstile) {
        alert('Le contrôle de sécurité Turnstile n’est pas encore chargé. Réessaie dans quelques secondes.');
        return;
    }

    const modal = document.createElement('div');
    modal.style.cssText = `
        position: fixed;
        inset: 0;
        z-index: 99999;
        display: flex;
        align-items: center;
        justify-content: center;
        background: rgba(0,0,0,0.75);
        padding: 20px;
    `;

    modal.innerHTML = `
        <div style="
            background: #222;
            color: white;
            padding: 25px;
            border-radius: 12px;
            width: 100%;
            max-width: 380px;
            text-align: center;
        ">
            <h2>Connexion administrateur</h2>
            <input
                id="adminLoginPassword"
                type="password"
                placeholder="Mot de passe"
                autocomplete="new-password"
                style="
                    box-sizing: border-box;
                    width: 100%;
                    padding: 12px;
                    margin: 15px 0;
                "
            >
            <div id="adminTurnstile" style="margin: 15px 0;"></div>
            <p id="adminLoginError" style="color: #ff7777;"></p>
            <button id="adminLoginSubmit" disabled>Se connecter</button>
            <button id="adminLoginCancel" type="button">Annuler</button>
        </div>
    `;

    document.body.appendChild(modal);

    const passwordInput = modal.querySelector('#adminLoginPassword');
    const submitButton = modal.querySelector('#adminLoginSubmit');
    const cancelButton = modal.querySelector('#adminLoginCancel');
    const errorMessage = modal.querySelector('#adminLoginError');

    let turnstileToken = '';
    let widgetId = null;

    cancelButton.addEventListener('click', () => {
        if (widgetId !== null) window.turnstile.remove(widgetId);
        modal.remove();
    });

    widgetId = window.turnstile.render('#adminTurnstile', {
        sitekey: SITE_KEY,
        callback: (token) => {
            turnstileToken = token;
            submitButton.disabled = false;
        },
        'expired-callback': () => {
            turnstileToken = '';
            submitButton.disabled = true;
        },
        'error-callback': () => {
            turnstileToken = '';
            submitButton.disabled = true;
            errorMessage.textContent = 'Erreur avec le contrôle de sécurité.';
        }
    });

    submitButton.addEventListener('click', async () => {
        const password = passwordInput.value;

        if (!password || !turnstileToken) return;

        submitButton.disabled = true;
        errorMessage.textContent = 'Connexion en cours…';

        try {
            const response = await fetch(`${WORKER_URL}/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    password,
                    turnstileToken
                })
            });

            const data = await response.json();

            if (!response.ok || !data.token) {
                errorMessage.textContent = data.error || 'Mot de passe incorrect.';
                turnstileToken = '';
                window.turnstile.reset(widgetId);
                return;
            }

            sessionStorage.setItem(ADMIN_SESSION_KEY, data.token);
            location.reload();

        } catch (e) {
            errorMessage.textContent = 'Impossible de contacter le serveur de connexion.';
            turnstileToken = '';
            window.turnstile.reset(widgetId);
        } finally {
            submitButton.disabled = !turnstileToken;
        }
    });

    passwordInput.focus();
}

// Le bouton reste caché sauf après utilisation de ?admin=1
(function configureAdminTabVisibility() {
    const adminTab = document.querySelector('.tab-btn[data-tab="admin"]');
    if (!adminTab) return;

    let revealed = false;
    try {
        revealed = sessionStorage.getItem(ADMIN_REVEAL_KEY) === '1';
    } catch (e) {}

    if (!revealed) {
        adminTab.style.display = 'none';
        return;
    }

    // Capture le clic avant le gestionnaire général des onglets
    adminTab.addEventListener('click', async (event) => {
        if (isAdminMode()) return;

        event.preventDefault();
        event.stopImmediatePropagation();
        await loginAdmin();
    }, true);
})();


let currentTab = 'characters';
let currentElementFilter = 'all';
let currentWeaponTypeFilter = 'all';
let currentRarityFilter = 'all';
let alphaDirection = 'asc';

function escapeHtml(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Nettoie le HTML tout en conservant les mises en forme autorisées
function sanitizeHtml(html) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(String(html), 'text/html');

    const allowedTags = ['B', 'STRONG', 'I', 'EM', 'U', 'S', 'BR', 'SPAN'];

    function clean(node) {
        let result = '';

        node.childNodes.forEach(child => {
            if (child.nodeType === Node.TEXT_NODE) {
                result += escapeHtml(child.textContent);
                return;
            }

            if (child.nodeType !== Node.ELEMENT_NODE) return;

            const tag = child.tagName;

            // Supprime complètement les scripts et les styles
            if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'SVG'].includes(tag)) return;

            const content = clean(child);

            // Les autres balises sont conservées uniquement comme texte
            if (!allowedTags.includes(tag)) {
                result += content;
                return;
            }

            if (tag === 'BR') {
                result += '<br>';
                return;
            }

            let attributes = '';

            if (tag === 'SPAN') {
                if (child.classList.contains('kw')) {
                    attributes += ' class="kw"';
                }

                const colorMatch = (child.getAttribute('style') || '').match(
                    /(?:^|;)\s*color\s*:\s*(#[0-9a-f]{3,8})\s*(?:;|$)/i
                );

                if (colorMatch) {
                    attributes += ` style="color:${colorMatch[1]}"`;
                }
            }

            const name = tag.toLowerCase();
            result += `<${name}${attributes}>${content}</${name}>`;
        });

        return result;
    }

    return clean(doc.body);
}

// Boîte de choix : on coche les éléments, puis on les efface ou on les garde définitivement
function showResetDialog(entries, noteHtml, onChoose) {
    const stateLabel = e => e.edit ? (e.published ? 'modification déjà publiée' : 'modification en attente') + (e.kept ? ', gardée définitivement' : '') : e.state === 'pending' ? (e.kept ? 'en attente, gardé définitivement' : 'en attente, pas encore publié') : 'déjà enregistré dans data.js';
    const keptCount = entries.filter(e => e.kept).length;
    const visibleCount = entries.length - keptCount;
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `<div class="confirm-box reset-box">
        <p><strong>Éléments ajoutés ou modifiés via l'Admin</strong><br><small>Cochez ceux qui vous intéressent (rien n'est coché par défaut). Ceux que vous avez déjà gardés définitivement sont masqués.</small></p>
        <div class="reset-tools">
            <button type="button" class="admin-btn small" data-act="all">Tout cocher</button>
            <button type="button" class="admin-btn small" data-act="none">Tout décocher</button>
            ${keptCount ? `<button type="button" class="admin-btn small" data-act="toggle-kept">Afficher les ${keptCount} déjà gardé(s)</button>` : ''}
        </div>
        ${visibleCount ? '' : '<p class="reset-empty"><small>Rien à réinitialiser : tout ce qui a été ajouté ou modifié est déjà validé.</small></p>'}
        <div class="reset-list">${entries.map((e, i) => `<label class="reset-item${e.kept ? ' reset-kept' : ''}">
            <input type="checkbox" data-idx="${i}"><span>${e.edit ? '✏️ ' : ''}${escapeHtml(e.name)}</span>
            <small>${escapeHtml(ADMIN_CATEGORIES[e.category].switchLabel)} · ${stateLabel(e)}</small></label>`).join('')}</div>
        <p class="reset-note"><small>🗑️ <strong>Effacer</strong> : supprime l'ajout, ou annule la modification (l'élément reprend sa version d'origine).<br>
        ✅ <strong>Garder définitivement</strong> : valide l'ajout (l'étiquette « ajouté via Admin » est retirée) ou la modification ; « Réinitialiser » ne la touchera plus.${sanitizeHtml(noteHtml || '')}</small></p>
        <div class="confirm-actions reset-actions">
            <button type="button" class="admin-btn primary" data-act="erase" disabled>🗑️ Effacer les éléments cochés</button>
            <button type="button" class="admin-btn" data-act="keep" disabled>✅ Garder définitivement</button>
            <button type="button" class="admin-btn" data-act="cancel">Annuler</button>
        </div></div>`;
    const boxes = () => [...overlay.querySelectorAll('input[type="checkbox"]')];
    const isShown = c => overlay.classList.contains('show-kept') || !c.closest('.reset-item').classList.contains('reset-kept');
    const selected = () => boxes().filter(c => c.checked && isShown(c)).map(c => entries[Number(c.getAttribute('data-idx'))]);
    const refresh = () => {
        const chosen = selected();
        const eraseBtn = overlay.querySelector('[data-act="erase"]');
        const keepBtn = overlay.querySelector('[data-act="keep"]');
        eraseBtn.disabled = !chosen.length;
        eraseBtn.textContent = chosen.length ? `🗑️ Effacer les ${chosen.length} élément(s) coché(s)` : '🗑️ Effacer les éléments cochés';
        const keepable = chosen.filter(e => !e.kept);
        keepBtn.disabled = !keepable.length;
        keepBtn.textContent = keepable.length ? `✅ Garder définitivement (${keepable.length})` : '✅ Garder définitivement';
    };
    overlay.addEventListener('change', refresh);
    overlay.addEventListener('click', (e) => {
        const act = e.target.getAttribute && e.target.getAttribute('data-act');
        if (act === 'all' || act === 'none') { boxes().filter(isShown).forEach(c => { c.checked = act === 'all'; }); refresh(); }
        else if (act === 'toggle-kept') {
            const on = overlay.classList.toggle('show-kept');
            e.target.textContent = on ? `Masquer les ${keptCount} déjà gardé(s)` : `Afficher les ${keptCount} déjà gardé(s)`;
            if (!on) boxes().filter(c => !isShown(c)).forEach(c => { c.checked = false; });
            refresh();
        }
        else if (act === 'erase' || act === 'keep') { const chosen = selected(); overlay.remove(); onChoose(act, chosen); }
        else if (act === 'cancel' || e.target === overlay) overlay.remove();
    });
    document.body.appendChild(overlay);
}

// Boîte de confirmation dans la page (les confirm()/alert() natifs peuvent être bloqués par le navigateur)
function showConfirmBox(messageHtml, confirmLabel, onConfirm) {
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `<div class="confirm-box">
        <p>${sanitizeHtml(messageHtml)}</p>
        <div class="confirm-actions">
            <button type="button" class="admin-btn primary" data-act="ok">${escapeHtml(confirmLabel)}</button>
            <button type="button" class="admin-btn" data-act="cancel">Annuler</button>
        </div></div>`;
    overlay.addEventListener('click', (e) => {
        const act = e.target.getAttribute && e.target.getAttribute('data-act');
        if (act === 'ok') { overlay.remove(); onConfirm(); }
        else if (act === 'cancel' || e.target === overlay) overlay.remove();
    });
    document.body.appendChild(overlay);
}

function showToast(message, isError = false, duration = 3000) {
    const toast = document.createElement('div');
    toast.textContent = message;
    toast.style.cssText = 'position:fixed; bottom:30px; right:30px; max-width:420px; background:' + (isError ? '#e74c3c' : '#2ecc71') + '; color:#fff; padding:14px 22px; border-radius:8px; font-weight:bold; box-shadow:0 4px 15px rgba(0,0,0,0.4); z-index:2000; transition:opacity 0.4s;';
    document.body.appendChild(toast);
    setTimeout(() => { toast.style.opacity = '0'; }, duration - 500);
    setTimeout(() => toast.remove(), duration);
}

function getCharacterElement(item) {
    return item.divin || item.gnosis || item.lunaire || item.stellaire || item.serpent || item.trilunaire || item.autorité || item.coeur;
}

// --- EXPORT DE data.js ---
function serializeKey(k) {
    return /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(k) ? k : JSON.stringify(k);
}

function serializeItem(obj) {
    return '{ ' + Object.entries(obj).map(([k, v]) => `${serializeKey(k)}: ${JSON.stringify(v)}`).join(', ') + ' }';
}

// Ancien format : data.js entièrement régénéré à partir des données (les commentaires sont perdus)
function buildDataJsLegacy() {
    const body = Object.keys(LOCAL_GENSHIN_DATA).map(cat => {
        const lines = LOCAL_GENSHIN_DATA[cat].map(item => '        ' + serializeItem(item) + ',').join('\n');
        return `    ${cat}: [\n${lines}\n    ]`;
    }).join(',\n');
    return `const LOCAL_GENSHIN_DATA = {\n${body}\n};\n`;
}

// --- INSERTION AUX MARQUEURS « //Pour Claude » ---
const DATA_JS_HEADER = "// Les lignes « //Pour Claude » indiquent où le panneau Admin insère les nouveaux éléments (il les décale d'un cran vers le bas).\n"
    + "// Ne changez pas la structure « LOCAL_GENSHIN_SOURCE » : app.js lit son texte pour conserver ces commentaires.\n";


// Éléments marqués « ajouté via Admin » dans un texte source
// Lignes étiquetées « ajouté via Admin » : position, catégorie, nom et clé d'identité exacte
function scanAdminLines(text) {
    const lines = text.split(/\r?\n/);
    const found = [];
    let category = null;
    lines.forEach((line, index) => {
        const start = line.match(/^\s*(characters|weapons|artifacts|effects)\s*:\s*\[/);
        if (start) { category = start[1]; return; }
        if (!category || !ADMIN_TAG_RE.test(line)) return;
        let item = null;
        const m = line.match(/^(\s*)(\{.*\})(\s*,?)((?:\s*\/\/.*)?)\s*$/);
        if (m) { try { item = JSON5.parse(m[2]); } catch (e) {} }
        const name = item && item.name ? String(item.name) : '(sans nom)';
        found.push({ index, category, name, display: item ? displayName(category, item) : name, key: item ? itemKey(category, item) : name.trim().toLowerCase() });
    });
    return { lines, found };
}

function findAdminItems(text) {
    return scanAdminLines(text).found.map(({ category, name, display, key }) => ({ category, name: display || name, key }));
}

// keys : ensemble de « catégorie|clé » à traiter (sans argument : toutes les lignes étiquetées)
function removeAdminItems(text, keys) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const { lines, found } = scanAdminLines(text);
    const drop = new Set(found.filter(f => !keys || keys.has(f.category + '|' + f.key)).map(f => f.index));
    return lines.filter((_, i) => !drop.has(i)).join(eol);
}

// Garde définitivement : retire seulement le commentaire d'étiquette, la ligne reste
function untagAdminItems(text, keys) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const { lines, found } = scanAdminLines(text);
    found.filter(f => !keys || keys.has(f.category + '|' + f.key)).forEach(f => { lines[f.index] = lines[f.index].replace(ADMIN_TAG_RE, ''); });
    return lines.join(eol);
}


function wrapSourceAsFile(sourceText) {
    return `${DATA_JS_HEADER}const LOCAL_GENSHIN_SOURCE = ${sourceText};\nconst LOCAL_GENSHIN_DATA = LOCAL_GENSHIN_SOURCE();\n`;
}

// Lit les données au format JSON5 sans exécuter de JavaScript
function parseSourceData(sourceText) {
    const match = String(sourceText).match(/^\s*\(\s*\)\s*=>\s*\(\s*([\s\S]*)\s*\)\s*;?\s*$/);

    if (!match) {
        throw new Error('Format des données invalide.');
    }

    return JSON5.parse(match[1]);
}

// Remplace les données en mémoire par celles d'un texte source
function applyBaseText(text) {
    const data = parseSourceData(text);
    Object.keys(data).forEach(category => {
        LOCAL_GENSHIN_DATA[category] = data[category];
    });
}

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Le marqueur (texte du commentaire) correspond-il à cet élément ? « 5 étoiles » + type d'arme / d'artéfact
function markerAccepts(markerText, category, item) {
    const text = markerText.toLowerCase();
    const stars = text.match(/(\d)\s*étoile/);
    if (stars && Number(stars[1]) !== Number(item.rarity)) return false;
    if (category === 'characters') return text.includes('personnage');
    const type = (item.type || '').trim().toLowerCase();
    if (!type) return false;
    return new RegExp(`(?<![\\p{L}])${escapeRegExp(type)}(?![\\p{L}])`, 'u').test(text);
}

// Où insérer ? Juste avant le marqueur correspondant, sinon en fin de tableau
function locateInsertion(lines, category, item) {
    const start = lines.findIndex(l => new RegExp(`^\\s*${category}\\s*:\\s*\\[`).test(l));
    if (start === -1) return null;
    let end = -1;
    for (let i = start + 1;i < lines.length;i++) {
        if (/^\s*\]\s*,?\s*$/.test(lines[i])) { end = i; break; }
    }
    if (end === -1) return null;

    for (let i = start + 1;i < end;i++) {
        const m = lines[i].match(/^(\s*)\/\/\s*Pour Claude\b(.*)$/i);
        if (m && markerAccepts(m[2], category, item)) return { index: i, indent: m[1], marker: lines[i].trim(), fixCommaAt: -1 };
    }

    let prev = end - 1;
    while (prev > start && (lines[prev].trim() === '' || /^\s*\/\//.test(lines[prev]))) prev--;
    const indent = prev > start ? lines[prev].match(/^(\s*)/)[1] : '        ';
    return { index: end, indent, marker: null, fixCommaAt: prev > start ? prev : -1 };
}

// data.js sans tableau « effects » : on le crée juste avant la fin de l'objet
function ensureEffectsArray(text) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    if (lines.some(l => /^\s*effects\s*:\s*\[/.test(l))) return text;
    let close = -1;
    for (let i = lines.length - 1;i >= 0;i--) { if (/^\s*\}\)\s*;?\s*$/.test(lines[i])) { close = i; break; } }
    if (close < 0) return text;
    let prev = close - 1;
    while (prev >= 0 && (lines[prev].trim() === '' || /^\s*\/\//.test(lines[prev]))) prev--;
    if (prev >= 0 && !/,\s*$/.test(lines[prev])) lines[prev] = lines[prev].replace(/\s+$/, '') + ',';
    lines.splice(close, 0, '    effects: [', '    ]');
    return lines.join(eol);
}

function insertItemIntoSource(text, category, item) {
    if (category === 'effects') text = ensureEffectsArray(text);
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    const spot = locateInsertion(lines, category, item);
    if (!spot) throw new Error(`Tableau « ${category} » introuvable dans data.js`);
    if (spot.fixCommaAt >= 0) {
        const prevLine = lines[spot.fixCommaAt];
        const bare = prevLine.replace(ADMIN_TAG_RE, '').replace(/[ \t]+$/, '');
        if (!/,$/.test(bare)) lines[spot.fixCommaAt] = bare + ',' + (ADMIN_TAG_RE.test(prevLine) ? ' ' + ADMIN_TAG : '');
    }
    const kept = customKeep.has(category + '|' + itemKey(category, item));
    lines.splice(spot.index, 0, spot.indent + serializeItem(item) + (kept ? ',' : ', ' + ADMIN_TAG));
    return lines.join(eol);
}

function findMarkerComment(text, category, item) {
    const spot = locateInsertion(text.split(/\r?\n/), category, item);
    return spot ? spot.marker : null;
}

// Texte de data.js d'origine + tous les ajouts en attente, chacun inséré à son marqueur
// Ligne d'un élément (repéré par sa clé d'identité) dans le tableau d'une catégorie
function findItemLine(lines, category, key) {
    const start = lines.findIndex(l => new RegExp(`^\\s*${category}\\s*:\\s*\\[`).test(l));
    if (start === -1) return null;
    const wantedName = key.split('|')[0];
    for (let i = start + 1;i < lines.length;i++) {
        const line = lines[i];
        if (/^\s*\]\s*,?\s*$/.test(line)) break;
        const m = line.match(/^(\s*)(\{.*\})(\s*,?)((?:\s*\/\/.*)?)\s*$/);
        if (!m) continue;
        const nameMatch = m[2].match(/^\{\s*name:\s*("(?:[^"\\]|\\.)*")/);
        if (!nameMatch) continue;
        let name;
        try { name = JSON5.parse(nameMatch[1]); } catch (e) { continue; }
        if (String(name).trim().toLowerCase() !== wantedName) continue;
        let item;
        try { item = JSON5.parse(m[2]); } catch (e) { continue; }
        if (itemKey(category, item) === key) return { index: i, indent: m[1], comment: m[4] || '', item };
    }
    return null;
}

// Remplace la ligne d'un élément en gardant sa place, son indentation et son éventuel commentaire de fin
function replaceItemInSource(text, category, originalKey, newItem) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    const found = findItemLine(lines, category, originalKey);
    if (!found) return null;
    lines[found.index] = found.indent + serializeItem(newItem) + ',' + found.comment;
    return lines.join(eol);
}

// Applique les modifications en attente à un texte source (stats : compteurs facultatifs)
function applyEditsToSource(text, stats) {
    Object.keys(customEdits).forEach(category => {
        customEdits[category].forEach(edit => {
            const lines = text.split(/\r?\n/);
            const located = findItemLine(lines, category, edit.originalKey) || findItemLine(lines, category, itemKey(category, edit.item));
            if (!located) { if (stats) stats.skipped++; return; }
            if (sameItem(located.item, edit.item)) return;   // déjà appliquée
            const replaced = replaceItemInSource(text, category, itemKey(category, located.item), edit.item);
            if (replaced) { text = replaced; if (stats) stats.edited++; }
        });
    });
    return text;
}

// Annule des modifications déjà présentes dans un texte source : l'élément reprend sa version d'origine.
// Si la version du texte a changé depuis (modifiée ailleurs), on n'y touche pas.
function revertEditsInSource(text, reverts) {
    const base = getBaseData();
    reverts.forEach(({ category, edit }) => {
        const original = (base[category] || []).find(item => itemKey(category, item) === edit.originalKey);
        if (!original) return;
        const located = findItemLine(text.split(/\r?\n/), category, itemKey(category, edit.item));
        if (!located || !sameItem(located.item, edit.item)) return;
        const replaced = replaceItemInSource(text, category, itemKey(category, edit.item), original);
        if (replaced) text = replaced;
    });
    return text;
}

// Données d'origine (sans aucune modification en attente), pour comparer
let baseDataCache = { text: null, data: null };
function getBaseData() {
    if (baseDataCache.text !== sourceBaseText) {
        baseDataCache = { text: sourceBaseText, data: parseSourceData(sourceBaseText) };
    }
    return baseDataCache.data;
}

function hasPendingChanges() {
    return Object.values(customItems).some(list => list.length) || Object.values(customEdits).some(list => list.length)
        || customFileOps.untag.size > 0 || customFileOps.remove.size > 0;
}

function buildSourceText() {
    let text = applyEditsToSource(sourceBaseText);
    Object.keys(customItems).forEach(category => {
        customItems[category].forEach(item => { text = insertItemIntoSource(text, category, item); });
    });
    return text;
}

// Recharge les données en mémoire depuis ce texte : l'ordre affiché = l'ordre du futur data.js
function rebuildDataFromSource(force = false) {
    if (!HAS_SOURCE) return false;
    if (!force && !hasPendingChanges()) return true;
    try {
        const data = parseSourceData(buildSourceText());
        Object.keys(data).forEach(category => { LOCAL_GENSHIN_DATA[category] = data[category]; });
        return true;
    } catch (e) {
        console.error('Insertion aux marqueurs impossible, ajout en fin de liste :', e);
        return false;
    }
}

// --- CONVERSION d'un data.js ancien format (avec ses commentaires) vers le format à marqueurs ---
function countMarkers(text) {
    // Seulement les vraies lignes de marqueur (le commentaire d'en-tête du fichier n'en est pas un)
    return (text.match(/^[ \t]*\/\/\s*Pour Claude\b/gim) || []).length;
}

function convertLegacyDataJs(text) {
    const normalized = text.replace(/\r\n/g, '\n');
    const start = /const\s+LOCAL_GENSHIN_DATA\s*=\s*\{/.exec(normalized);
    if (!start || !/\}\s*;?\s*$/.test(normalized)) return null;
    const body = normalized.slice(start.index + start[0].length).replace(/\s*\}\s*;?\s*$/, '');
    const converted = `${DATA_JS_HEADER}const LOCAL_GENSHIN_SOURCE = () => ({${body}\n});\nconst LOCAL_GENSHIN_DATA = LOCAL_GENSHIN_SOURCE();\n`;
    try {
        const sourceOnly = converted.slice(converted.indexOf('const LOCAL_GENSHIN_SOURCE = ') + 'const LOCAL_GENSHIN_SOURCE = '.length, converted.lastIndexOf(';\nconst LOCAL_GENSHIN_DATA'));
        const data = parseSourceData(sourceOnly);
        if (!data || !Array.isArray(data.characters)) return null;
    } catch (e) {
        return null;
    }
    return converted;
}

function handleConvertFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
        const text = String(reader.result);
        if (/LOCAL_GENSHIN_SOURCE/.test(text)) {
            showToast('ℹ️ Ce fichier est déjà au bon format : rien à convertir.', false, 4000);
            return;
        }
        const converted = convertLegacyDataJs(text);
        if (!converted) {
            showToast('❌ Fichier non reconnu : il doit contenir « const LOCAL_GENSHIN_DATA = { … }; ».', true, 5000);
            return;
        }
        downloadTextFile(converted, 'data.js');
        showToast(`✅ data.js converti (${countMarkers(converted)} marqueur(s) « //Pour Claude » conservé(s)). Remplacez votre fichier par celui téléchargé, puis faites Ctrl+F5.`, false, 9000);
    };
    reader.readAsText(file, 'utf-8');
}

function buildDataJs() {
    if (HAS_SOURCE) {
        try {
            return wrapSourceAsFile(buildSourceText());
        } catch (e) {
            console.error('Export avec marqueurs impossible, export classique :', e);
        }
    }
    return buildDataJsLegacy();
}

function downloadTextFile(text, filename) {
    const blob = new Blob([text], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadDataJs() {
    downloadTextFile(buildDataJs(), 'data.js');
}

// --- FORMULAIRE ADMIN (reprend les champs d'un personnage de data.js) ---
const ADMIN_ELEMENTS = ['Pyro', 'Hydro', 'Anémo', 'Électro', 'Dendro', 'Cryo', 'Géo'];
const ADMIN_POWER_KEYS = [
    ['divin', 'Divin (Vision, par défaut)'], ['gnosis', 'Gnosis'], ['autorité', 'Autorité'],
    ['serpent', 'Serpent'], ['lunaire', 'Lunaire'], ['trilunaire', 'Trilunaire'], ['stellaire', 'Stellaire'], ['coeur', 'Coeur']
];
const ADMIN_WEAPONS = ['Épée à une main', 'Épée à deux mains', 'Arme d\'hast', 'Arc', 'Catalyseur'];
const ADMIN_ELEVATIONS = ['ATQ %', 'PV %', 'DÉF %', 'Maîtrise élémentaire', 'Recharge d\'énergie', 'Taux CRIT', 'DGT CRIT',
    'Bonus de soins', 'Bonus de DGT Physique', 'Bonus de DGT Pyro', 'Bonus de DGT Hydro', 'Bonus de DGT Anémo',
    'Bonus de DGT Électro', 'Bonus de DGT Dendro', 'Bonus de DGT Cryo', 'Bonus de DGT Géo'];
const ADMIN_NATIONS = ['Mondstadt', 'Liyue', 'Inazuma', 'Sumeru', 'Fontaine', 'Natlan', 'Nod-Krai', 'Snezhnaya', 'Aucune', 'Autre'];
// [clé du nom, clé de la description, libellé]
const ADMIN_TALENTS = [
    ['normale', 'desc', 'Attaque normale'],
    ['compétence', 'compdesc', 'Compétence élémentaire (E)'],
    ['ultime', 'ultdesc', 'Déchaînement élémentaire (Q)'],
    ['élévation1', 'elevdesc1', 'Aptitude d\'élévation n°1'],
    ['élévation2', 'elevdesc2', 'Aptitude d\'élévation n°2'],
    ['passive1', 'passdesc1', 'Aptitude passive n°1'],
    ['passive2', 'passdesc2', 'Aptitude passive n°2'],
    ['supplémentaire', 'suppdesc', 'Aptitude supplémentaire']
];

function adminOptions(list) {
    return '<option value=""></option>' + list.map(o => `<option value="${o}">${o}</option>`).join('');
}

function adminTextField(key, label, extra = '') {
    return `<div class="admin-field"><label>${label}</label><input type="text" data-key="${key}" ${extra}></div>`;
}

function adminSelectField(key, label, list) {
    return `<div class="admin-field"><label>${label}</label><select data-key="${key}">${adminOptions(list)}</select></div>`;
}

function adminBlock(nameKey, descKey, label, namePlaceholder) {
    return `
        <div class="admin-block">
            <strong>${label}</strong>
            <input type="text" data-key="${nameKey}" placeholder="${namePlaceholder}">
            <textarea data-key="${descKey}" rows="3" placeholder="Description (Entrée = retour à la ligne, HTML accepté)"></textarea>
        </div>`;
}

// --- ADMIN : personnages, armes, artéfacts ---
const ADMIN_CATEGORIES = {
    characters: { icon: '👤', switchLabel: 'Personnage', nameLabel: 'Nom du personnage * :', saveLabel: 'Enregistrer le personnage', the: 'Le personnage' },
    weapons: { icon: '⚔️', switchLabel: 'Arme', nameLabel: 'Nom de l\'arme * :', saveLabel: 'Enregistrer l\'arme', the: 'L\'arme' },
    artifacts: { icon: '🧰', switchLabel: 'Artéfact', nameLabel: 'Nom de l\'artéfact * :', saveLabel: 'Enregistrer l\'artéfact', the: 'L\'artéfact' },
    effects: { icon: '🔖', switchLabel: 'Effet global', nameLabel: 'Nom de l\'effet * :', saveLabel: 'Enregistrer l\'effet global', the: 'L\'effet global' }
};
let adminCategory = 'characters';
let adminMode = 'add';          // 'add' (ajouter) ou 'edit' (modifier un élément existant)
let adminEditTarget = null;     // élément en cours de modification
let adminEditCtx = null;        // valeurs d'origine du formulaire de modification

const ADMIN_ARTIFACT_TYPES = ['Fleur de la vie', 'Plume de la mort', 'Sables du temps', 'Coupe d\'éonothème', 'Diadème de Logos'];
const ADMIN_WEAPON_SUBSTATS = ['ATQ %', 'PV %', 'DÉF %', 'Maîtrise élémentaire', 'Recharge d\'énergie', 'Taux CRIT', 'DGT CRIT', 'Bonus de DGT physiques'];
const ADMIN_WEAPON_OBTENTIONS = ['Voeux', 'Acte 1 Snezhnaya'];

function adminTextareaField(key, label, rows = 3, extra = '') {
    return `<div class="admin-field full"><label>${label}</label><textarea data-key="${key}" rows="${rows}" ${extra}></textarea></div>`;
}

// --- LIEN D'ICÔNE : construit à partir du type choisi + de la partie saisie à la main ---
const MAX_EFFECTS = 6;   // effets associés par personnage (effet1…effet6 / effetdesc1…effetdesc6)
const ADMIN_ICON_BASE = 'https://enka.network/ui/';
const ADMIN_WEAPON_ICON_TOKENS = { 'Épée à une main': 'Sword', 'Épée à deux mains': 'Claymore', 'Arme d\'hast': 'Pole', 'Arc': 'Bow', 'Catalyseur': 'Catalyst' };
const ADMIN_ARTIFACT_ICON_SUFFIX = { 'Coupe d\'éonothème': 1, 'Plume de la mort': 2, 'Diadème de Logos': 3, 'Fleur de la vie': 4, 'Sables du temps': 5 };
const ADMIN_ICON_EXAMPLES = { characters: 'Diluc', weapons: 'Falcon', artifacts: '14001' };

// Début et fin du lien selon la catégorie et le type choisi
function iconParts(category, typeValue) {
    if (category === 'characters') return { prefix: ADMIN_ICON_BASE + 'UI_AvatarIcon_Side_', suffix: '.png', token: '' };
    if (category === 'weapons') {
        const token = ADMIN_WEAPON_ICON_TOKENS[typeValue] || '';
        return { prefix: ADMIN_ICON_BASE + 'UI_EquipIcon_' + (token ? token + '_' : ''), suffix: '.png', token };
    }
    const n = ADMIN_ARTIFACT_ICON_SUFFIX[typeValue];
    return { prefix: ADMIN_ICON_BASE + 'UI_RelicIcon_', suffix: (n ? '_' + n : '') + '.png', token: '' };
}

// Lien complet = début + partie saisie + fin. Un lien complet collé est gardé tel quel.
function buildIconUrl(category, typeValue, part) {
    let p = (part || '').trim();
    if (!p) return '';
    const http = p.lastIndexOf('http');
    if (http >= 0) return p.slice(http);
    const { prefix, suffix, token } = iconParts(category, typeValue);
    if (token && p.toLowerCase().startsWith(token.toLowerCase() + '_')) p = p.slice(token.length + 1);
    return /\.png$/i.test(p) ? prefix + p : prefix + p + suffix;
}

function adminIconField(category) {
    return `<div class="admin-field full" data-icon-category="${category}">
        <label>URL de l'icône : <span class="admin-label-hint">(saisissez seulement la partie variable, le reste se complète selon le type)</span></label>
        <div class="icon-input-group">
            <span class="icon-affix icon-prefix"></span>
            <input type="text" data-key="iconPart">
            <span class="icon-affix icon-suffix"></span>
        </div>
        <div class="icon-preview" style="display:none"><img alt="Aperçu de l'icône"><small></small></div>
        <small class="admin-hint-inline icon-note"></small>
    </div>`;
}

let iconPreviewTimer = null;
function refreshIconField(form) {
    const field = form.querySelector('[data-icon-category]');
    if (!field) return;
    const category = field.getAttribute('data-icon-category');
    const typeEl = form.querySelector('[data-key="type"]');
    const type = typeEl ? typeEl.value : '';
    const parts = iconParts(category, type);
    const input = field.querySelector('[data-key="iconPart"]');
    field.querySelector('.icon-prefix').textContent = parts.prefix;
    field.querySelector('.icon-suffix').textContent = parts.suffix;
    input.placeholder = 'ex : ' + ADMIN_ICON_EXAMPLES[category];
    field.querySelector('.icon-note').textContent = (category !== 'characters' && !type) ? 'Choisissez d\'abord le type : le début et la fin du lien en dépendent.' : '';

    const url = buildIconUrl(category, type, input.value);
    const preview = field.querySelector('.icon-preview');
    const img = preview.querySelector('img');
    preview.style.display = url ? 'flex' : 'none';
    preview.querySelector('small').textContent = url;
    clearTimeout(iconPreviewTimer);
    if (url) {
        // image chargée après une courte pause pour ne pas multiplier les requêtes pendant la frappe
        iconPreviewTimer = setTimeout(() => {
            img.style.visibility = 'visible';
            img.onerror = () => { img.style.visibility = 'hidden'; };
            img.src = url;
        }, 400);
    }
}

function adminRarityField(list) {
    return `<div class="admin-field"><label>Rareté :</label><select data-key="rarity">${list.map(n => `<option value="${n}">${'★'.repeat(n)} (${n} étoiles)</option>`).join('')}</select></div>`;
}

// Champ texte avec suggestions (datalist) et valeur par défaut
function adminListField(key, label, values, defaultValue = '') {
    return `<div class="admin-field"><label>${label}</label>
        <input type="text" data-key="${key}" list="dl-${key}" value="${defaultValue}">
        <datalist id="dl-${key}">${values.map(v => `<option value="${v}"></option>`).join('')}</datalist></div>`;
}

// Les sets sont écrits « Nom du set : » dans data.js
function normalizeSetName(value) {
    const v = (value || '').trim();
    if (!v) return '';
    if (/:\s*$/.test(v)) return v.replace(/\s*:\s*$/, ' :');   // « Nom : » (forme de data.js)
    if (v.includes(':')) return v;                              // déjà un « : » dans le nom : on n'y touche pas
    return v + ' :';
}

function artifactSetNames() {
    return [...new Set((LOCAL_GENSHIN_DATA.artifacts || []).map(a => a.set).filter(v => v && /:$/.test(v)))].sort();
}

// ---------- Personnage ----------
function adminCharacterFormHtml() {
    const talentsHtml = ADMIN_TALENTS.map(([nk, dk, label]) => adminBlock(nk, dk, label, 'Nom')).join('')
        + `<div class="admin-block"><strong>Textes d'ambiance (facultatif)</strong>
            <textarea data-key="infocomp" rows="2" placeholder="Texte d'ambiance de la compétence élémentaire (E), affiché en italique"></textarea>
            <textarea data-key="infoult" rows="2" placeholder="Texte d'ambiance du déchaînement élémentaire (Q), affiché en italique"></textarea></div>`;

    const constellationsHtml = [1, 2, 3, 4, 5, 6]
        .map(n => adminBlock('c' + n, `c${n}desc`, `Constellation niv. ${n}`, 'Nom')).join('');

    const effectsHtml = Array.from({ length: MAX_EFFECTS }, (_, i) =>
        adminBlock('effet' + (i + 1), 'effetdesc' + (i + 1), 'Effet associé n°' + (i + 1))).join('');

    const powerOptions = ADMIN_POWER_KEYS.map(([k, label]) => `<option value="${k}">${label}</option>`).join('');

    return `
        <div class="admin-grid">
            ${adminTextField('name', ADMIN_CATEGORIES.characters.nameLabel, 'required')}
            ${adminSelectField('element', 'Élément :', ADMIN_ELEMENTS)}
            <div class="admin-field"><label>Source de pouvoir :</label><select data-key="powerKey">${powerOptions}</select></div>
            ${adminSelectField('weapon', 'Type d\'arme :', ADMIN_WEAPONS)}
            ${adminRarityField([5, 4])}
            ${adminSelectField('elevation', 'Stat. d\'élévation :', ADMIN_ELEVATIONS)}
            ${adminSelectField('nation', 'Nation / Région :', ADMIN_NATIONS)}
            ${adminTextField('affiliation', 'Affiliation :')}
            ${adminTextField('constellation', 'Nom de la constellation :')}
            ${adminTextField('anniversaire', 'Anniversaire (jour/mois) :', 'placeholder="Ex: 14/3"')}
            ${adminIconField('characters')}
            ${adminTextareaField('description', 'Description :')}
        </div>

        <details class="admin-section">
            <summary>✨ Aptitudes (facultatif)</summary>
            <p class="admin-hint">Visibles dans l'onglet « Aptitudes ».</p>
            <div class="admin-grid">${talentsHtml}</div>
        </details>

        <details class="admin-section">
            <summary>🌟 Constellations (facultatif)</summary>
            <p class="admin-hint">Visibles dans l'onglet « Constellation » (au minimum la niveau 1).</p>
            <div class="admin-grid">${constellationsHtml}</div>
        </details>

        <details class="admin-section">
            <summary>🔖 Effets associés (facultatif)</summary>
            <p class="admin-hint">Comme dans le jeu : des mots en <span class='kw'>jaune souligné</span> dans les textes ouvrent ce panneau au clic. Définissez ici chaque effet (nom + description), puis sélectionnez un mot dans un texte et choisissez l'effet avec « 🔖 Mot-clé » dans la barre d'outils.</p>
            <div class="admin-grid">${effectsHtml}</div>
        </details>`;
}

function collectCharacter(val) {
    // Même ordre de clés que dans data.js
    const item = { name: val('name') };
    item[val('powerKey') || 'divin'] = val('element');
    item.weapon = val('weapon');
    item.rarity = parseInt(val('rarity')) || 5;
    item.elevation = val('elevation');
    item.icon = buildIconUrl('characters', '', val('iconPart')) || 'https://enka.network/ui/UI_AvatarIcon_Side_PlayerBoy.png';
    ['anniversaire', 'nation', 'affiliation', 'constellation', 'description'].forEach(k => { item[k] = val(k); });
    ADMIN_TALENTS.forEach(([nk, dk]) => { item[nk] = val(nk); item[dk] = val(dk); });
    [1, 2, 3, 4, 5, 6].forEach(n => { item['c' + n] = val('c' + n); item[`c${n}desc`] = val(`c${n}desc`); });
    for (let n = 1;n <= MAX_EFFECTS;n++) {
        if (val('effet' + n)) item['effet' + n] = val('effet' + n);
        if (val('effetdesc' + n)) item['effetdesc' + n] = val('effetdesc' + n);
    }
    ['infocomp', 'infoult'].forEach(k => { if (val(k)) item[k] = val(k); });
    return item;
}

// ---------- Arme ----------
function adminWeaponFormHtml() {
    return `
        <div class="admin-grid">
            ${adminTextField('name', ADMIN_CATEGORIES.weapons.nameLabel, 'required')}
            ${adminSelectField('type', 'Type d\'arme :', ADMIN_WEAPONS)}
            ${adminRarityField([5, 4, 3])}
            ${adminListField('obtention', 'Obtention :', ADMIN_WEAPON_OBTENTIONS, 'Voeux')}
            ${adminListField('main', 'Stat. principale :', ['ATQ de base'], 'ATQ de base')}
            ${adminSelectField('sub', 'Stat. secondaire :', ADMIN_WEAPON_SUBSTATS)}
            ${adminTextField('names', 'Nom de l\'effet (passif) :')}
            ${adminIconField('weapons')}
            ${adminTextareaField('effect', 'Effet (passif) :', 5, 'placeholder="• Augmente l\'ATQ de 20 %…"')}
            ${adminTextareaField('description', 'Description :')}
        </div>`;
}

function collectWeapon(val) {
    // Même ordre de clés que dans data.js
    return {
        name: val('name'),
        type: val('type'),
        rarity: parseInt(val('rarity')) || 5,
        icon: buildIconUrl('weapons', val('type'), val('iconPart')),
        obtention: val('obtention'),
        main: val('main'),
        sub: val('sub'),
        names: val('names'),
        effect: val('effect'),
        description: val('description')
    };
}

// ---------- Artéfact ----------
function adminArtifactFormHtml() {
    return `
        <div class="admin-grid">
            ${adminTextField('name', ADMIN_CATEGORIES.artifacts.nameLabel, 'required')}
            ${adminSelectField('type', 'Type d\'artéfact :', ADMIN_ARTIFACT_TYPES)}
            ${adminRarityField([5, 4])}
            ${adminListField('obtention', 'Obtention :', ['Donjon'], 'Donjon')}
            ${adminListField('set', 'Nom du set :', artifactSetNames())}
            ${adminIconField('artifacts')}
            ${adminTextareaField('bonus2', 'Bonus de set (2 pièces) :', 2)}
            ${adminTextareaField('bonus4', 'Bonus de set (4 pièces) :', 2)}
            ${adminTextareaField('description', 'Description :')}
        </div>
        <p class="admin-hint">Le nom du set se termine par « : » dans data.js, c'est ajouté automatiquement. Si le set existe déjà, ses bonus sont préremplis.</p>`;
}

function collectArtifact(val) {
    const parts = [];
    if (val('bonus2')) parts.push(`Set de 2 pièce(s) : ${val('bonus2')}`);
    if (val('bonus4')) parts.push(`Set de 4 pièce(s) : ${val('bonus4')}`);
    // Même ordre de clés que dans data.js
    return {
        name: val('name'),
        rarity: parseInt(val('rarity')) || 5,
        type: val('type'),
        icon: buildIconUrl('artifacts', val('type'), val('iconPart')),
        obtention: val('obtention'),
        set: normalizeSetName(val('set')),
        effect: parts.length ? parts.join(' <br>') : ((val.original && val.original.effect) || ''),
        description: val('description')
    };
}

// ---------- Effet global (valable pour tous les personnages) ----------
function adminEffectFormHtml() {
    return `
        <div class="admin-grid">
            ${adminTextField('name', ADMIN_CATEGORIES.effects.nameLabel, 'required')}
            ${adminTextareaField('desc', 'Description de l\'effet :', 8)}
        </div>
        <p class="admin-hint">Un effet global se définit une seule fois ici. Ensuite, dans n'importe quel texte de personnage, sélectionnez un mot puis cliquez sur le bouton « 🌐 nom de l'effet » de la barre d'outils : le mot devient jaune souligné et ouvre cet effet. Si un personnage possède un effet associé du même nom, c'est le sien qui s'ouvre.</p>`;
}

function collectEffect(val) {
    return { name: val('name'), desc: val('desc') };
}

// ---------- Enregistrement commun ----------
// --- PUBLICATION AUTOMATIQUE SUR GITHUB (API « contents », jeton personnel stocké uniquement dans ce navigateur) ---
const GITHUB_SETTINGS_KEY = 'genshin_github_sync';

function loadGithubSettings() {
    try {
        const settings = JSON.parse(localStorage.getItem(GITHUB_SETTINGS_KEY)) || {};

        // Supprime l'ancien token éventuellement enregistré dans le navigateur
        if (settings.token) {
            delete settings.token;
            localStorage.setItem(GITHUB_SETTINGS_KEY, JSON.stringify(settings));
        }

        return settings;
    } catch (e) {
        return {};
    }
}

function saveGithubSettings(settings) {
    const safeSettings = { ...settings };
    delete safeSettings.token;

    localStorage.setItem(GITHUB_SETTINGS_KEY, JSON.stringify(safeSettings));
}

function githubReady(settings) {
    return !!(settings && settings.enabled && isAdminMode());
}
function utf8ToBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0;i < bytes.length;i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(binary);
}

function base64ToUtf8(base64) {
    const binary = atob(base64.replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
}

function githubErrorMessage(status, json) {
    const details = json && (json.message || json.error)
        ? ` Détail : ${json.message || json.error}`
        : '';

    if (status === 401) {
        const serverError = String(json && (json.error || json.message) || '');

        if (/session administrateur invalide ou expirée/i.test(serverError)) {
            return 'Session administrateur expirée. Reconnectez-vous à l’espace Admin puis relancez la publication.';
        }

        return `Authentification GitHub refusée : vérifiez le jeton GitHub configuré.${details}`;
    }

    if (status === 403) {
        return `Accès refusé : le jeton n'a pas la permission « Contents : Read and write » sur ce dépôt (ou limite de requêtes atteinte).${details}`;
    }

    if (status === 404) {
        return `Dépôt, branche ou fichier introuvable, ou le jeton n'a pas accès à ce dépôt.${details}`;
    }

    return `Erreur GitHub ${status}${details}`;
}

async function githubFetch(settings, method, body, raw = false) {
    const session = getAdminSession();

    if (!session) {
        throw new Error('Session administrateur absente ou expirée. Reconnectez-vous.');
    }

    const workerBody = {
        method,
        raw: !!raw
    };

    if (method === 'PUT' && body) {
        workerBody.message = body.message;
        workerBody.content = body.content;
        workerBody.sha = body.sha;
    }

    let res;

    try {
        res = await fetch(`${WORKER_URL}/github`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${session}`
            },
            body: JSON.stringify(workerBody),
            cache: 'no-store'
        });
    } catch (e) {
        throw new Error('Connexion à Cloudflare impossible. Vérifiez votre connexion Internet.');
    }

    if (raw) {
        const responseText = await res.text();
        let json = null;

        if (!res.ok) {
            try {
                json = JSON.parse(responseText);
            } catch (e) {}
        }

        return {
            ok: res.ok,
            status: res.status,
            text: res.ok ? responseText : '',
            json
        };
    }

    let json = null;

    try {
        json = await res.json();
    } catch (e) {}

    return { ok: res.ok, status: res.status, json };
}
// Lit data.js tel qu'il est sur GitHub (et pas la copie éventuellement en cache du site)
async function githubGetFile(settings) {
    const res = await githubFetch(settings, 'GET');
    if (!res.ok) throw new Error(githubErrorMessage(res.status, res.json));
    const info = res.json || {};
    if (
        typeof info.sha !== 'string' ||
        !/^[a-f0-9]{40}$/i.test(info.sha)
    ) {
        throw new Error('GitHub n’a pas fourni un SHA valide pour le fichier.');
    }
    let text;
    if (info.content && info.encoding === 'base64') {
        text = base64ToUtf8(info.content);
    } else {
        const rawRes = await githubFetch(settings, 'GET', null, true);   // fichier > 1 Mo : contenu brut
        if (!rawRes.ok) throw new Error(githubErrorMessage(rawRes.status, rawRes.json));
        text = rawRes.text;
    }
    return { text, sha: info.sha };
}

// Le texte « LOCAL_GENSHIN_SOURCE » d'un data.js (même format que celui produit par l'Admin)
function extractSource(fileText) {
    const m = fileText.match(/const LOCAL_GENSHIN_SOURCE = ([\s\S]*?);\s*\nconst LOCAL_GENSHIN_DATA = LOCAL_GENSHIN_SOURCE\(\);/);
    return m ? m[1] : null;
}

const GITHUB_FORMAT_ERROR = 'le data.js sur GitHub n\'est pas au format à marqueurs (« LOCAL_GENSHIN_SOURCE »). Mettez d\'abord en ligne le data.js converti.';

// Applique au texte source distant les modifications puis les ajouts en attente qui n'y sont pas encore
function applyPendingToSource(sourceText, stats) {
    const afterOps = applyFileOps(sourceText);
    const known = parseSourceData(afterOps);
    let text = applyEditsToSource(afterOps, stats);
    Object.keys(customItems).forEach(category => {
        const keys = new Set((known[category] || []).map(item => itemKey(category, item)));
        customItems[category].forEach(item => {
            if (!keys.has(itemKey(category, item))) text = insertItemIntoSource(text, category, item);
        });
    });
    return text;
}

// Lit le fichier distant, le transforme (transform reçoit le texte distant et renvoie le nouveau texte) puis l'enregistre
async function publishToGithub(settings, transform, message) {
    for (let attempt = 0;attempt < 2;attempt++) {
        const remote = await githubGetFile(settings);
        const newText = transform(remote.text);
        const put = await githubFetch(settings, 'PUT', {
            message,
            content: utf8ToBase64(newText),
            sha: remote.sha,
            branch: settings.branch || 'main'
        });
        if (put.ok) return { sha: put.json && put.json.commit ? put.json.commit.sha : '', text: newText };
        if (put.status === 409 || put.status === 422) continue;   // fichier modifié entre-temps : on relit et on recommence
        throw new Error(githubErrorMessage(put.status, put.json));
    }
    throw new Error('le fichier a été modifié en même temps ailleurs, réessayez.');
}

async function publishPending(commitMessage, label, verb = 'publié') {
    const settings = loadGithubSettings();
    const stats = { edited: 0, skipped: 0 };
    publishing = true;
    renderSyncBanner();
    try {
        const result = await publishToGithub(settings, remoteText => {
            stats.edited = 0; stats.skipped = 0;   // la transformation peut être rejouée après un conflit
            const source = extractSource(remoteText);
            if (!source) throw new Error(GITHUB_FORMAT_ERROR);
            return wrapSourceAsFile(applyPendingToSource(source, stats));
        }, commitMessage);
        markPendingPublished(stats.skipped === 0);   // si une modification a été ignorée, elle n'est pas publiée
        const warn = stats.skipped ? ` ⚠️ ${stats.skipped} modification(s) ignorée(s) : élément introuvable sur GitHub.` : '';
        showToast(`✅ ${label} ${verb} sur GitHub${result.sha ? ' (commit ' + result.sha.slice(0, 7) + ')' : ''}. Le site se met à jour dans 1 à 2 minutes.${warn}`, false, 10000);
    } catch (e) {
        downloadDataJs();
        showToast('❌ Publication sur GitHub impossible : ' + e.message + ' Le data.js a été téléchargé à la place.', true, 15000);
    } finally {
        publishing = false;
        renderSyncBanner();
    }
}

// Publie tous les changements en attente (bouton du bandeau)
async function publishNow() {
    if (!githubReady(loadGithubSettings())) {
        showToast('❌ La publication automatique n\'est pas activée dans ce navigateur : renseignez le dépôt et le jeton dans « ☁️ Publication automatique sur GitHub ».', true, 8000);
        return;
    }
    showToast('⏳ Publication sur GitHub en cours…', false, 3000);
    await publishPending('Publication des changements en attente via l\'Admin', 'Les changements en attente', 'publiés');
}

async function publishAddition(item) {
    return publishPending(`Ajout via l'Admin : ${item.name}`, `« ${item.name} »`);
}

function commitNewItem(category, item) {
    const info = ADMIN_CATEGORIES[category];
    const key = itemKey(category, item);
    if (LOCAL_GENSHIN_DATA[category].some(existing => itemKey(category, existing) === key)) {
        const detail = category === 'artifacts' ? ` (${item.type || 'type inconnu'}, ${item.rarity}★)` : '';
        showToast(`❌ ${info.the} « ${item.name} »${detail} existe déjà.`, true, 4000);
        return false;
    }

    const marker = HAS_SOURCE ? findMarkerComment(sourceBaseText, category, item) : null;
    customItems[category].push(item);
    if (!rebuildDataFromSource()) LOCAL_GENSHIN_DATA[category].push(item);
    try { localStorage.setItem(CUSTOM_STORAGE_KEYS[category], JSON.stringify(customItems[category])); } catch (err) { console.error(err); }

    if (!HAS_SOURCE) {
        showToast('⚠️ « ' + item.name + ' » ajouté sur le site, mais le téléchargement est bloqué : votre data.js est à l\'ancien format et l\'export effacerait vos commentaires « //Pour Claude ». Utilisez « Convertir mon data.js » dans l\'Admin.', true, 12000);
        document.querySelector(`.tab-btn[data-tab="${category === 'effects' ? 'admin' : category}"]`).click();
        return true;
    }
    const sync = githubReady(loadGithubSettings());
    if (!sync) downloadDataJs();
    const where = !HAS_SOURCE ? '' : marker ? ' à l\'emplacement du marqueur « //Pour Claude »' : ' en fin de liste (aucun marqueur correspondant)';
    if (sync) {
        showToast(`⏳ « ${item.name} » ajouté${where}. Publication sur GitHub en cours…`, false, 3000);
        publishAddition(item);
    } else {
        showToast(`✅ « ${item.name} » ajouté${where} ! Remplacez votre ancien data.js par le fichier téléchargé.`, false, 8000);
    }
    document.querySelector(`.tab-btn[data-tab="${category === 'effects' ? 'admin' : category}"]`).click();
    return true;
}

// Enregistre la modification d'un élément déjà présent (ou ajouté mais pas encore publié)
function commitEditedItem(category, original, newItem) {
    const info = ADMIN_CATEGORIES[category];
    const origKey = itemKey(category, original);
    const newKey = itemKey(category, newItem);
    if (newKey !== origKey && LOCAL_GENSHIN_DATA[category].some(existing => itemKey(category, existing) === newKey)) {
        showToast(`❌ ${info.the} « ${newItem.name} » existe déjà : choisissez un autre nom.`, true, 5000);
        return false;
    }
    if (sameItem(original, newItem)) {
        showToast('ℹ️ Aucune modification à enregistrer.', false, 3500);
        return false;
    }

    const pendingIndex = customItems[category].findIndex(item => itemKey(category, item) === origKey);
    if (pendingIndex >= 0) {
        // Élément ajouté via l'Admin mais pas encore dans data.js : on met simplement à jour l'ajout
        customItems[category][pendingIndex] = newItem;
        try { localStorage.setItem(CUSTOM_STORAGE_KEYS[category], JSON.stringify(customItems[category])); } catch (err) { console.error(err); }
    } else {
        const edits = customEdits[category];
        const index = edits.findIndex(edit => itemKey(category, edit.item) === origKey);
        const baseKey = index >= 0 ? edits[index].originalKey : origKey;
        const baseItem = (getBaseData()[category] || []).find(item => itemKey(category, item) === baseKey);
        if (baseItem && sameItem(baseItem, newItem)) {
            if (index >= 0) edits.splice(index, 1);                       // retour à la version d'origine
        } else if (index >= 0) {
            edits[index] = { originalKey: baseKey, item: newItem };
        } else {
            edits.push({ originalKey: baseKey, item: newItem });
        }
        saveCustomEdits();
    }

    if (!rebuildDataFromSource(true)) {
        showToast('❌ Modification impossible : data.js n\'a pas pu être relu correctement.', true, 6000);
        return false;
    }
    const tab = document.querySelector(`.tab-btn[data-tab="${category === 'effects' ? 'admin' : category}"]`);
    if (!hasPendingChanges()) {
        showToast(`ℹ️ « ${newItem.name} » est revenu à sa version d'origine : rien à enregistrer.`, false, 5000);
        if (tab) tab.click();
        return true;
    }
    const sync = githubReady(loadGithubSettings());
    if (sync) {
        showToast(`⏳ « ${newItem.name} » modifié. Publication sur GitHub en cours…`, false, 3000);
        publishPending(`Modification via l'Admin : ${newItem.name}`, `« ${newItem.name} »`, 'modifié et publié');
    } else {
        downloadDataJs();
        showToast(`✅ « ${newItem.name} » modifié ! Remplacez votre ancien data.js par le fichier téléchargé.`, false, 8000);
    }
    if (tab) tab.click();
    return true;
}

// --- ÉDITEUR DE COULEUR (à la Word) + APERÇU ---
const ADMIN_COLOR_PRESETS = [
    ['#ffa500', 'Orange (titres)'],
    ['#f5a0a0', 'Rose (dégâts élémentaires)']
];
let adminActiveTextarea = null;

// Entrée = retour à la ligne (converti en <br>, sans doubler un <br> déjà tapé en fin de ligne)
function newlinesToBr(value) {
    return value
        .replace(/(<br\s*\/?>)[ \t]*\r?\n/gi, '$1')
        .replace(/\r?\n/g, '<br>');
}

// Retire les <span> qui répondent au test ; le </span> retiré est toujours celui du <span> retiré (les autres restent)
function stripSpans(html, shouldRemove) {
    const re = /<(\/?)span\b[^>]*>/gi;
    const stack = [];
    const parts = [];
    let last = 0, m;
    while ((m = re.exec(html))) {
        parts.push(html.slice(last, m.index));
        last = m.index + m[0].length;
        if (!m[1]) {
            const remove = shouldRemove(m[0]);
            stack.push(remove);
            if (!remove) parts.push(m[0]);
        } else {
            const remove = stack.pop();
            if (remove === undefined || !remove) parts.push(m[0]);
        }
    }
    parts.push(html.slice(last));
    return parts.join('');
}
function stripColorSpans(text) { return stripSpans(text, tag => /style=['"]color:/i.test(tag)); }
function stripKeywordSpans(text) { return stripSpans(text, tag => /class=['"]kw['"]/i.test(tag)); }

// Styles de texte : gras, italique, souligné, barré
const ADMIN_TEXT_STYLES = [
    { tag: 'b', label: 'B', title: 'Gras (Ctrl+B)', css: 'font-weight:bold' },
    { tag: 'i', label: 'I', title: 'Italique (Ctrl+I)', css: 'font-style:italic' },
    { tag: 'u', label: 'U', title: 'Souligné (Ctrl+U)', css: 'text-decoration:underline' },
    { tag: 's', label: 'S', title: 'Barré', css: 'text-decoration:line-through' }
];

function adminToolbarHtml(category) {
    const styleButtons = ADMIN_TEXT_STYLES.map(st =>
        `<button type="button" class="style-btn" data-style="${st.tag}" title="${st.title}" style="${st.css}">${st.label}</button>`
    ).join('');
    const swatches = ADMIN_COLOR_PRESETS.map(([color, label]) =>
        `<button type="button" class="color-swatch" data-color="${color}" title="${label}" style="background:${color}"></button>`
    ).join('');
    return `
        <div class="admin-toolbar">
            <span class="admin-toolbar-label">✍️ Style :</span>
            ${styleButtons}
            <span class="admin-toolbar-sep"></span>
            <span class="admin-toolbar-label">🎨 Couleur du texte :</span>
            ${swatches}
            <label class="color-custom" title="Choisir une autre couleur">Autre
                <input type="color" id="adminColorPicker" value="#4a90e2"></label>
            <button type="button" id="adminColorClear" class="admin-btn small">✖ Retirer la couleur</button>
            ${(category === 'characters' || category === 'effects') ? `<span class="admin-toolbar-sep"></span>
            <span class="admin-toolbar-label">🔖 Mot-clé :</span>
            <span id="adminKeywordButtons" class="kw-buttons"></span>
            <button type="button" id="adminKeywordClear" class="admin-btn small">✖ Retirer le mot-clé</button>` : ''}
            <span class="admin-hint-inline">Sélectionnez du texte dans une zone de texte, puis choisissez un style ou une couleur (un second clic sur un style le retire). Raccourcis : Ctrl+B, Ctrl+I, Ctrl+U.</span>
        </div>`;
}

// Remplace [regionStart, regionEnd[ par `replacement` (historique Ctrl+Z conservé si possible)
function replaceTextareaRegion(ta, regionStart, regionEnd, replacement, selFrom, selTo) {
    ta.focus();
    ta.setSelectionRange(regionStart, regionEnd);
    let done = false;
    try { done = document.execCommand('insertText', false, replacement); } catch (e) {}
    if (!done) ta.setRangeText(replacement, regionStart, regionEnd, 'end');
    ta.setSelectionRange(regionStart + selFrom, regionStart + selTo);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
}

function getColorTarget() {
    const ta = adminActiveTextarea;
    if (!ta || !ta.isConnected) {
        showToast('Cliquez dans une zone de texte, puis sélectionnez le texte à colorer.', true, 3500);
        return null;
    }
    return ta;
}

// Le texte sélectionné est-il déjà entouré d'un <span style='color: …;'> ?
function findColorWrapper(ta) {
    const before = ta.value.slice(0, ta.selectionStart);
    const after = ta.value.slice(ta.selectionEnd);
    const m = before.match(/<span style='color: #[0-9a-fA-F]{3,8};'>$/);
    return (m && after.startsWith('</span>')) ? m[0] : null;
}

function applyTextColor(color) {
    const ta = getColorTarget();
    if (!ta) return;
    if (selectionCutsTag(ta.value, ta.selectionStart, ta.selectionEnd)) { showToast(CUT_TAG_MESSAGE, true, 5000); return; }
    const start = ta.selectionStart, end = ta.selectionEnd;
    const open = `<span style='color: ${color};'>`;
    const wrapper = findColorWrapper(ta);
    if (wrapper) {
        // Déjà coloré : on change seulement la couleur
        const inner = ta.value.slice(start, end);
        replaceTextareaRegion(ta, start - wrapper.length, end + '</span>'.length, open + inner + '</span>', open.length, open.length + inner.length);
    } else {
        const inner = stripColorSpans(ta.value.slice(start, end));
        replaceTextareaRegion(ta, start, end, open + inner + '</span>', open.length, open.length + inner.length);
    }
}

function clearTextColor() {
    const ta = getColorTarget();
    if (!ta) return;
    if (selectionCutsTag(ta.value, ta.selectionStart, ta.selectionEnd)) { showToast(CUT_TAG_MESSAGE, true, 5000); return; }
    const start = ta.selectionStart, end = ta.selectionEnd;
    const wrapper = findColorWrapper(ta);
    if (wrapper) {
        const inner = ta.value.slice(start, end);
        replaceTextareaRegion(ta, start - wrapper.length, end + '</span>'.length, inner, 0, inner.length);
    } else {
        const inner = stripColorSpans(ta.value.slice(start, end));
        replaceTextareaRegion(ta, start, end, inner, 0, inner.length);
    }
}

// --- STYLES DE TEXTE (gras, italique, souligné, barré) ---
function getTextTarget() {
    const ta = adminActiveTextarea;
    if (!ta || !ta.isConnected) {
        showToast('Cliquez dans une zone de texte, puis sélectionnez le texte à mettre en forme.', true, 3500);
        return null;
    }
    return ta;
}

const CUT_TAG_MESSAGE = '❌ La sélection coupe une balise (couleur, style ou mot-clé) : élargissez-la ou réduisez-la pour qu\'elle commence et finisse hors des balises.';

// Le début ou la fin de la sélection tombe-t-il à l'intérieur d'une balise <...> ?
function selectionCutsTag(value, start, end) {
    return [start, end].some(pos => {
        if (pos <= 0) return false;
        return value.lastIndexOf('<', pos - 1) > value.lastIndexOf('>', pos - 1);
    });
}

// Le texte HTML est-il équilibré (chaque balise ouverte est refermée dans le bon ordre) ?
function isBalancedHtml(html) {
    const stack = [];
    const re = /<(\/?)(b|i|u|s|span)(?:\s[^>]*)?>/gi;
    let m;
    while ((m = re.exec(html))) {
        const tag = m[2].toLowerCase();
        if (!m[1]) stack.push(tag);
        else if (stack.pop() !== tag) return false;
    }
    return stack.length === 0;
}

// Balises (b, i, u, s, span) qui entourent exactement la sélection, de la plus proche à la plus éloignée
function findWrapperLayers(value, start, end) {
    const layers = [];
    let b = start, e = end;
    for (;;) {
        const m = value.slice(0, b).match(/<(b|i|u|s|span)(?:\s[^>]*)?>$/i);
        if (!m) break;
        const tag = m[1].toLowerCase();
        const close = `</${tag}>`;
        if (value.slice(e, e + close.length).toLowerCase() !== close) break;
        layers.push({ tag, openText: m[0], openStart: b - m[0].length, openEnd: b, closeStart: e, closeEnd: e + close.length });
        b -= m[0].length;
        e += close.length;
    }
    return layers;
}

// Met / retire un style sur la sélection (sans sélection : insère la balise et place le curseur à l'intérieur)
function toggleTextStyle(tag) {
    const ta = getTextTarget();
    if (!ta) return;
    if (selectionCutsTag(ta.value, ta.selectionStart, ta.selectionEnd)) { showToast(CUT_TAG_MESSAGE, true, 5000); return; }
    const value = ta.value;
    const start = ta.selectionStart, end = ta.selectionEnd;
    const selected = value.slice(start, end);
    const open = `<${tag}>`, close = `</${tag}>`;

    // 1) La sélection est déjà dans ce style (même avec d'autres balises entre les deux) : on le retire
    const layer = findWrapperLayers(value, start, end).find(l => l.tag === tag);
    if (layer) {
        const inner = value.slice(layer.openEnd, layer.closeStart);
        replaceTextareaRegion(ta, layer.openStart, layer.closeEnd, inner, start - layer.openEnd, end - layer.openEnd);
        return;
    }

    // 2) La sélection contient elle-même tout le style (balises comprises) : on le retire
    const whole = selected.match(new RegExp(`^<${tag}>([\\s\\S]*)</${tag}>$`, 'i'));
    if (whole && isBalancedHtml(whole[1])) {
        replaceTextareaRegion(ta, start, end, whole[1], 0, whole[1].length);
        return;
    }

    // 3) Sinon on entoure la sélection (elle ne doit pas couper une balise)
    if (!isBalancedHtml(selected)) {
        showToast('❌ La sélection coupe une balise (couleur ou style) : élargissez-la ou réduisez-la.', true, 4500);
        return;
    }
    const inner = selected.replace(new RegExp(`</?${tag}>`, 'gi'), '');   // pas de balise identique imbriquée
    replaceTextareaRegion(ta, start, end, open + inner + close, open.length, open.length + inner.length);
}

// --- MOTS-CLÉS (jaune souligné, ouvrent le panneau « Effets associés ») ---
function keywordOpenTag(name) {
    return `<span class='kw' data-effet='${String(name).replace(/'/g, '&#39;')}'>`;
}

function isKeywordLayer(layer) {
    return layer.tag === 'span' && /class=['"]kw['"]/i.test(layer.openText);
}

// Marque la sélection comme mot-clé lié à un effet (sans sélection : balise vide, curseur à l'intérieur)
function applyKeyword(name) {
    const ta = getTextTarget();
    if (!ta) return;
    if (selectionCutsTag(ta.value, ta.selectionStart, ta.selectionEnd)) { showToast(CUT_TAG_MESSAGE, true, 5000); return; }
    const value = ta.value;
    const start = ta.selectionStart, end = ta.selectionEnd;
    const selected = value.slice(start, end);
    const open = keywordOpenTag(name);

    const layer = findWrapperLayers(value, start, end).find(isKeywordLayer);
    if (layer) {
        // déjà un mot-clé : on change seulement l'effet visé
        replaceTextareaRegion(ta, layer.openStart, layer.openEnd, open, open.length + (start - layer.openEnd), open.length + (end - layer.openEnd));
        return;
    }
    if (!isBalancedHtml(selected)) {
        showToast('❌ La sélection coupe une balise (couleur, style ou mot-clé) : élargissez-la ou réduisez-la.', true, 4500);
        return;
    }
    const inner = stripKeywordSpans(selected);
    replaceTextareaRegion(ta, start, end, open + inner + '</span>', open.length, open.length + inner.length);
}

function clearKeyword() {
    const ta = getTextTarget();
    if (!ta) return;
    if (selectionCutsTag(ta.value, ta.selectionStart, ta.selectionEnd)) { showToast(CUT_TAG_MESSAGE, true, 5000); return; }
    const value = ta.value;
    const start = ta.selectionStart, end = ta.selectionEnd;
    const layer = findWrapperLayers(value, start, end).find(isKeywordLayer);
    if (layer) {
        const inner = value.slice(layer.openEnd, layer.closeStart);
        replaceTextareaRegion(ta, layer.openStart, layer.closeEnd, inner, start - layer.openEnd, end - layer.openEnd);
        return;
    }
    const inner = stripKeywordSpans(value.slice(start, end));
    replaceTextareaRegion(ta, start, end, inner, 0, inner.length);
}

// Un bouton par effet défini dans le formulaire (noms saisis) : sélectionnez un texte, puis cliquez sur l'effet voulu
function refreshKeywordButtons(form) {
    const holder = form.querySelector('#adminKeywordButtons');
    if (!holder) return;
    const ownNames = [...new Set([...form.querySelectorAll('input[data-key^="effet"]')].map(el => el.value.trim()).filter(Boolean))];
    // effets globaux déjà enregistrés (sauf celui en cours de saisie, pour ne pas se citer lui-même)
    const editedName = (form.querySelector('[data-key="name"]') || {}).value;
    const globalNames = getGlobalEffects().map(e => e.nom).filter(n => !ownNames.includes(n) && !(adminCategory === 'effects' && normalizeText(n) === normalizeText(editedName)));
    const names = [...ownNames.map(n => ({ n, g: false })), ...globalNames.map(n => ({ n, g: true }))];
    holder.innerHTML = '';
    if (!names.length) {
        const hint = document.createElement('span');
        hint.className = 'admin-hint-inline';
        hint.textContent = adminCategory === 'effects' ? 'aucun autre effet global pour le moment' : 'définissez d\'abord un effet (section « 🔖 Effets associés » plus bas) ou créez un effet global';
        holder.appendChild(hint);
        return;
    }
    names.forEach(({ n: name, g }) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'kw-btn';
        button.setAttribute('data-effet', name);
        button.title = 'Rend le texte sélectionné jaune, souligné et cliquable : il ouvre l\'effet ' + (g ? 'global ' : '') + '« ' + name + ' »';
        button.textContent = (g ? '🌐 ' : '') + name;
        holder.appendChild(button);
    });
}

// Aperçu rendu sous la zone de texte (uniquement si elle contient du HTML)
function updateAdminPreview(ta) {
    let box = ta.nextElementSibling;

    if (!box || !box.classList.contains('admin-preview')) {
        box = document.createElement('div');
        box.className = 'admin-preview';
        ta.insertAdjacentElement('afterend', box);
    }

    if (!ta.value.includes('<')) {
        box.style.display = 'none';
        return;
    }

    box.style.display = 'block';

    const content = ta.value.replaceAll('\\n', ' ');
    box.innerHTML = '<span class="admin-preview-label">Aperçu</span>' +
        sanitizeHtml(newlinesToBr(content));
}

function setupAdminToolbar(form) {
    adminActiveTextarea = null;
    form.addEventListener('focusin', (e) => {
        if (e.target.tagName === 'TEXTAREA') adminActiveTextarea = e.target;
    });
    form.addEventListener('input', (e) => {
        if (e.target.tagName === 'TEXTAREA') updateAdminPreview(e.target);
    });

    const toolbar = form.querySelector('.admin-toolbar');
    // Garde la sélection du texte quand on clique sur un bouton de la barre
    toolbar.addEventListener('mousedown', (e) => {
        if (e.target.closest('button')) e.preventDefault();
    });
    toolbar.querySelectorAll('.color-swatch').forEach(btn => {
        btn.addEventListener('click', () => applyTextColor(btn.getAttribute('data-color')));
    });
    document.getElementById('adminColorPicker').addEventListener('change', (e) => applyTextColor(e.target.value));
    document.getElementById('adminColorClear').addEventListener('click', clearTextColor);
    const kwHolder = document.getElementById('adminKeywordButtons');
    if (kwHolder) {
        kwHolder.addEventListener('click', (e) => {
            const button = e.target.closest('.kw-btn');
            if (button) applyKeyword(button.getAttribute('data-effet'));
        });
        form.addEventListener('input', (e) => {
            if (e.target.matches && e.target.matches('input[data-key^="effet"]')) refreshKeywordButtons(form);
        });
        refreshKeywordButtons(form);
    }
    const kwClear = document.getElementById('adminKeywordClear');
    if (kwClear) kwClear.addEventListener('click', clearKeyword);
    toolbar.querySelectorAll('.style-btn').forEach(btn => {
        btn.addEventListener('click', () => toggleTextStyle(btn.getAttribute('data-style')));
    });
    // Raccourcis comme dans Word : Ctrl+B, Ctrl+I, Ctrl+U (Cmd sur Mac) dans une zone de texte
    form.addEventListener('keydown', (e) => {
        if (e.target.tagName !== 'TEXTAREA' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
        const tag = { b: 'b', i: 'i', u: 'u' }[(e.key || '').toLowerCase()];
        if (!tag) return;
        e.preventDefault();
        adminActiveTextarea = e.target;
        toggleTextStyle(tag);
    });
}

// Éléments dont l'identité apparaît plusieurs fois (signe qu'une ligne a pu être écrasée par erreur)
function duplicateIdentities() {
    const out = [];
    Object.keys(LOCAL_GENSHIN_DATA).forEach(category => {
        const seen = new Map();
        (LOCAL_GENSHIN_DATA[category] || []).forEach(item => {
            if (!item.name || item.name === 'Non renseigné') return;
            const key = itemKey(category, item);
            seen.set(key, { n: (seen.get(key) ? seen.get(key).n : 0) + 1, label: displayName(category, item) });
        });
        seen.forEach(({ n, label }) => { if (n > 1) out.push({ category, label, n }); });
    });
    return out;
}

function adminStatusHtml() {
    if (HAS_SOURCE) {
        const n = countMarkers(sourceBaseText);
        const dups = duplicateIdentities();
        const dupHtml = dups.length
            ? `<p class="admin-status warn">⚠️ <strong>Doublon dans data.js</strong> : ${dups.slice(0, 5).map(d => `« ${escapeHtml(d.label)} » (×${d.n})`).join(', ')}.<br><small>Cela arrive quand une ligne a été écrasée par la modification d'un homonyme. Comparez ces lignes à votre sauvegarde.</small></p>`
            : '';
        return (n
            ? `<p class="admin-status ok">✅ Marqueurs « //Pour Claude » actifs : ${n} détecté(s) dans data.js. Les ajouts y sont insérés automatiquement.</p>`
            : `<p class="admin-status warn">⚠️ Aucun marqueur « //Pour Claude » trouvé dans data.js : les ajouts seront placés en fin de liste.</p>`) + dupHtml;
    }
    return `<div class="admin-status warn">
        <p>⚠️ <strong>data.js à l'ancien format</strong> : les marqueurs « //Pour Claude » ne sont pas utilisés, les ajouts vont en fin de liste, et le téléchargement est bloqué pour ne pas effacer vos commentaires.</p>
        <label class="admin-btn small primary">📂 Convertir mon data.js
            <input type="file" id="convertDataInput" accept=".js,text/javascript" style="display:none"></label>
        <span class="admin-hint-inline">Choisissez votre data.js actuel : vous récupérez une version convertie qui garde tous vos commentaires.</span>
    </div>`;
}

function adminGithubHtml() {
    const g = loadGithubSettings();
    return `
        <details class="admin-section" id="githubSection"${githubReady(g) ? ' open' : ''}>
            <summary>☁️ Publication automatique sur GitHub${githubReady(g) ? ' — activée' : ''}</summary>
            <p class="admin-hint">Quand c'est activé, chaque ajout (ou réinitialisation) met à jour data.js directement dans votre dépôt, sans téléchargement ni envoi manuel. Le site GitHub Pages se met à jour 1 à 2 minutes plus tard.<br>
            <strong>Jeton :</strong> GitHub → Settings → Developer settings → Personal access tokens → <em>Fine-grained tokens</em> → « Generate new token » : accès limité à <em>ce seul dépôt</em>, permission <em>Contents : Read and write</em>, avec une date d'expiration. Il reste uniquement dans ce navigateur (jamais dans le code ni sur GitHub).</p>
            <div class="admin-grid">
                <div class="admin-field"><label>Dépôt (pseudo/nom-du-depot) :</label><input type="text" id="ghRepo" value="${escapeHtml(g.repo || '')}" placeholder="monpseudo/mon-site" autocomplete="off" readonly>
                <div class="admin-field"><label>Branche :</label><input type="text" id="ghBranch" value="${escapeHtml(g.branch || 'main')}" autocomplete="off" readonly>
                <div class="admin-field"><label>Fichier :</label><input type="text" id="ghPath" value="${escapeHtml(g.path || 'data.js')}" autocomplete="off" readonly></div>
                <div class="admin-hint">🔒 Le jeton GitHub est désormais stocké exclusivement sur Cloudflare. Aucune saisie n'est nécessaire ici.</div>            </div>
            <label class="admin-check"><input type="checkbox" id="ghEnabled"${g.enabled ? ' checked' : ''}> Publier automatiquement sur GitHub à chaque ajout / réinitialisation</label>
            <div class="admin-actions">
                <button type="button" id="ghSaveBtn" class="admin-btn primary">💾 Enregistrer</button>
                <button type="button" id="ghTestBtn" class="admin-btn">🔌 Tester la connexion</button>
                <button type="button" id="ghForgetBtn" class="admin-btn">🗑️ Oublier ces réglages</button>
            </div>
        </details>`;
}

function readGithubInputs() {
    return {
        repo: 'azoulayilan23-crypto/genshin-site',
        branch: 'main',
        path: 'data.js',
        enabled: document.getElementById('ghEnabled').checked
    };
}

function setupGithubSection(grid) {
    document.getElementById('ghSaveBtn').addEventListener('click', () => {
        const settings = readGithubInputs();

        if (settings.enabled && !settings.repo) {
            showToast('❌ Renseignez le dépôt GitHub avant d’activer la publication.', true, 5000);
            return;
        }

        saveGithubSettings(settings);

        showToast(
            settings.enabled
                ? '✅ Réglages enregistrés : la publication automatique est activée.'
                : '✅ Réglages enregistrés (publication automatique désactivée).',
            false,
            4000
        );

        renderAdmin(grid);
    });

    document.getElementById('ghTestBtn').addEventListener('click', async () => {
        const settings = readGithubInputs();

        if (!settings.repo) {
            showToast('❌ Renseignez le dépôt GitHub avant de tester.', true, 4000);
            return;
        }

        showToast('⏳ Test de la connexion…', false, 2500);

        try {
            const remote = await githubGetFile(settings);
            const source = extractSource(remote.text);

            if (!source) throw new Error(GITHUB_FORMAT_ERROR);

            const markers = countMarkers(source);

            showToast(
                `✅ Connexion OK : « ${settings.path} » trouvé sur ${settings.repo} (${settings.branch}), ${markers} marqueur(s) « //Pour Claude ».`,
                false,
                9000
            );
        } catch (e) {
            showToast('❌ Échec : ' + e.message, true, 10000);
        }
    });

    document.getElementById('ghForgetBtn').addEventListener('click', () => {
        localStorage.removeItem(GITHUB_SETTINGS_KEY);
        showToast('🗑️ Réglages GitHub effacés de ce navigateur.', false, 4000);
        renderAdmin(grid);
    });

    document.getElementById('adminLogoutBtn').addEventListener('click', () => {
        sessionStorage.removeItem(ADMIN_SESSION_KEY);
        location.reload();
    });
}
// ---------- Modification d'un élément existant ----------
// Ce que vous tapez avec Entrée devient <br> ; les « \n » d'origine (affichés tels quels dans la zone) redeviennent des retours internes
function editTextToStored(value) {
    const PLACEHOLDER = '\u0000';
    return newlinesToBr(value.replace(/\\n/g, PLACEHOLDER)).replace(/\u0000/g, '\n');
}

// Lit le formulaire. En modification, un champ NON touché renvoie sa valeur d'origine exacte (rien n'est reformaté).
function makeFormVal(form, ctx) {
    const val = (key) => {
        const el = form.querySelector(`[data-key="${key}"]`);
        if (!el) return '';
        if (ctx && key in ctx.initial && el.value === ctx.initial[key]) {
            if (key !== 'iconPart') return ctx.raw[key];
            const typeEl = form.querySelector('[data-key="type"]');
            if (!typeEl || typeEl.value === ctx.initial.type) return ctx.raw.iconPart;   // lien conservé tant que ni le lien ni le type n'ont changé
        }
        const value = el.value.trim();
        if (el.tagName !== 'TEXTAREA') return value;
        return ctx ? editTextToStored(value) : newlinesToBr(value);
    };
    val.original = ctx ? ctx.original : null;
    return val;
}

// Fusionne le formulaire avec l'élément d'origine : mêmes clés, même ordre, clés inconnues du formulaire conservées
function mergeEditedItem(original, collected) {
    const POWER = ADMIN_POWER_KEYS.map(([k]) => k);
    const OPTIONAL = ['infocomp', 'infoult'];
    for (let n = 1;n <= MAX_EFFECTS;n++) OPTIONAL.push('effet' + n, 'effetdesc' + n);
    const result = {};
    const origPower = POWER.find(k => k in original);
    const newPower = POWER.find(k => k in collected);
    Object.keys(original).forEach(k => {
        if (POWER.includes(k)) {
            if (k === origPower && newPower) result[newPower] = collected[newPower];   // même place, éventuellement une autre clé
            return;
        }
        if (k in collected) result[k] = collected[k];
        else if (!OPTIONAL.includes(k)) result[k] = original[k];                        // clé que le formulaire ne connaît pas : conservée
        // champ facultatif vidé : supprimé
    });
    Object.keys(collected).forEach(k => {
        if (k in result || POWER.includes(k)) return;
        if (collected[k] !== '' && collected[k] !== undefined) result[k] = collected[k];   // nouvelle clé, seulement si remplie
    });
    if (newPower && !(newPower in result) && collected[newPower] !== '') result[newPower] = collected[newPower];
    return result;
}

function buildEditedItem(form, category, original, ctx) {
    const val = makeFormVal(form, ctx);
    if (!val('name')) return null;
    const collected = { characters: collectCharacter, weapons: collectWeapon, artifacts: collectArtifact, effects: collectEffect }[category](val);
    return mergeEditedItem(original, collected);
}

// Partie variable du lien d'icône (ce que vous saisiriez), ou le lien entier s'il ne suit pas la règle habituelle
function deriveIconPart(category, item) {
    const icon = item.icon || '';
    let m = null;
    if (category === 'characters') {
        m = icon.match(/^https:\/\/enka\.network\/ui\/UI_AvatarIcon_Side_(.+)\.png$/);
    } else if (category === 'weapons') {
        const token = ADMIN_WEAPON_ICON_TOKENS[item.type];
        if (token) m = icon.match(new RegExp('^https://enka\\.network/ui/UI_EquipIcon_' + token + '_(.+)\\.png$'));
    } else {
        const n = ADMIN_ARTIFACT_ICON_SUFFIX[item.type];
        if (n) m = icon.match(new RegExp('^https://enka\\.network/ui/UI_RelicIcon_(.+)_' + n + '\\.png$'));
    }
    return m ? m[1] : icon;
}

// Remplit le formulaire avec l'élément choisi et mémorise les valeurs d'origine
function prefillForm(form, category, item) {
    const ctx = { initial: {}, raw: {}, original: item };
    const asText = (value) => (typeof value === 'string' ? value.replace(/\n/g, '\\n') : value);
    const setField = (key, raw, display) => {
        const el = form.querySelector(`[data-key="${key}"]`);
        if (!el) return;
        const shown = display !== undefined ? String(display) : (raw === undefined || raw === null ? '' : String(raw));
        if (el.tagName === 'SELECT' && shown !== '' && ![...el.options].some(o => o.value === shown)) {
            const option = document.createElement('option');   // valeur absente des listes (ex : faute de frappe d'origine) : conservée telle quelle
            option.value = shown;
            option.textContent = shown;
            el.appendChild(option);
        }
        el.value = shown;
        ctx.initial[key] = el.value;
        ctx.raw[key] = raw === undefined || raw === null ? '' : raw;
    };
    const setText = (key) => setField(key, item[key], asText(item[key] === undefined || item[key] === null ? '' : item[key]));

    if (category === 'characters') {
        const powerKey = ADMIN_POWER_KEYS.map(([k]) => k).find(k => k in item) || 'divin';
        setField('name', item.name);
        setField('powerKey', powerKey);
        setField('element', item[powerKey]);
        ['weapon', 'rarity', 'elevation', 'nation', 'affiliation', 'constellation', 'anniversaire'].forEach(k => setField(k, item[k]));
        setText('description');
        ADMIN_TALENTS.forEach(([nk, dk]) => { setField(nk, item[nk]); setText(dk); });
        [1, 2, 3, 4, 5, 6].forEach(n => { setField('c' + n, item['c' + n]); setText(`c${n}desc`); });
        for (let n = 1;n <= MAX_EFFECTS;n++) { setField('effet' + n, item['effet' + n]); setText('effetdesc' + n); }
        setText('infocomp');
        setText('infoult');
    } else if (category === 'weapons') {
        ['name', 'type', 'rarity', 'obtention', 'main', 'sub', 'names'].forEach(k => setField(k, item[k]));
        setText('effect');
        setText('description');
    } else if (category === 'effects') {
        setField('name', item.name);
        setText('desc');
    } else {
        ['name', 'type', 'rarity', 'obtention', 'set'].forEach(k => setField(k, item[k]));
        const m = /^Set de 2 pièce\(s\) : (.*) <br>Set de 4 pièce\(s\) : (.*)$/s.exec(item.effect || '');
        setField('bonus2', m ? m[1] : '', asText(m ? m[1] : ''));
        setField('bonus4', m ? m[2] : '', asText(m ? m[2] : ''));
        setText('description');
    }
    setField('iconPart', item.icon, deriveIconPart(category, item));

    form.querySelectorAll('details.admin-section').forEach(d => { d.open = true; });
    form.querySelectorAll('textarea').forEach(updateAdminPreview);
    return ctx;
}

function describeEditItem(category, item) {
    if (category === 'characters') return `${item.rarity || '?'}★ · ${getCharacterElement(item) || 'élément ?'}`;
    if (category === 'weapons') return `${item.type || 'type ?'} · ${item.rarity || '?'}★`;
    if (category === 'effects') return 'effet global';
    return `${item.type || 'type ?'} · ${item.rarity || '?'}★ · ${(item.set || '').replace(/\s*:\s*$/, '')}`;
}

// Liste filtrable des éléments de la catégorie : un clic charge l'élément dans le formulaire
function setupEditPicker(grid) {
    const search = document.getElementById('editSearch');
    const results = document.getElementById('editResults');
    let shown = [];
    const draw = () => {
        const query = search.value.trim().toLowerCase();
        const items = (LOCAL_GENSHIN_DATA[adminCategory] || [])
            .filter(item => item.name && item.name !== 'Non renseigné' && (!query || item.name.toLowerCase().includes(query)))
            .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
        shown = items.slice(0, 60);
        results.innerHTML = shown.map((item, i) =>
            `<button type="button" class="edit-result" data-idx="${i}">${escapeHtml(item.name)} <small>${escapeHtml(describeEditItem(adminCategory, item))}</small></button>`
        ).join('')
            + (items.length > shown.length ? `<p class="admin-hint">… ${items.length - shown.length} autre(s) : précisez votre recherche.</p>` : '')
            + (!items.length ? '<p class="admin-hint">Aucun résultat.</p>' : '');
    };
    results.addEventListener('click', (e) => {
        const btn = e.target.closest('.edit-result');
        if (!btn) return;
        adminEditTarget = shown[Number(btn.getAttribute('data-idx'))];
        renderAdmin(grid);
    });
    search.addEventListener('input', draw);
    draw();
    search.focus();
}

function renderAdmin(grid) {
    grid.classList.remove('talents-view');
    renderSyncBanner();

    const editing = HAS_SOURCE && adminMode === 'edit';
    if (!editing) adminEditTarget = null;
    const showForm = !editing || !!adminEditTarget;
    const modeHtml = HAS_SOURCE ? `<div class="admin-mode-switch">
            <button type="button" class="admin-mode-btn${adminMode === 'add' ? ' active' : ''}" data-admin-mode="add">➕ Ajouter</button>
            <button type="button" class="admin-mode-btn${adminMode === 'edit' ? ' active' : ''}" data-admin-mode="edit">✏️ Modifier un élément existant</button>
        </div>` : '';
    const pickerHtml = (editing && !adminEditTarget) ? `<div class="edit-picker">
            <label>Quel élément voulezDirigez modifier ? (${escapeHtml(ADMIN_CATEGORIES[adminCategory].switchLabel)})</label>
            <input type="text" id="editSearch" placeholder="Tapez une partie du nom…" autocomplete="off">
            <div id="editResults" class="edit-results"></div>
        </div>` : '';
    // Boutons toujours accessibles (même quand le formulaire est masqué dans le choix d'un élément à modifier)
    const extraButtons = `<button type="button" id="downloadDataBtn" class="admin-btn">⬇️ Télécharger data.js${HAS_SOURCE ? '' : ' (sans commentaires)'}</button>
                    <button type="button" id="resetDataBtn" class="admin-btn">🧹 Réinitialiser / valider les ajouts</button>`;
    const bannerHtml = (editing && adminEditTarget) ? `<div class="edit-banner">✏️ Modification de : <strong>${escapeHtml(adminEditTarget.name)}</strong>
            <button type="button" id="editCancelBtn" class="admin-btn small">↩️ Changer d'élément</button></div>` : '';

    const formHtml = { characters: adminCharacterFormHtml, weapons: adminWeaponFormHtml, artifacts: adminArtifactFormHtml, effects: adminEffectFormHtml }[adminCategory]();
    const switchHtml = Object.entries(ADMIN_CATEGORIES).map(([cat, c]) =>
        `<button type="button" class="admin-switch-btn${cat === adminCategory ? ' active' : ''}" data-admin-cat="${cat}">${c.icon} ${c.switchLabel}</button>`
    ).join('');

    grid.innerHTML = `
        <div class="admin-panel">
            <div class="admin-panel-head">
                <h2>⚙️ Panneau d'Administration - ${editing ? 'Modifier un élément' : 'Ajouter un élément'}</h2>
                <button type="button" id="adminLogoutBtn" class="admin-btn small" title="Masque l'onglet Admin sur ce navigateur">🔒 Quitter le mode admin</button>
            </div>
            ${modeHtml}
            <div class="admin-switch">${switchHtml}</div>
            ${pickerHtml}
            ${showForm ? '' : `<div class="admin-actions" style="margin-bottom: 15px;">${extraButtons}</div>`}
            ${adminStatusHtml()}
            ${githubReady(loadGithubSettings()) ? `<p class="admin-status ok">☁️ Publication automatique activée → ${escapeHtml(loadGithubSettings().repo)} (${escapeHtml(loadGithubSettings().branch || 'main')}) : plus besoin de remplacer data.js à la main.</p>` : ''}
            <p class="admin-hint">Dans les zones de texte, la touche Entrée crée un retour à la ligne (converti automatiquement en &lt;br&gt;). Le HTML reste accepté si vous préférez l'écrire à la main.</p>
            <form id="adminAddForm" class="admin-form"${showForm ? '' : ' style="display:none"'}>
                ${bannerHtml}
                ${adminToolbarHtml(adminCategory)}
                ${formHtml}
                <div class="admin-actions">
                    <button type="submit" class="admin-btn primary">${editing ? '💾 Enregistrer les modifications' : '➕ ' + ADMIN_CATEGORIES[adminCategory].saveLabel}</button>
                    ${showForm ? extraButtons : ''}
                </div>
                ${HAS_SOURCE ? '<p class="admin-hint">Chaque élément ajouté ici porte le commentaire « // ajouté via Admin » dans data.js. Le bouton « Réinitialiser / valider » vous laisse choisir, élément par élément, de les effacer ou de les garder définitivement (le commentaire est alors retiré).</p>' : ''}
            </form>
            ${adminGithubHtml()}
        </div>
    `;

    grid.querySelectorAll('.admin-switch-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            adminCategory = btn.getAttribute('data-admin-cat');
            adminEditTarget = null;
            renderAdmin(grid);
        });
    });

    const form = document.getElementById('adminAddForm');
    setupAdminToolbar(form);
    // Modification : boutons de mode, choix de l'élément, préremplissage du formulaire
    grid.querySelectorAll('.admin-mode-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            adminMode = btn.getAttribute('data-admin-mode');
            adminEditTarget = null;
            renderAdmin(grid);
        });
    });
    adminEditCtx = null;
    if (editing && !adminEditTarget) setupEditPicker(grid);
    if (editing && adminEditTarget) {
        adminEditCtx = prefillForm(form, adminCategory, adminEditTarget);
        refreshKeywordButtons(form);
        const cancelBtn = document.getElementById('editCancelBtn');
        if (cancelBtn) cancelBtn.addEventListener('click', () => { adminEditTarget = null; renderAdmin(grid); });
    }
    // Lien d'icône : se met à jour quand on tape la partie variable ou qu'on change le type
    refreshIconField(form);
    form.addEventListener('input', (e) => { if (e.target.matches('[data-key="iconPart"]')) refreshIconField(form); });
    form.addEventListener('change', (e) => { if (e.target.matches('[data-key="type"]')) refreshIconField(form); });
    const collectors = { characters: collectCharacter, weapons: collectWeapon, artifacts: collectArtifact, effects: collectEffect };

    // Artéfacts : nom de set normalisé + bonus préremplis si le set existe déjà
    const setInput = form.querySelector('[data-key="set"]');
    if (setInput) {
        setInput.addEventListener('change', () => {
            const wanted = normalizeSetName(setInput.value);
            if (!wanted) return;
            setInput.value = wanted;
            const known = LOCAL_GENSHIN_DATA.artifacts.find(a => a.set === wanted && a.effect);
            const m = known && /^Set de 2 pièce\(s\) : (.*) <br>Set de 4 pièce\(s\) : (.*)$/s.exec(known.effect);
            const b2 = form.querySelector('[data-key="bonus2"]');
            const b4 = form.querySelector('[data-key="bonus4"]');
            if (m && b2 && b4) {
                if (!b2.value) b2.value = m[1];
                if (!b4.value) b4.value = m[2];
            }
        });
    }

    form.addEventListener('submit', (e) => {
        e.preventDefault();
        if (editing && adminEditTarget) {
            const edited = buildEditedItem(form, adminCategory, adminEditTarget, adminEditCtx);
            if (edited && commitEditedItem(adminCategory, adminEditTarget, edited)) adminEditTarget = null;
            return;
        }
        const val = makeFormVal(form, null);
        if (!val('name')) return;
        commitNewItem(adminCategory, collectors[adminCategory](val));
    });

    document.getElementById('downloadDataBtn').addEventListener('click', downloadDataJs);
    setupGithubSection(grid);

    const convertInput = document.getElementById('convertDataInput');
    if (convertInput) {
        convertInput.addEventListener('change', () => {
            if (convertInput.files[0]) handleConvertFile(convertInput.files[0]);
            convertInput.value = '';
        });
    }

    document.getElementById('resetDataBtn').addEventListener('click', async () => {
        const settings = loadGithubSettings();
        const sync = HAS_SOURCE && githubReady(settings);

        // Ancien format de data.js : seulement les ajouts en attente dans ce navigateur (tout ou rien)
        if (!HAS_SOURCE) {
            const list = Object.values(customItems).reduce((n, l) => n + l.length, 0);
            if (!list) { showToast('ℹ️ Aucun ajout en attente à effacer.', false, 5000); return; }
            showConfirmBox(`Effacer les <strong>${list}</strong> ajout(s) en attente dans ce navigateur ?`, 'Oui, effacer', () => {
                Object.values(CUSTOM_STORAGE_KEYS).forEach(key => localStorage.removeItem(key));
                location.reload();
            });
            return;
        }

        // 1) Inventaire : ce qui est dans data.js (ou sur GitHub), ce qui est en attente, les modifications en attente
        let inFile = [];
        const remoteKeys = new Set();   // tout ce qui existe déjà sur GitHub (étiqueté ou non)
        const remoteItems = new Map();  // et la version en ligne de chacun
        if (sync) {
            try {
                const remote = await githubGetFile(settings);
                const source = extractSource(remote.text);
                if (!source) throw new Error(GITHUB_FORMAT_ERROR);
                inFile = findAdminItems(applyFileOps(source));
                const remoteData = parseSourceData(source);
                Object.keys(remoteData).forEach(category => remoteData[category].forEach(item => { const id = category + '|' + itemKey(category, item); remoteKeys.add(id); remoteItems.set(id, item); }));
            } catch (e) {
                showToast('❌ Lecture de GitHub impossible : ' + e.message, true, 10000);
                return;
            }
        } else {
            inFile = findAdminItems(sourceBaseText);
        }
        const entries = new Map();
        inFile.forEach(f => entries.set(f.category + '|' + f.key, { category: f.category, key: f.key, name: f.name, state: 'file' }));
        Object.entries(customItems).forEach(([category, list]) => list.forEach(item => {
            const id = category + '|' + itemKey(category, item);
            if (entries.has(id)) entries.get(id).state = 'both';
            else if (sync && remoteKeys.has(id)) return;   // déjà publié et gardé définitivement : plus concerné
            else entries.set(id, { category, key: itemKey(category, item), name: displayName(category, item), state: 'pending', kept: customKeep.has(id) });
        }));
        Object.entries(customEdits).forEach(([category, list]) => list.forEach(edit => {
            const key = itemKey(category, edit.item);
            const online = remoteItems.get(category + '|' + key);
            const published = !!(sync && online && sameItem(online, edit.item));   // la version en ligne est déjà la modifiée
            if (edit.kept && published) return;                                     // validée et déjà publiée : plus concernée
            entries.set('edit|' + category + '|' + key, { category, key, name: displayName(category, edit.item), state: 'edit', edit: true, kept: !!edit.kept, published });
        }));
        const all = [...entries.values()];
        if (!all.length) {
            showToast('ℹ️ Rien à réinitialiser ni à valider : tout ce qui a été ajouté ou modifié via l\'Admin est déjà validé. (Les éléments ajoutés avec une ancienne version de l\'Admin ne sont pas repérables : supprimez leur ligne dans data.js ou restaurez votre sauvegarde.)', false, 10000);
            return;
        }
        const where = sync ? '<br>Les éléments déjà enregistrés seront modifiés <strong>directement sur GitHub</strong> (vos marqueurs sont conservés).'
            : '<br>Si des éléments déjà enregistrés sont concernés, un nouveau <strong>data.js</strong> sera téléchargé : il faudra remplacer votre fichier par celui-ci.';
        const editNote = all.some(e => e.edit) ? '<br>Une modification déjà présente dans votre data.js (fichier remplacé) ne peut plus être annulée ici : restaurez votre sauvegarde.' : '';

        showResetDialog(all, where + editNote, async (action, chosen) => {
            if (!chosen.length) return;
            const fileKeys = new Set(chosen.filter(e => !e.edit && e.state !== 'pending').map(e => e.category + '|' + e.key));
            const pendingChosen = chosen.filter(e => !e.edit && e.state !== 'file');
            const editsChosen = chosen.filter(e => e.edit);
            const erase = action === 'erase';

            // 2) Effets locaux (ajouts en attente, modifications en attente, « gardés »)
            const revertRecords = [];
            if (erase) {
                pendingChosen.forEach(e => {
                    customItems[e.category] = customItems[e.category].filter(item => itemKey(e.category, item) !== e.key);
                    customKeep.delete(e.category + '|' + e.key);
                });
                editsChosen.forEach(e => {
                    const record = customEdits[e.category].find(edit => itemKey(e.category, edit.item) === e.key);
                    if (record && e.published) revertRecords.push({ category: e.category, edit: record });   // déjà en ligne : à annuler aussi sur GitHub
                    customEdits[e.category] = customEdits[e.category].filter(edit => itemKey(e.category, edit.item) !== e.key);
                });
                Object.keys(CUSTOM_STORAGE_KEYS).forEach(category => {
                    try {
                        if (customItems[category].length) localStorage.setItem(CUSTOM_STORAGE_KEYS[category], JSON.stringify(customItems[category]));
                        else localStorage.removeItem(CUSTOM_STORAGE_KEYS[category]);
                    } catch (e) {}
                });
                saveCustomEdits();
            } else {
                pendingChosen.forEach(e => customKeep.add(e.category + '|' + e.key));
                editsChosen.forEach(e => {
                    const record = customEdits[e.category].find(edit => itemKey(e.category, edit.item) === e.key);
                    if (record) record.kept = true;   // modification validée
                });
                saveCustomEdits();
            }
            saveCustomKeep();

            const apply = (text) => erase ? removeAdminItems(text, fileKeys) : untagAdminItems(text, fileKeys);
            // On mémorise la décision : elle survit à l'actualisation tant que data.js ne la reflète pas
            fileKeys.forEach(key => {
                if (erase) { customFileOps.remove.add(key); customFileOps.untag.delete(key); }
                else { customFileOps.untag.add(key); customFileOps.remove.delete(key); }
            });
            saveCustomFileOps();
            const count = chosen.length;
            const verbDone = erase ? 'effacé(s)' : 'gardé(s) définitivement';

            // 3) Effets sur data.js
            try {
                if (fileKeys.size || (sync && revertRecords.length)) {
                    if (sync) {
                        showToast(erase ? '⏳ Suppression sur GitHub en cours…' : '⏳ Validation sur GitHub en cours…', false, 3000);
                        const message = revertRecords.length
                            ? `Annulation de ${revertRecords.length} modification(s)${fileKeys.size ? ` et suppression de ${fileKeys.size} ajout(s)` : ''} via l'Admin`
                            : (erase ? `Suppression de ${fileKeys.size} ajout(s) faits via l'Admin` : `Ajouts validés via l'Admin (${fileKeys.size})`);
                        const result = await publishToGithub(settings, remoteText => {
                            const source = extractSource(remoteText);
                            if (!source) throw new Error(GITHUB_FORMAT_ERROR);
                            return wrapSourceAsFile(revertEditsInSource(apply(source), revertRecords));
                        }, message);
                        showToast(`✅ ${count} élément(s) ${verbDone} sur GitHub${result.sha ? ' (commit ' + result.sha.slice(0, 7) + ')' : ''}. Le site se met à jour dans 1 à 2 minutes.`, false, 10000);
                    }
                    if (fileKeys.size) sourceBaseText = apply(sourceBaseText);
                    if (!sync) {
                        rebuildDataFromSource(true);
                        downloadDataJs();
                        showToast(`✅ ${count} élément(s) ${verbDone}. Remplacez votre data.js par le fichier téléchargé, puis faites Ctrl+F5.`, false, 10000);
                    }
                } else {
                    showToast(`✅ ${count} élément(s) ${verbDone}.`, false, 5000);
                }
                rebuildDataFromSource(true);
                renderAdmin(grid);
            } catch (e) {
                console.error(e);
                sourceBaseText = apply(sourceBaseText);
                rebuildDataFromSource(true);
                downloadDataJs();
                showToast('❌ Publication sur GitHub impossible : ' + e.message + ' Le data.js a été téléchargé à la place.', true, 15000);
                renderAdmin(grid);
            }
        });
    });
}

// --- VÉRIFICATION DE LA MISE EN LIGNE (site ouvert en http/https, ex. github.io) ---
// Le navigateur peut garder une ancienne copie de data.js plusieurs minutes. On recharge donc data.js en contournant ce cache,
// on regarde si vos changements y sont, et on retire de la liste d'attente ceux qui sont déjà en ligne.
let liveCheck = { time: null, states: {}, error: null, running: false };
let liveTimer = null;

function canCheckLive() {
    return /^https?:$/.test(location.protocol);
}

function diffFields(a, b) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

// Adopte le data.js en ligne (plus récent) et retire les changements qu'il contient déjà
function adoptLiveSource(source) {
    const data = parseSourceData(source);
    refreshDuplicateNames(data);
    const taggedNow = new Set(scanAdminLines(source).found.map(f => f.category + '|' + f.key));
    ['untag', 'remove'].forEach(kind => {
        [...customFileOps[kind]].forEach(key => { if (!taggedNow.has(key)) customFileOps[kind].delete(key); });
    });
    saveCustomFileOps();

    Object.keys(customItems).forEach(category => {
        const known = new Set((data[category] || []).map(item => itemKey(category, item)));
        customItems[category] = customItems[category].filter(item => !known.has(itemKey(category, item)));
        try {
            if (customItems[category].length) localStorage.setItem(CUSTOM_STORAGE_KEYS[category], JSON.stringify(customItems[category]));
            else localStorage.removeItem(CUSTOM_STORAGE_KEYS[category]);
        } catch (e) {}
    });
    Object.keys(customEdits).forEach(category => {
        const byKey = new Map((data[category] || []).map(item => [itemKey(category, item), item]));
        customEdits[category] = customEdits[category].filter(edit => {
            const current = byKey.get(itemKey(category, edit.item));
            return !(current && sameItem(current, edit.item));
        });
    });
    saveCustomEdits();

    const pendingKeys = new Set();
    Object.keys(customItems).forEach(category => customItems[category].forEach(item => pendingKeys.add(category + '|' + itemKey(category, item))));
    [...customKeep].forEach(key => { if (!pendingKeys.has(key)) customKeep.delete(key); });
    saveCustomKeep();
    const sigs = new Set(listPendingChanges().map(change => change.sig));
    [...customPublished].forEach(sig => { if (!sigs.has(sig)) customPublished.delete(sig); });
    saveCustomPublished();

    loadedSourceText = source;
    sourceBaseText = applyFileOps(source);
    rebuildDataFromSource(true);
    if (currentTab !== 'admin') render();   // on ne réaffiche pas le formulaire Admin en cours de saisie
}

async function checkLiveData() {
    if (!HAS_SOURCE || !isAdminMode() || !canCheckLive() || liveCheck.running) return;
    if (!listPendingChanges().length) return;
    liveCheck.running = true;
    liveCheck.error = null;
    renderSyncBanner();
    try {
        const res = await fetch('data.js', { cache: 'reload' });   // contourne le cache du navigateur (et le met à jour)
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const source = extractSource(await res.text());
        if (!source) throw new Error('format de data.js non reconnu');
        const live = parseSourceData(source);
        const states = {};
        listPendingChanges().forEach(change => {
            const found = (live[change.category] || []).find(item => itemKey(change.category, item) === change.key);
            if (!found) states[change.sig] = { state: 'missing' };
            else if (sameItem(found, change.item)) states[change.sig] = { state: 'live' };
            else states[change.sig] = { state: 'different', fields: diffFields(found, change.item) };
        });
        liveCheck.states = states;
        liveCheck.time = new Date();
        if (source !== loadedSourceText) adoptLiveSource(source);
    } catch (e) {
        liveCheck.error = e.message;
        liveCheck.time = new Date();
    } finally {
        liveCheck.running = false;
        renderSyncBanner();
    }
}

function startLiveWatch() {
    if (liveTimer || !HAS_SOURCE || !isAdminMode() || !canCheckLive()) return;
    setTimeout(checkLiveData, 1500);
    liveTimer = setInterval(() => { if (document.visibilityState === 'visible') checkLiveData(); }, 60000);
}

// Bandeau en haut du site (mode admin) : dit si des changements ne sont visibles que dans ce navigateur
function renderSyncBanner() {
    const main = document.querySelector('.main-content');
    if (!main) return;
    let banner = document.getElementById('syncBanner');
    const changes = (isAdminMode() && HAS_SOURCE) ? listPendingChanges() : [];
    if (!changes.length && !publishing) { if (banner) banner.remove(); return; }
    if (!banner) {
        banner = document.createElement('div');
        banner.id = 'syncBanner';
        main.insertBefore(banner, main.firstChild);
    }
    const unpublished = changes.filter(change => !customPublished.has(change.sig));
    const names = list => list.slice(0, 4).map(c => '« ' + escapeHtml(c.name) + ' »').join(', ') + (list.length > 4 ? ` … (+${list.length - 4})` : '');

    if (publishing) {
        banner.className = 'sync-banner info';
        banner.innerHTML = '<span>⏳ <strong>Publication sur GitHub en cours…</strong></span>';
    } else if (unpublished.length) {
        const sync = githubReady(loadGithubSettings());
        banner.className = 'sync-banner warn';
        banner.innerHTML = `<span>⚠️ <strong>${unpublished.length} changement(s) visible(s) seulement par vous</strong> : ${names(unpublished)}.<br>
            <small>Ils sont stockés dans ce navigateur : les autres visiteurs (navigation privée, autre compte) ne les voient pas tant qu'ils ne sont pas dans le data.js en ligne.
            ${sync ? '' : 'La publication automatique n\'est pas activée dans ce navigateur (les réglages sont propres à chaque navigateur et à chaque adresse). '}
            Si vous venez de mettre votre data.js en ligne, patientez quelques minutes : ce message disparaît tout seul.</small></span>
            ${sync ? '<button type="button" id="publishNowBtn" class="admin-btn small primary">📤 Publier maintenant sur GitHub</button>'
                : '<button type="button" id="bannerDownloadBtn" class="admin-btn small primary">⬇️ Télécharger data.js</button>'}`;
        const publishBtn = document.getElementById('publishNowBtn');
        if (publishBtn) publishBtn.addEventListener('click', publishNow);
        const downloadBtn = document.getElementById('bannerDownloadBtn');
        if (downloadBtn) downloadBtn.addEventListener('click', downloadDataJs);
    } else {
        const checkable = canCheckLive();
        const differing = changes.filter(c => liveCheck.states[c.sig] && liveCheck.states[c.sig].state === 'different');
        const time = liveCheck.time ? liveCheck.time.toLocaleTimeString('fr-FR') : '';
        const sync = githubReady(loadGithubSettings());
        const checkLine = !checkable
            ? 'Vous ouvrez le site depuis un fichier local : ce message ne disparaîtra qu\'une fois votre data.js local remplacé par celui de GitHub. Ouvrez plutôt l\'adresse github.io.'
            : liveCheck.running ? '🔎 Vérification en cours…'
                : liveCheck.error ? `Dernière vérification (${time}) impossible : ${escapeHtml(liveCheck.error)}.`
                    : time ? `Dernière vérification à ${time} : pas encore en ligne. Nouvelle vérification automatique toutes les minutes.`
                        : 'Vérification automatique toutes les minutes.';
        const differNote = differing.length
            ? `<br>⚠️ <strong>Présent en ligne mais avec un contenu différent</strong> : ${names(differing)} (champs : ${escapeHtml([...new Set(differing.flatMap(c => liveCheck.states[c.sig].fields))].join(', '))}). Republiez pour remplacer la version en ligne.`
            : '';
        banner.className = 'sync-banner info';
        banner.innerHTML = `<span>⏳ <strong>${changes.length} changement(s) publié(s) sur GitHub</strong> : ${names(changes)}.<br>
            <small>Visibles par tous d'ici quelques minutes (GitHub Pages peut garder l'ancienne version jusqu'à ~10 min). Ce message disparaît tout seul quand le site en ligne est à jour.<br>${checkLine}${differNote}</small></span>
            <span class="sync-actions">
            ${checkable && !liveCheck.running ? '<button type="button" id="checkLiveBtn" class="admin-btn small">🔎 Vérifier maintenant</button>' : ''}
            ${differing.length && sync ? '<button type="button" id="publishNowBtn" class="admin-btn small primary">📤 Republier</button>' : ''}</span>`;
        const checkBtn = document.getElementById('checkLiveBtn');
        if (checkBtn) checkBtn.addEventListener('click', checkLiveData);
        const publishBtn = document.getElementById('publishNowBtn');
        if (publishBtn) publishBtn.addEventListener('click', publishNow);
    }
}

// --- MOTS-CLÉS JAUNES SOULIGNÉS ET PANNEAU « EFFETS ASSOCIÉS » ---
function normalizeText(text) {
    return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

// Effets associés d'un personnage : { nom, desc }, jusqu'à MAX_EFFECTS
function getCharacterEffects(item) {
    const list = [];
    for (let n = 1;n <= MAX_EFFECTS;n++) {
        const nom = item['effet' + n];
        if (nom && String(nom).trim()) list.push({ nom: String(nom).trim(), desc: item['effetdesc' + n] || '' });
    }
    return list;
}

function closeEffectsPopup() {
    const popup = document.getElementById('effectsPopup');
    if (popup) popup.remove();
}

// Effets globaux : définis une seule fois (Admin → « Effet global »), valables pour tous les personnages
function getGlobalEffects() {
    return ((typeof LOCAL_GENSHIN_DATA !== 'undefined' && LOCAL_GENSHIN_DATA.effects) || [])
        .filter(effect => effect && effect.name && String(effect.name).trim())
        .map(effect => ({ nom: String(effect.name).trim(), desc: effect.desc || '' }));
}

// Effet portant ce nom : d'abord celui du personnage, sinon un effet global
function findEffectByName(item, name) {
    const wanted = normalizeText(name);
    if (!wanted) return null;
    const own = item ? getCharacterEffects(item) : [];
    return own.find(e => normalizeText(e.nom) === wanted) || getGlobalEffects().find(e => normalizeText(e.nom) === wanted) || null;
}

function effectItemHtml(effect, open) {
    return `<div class="effect-item${open ? ' open' : ''}" data-name="${escapeHtml(normalizeText(effect.nom))}">
            <button type="button" class="effect-head"><span>${escapeHtml(effect.nom)}</span><span class="effect-chevron">⌃</span></button>
            <div class="effect-body">${sanitizeHtml(effect.desc || '<em>Aucune description.</em>')}</div></div>`;
}

// Effets du personnage réellement cités (mots-clés jaunes) dans la page en cours (carte Aptitudes ou Constellation)
function getScopedEffects(item, scopeEl) {
    const own = item ? getCharacterEffects(item) : [];
    if (!scopeEl) return own;
    const used = new Set();
    scopeEl.querySelectorAll('.kw').forEach(kw => {
        const effect = findEffectByName(item, kw.getAttribute('data-effet')) || findEffectByName(item, kw.textContent);
        if (effect) used.add(normalizeText(effect.nom));
    });
    return own.filter(effect => used.has(normalizeText(effect.nom)));
}

// Ouvre le panneau « Effets associés » (item = personnage, ou null pour un effet global seul), avec l'effet demandé déplié.
// scopeEl = carte cliquée : seuls les effets cités dans cette page sont listés, plus les effets globaux
function openEffectsPopup(item, effectName, scopeEl) {
    const effects = getScopedEffects(item, scopeEl);
    if (item) getGlobalEffects().forEach(g => { if (!effects.some(e => normalizeText(e.nom) === normalizeText(g.nom))) effects.push(g); });
    const found = findEffectByName(item, effectName);
    if (found && !effects.some(e => normalizeText(e.nom) === normalizeText(found.nom))) effects.push(found);   // effet global : ajouté à la liste
    if (!effects.length) {
        showToast('Aucun effet associé n\'est défini pour ce personnage.', true, 3500);
        return;
    }
    const index = found ? effects.findIndex(e => normalizeText(e.nom) === normalizeText(found.nom)) : 0;   // sans correspondance : on ouvre sur le premier
    const ownerKey = item ? itemKey('characters', item) : '';

    const existing = document.getElementById('effectsPopup');
    if (existing && existing.querySelector('.effects-box').getAttribute('data-owner-key') === ownerKey) {
        // déjà ouvert pour ce personnage (clic sur un mot-clé dans un effet) : on déplie l'effet visé, en l'ajoutant s'il manque
        const list = existing.querySelector('.effects-list');
        let target = [...list.querySelectorAll('.effect-item')].find(el => el.getAttribute('data-name') === normalizeText(effects[index].nom));
        if (!target) {
            list.insertAdjacentHTML('beforeend', effectItemHtml(effects[index], false));
            target = list.lastElementChild;
        }
        target.classList.add('open');
        target.scrollIntoView({ block: 'nearest' });
        return;
    }
    closeEffectsPopup();
    const overlay = document.createElement('div');
    overlay.id = 'effectsPopup';
    overlay.className = 'effects-overlay';
    overlay.innerHTML = `<div class="effects-box" data-owner-key="${escapeHtml(ownerKey)}">
        <button type="button" class="effects-close" aria-label="Fermer">&times;</button>
        <h3 class="effects-title">Effets associés</h3>
        <div class="effects-list">${effects.map((effect, i) => effectItemHtml(effect, i === index)).join('')}</div></div>`;
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay || e.target.closest('.effects-close')) { closeEffectsPopup(); return; }
        const head = e.target.closest('.effect-head');
        if (head) head.parentElement.classList.toggle('open');
    });
    document.body.appendChild(overlay);
    const opened = overlay.querySelector('.effect-item.open');
    if (opened) opened.scrollIntoView({ block: 'nearest' });
}

// Clic sur un mot-clé (ou une pastille d'effet) : on ouvre le panneau au lieu d'ouvrir la fiche de la carte
document.addEventListener('click', (e) => {
    const target = e.target.closest ? e.target.closest('.kw, .effect-chip') : null;
    if (!target) return;
    const owner = target.closest('[data-owner-key]');
    const ownerKey = owner ? owner.getAttribute('data-owner-key') : '';
    const item = ownerKey ? (LOCAL_GENSHIN_DATA.characters || []).find(c => itemKey('characters', c) === ownerKey) : null;
    // Effet visé : d'abord l'attribut data-effet ; s'il est vide, « … » ou inconnu, on se base sur le texte cliqué
    const attr = target.getAttribute('data-effet');
    const clickedText = target.textContent;
    const resolved = findEffectByName(item, attr) ? attr : (findEffectByName(item, clickedText) ? clickedText : null);
    if (!item && !resolved) return;   // aperçu de l'Admin ou fiche sans effet correspondant : rien à ouvrir
    e.stopPropagation();
    e.preventDefault();
    openEffectsPopup(item, resolved || attr, owner);
}, true);

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeEffectsPopup();
});


// --- QUÊTES D'ARCHONS : bibliothèque et éditeur indépendant ---
let archonChapters = JSON.parse(
    JSON.stringify((LOCAL_GENSHIN_DATA && LOCAL_GENSHIN_DATA.archonQuests) || [])
);
let archonEditTarget = null;
// État d'ouverture des chapitres principaux (uniquement visuel, non enregistré dans data.js).
const collapsedArchonMainChapters = new Set();

// Commentaires récupérés des annotations du document ODT d'origine.
// La migration ne les ajoute qu'une seule fois et ne remplace jamais les notes déjà personnalisées.
const ARCHON_DEFAULT_COMMENTS = {
    "quest-introduction": [
        {
            "anchor": "votre sœur",
            "text": "Au début du jeux, on aura le choix entre 2 personnage principaux identiques.« Lumine » qui est le personnage principale féminin« Aether » qui est le personnageprincipale masculin.En fonction de qui on choisis, le mot « frère » sera remplacé par « sœur » et inversement… Pareilles pour quelques autres dialogues.J’ai donc fait le jeux avec Aether comme personnage principal."
        }
    ],
    "quest-2": [
        {
            "anchor": "Quoi ? « Suspect » ?",
            "text": "Paimon dira cette phrase après avoir choisis le dialogue «Ҫa me parait suspect… »"
        }
    ],
    "quest-3": [
        {
            "anchor": "C’était quoi tout à l’heure ?",
            "text": "Paimon dira cette phrase peut importe lequel des deux dialogues on choisis."
        },
        {
            "anchor": "Bien sûr que non !",
            "text": "Paimon dira cette phares après avoir choisis le dialogue « C’est normal de parler à des dragons chez vous ? »"
        }
    ],
    "quest-4": [
        {
            "anchor": "« Pseudo »",
            "text": "Si vous voyez ça, ça veut juste dire de mettre le pseudo que vous auriez choisis au commencement du jeux"
        },
        {
            "anchor": "Paimon : Ҫa ne fait que deux mois",
            "text": "Si on choisis le dialogue « C’est mon amie » Paimon dira :«Ҫa ne fait que deux mois qu’on voyage ensemble, mais…Nous sommes les meilleures amies du monde ! »Mais par contre, si on choisis le dialogue « C’est mon casse-croûte en cas d’urgence. » Paimon dira juste :« Hé ! C’est pas sympa ! je préfère encore être une mascotte ! »"
        },
        {
            "anchor": "C’est vrai… Pardon.",
            "text": "Amber dira cette phrase peut importe lequel des deux dialogues on choisis."
        }
    ],
    "quest-5": [
        {
            "anchor": "Tant qu’on en parle…",
            "text": "Paimon dira cette phrase peut importe lequel des deux dialogues on choisis."
        }
    ],
    "quest-6": [
        {
            "anchor": "Ah oui ! Avant de vous emmener",
            "text": "Amber dira cette phrase peut importe lequel des deux dialogues on choisis."
        }
    ],
    "quest-7": [
        {
            "anchor": "Hum… Que diriez-vous",
            "text": "Vous aurez ces phrase après avoir choisis le dialogue « Mais de rien ! Où est notre récompense ? »"
        }
    ],
    "quest-8": [
        {
            "anchor": "Hé ! on doit participer",
            "text": "Paimon dira cette phrase après avoir choisis le dialogue « Merci, je vous laisse faire dans ce cas. Où est l’auberge ? »"
        },
        {
            "anchor": "Chevaliers de",
            "text": "Jean dira cette phrase peut importe lequel des deux dialogues on choisis."
        },
        {
            "anchor": "… Oui.",
            "text": "Amber dira cette phrase peut importe lequel des deux dialogues on choisis"
        }
    ],
    "quest-9": [
        {
            "anchor": "C’est ce que Lisa dit toujours",
            "text": "Amber dira cette phrase peut importe lequel des deux dialogues on choisis."
        }
    ],
    "quest-10": [
        {
            "anchor": "Quelque chose a dû se passer dans le temple",
            "text": "Kaeya dira cette phrase peut importe lequel des deux dialogues on choisi."
        },
        {
            "anchor": "Quelle assurance !",
            "text": "Kaeya dira cette phrase après avoir choisis le dialogue « On y trouvera sans doute juste une floppée demonstres pas très futés. »"
        },
        {
            "anchor": "Hahaha, une modestie digne d’un chevalier !",
            "text": "Kaeya dira cette phrase peut importe lequel des deux dialogues on choisis."
        }
    ],
    "quest-11": [
        {
            "anchor": "Ah ! C’est une bonne question.",
            "text": "Lisa dira cette phrase peut importe lequel des deux dialogues on choisis."
        },
        {
            "anchor": "Je disais que c’est un travail",
            "text": "Vous aurez ces phrases si vous choisissez le dialogue « En quoi consiste le travail d’une responsable de la bibliothèque de l’Ordre ? »"
        },
        {
            "anchor": "Tout simplement parce que Jean",
            "text": "Vous aurez ces phrases si vous choisissez le dialogue « Pourquoi laisser la responsable de la bibliothèque de l’Ordre s’aventurer dans des ruines ? »"
        },
        {
            "anchor": "Je pense qu’il est rongé par la haine.",
            "text": "Lisa dira cette phrase peut importe lequel des deux dialogues on choisi"
        }
    ]
};
// Les précisions sur le choix du frère/de la sœur concernent l'introduction entière,
// pas la quête « Sur les traces du nomade ». Migration des anciennes sauvegardes incluse.
const INTRODUCTION_COMMENTS = ARCHON_DEFAULT_COMMENTS["quest-introduction"] || [];
// Migration vers une hiérarchie : chapitre principal > sous-chapitres > quêtes.
// Les anciennes entrées sont regroupées par région sans modifier leurs quêtes.
if (archonChapters.length && !archonChapters[0]?.subchapters) {
    const legacy = archonChapters;
    const grouped = new Map();
    for (const old of legacy) {
        const isIntro = old.id === 'chapter-introduction';
        const mainTitle = isIntro ? 'Introduction' : (old.region || 'Autres chapitres');
        const key = isIntro ? 'introduction' : mainTitle.toLocaleLowerCase('fr');
        if (!grouped.has(key)) grouped.set(key, {
            id: isIntro ? 'main-introduction' : `main-${key.replace(/[^a-z0-9]+/gi, '-')}`,
            title: mainTitle,
            subchapters: [],
            ...(isIntro ? { comments: (old.comments || INTRODUCTION_COMMENTS).map(note => ({ ...note })) } : {})
        });
        const main = grouped.get(key);
        const subchapter = { ...old };
        delete subchapter.region;
        delete subchapter.comments;
        main.subchapters.push(subchapter);
    }
    archonChapters = Array.from(grouped.values());
}
// Les annotations sont réservées au chapitre principal « Introduction ».
for (const main of archonChapters) {
    if (main.title !== 'Introduction') delete main.comments;
    if (!Array.isArray(main.subchapters)) main.subchapters = [];
    for (const sub of main.subchapters) delete sub.comments;
}

function formatArchonCommentsForEditor(comments) {
    return (comments || []).map(note => `ANCRE : ${note.anchor || ''}\nCOMMENTAIRE : ${note.text || ''}`).join('\n\n');
}
function parseArchonCommentsFromEditor(value) {
    return value.split(/\n\s*\n/).map(block => {
        const lines = block.split('\n');
        const anchor = (lines.shift() || '').replace(/^ANCRE\s*:\s*/i, '').trim();
        const text = lines.join('\n').replace(/^COMMENTAIRE\s*:\s*/i, '').trim();
        return { anchor, text };
    }).filter(note => note.text);
}

function replaceArchonQuestsInSource(source, chapters) {
    const match = /\barchonQuests\s*:\s*\[/.exec(source);
    if (!match) throw new Error('Tableau archonQuests introuvable dans data.js');

    const start = match.index + match[0].length - 1;
    let depth = 0;
    let quote = null;
    let escaped = false;
    let lineComment = false;
    let blockComment = false;

    for (let i = start;i < source.length;i++) {
        const c = source[i];
        const next = source[i + 1];

        if (lineComment) {
            if (c === '\n') lineComment = false;
            continue;
        }
        if (blockComment) {
            if (c === '*' && next === '/') {
                blockComment = false;
                i++;
            }
            continue;
        }
        if (quote) {
            if (escaped) escaped = false;
            else if (c === '\\') escaped = true;
            else if (c === quote) quote = null;
            continue;
        }

        if (c === '/' && next === '/') {
            lineComment = true;
            i++;
            continue;
        }
        if (c === '/' && next === '*') {
            blockComment = true;
            i++;
            continue;
        }
        if (c === '"' || c === "'" || c === '`') {
            quote = c;
            continue;
        }

        if (c === '[') depth++;
        if (c === ']') {
            depth--;
            if (depth === 0) {
                const serialized = JSON.stringify(chapters, null, 4);

                const formattedChapters = serialized.length > 2
                    ? serialized.slice(2, -2)
                    : '';

                return source.slice(0, start + 1)
                    + '\n' + formattedChapters.replace(/^\s+/, '    ') + '\n'
                    + source.slice(i);
            }
        }
    }

    throw new Error('Fin du tableau archonQuests introuvable');
}


async function saveArchonChapters() {
    try {
        if (!HAS_SOURCE) {
            throw new Error('Source data.js indisponible');
        }

        // Mise à jour locale
        sourceBaseText = replaceArchonQuestsInSource(
            sourceBaseText,
            archonChapters
        );

        LOCAL_GENSHIN_DATA.archonQuests = JSON.parse(
            JSON.stringify(archonChapters)
        );

        // Publication automatique sur GitHub
        if (githubReady(loadGithubSettings())) {
            publishing = true;
            renderSyncBanner();

            showToast('⏳ Publication des quêtes d’Archons sur GitHub…', false, 3000);

            try {
                const result = await publishToGithub(
                    loadGithubSettings(),
                    remoteText => {
                        const source = extractSource(remoteText);

                        if (!source) {
                            throw new Error(GITHUB_FORMAT_ERROR);
                        }

                        return wrapSourceAsFile(
                            replaceArchonQuestsInSource(source, archonChapters)
                        );
                    },
                    'Modification des quêtes d’Archons'
                );

                showToast(
                    `✅ Quêtes d’Archons publiées sur GitHub${result.sha ? ' (commit ' + result.sha.slice(0, 7) + ')' : ''}. Le site se met à jour dans 1 à 2 minutes.`,
                    false,
                    10000
                );
            } catch (e) {
                console.error(e);
                downloadDataJs();
                showToast(
                    '❌ Publication impossible : ' + e.message + '. Le fichier data.js a été téléchargé en secours.',
                    true,
                    12000
                );
            } finally {
                publishing = false;
                renderSyncBanner();
            }
        } else {
            downloadDataJs();
            showToast(
                '✅ Modifications enregistrées. GitHub n’est pas configuré : data.js a été téléchargé.',
                false,
                8000
            );
        }

    } catch (e) {
        console.error(e);
        showToast('❌ Erreur : ' + e.message, true, 6000);
    }
}
function exportArchonChapters() {
    downloadTextFile(JSON.stringify(archonChapters, null, 2), 'quetes-archons.json');
}
function isLikelyActionObjective(line) {
    const normalized = String(line || '')
        .replace(/[\u00a0\u202f]/g, ' ')
        .trim();

    if (!normalized) return false;

    // On examine le premier mot de la consigne.
    const match = normalized.match(/^([\p{L}][\p{L}'’-]*)\b/u);
    if (!match) return false;

    const firstWord = match[1].toLocaleLowerCase('fr');

    // Formes courantes de l'impératif français :
    // -ez : Suivez, cherchez, examinez...
    // -ons : Allons, continuons...
    // -vous : Échappez-vous, mmontrez-vous...
    return /(?:ez|ons|-vous)$/.test(firstWord);
}

function validateArchonImport(data) {
    if (!Array.isArray(data)) return false;

    const isText = value => typeof value === 'string';

    const isValidQuest = quest => {
        if (!quest || typeof quest !== 'object' || Array.isArray(quest)) return false;
        if (!isText(quest.title) || !quest.title.trim()) return false;

        if (quest.description !== undefined && !isText(quest.description)) return false;
        if (quest.content !== undefined && !isText(quest.content)) return false;

        return true;
    };

    const isValidSubchapter = sub => {
        if (!sub || typeof sub !== 'object' || Array.isArray(sub)) return false;
        if (!isText(sub.title) || !sub.title.trim()) return false;
        if (!Array.isArray(sub.quests)) return false;
        if (!sub.quests.every(isValidQuest)) return false;

        return true;
    };

    // Ancien format : liste directe de sous-chapitres
    if (data[0] && !Object.prototype.hasOwnProperty.call(data[0], 'subchapters')) {
        return data.every(sub => {
            if (!isValidSubchapter(sub)) return false;
            if (sub.region !== undefined && !isText(sub.region)) return false;

            if (sub.comments !== undefined && !Array.isArray(sub.comments)) return false;

            return true;
        });
    }

    // Nouveau format : chapitres principaux
    return data.every(main => {
        if (!main || typeof main !== 'object' || Array.isArray(main)) return false;
        if (!isText(main.title) || !main.title.trim()) return false;
        if (!Array.isArray(main.subchapters)) return false;
        if (!main.subchapters.every(isValidSubchapter)) return false;

        if (main.comments !== undefined) {
            if (!Array.isArray(main.comments)) return false;

            if (!main.comments.every(note =>
                note &&
                typeof note === 'object' &&
                !Array.isArray(note) &&
                (note.anchor === undefined || isText(note.anchor)) &&
                isText(note.text)
            )) return false;
        }

        return true;
    });
}
function renderArchonContent(content) {
    const lines = String(content || '').split('\n');
    const html = [];
    let passageMode = '';
    for (let i = 0;i < lines.length;) {
        const normalizedLine = lines[i].replace(/[\u00a0\u202f]/g, ' ').trim();
        if (!normalizedLine) {
            passageMode = '';
            html.push('<div class="archon-content-spacer"></div>');
            i++;
            continue;
        }
        const parts = lines[i].split(' / ');
        if (parts.length > 1) {
            const group = [];
            while (i < lines.length && lines[i].includes(' / ')) {
                group.push(lines[i].split(' / ').map(value => value.trim()));
                i++;
            }
            const splitSpeaker = value => {
                const match = String(value || '').match(/^([^:：]{1,35}?)\s*[：:]\s*(.*)$/);
                return match ? { speaker: match[1].trim(), text: match[2].trim() } : { speaker: '', text: String(value || '').trim() };
            };
            const initialChoiceCount = group[0].length;
            let nestedChoices = null;
            let labels;

            // Certaines lignes commencent par une réplique suivie de deux choix :
            // « Venti : ... / Yve : choix 1 / choix 2 ». Les lignes suivantes,
            // dont la première colonne est vide, sont alors communes aux deux branches.
            const hasLeadingDialogueAndTwoChoices =
                initialChoiceCount === 3 &&
                group.length > 1 &&
                group.slice(1).every(row =>
                    !String(row[0] || '').trim() && row.slice(1).some(value => String(value || '').trim())
                );

            if (hasLeadingDialogueAndTwoChoices) {
                const leading = splitSpeaker(group[0][0]);
                html.push(`<p class="archon-dialogue-line archon-content-dialogue">${leading.speaker ? `<strong class="archon-dialogue-speaker">${escapeHtml(leading.speaker)} :</strong> ` : ''}${escapeHtml(leading.text)}</p>`);
                labels = group[0].slice(1).map(value => splitSpeaker(value).text);
                const sharedLines = group.slice(1).flatMap(row => row.slice(1).filter(Boolean));
                nestedChoices = {
                    branchResponses: [
                        [group[0][1], ...sharedLines],
                        [group[0][2], ...sharedLines]
                    ]
                };
            }

            const nestedRowIndex = initialChoiceCount === 2
                ? group.findIndex((row, index) => index > 0 && row.length > initialChoiceCount)
                : -1;

            // Dans le format actuel, une troisième colonne apparue plus loin
            // signale un second choix dans la deuxième branche.
            if (!nestedChoices && nestedRowIndex > 0) {
                const nestedRow = group[nestedRowIndex];
                const sharedContinuation = !String(nestedRow[0] || '').trim()
                    ? nestedRow.slice(1).filter(Boolean)
                    : null;
                const nestedLabels = nestedRow.slice(1).map(value => splitSpeaker(value).text);
                if (sharedContinuation && sharedContinuation.length) {
                    // Une ligne à première colonne vide est une suite commune aux deux branches.
                    nestedChoices = {
                        firstBranch: group.slice(1, nestedRowIndex).map(row => row[0] || '').filter(Boolean),
                        secondBranch: group.slice(1, nestedRowIndex).map(row => row[1] || '').filter(Boolean),
                        sharedContinuation
                    };
                } else if (nestedLabels.length > 1 && nestedLabels.every(Boolean)) {
                    nestedChoices = {
                        firstBranch: group.slice(1).map(row => row[0] || '').filter(Boolean),
                        secondBranch: group.slice(1, nestedRowIndex).map(row => {
                            const value = row[1] || '';
                            if (!value || /^([^:：]{1,35}?)\s*[：:]/.test(value)) return value;
                            const parentSpeaker = String(row[0] || '').match(/^([^:：]{1,35}?)\s*[：:]/);
                            return parentSpeaker ? `${parentSpeaker[1].trim()} : ${value}` : value;
                        }).filter(Boolean),
                        nestedLabels,
                        nestedResponses: (() => {
                            const firstResponseRow = group[nestedRowIndex + 1];
                            const sharedResponse = firstResponseRow && !String(firstResponseRow[0] || '').trim()
                                ? firstResponseRow.slice(1).filter(Boolean)
                                : null;

                            return nestedLabels.map((_, choiceIndex) => {
                                // La réplique choisie par Yve doit apparaître avant la suite commune de Venti.
                                const selectedYveLine = nestedRow[choiceIndex + 1];
                                const selectedSpeaker = splitSpeaker(selectedYveLine);
                                const defaultSpeaker = splitSpeaker(nestedRow[1]).speaker;
                                const selectedLineWithSpeaker = selectedSpeaker.speaker || !defaultSpeaker
                                    ? selectedYveLine
                                    : `${defaultSpeaker} : ${selectedSpeaker.text}`;

                                if (sharedResponse && sharedResponse.length) {
                                    return [selectedLineWithSpeaker, ...sharedResponse].filter(Boolean);
                                }

                                const responseRow = group[nestedRowIndex + 1 + choiceIndex];
                                return [selectedLineWithSpeaker, ...(responseRow ? responseRow.slice(1).filter(Boolean) : [])].filter(Boolean);
                            });
                        })()
                    };
                }
            }

            labels = labels || group[0].map(value => splitSpeaker(value).text);
            const choiceData = nestedChoices || group;
            const nestedAttribute = nestedChoices ? ' data-text-choice-nested' : '';
            html.push(`<section class="archon-text-choice-group" data-text-choice-group${nestedAttribute}><p class="archon-text-choice-prompt">Choisissez une réponse :</p><div class="archon-dialogue-choices">${labels.map((label, index) => `<button type="button" class="archon-dialogue-choice" data-text-choice="${index}">${escapeHtml(label || `Réponse ${index + 1}`)}</button>`).join('')}</div><div class="archon-text-choice-result" hidden></div><script type="application/json" class="archon-text-choice-data">${JSON.stringify(choiceData).replace(/</g, '\\u003c')}</script></section>`);
            continue;
        }
        const remembranceMatch = normalizedLine.match(/^REMEMBRANCE\s*:\s*(.*)$/i);
        const narrationMatch = normalizedLine.match(/^(?:NARATION|NARRATION)\s*:\s*(.*)$/i);
        if (remembranceMatch) {
            passageMode = 'remembrance';
            html.push(`<div class="archon-remembrance-line"><span class="archon-remembrance-label">REMEMBRANCE</span>${remembranceMatch[1] ? `<span>${escapeHtml(remembranceMatch[1])}</span>` : ''}</div>`);
            i++;
            continue;
        }
        if (narrationMatch) {
            passageMode = 'narration';
            if (narrationMatch[1]) html.push(`<p class="archon-narration-line archon-marked-narration">${escapeHtml(narrationMatch[1])}</p>`);
            i++;
            continue;
        }
        const speakerMatch = normalizedLine.match(/^([^:：]{1,35}?)\s*[：:]\s*(.*)$/);
        if (speakerMatch) {
            html.push(`<p class="archon-dialogue-line archon-content-dialogue"><strong class="archon-dialogue-speaker">${escapeHtml(speakerMatch[1].trim())} :</strong> ${escapeHtml(speakerMatch[2])}</p>`);
            i++;
            continue;
        }
        // Les objectifs sont prioritaires : un passage REMEMBRANCE ne doit pas
        // masquer une consigne commençant par un verbe d'action.
        if (isLikelyActionObjective(normalizedLine)) {
            html.push(`<div class="archon-objective-line"><span class="archon-objective-label">Objectif</span><span>${escapeHtml(normalizedLine)}</span></div>`);
        } else if (passageMode === 'remembrance') {
            html.push(`<p class="archon-remembrance-line archon-remembrance-text"><span>${escapeHtml(normalizedLine)}</span></p>`);
        } else if (passageMode === 'narration') {
            html.push(`<p class="archon-narration-line archon-marked-narration">${escapeHtml(normalizedLine)}</p>`);
        } else {
            html.push(`<p class="archon-narration-line">${escapeHtml(lines[i])}</p>`);
        }
        i++;
    }
    return html.join('');
}

function renderArchonDialogueNode(node) {
    if (!node || typeof node !== 'object') return '';
    const line = node.text ? `<p class="archon-dialogue-line">${escapeHtml(node.speaker ? node.speaker + ' : ' : '')}${escapeHtml(node.text).replace(/\n/g, '<br>')}</p>` : '';
    const choices = Array.isArray(node.choices) && node.choices.length ? `<div class="archon-dialogue-choices">${node.choices.map((choice, i) => `<button type="button" class="archon-dialogue-choice" data-dialogue-choice="${i}">${escapeHtml(choice.label || 'Continuer')}</button>`).join('')}</div>` : '';
    return `${line}${choices}`;
}
function renderArchonDialogueTree(tree) {
    if (!tree || typeof tree !== 'object') return '';
    return `<section class="archon-interactive-dialogue">${renderArchonDialogueNode(tree)}</section>`;
}

// Lit et vérifie le dialogue interactif saisi dans l'éditeur de quête.
// Chaque choix peut contenir un objet « next » avec ses propres choix : les embranchements sont récursifs.
function parseArchonDialogueTreeEditor(value) {
    const raw = String(value || '').trim();
    if (!raw) return null;

    let tree;
    try {
        tree = JSON.parse(raw);
    } catch (e) {
        throw new Error('Dialogue interactif invalide : vérifie le JSON et la structure des choix.');
    }

    const validateNode = (node, path, depth = 0) => {
        if (!node || typeof node !== 'object' || Array.isArray(node)) {
            throw new Error(`${path} : le dialogue doit être un objet.`);
        }
        if (depth > 40) {
            throw new Error(`${path} : le dialogue comporte trop de niveaux.`);
        }

        ['speaker', 'text'].forEach(key => {
            if (node[key] !== undefined && typeof node[key] !== 'string') {
                throw new Error(`${path} : « ${key} » doit être du texte.`);
            }
        });

        if (node.choices !== undefined) {
            if (!Array.isArray(node.choices)) {
                throw new Error(`${path} : les choix doivent être un tableau.`);
            }

            node.choices.forEach((choice, i) => {
                const choicePath = `${path}, choix ${i + 1}`;
                if (!choice || typeof choice !== 'object' || Array.isArray(choice)) {
                    throw new Error(`${choicePath} : format incorrect.`);
                }
                if (choice.label !== undefined && typeof choice.label !== 'string') {
                    throw new Error(`${choicePath} : « label » doit être du texte.`);
                }
                if (choice.next !== undefined) {
                    validateNode(choice.next, `${choicePath}, suite`, depth + 1);
                }
            });
        }
    };

    validateNode(tree, 'Dialogue interactif');
    return tree;
}

function renderArchonQuests(grid) {
    grid.classList.remove('talents-view');
    const canEdit = isAdminMode();
    const query = (document.getElementById('archonSearch')?.value || '').trim().toLocaleLowerCase('fr');
    const editing = archonEditTarget !== null;
    let editor = '';
    if (editing && canEdit) {
        const t = archonEditTarget;
        let item = t.type === 'main' ? archonChapters[t.mi] : t.type === 'sub' ? archonChapters[t.mi]?.subchapters?.[t.si] : archonChapters[t.mi]?.subchapters?.[t.si]?.quests?.[t.qi];
        if (item) {
            const isMain = t.type === 'main';
            const isSub = t.type === 'sub';
            editor = `<section class="archon-editor">
                <h2>${isMain ? 'Modifier le chapitre principal' : isSub ? 'Modifier le sous-chapitre' : 'Modifier la quête'}</h2>
                <label>Titre<input id="archonEditTitle" type="text" value="${escapeHtml(item.title || '')}" maxlength="180"></label>
                ${t.type === 'quest' ? `<label>Description de la quête<textarea id="archonEditDescription" rows="3">${escapeHtml(item.description || '')}</textarea></label><label>Contenu (objectifs, dialogues, remarques… une ligne par paragraphe)<textarea id="archonEditContent" rows="16">${escapeHtml(item.content || '')}</textarea></label><label>Dialogue interactif (facultatif)<textarea id="archonEditDialogueTree" rows="12" spellcheck="false" placeholder='{"speaker":"Kaeya","text":"Que voulez-vous savoir ?","choices":[{"label":"Une première question","next":{"speaker":"Kaeya","text":"Voici la réponse.","choices":[{"label":"Poser une autre question","next":{"speaker":"Kaeya","text":"Voici une précision supplémentaire."}}]}}]}'>${item.dialogueTree ? escapeHtml(JSON.stringify(item.dialogueTree, null, 4)) : ''}</textarea></label><small class="admin-hint">Pour créer un choix dans un choix, ajoute « next » à ce choix, puis place un nouveau tableau « choices » dans cet objet. Tu peux imbriquer plusieurs niveaux (maximum 40).</small>` : ''}
                ${isMain && item.title === 'Introduction' ? `<label>Commentaires / annotations de l’introduction (modifiables et extensibles)<textarea id="archonEditComments" rows="8" placeholder="ANCRE : passage concerné&#10;COMMENTAIRE : ton commentaire…">${escapeHtml(formatArchonCommentsForEditor(item.comments))}</textarea><small class="admin-hint">Un bloc par commentaire. Tu peux modifier, supprimer ou en ajouter en séparant les blocs par une ligne vide.</small></label>` : ''}
                <div class="admin-actions"><button class="admin-btn primary" id="archonEditSave">💾 Enregistrer</button><button class="admin-btn" id="archonEditCancel">Annuler</button></div>
            </section>`;
        }
    }
    const mainCards = archonChapters.map((main, mi) => {
        const subCards = (main.subchapters || []).map((sub, si) => {
            const matches = (sub.quests || []).map((quest, qi) => ({ quest, qi })).filter(({ quest }) => !query || `${main.title} ${sub.title} ${quest.title} ${quest.description || ''} ${quest.content || ''}`.toLocaleLowerCase('fr').includes(query));
            if (query && !matches.length && !sub.title.toLocaleLowerCase('fr').includes(query) && !main.title.toLocaleLowerCase('fr').includes(query)) return '';
            return `<section class="archon-subchapter">
                <div class="archon-subchapter-head"><h3>${escapeHtml(sub.title || 'Sous-chapitre sans titre')}</h3>
                ${canEdit ? `<div class="archon-chapter-actions"><button class="admin-btn small" data-quest-add="${mi}:${si}">＋ Ajouter une quête</button><button class="admin-btn small" data-sub-edit="${mi}:${si}">✏️ Modifier</button><button class="admin-btn small" data-sub-delete="${mi}:${si}">🗑️ Supprimer</button></div>` : ''}</div>
                ${editing && canEdit && archonEditTarget.type === 'sub' && archonEditTarget.mi === mi && archonEditTarget.si === si ? editor : ''}
                <div class="archon-quest-list">${matches.map(({ quest, qi }) => `<article class="archon-quest-card"><div class="archon-quest-top"><span class="archon-number">${String(qi + 1).padStart(2, '0')}</span><div class="archon-quest-info"><h3>${escapeHtml(quest.title || 'Quête sans titre')}</h3>${quest.description ? `<p>${escapeHtml(quest.description)}</p>` : ''}</div></div><div class="archon-quest-actions"><button class="admin-btn primary small" data-quest-open="${mi}:${si}:${qi}">Lire la quête</button>${canEdit ? `<button class="admin-btn small" data-quest-edit="${mi}:${si}:${qi}">✏️ Modifier</button><button class="admin-btn small" data-quest-delete="${mi}:${si}:${qi}">🗑️</button>` : ''}</div>${editing && canEdit && archonEditTarget.type === 'quest' && archonEditTarget.mi === mi && archonEditTarget.si === si && archonEditTarget.qi === qi ? editor : ''}</article>`).join('') || '<p class="admin-hint">Aucune quête dans ce sous-chapitre.</p>'}</div>
            </section>`;
        }).join('');
        if (query && !subCards && !main.title.toLocaleLowerCase('fr').includes(query)) return '';
        const mainKey = String(main.id || `main-${mi}`);
        const isCollapsed = !query && collapsedArchonMainChapters.has(mainKey);
        return `<section class="archon-chapter${isCollapsed ? ' is-collapsed' : ''}"><div class="archon-chapter-head"><div class="archon-main-heading"><p class="archon-kicker">CHAPITRE PRINCIPAL</p><button type="button" class="archon-main-toggle" data-main-toggle="${mi}" aria-expanded="${!isCollapsed}" aria-controls="archon-main-content-${mi}"><span class="archon-main-chevron" aria-hidden="true">⌄</span><h2>${escapeHtml(main.title)}</h2></button></div><div class="archon-chapter-actions">${canEdit ? `<button class="admin-btn small" data-sub-add="${mi}">＋ Ajouter un sous-chapitre</button><button class="admin-btn small" data-main-edit="${mi}">✏️ Modifier le titre</button><button class="admin-btn small" data-main-delete="${mi}">🗑️ Supprimer</button>` : ''}</div></div><div class="archon-main-content" id="archon-main-content-${mi}" ${isCollapsed ? 'hidden' : ''}>${main.title === 'Introduction' && (main.comments || []).length ? `<section class="archon-comments archon-intro-comments"><h3>💬 Commentaires / annotations</h3>${main.comments.map(note => `<article class="archon-comment">${note.anchor ? `<p class="archon-comment-anchor">${escapeHtml(note.anchor)}</p>` : ''}<p>${escapeHtml(note.text).replace(/\n/g, '<br>')}</p></article>`).join('')}</section>` : ''}${editing && canEdit && archonEditTarget.type === 'main' && archonEditTarget.mi === mi ? editor : ''}<div class="archon-subchapters">${subCards || '<p class="admin-hint">Aucun sous-chapitre trouvé.</p>'}</div></div></section>`;
    }).join('');
    grid.innerHTML = `<div class="archon-page"><header class="archon-page-head"><div><p class="archon-kicker">ARCHIVES DE TEYVAT</p><h1>Quêtes d’Archons</h1><p>Retrouve les chapitres, les objectifs et les dialogues de ton aventure.</p></div><input id="archonSearch" class="archon-search" type="search" placeholder="Rechercher dans les chapitres, quêtes et dialogues…" value="${escapeHtml(query)}"></header><div class="archon-chapters-container">${mainCards || '<p class="archon-empty">Aucun chapitre trouvé. Ajoute un chapitre pour commencer.</p>'}</div><div class="archon-tools archon-tools-bottom">${canEdit ? `<button class="admin-btn primary" id="archonAddChapter">＋ Ajouter un chapitre principal</button><button class="admin-btn" id="archonDownloadData">⬇️ Télécharger data.js</button><button class="admin-btn" id="archonImportBtn">⬆️ Importer</button><input id="archonImportFile" type="file" accept=".json,application/json" hidden>` : ''}<button class="admin-btn" id="archonExport">⬇️ Exporter les quêtes</button></div></div>`;
    if (editing && grid.querySelector('.archon-editor')) requestAnimationFrame(() => grid.querySelector('.archon-editor')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    grid.querySelector('#archonSearch').addEventListener('input', () => { const value = grid.querySelector('#archonSearch').value; renderArchonQuests(grid); const input = grid.querySelector('#archonSearch'); input.focus(); input.setSelectionRange(value.length, value.length); });
    grid.querySelectorAll('[data-main-toggle]').forEach(button => button.addEventListener('click', () => {
        const mi = Number(button.dataset.mainToggle);
        const main = archonChapters[mi];
        if (!main) return;
        const key = String(main.id || `main-${mi}`);
        if (collapsedArchonMainChapters.has(key)) collapsedArchonMainChapters.delete(key);
        else collapsedArchonMainChapters.add(key);
        renderArchonQuests(grid);
    }));
    const addChapterBtn = grid.querySelector('#archonAddChapter');
    if (addChapterBtn) addChapterBtn.addEventListener('click', () => { const mi = archonChapters.length; archonChapters.push({ id: 'main-' + Date.now(), title: 'Nouveau chapitre', subchapters: [] }); archonEditTarget = { type: 'main', mi }; renderArchonQuests(grid); });
    grid.querySelector('#archonExport').addEventListener('click', exportArchonChapters);
    const downloadDataBtn = grid.querySelector('#archonDownloadData'); if (downloadDataBtn) downloadDataBtn.addEventListener('click', () => { try { if (!HAS_SOURCE) throw new Error('Source data.js indisponible'); downloadDataJs(); showToast('✅ data.js téléchargé avec les dernières modifications.', false, 6000); } catch (e) { showToast('❌ Erreur : ' + e.message, true, 6000); } });
    const importBtn = grid.querySelector('#archonImportBtn');
    const importFile = grid.querySelector('#archonImportFile');

    if (importBtn && importFile) {
        importBtn.addEventListener('click', () => importFile.click());
    }
    if (importFile) importFile.addEventListener('change', async e => {
        const file = e.target.files?.[0];
        if (!file) return;

        const isObject = value =>
            value !== null && typeof value === 'object' && !Array.isArray(value);

        const has = (obj, key) =>
            Object.prototype.hasOwnProperty.call(obj, key);

        const checkString = (obj, key, path, required = false) => {
            if (required && (typeof obj[key] !== 'string' || !obj[key].trim())) {
                throw new Error(`${path} : le champ « ${key} » est manquant ou vide.`);
            }
            if (obj[key] !== undefined && typeof obj[key] !== 'string') {
                throw new Error(`${path} : le champ « ${key} » doit être du texte.`);
            }
        };

        const validateComments = (comments, path) => {
            if (!Array.isArray(comments)) {
                throw new Error(`${path} : les commentaires doivent être un tableau.`);
            }

            comments.forEach((note, i) => {
                const p = `${path}, commentaire ${i + 1}`;
                if (!isObject(note)) throw new Error(`${p} : format incorrect.`);
                checkString(note, 'anchor', p);
                checkString(note, 'text', p, true);
            });
        };

        const validateDialogueNode = (node, path, depth = 0) => {
            if (!isObject(node)) {
                throw new Error(`${path} : le dialogue doit être un objet.`);
            }
            if (depth > 40) {
                throw new Error(`${path} : le dialogue comporte trop de niveaux.`);
            }

            checkString(node, 'speaker', path);
            checkString(node, 'text', path);

            if (node.choices !== undefined) {
                if (!Array.isArray(node.choices)) {
                    throw new Error(`${path} : les choix doivent être un tableau.`);
                }

                node.choices.forEach((choice, i) => {
                    const p = `${path}, choix ${i + 1}`;
                    if (!isObject(choice)) {
                        throw new Error(`${p} : format incorrect.`);
                    }
                    checkString(choice, 'label', p);

                    if (choice.next !== undefined) {
                        validateDialogueNode(choice.next, `${p}, suite`, depth + 1);
                    }
                });
            }
        };

        const validateQuest = (quest, path) => {
            if (!isObject(quest)) {
                throw new Error(`${path} : la quête doit être un objet.`);
            }

            checkString(quest, 'id', path);
            checkString(quest, 'title', path, true);
            checkString(quest, 'description', path);
            checkString(quest, 'content', path);

            if (quest.dialogueTree !== undefined) {
                validateDialogueNode(quest.dialogueTree, `${path}, dialogue interactif`);
            }
        };

        const validateSubchapter = (sub, path, legacy = false) => {
            if (!isObject(sub)) {
                throw new Error(`${path} : le sous-chapitre doit être un objet.`);
            }

            checkString(sub, 'id', path);
            checkString(sub, 'title', path, true);
            checkString(sub, 'description', path);

            if (legacy) checkString(sub, 'region', path);

            if (!Array.isArray(sub.quests)) {
                throw new Error(`${path} : la liste des quêtes est manquante ou invalide.`);
            }

            sub.quests.forEach((quest, i) =>
                validateQuest(quest, `${path}, quête ${i + 1}`)
            );

            if (sub.comments !== undefined) {
                validateComments(sub.comments, `${path}, commentaires`);
            }
        };

        const validateMainChapter = (main, i) => {
            const path = `Chapitre principal ${i + 1}`;

            if (!isObject(main)) {
                throw new Error(`${path} : format incorrect.`);
            }

            checkString(main, 'id', path);
            checkString(main, 'title', path, true);

            if (!Array.isArray(main.subchapters)) {
                throw new Error(`${path} : la liste des sous-chapitres est manquante ou invalide.`);
            }

            main.subchapters.forEach((sub, j) =>
                validateSubchapter(sub, `${path}, sous-chapitre ${j + 1}`)
            );

            if (main.comments !== undefined) {
                validateComments(main.comments, `${path}, commentaires`);
            }
        };

        try {
            const parsed = JSON.parse(await file.text());

            if (!Array.isArray(parsed)) {
                throw new Error('Le fichier doit contenir un tableau de chapitres.');
            }

            // Détection de l'ancien format.
            const isLegacy = parsed.length > 0 &&
                !has(parsed[0] || {}, 'subchapters');

            if (isLegacy) {
                parsed.forEach((sub, i) =>
                    validateSubchapter(sub, `Ancien format, élément ${i + 1}`, true)
                );
            } else {
                parsed.forEach(validateMainChapter);
            }

            // Conversion de l'ancien format, uniquement après validation.
            let importedChapters = parsed;

            if (isLegacy) {
                importedChapters = [];

                parsed.forEach(sub => {
                    const title = sub.id === 'chapter-introduction'
                        ? 'Introduction'
                        : (sub.region || 'Autres chapitres');

                    let main = importedChapters.find(chapter => chapter.title === title);

                    if (!main) {
                        main = {
                            id: 'main-' + Date.now() + '-' + importedChapters.length,
                            title,
                            subchapters: []
                        };
                        importedChapters.push(main);
                    }

                    if (title === 'Introduction' && sub.comments) {
                        main.comments = sub.comments;
                    }

                    const migratedSub = { ...sub };
                    delete migratedSub.region;
                    delete migratedSub.comments;

                    main.subchapters.push(migratedSub);
                });
            }

            if (!confirm('Remplacer toutes les quêtes actuelles par le contenu de ce fichier ?')) {
                return;
            }

            // Les données actuelles ne sont remplacées qu'après validation complète.
            archonChapters = importedChapters;
            archonEditTarget = null;

            await saveArchonChapters();
            renderArchonQuests(grid);

        } catch (err) {
            console.error('Erreur lors de l’import des quêtes :', err);
            showToast(
                '❌ Import refusé : ' + err.message,
                true,
                8000
            );
        } finally {
            importFile.value = '';
        }
    });

    grid.querySelectorAll('[data-sub-add]').forEach(b => b.addEventListener('click', () => { const mi = +b.dataset.subAdd; collapsedArchonMainChapters.delete(String(archonChapters[mi].id || `main-${mi}`)); const si = archonChapters[mi].subchapters.length; archonChapters[mi].subchapters.push({ id: 'sub-' + Date.now(), title: 'Nouveau sous-chapitre', quests: [] }); archonEditTarget = { type: 'sub', mi, si }; renderArchonQuests(grid); }));
    grid.querySelectorAll('[data-main-edit]').forEach(b => b.addEventListener('click', () => { const mi = +b.dataset.mainEdit; collapsedArchonMainChapters.delete(String(archonChapters[mi].id || `main-${mi}`)); archonEditTarget = { type: 'main', mi }; renderArchonQuests(grid); }));

    function askDeleteConfirmation(message) {
        return new Promise(resolve => {
            let finished = false;

            const finish = result => {
                if (finished) return;
                finished = true;
                document.removeEventListener('keydown', onKeyDown);
                overlay.remove();
                resolve(result);
            };

            // Ajout du style une seule fois
            if (!document.getElementById('archon-delete-style')) {
                const style = document.createElement('style');
                style.id = 'archon-delete-style';
                style.textContent = `
                .archon-delete-overlay {
                    position: fixed;
                    inset: 0;
                    z-index: 99999;
                    display: grid;
                    place-items: center;
                    padding: 20px;
                    background: rgba(0, 0, 0, 0.75);
                }

                .archon-delete-dialog {
                    width: min(420px, 100%);
                    padding: 25px;
                    border: 1px solid rgba(255,255,255,.15);
                    border-radius: 14px;
                    background: #252525;
                    color: white;
                    box-shadow: 0 15px 50px rgba(0,0,0,.5);
                    text-align: center;
                }

                .archon-delete-dialog h3 {
                    margin: 0 0 15px;
                }

                .archon-delete-dialog p {
                    margin: 0 0 25px;
                    color: #ccc;
                }

                .archon-delete-actions {
                    display: flex;
                    justify-content: center;
                    gap: 12px;
                }

                .archon-delete-actions button {
                    padding: 10px 20px;
                    border: 0;
                    border-radius: 7px;
                    cursor: pointer;
                    font-weight: 600;
                }

                .archon-delete-cancel {
                    background: #555;
                    color: white;
                }

                .archon-delete-confirm {
                    background: #b83b3b;
                    color: white;
                }

                .archon-delete-actions button:hover {
                    filter: brightness(1.15);
                }
            `;
                document.head.appendChild(style);
            }

            // Création de la fenêtre
            const overlay = document.createElement('div');
            overlay.className = 'archon-delete-overlay';

            const dialog = document.createElement('div');
            dialog.className = 'archon-delete-dialog';
            dialog.setAttribute('role', 'alertdialog');
            dialog.setAttribute('aria-modal', 'true');

            const title = document.createElement('h3');
            title.textContent = 'Confirmer la suppression';

            const text = document.createElement('p');
            text.textContent = message;

            const actions = document.createElement('div');
            actions.className = 'archon-delete-actions';

            const cancel = document.createElement('button');
            cancel.className = 'archon-delete-cancel';
            cancel.textContent = 'Annuler';

            const confirm = document.createElement('button');
            confirm.className = 'archon-delete-confirm';
            confirm.textContent = 'Supprimer';

            cancel.addEventListener('click', () => finish(false));
            confirm.addEventListener('click', () => finish(true));

            overlay.addEventListener('click', e => {
                if (e.target === overlay) finish(false);
            });

            function onKeyDown(e) {
                if (e.key === 'Escape') finish(false);
            }

            document.addEventListener('keydown', onKeyDown);

            actions.append(cancel, confirm);
            dialog.append(title, text, actions);
            overlay.appendChild(dialog);
            document.body.appendChild(overlay);

            cancel.focus();
        });
    }


    grid.querySelectorAll('[data-main-delete]').forEach(b => { b.addEventListener('click', async () => { const mi = +b.dataset.mainDelete; if (await askDeleteConfirmation('Supprimer ce chapitre principal et tous ses sous-chapitres et quêtes ?')) { archonChapters.splice(mi, 1); archonEditTarget = null; await saveArchonChapters(); renderArchonQuests(grid); } }); });
    grid.querySelectorAll('[data-sub-edit]').forEach(b => b.addEventListener('click', () => { const [mi, si] = b.dataset.subEdit.split(':').map(Number); archonEditTarget = { type: 'sub', mi, si }; renderArchonQuests(grid); }));
    grid.querySelectorAll('[data-sub-delete]').forEach(b => { b.addEventListener('click', async () => { const [mi, si] = b.dataset.subDelete.split(':').map(Number); if (await askDeleteConfirmation('Supprimer ce sous-chapitre et toutes ses quêtes ?')) { archonChapters[mi].subchapters.splice(si, 1); archonEditTarget = null; await saveArchonChapters(); renderArchonQuests(grid); } }); });
    grid.querySelectorAll('[data-quest-add]').forEach(b => b.addEventListener('click', () => { const [mi, si] = b.dataset.questAdd.split(':').map(Number); const qs = archonChapters[mi].subchapters[si].quests; qs.push({ id: 'quest-' + Date.now(), title: 'Nouvelle quête', description: '', content: '' }); archonEditTarget = { type: 'quest', mi, si, qi: qs.length - 1 }; renderArchonQuests(grid); }));
    grid.querySelectorAll('[data-quest-open]').forEach(b => b.addEventListener('click', () => { const [mi, si, qi] = b.dataset.questOpen.split(':').map(Number); const q = archonChapters[mi].subchapters[si].quests[qi]; const modal = document.getElementById('detailsModal'), body = document.getElementById('modalBody'); body.innerHTML = `<div class="archon-modal"><p class="archon-kicker">${escapeHtml(archonChapters[mi].title)} · ${escapeHtml(archonChapters[mi].subchapters[si].title)}</p><h2>${escapeHtml(q.title)}</h2>${q.description ? `<p>${escapeHtml(q.description)}</p>` : ''}<div class="archon-content">${renderArchonContent(q.content || '')}</div>${q.dialogueTree ? renderArchonDialogueTree(q.dialogueTree) : ''}</div>`; modal.querySelectorAll('[data-text-choice-group]').forEach(group => {
            const data = group.querySelector('.archon-text-choice-data');
            let variants = [];
            try { variants = JSON.parse(data.textContent || '[]'); } catch (e) {}
            const formatLines = lines => lines.map(value => {
                const raw = String(value || '').replace(/[\u00a0\u202f]/g, ' ').trim();
                const parsed = raw.match(/^([^:：]{1,50}?)\s*[：:]\s*(.*)$/);
                const speaker = parsed ? parsed[1].trim() : '';
                const dialogue = parsed ? parsed[2].trim() : raw;
                if (!dialogue) return '';
                return `<p class="archon-text-choice-result-line">${speaker ? `<strong class="archon-dialogue-speaker">${escapeHtml(speaker)} :</strong> ` : ''}${escapeHtml(dialogue)}</p>`;
            }).join('');

            if (group.hasAttribute('data-text-choice-nested')) {
                group.querySelectorAll('[data-text-choice]').forEach(button => button.addEventListener('click', () => {
                    const index = Number(button.dataset.textChoice);
                    const result = group.querySelector('.archon-text-choice-result');
                    const prompt = group.querySelector('.archon-text-choice-prompt');
                    const choices = group.querySelector('.archon-dialogue-choices');
                    result.hidden = false;
                    prompt.textContent = 'Votre réponse :';
                    choices.hidden = true;

                    if (Array.isArray(variants.branchResponses)) {
                        result.innerHTML = formatLines(variants.branchResponses[index] || []);
                        return;
                    }

                    if (index === 0) {
                        result.innerHTML = formatLines(variants.firstBranch || []);
                        return;
                    }

                    result.innerHTML = `${formatLines(variants.secondBranch || [])}<p class="archon-text-choice-prompt">Choisissez une réponse :</p><div class="archon-dialogue-choices archon-nested-text-choices">${(variants.nestedLabels || []).map((label, nestedIndex) => `<button type="button" class="archon-dialogue-choice" data-nested-choice="${nestedIndex}">${escapeHtml(label)}</button>`).join('')}</div><div class="archon-text-choice-result archon-nested-text-result" hidden></div>`;
                    const nestedChoices = result.querySelector('.archon-nested-text-choices');
                    const nestedResult = result.querySelector('.archon-nested-text-result');
                    result.querySelectorAll('[data-nested-choice]').forEach(nestedButton => nestedButton.addEventListener('click', () => {
                        const nestedIndex = Number(nestedButton.dataset.nestedChoice);
                        nestedChoices.hidden = true;
                        nestedResult.hidden = false;
                        nestedResult.innerHTML = formatLines((variants.nestedResponses || [])[nestedIndex] || []);
                    }));
                }));
                return;
            }

            group.querySelectorAll('[data-text-choice]').forEach(button => button.addEventListener('click', () => {
                const index = Number(button.dataset.textChoice), result = group.querySelector('.archon-text-choice-result');
                result.hidden = false;
                const seen = new Set();
                result.innerHTML = variants.map(line => {
                    const raw = String(line[Math.min(index, line.length - 1)] || '').replace(/[\u00a0\u202f]/g, ' ').trim();
                    const original = String(line[0] || '').replace(/[\u00a0\u202f]/g, ' ').trim();
                    const parsed = raw.match(/^([^:：]{1,50}?)\s*[：:]\s*(.*)$/);
                    const originalParsed = original.match(/^([^:：]{1,50}?)\s*[：:]\s*(.*)$/);
                    const speaker = parsed ? parsed[1].trim() : (originalParsed ? originalParsed[1].trim() : '');
                    const dialogue = parsed ? parsed[2].trim() : raw;
                    const key = (speaker + '|' + dialogue).replace(/\s+/g, ' ').toLocaleLowerCase('fr');
                    if (!dialogue || seen.has(key)) return '';
                    seen.add(key);
                    return `<p class="archon-text-choice-result-line">${speaker ? `<strong class="archon-dialogue-speaker">${escapeHtml(speaker)} :</strong> ` : ''}${escapeHtml(dialogue)}</p>`;
                }).join('');
                group.querySelector('.archon-text-choice-prompt').textContent = 'Votre réponse :';
                group.querySelector('.archon-dialogue-choices').hidden = true;
            }));
        });
        modal.querySelectorAll('.archon-interactive-dialogue').forEach(box => { let currentNode = q.dialogueTree; box.addEventListener('click', ev => { const btn = ev.target.closest('[data-dialogue-choice]'); if (!btn) return; const next = currentNode.choices?.[Number(btn.dataset.dialogueChoice)]?.next; if (!next) return; currentNode = next; box.innerHTML = renderArchonDialogueNode(currentNode); }); }); modal.classList.add('open'); }));
    grid.querySelectorAll('[data-quest-edit]').forEach(b => b.addEventListener('click', () => { const [mi, si, qi] = b.dataset.questEdit.split(':').map(Number); archonEditTarget = { type: 'quest', mi, si, qi }; renderArchonQuests(grid); }));
    grid.querySelectorAll('[data-quest-delete]').forEach(b => { b.addEventListener('click', async () => { const [mi, si, qi] = b.dataset.questDelete.split(':').map(Number); if (await askDeleteConfirmation('Supprimer cette quête ?')) { archonChapters[mi].subchapters[si].quests.splice(qi, 1); await saveArchonChapters(); renderArchonQuests(grid); } }); });
    if (editing && grid.querySelector('#archonEditSave')) {
        grid.querySelector('#archonEditCancel').addEventListener('click', () => {
            archonEditTarget = null;
            renderArchonQuests(grid);
        });

        grid.querySelector('#archonEditSave').addEventListener('click', async () => {
            const t = archonEditTarget;
            const item = t.type === 'main'
                ? archonChapters[t.mi]
                : t.type === 'sub'
                    ? archonChapters[t.mi].subchapters[t.si]
                    : archonChapters[t.mi].subchapters[t.si].quests[t.qi];

            let dialogueTree = null;
            if (t.type === 'quest') {
                try {
                    dialogueTree = parseArchonDialogueTreeEditor(
                        grid.querySelector('#archonEditDialogueTree')?.value || ''
                    );
                } catch (e) {
                    alert(e.message);
                    return;
                }
            }

            item.title = grid.querySelector('#archonEditTitle').value.trim() || 'Sans titre';

            if (t.type === 'quest') {
                item.description = grid.querySelector('#archonEditDescription').value;
                item.content = grid.querySelector('#archonEditContent').value;
                const dialogueTree = parseArchonDialogueTreeEditor(
                    grid.querySelector('#archonEditDialogueTree')?.value || ''
                );

                if (dialogueTree) {
                    item.dialogueTree = dialogueTree;
                } else {
                    delete item.dialogueTree;
                }
            }

            if (t.type === 'main' && item.title === 'Introduction') {
                item.comments = parseArchonCommentsFromEditor(grid.querySelector('#archonEditComments')?.value || '');
            } else if (t.type === 'main') {
                delete item.comments;
            }

            archonEditTarget = null;
            await saveArchonChapters();
            renderArchonQuests(grid);
        });
    }
}

function normalizeArtifactSetName(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr').replace(/[^a-z0-9]/g, '');
}

function cleanArtifactSetName(value) {
    return String(value || '').replace(/\s*:\s*/g, ' ').replace(/[\s:;,.]+$/g, '').trim();
}

function renderArtifactSets(grid) {
    const artifacts = LOCAL_GENSHIN_DATA.artifacts || [];
    const groups = new Map();
    artifacts.forEach(item => {
        if (!item || !item.name || item.name === 'Non renseigné' || !item.set) return;
        const key = normalizeArtifactSetName(item.set);
        if (!key) return;
        if (!groups.has(key)) groups.set(key, { name: cleanArtifactSetName(item.set), pieces: [], nameCounts: new Map() });
        const group = groups.get(key);
        group.pieces.push(item);
        const candidate = cleanArtifactSetName(item.set);
        group.nameCounts.set(candidate, (group.nameCounts.get(candidate) || 0) + 1);
    });

    const search = (document.getElementById('searchBox') || document.getElementById('searchInput'))?.value?.trim().toLocaleLowerCase('fr') || '';
    groups.forEach(group => {
        group.name = [...group.nameCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]?.[0] || group.name;
    });
    const sortedGroups = [...groups.values()]
        .filter(group => !search || group.name.toLocaleLowerCase('fr').includes(search) || group.pieces.some(piece => piece.name.toLocaleLowerCase('fr').includes(search)))
        .sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));

    grid.innerHTML = '';
    grid.classList.add('artifact-sets-grid');
    if (!sortedGroups.length) {
        grid.innerHTML = '<p class="artifact-empty">Aucun set d’artéfacts trouvé.</p>';
        return;
    }

    sortedGroups.forEach(group => {
        const five = group.pieces.filter(piece => Number(piece.rarity) === 5).length;
        const four = group.pieces.filter(piece => Number(piece.rarity) === 4).length;
        const cover = group.pieces.find(piece => Number(piece.rarity) === 5) || group.pieces[0];
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'artifact-set-card';
        card.innerHTML = `
            <img src="${escapeHtml(cover.icon || '')}" alt="" loading="lazy">
            <span class="artifact-set-card-info">
                <strong>${escapeHtml(group.name)}</strong>
                <span><b class="artifact-rarity-five">★★★★★</b> ${five}/5 pièces <i>·</i> <b class="artifact-rarity-four">★★★★</b> ${four}/5 pièces</span>
            </span>
            <span class="artifact-set-chevron" aria-hidden="true">›</span>`;
        card.addEventListener('click', () => openArtifactSet(group));
        grid.appendChild(card);
    });
}

function openArtifactSet(group) {
    const modal = document.getElementById('detailsModal');
    const body = document.getElementById('modalBody');
    if (!modal || !body) return;
    const pieceTypes = ['Fleur de la vie', 'Plume de la mort', 'Sables du temps', 'Coupe d’éonothème', 'Diadème de Logos'];
    const rarityMarkup = (rarity, label, className) => {
        const pieces = pieceTypes.map(type => {
            const item = group.pieces.find(piece => Number(piece.rarity) === rarity && normalizeArtifactSetName(piece.type) === normalizeArtifactSetName(type));
            return `<article class="artifact-piece-card ${item ? '' : 'is-missing'}">
                ${item ? `<img src="${escapeHtml(item.icon || '')}" alt="${escapeHtml(item.name)}" loading="lazy">` : '<div class="artifact-piece-placeholder">?</div>'}
                <div class="artifact-piece-info"><span class="artifact-piece-type">${escapeHtml(type)}</span>
                ${item ? `<strong>${escapeHtml(item.name)}</strong><details><summary>Voir la description</summary><p>${sanitizeHtml(item.description || 'Aucune description disponible.')}</p></details>` : '<span class="artifact-piece-missing">Pièce non renseignée</span>'}</div>
            </article>`;
        }).join('');
        return `<section class="artifact-rarity-section"><h3 class="${className}">${label}</h3><div class="artifact-pieces-grid">${pieces}</div></section>`;
    };
    const representative = group.pieces.find(piece => piece.effect) || group.pieces[0];
    body.innerHTML = `<div class="artifact-set-detail"><p class="artifact-detail-kicker">SET D’ARTÉFACTS</p><h2>${escapeHtml(group.name)}</h2>
        ${representative?.effect ? `<div class="artifact-set-effect"><h3>Bonus du set</h3><p>${sanitizeHtml(representative.effect)}</p></div>` : ''}
        ${rarityMarkup(5, '★★★★★ 5 étoiles', 'artifact-rarity-five')}
        ${rarityMarkup(4, '★★★★ 4 étoiles', 'artifact-rarity-four')}
    </div>`;
    modal.classList.add('open');
}

function render() {
    const grid = document.getElementById('mainGrid');
    if (!grid) return;
    const mainContent = document.querySelector('.main-content');
    if (mainContent) mainContent.classList.toggle('archon-fullscreen', currentTab === 'archonQuests');
    renderSyncBanner();
    if (currentTab === 'admin' && !isAdminMode()) currentTab = 'characters';
    const controls = document.getElementById('controlsContainer');
    if (controls) controls.style.display = (currentTab === 'admin') ? 'none' : 'flex';

    grid.innerHTML = '';

    // --- VUE ADMINISTRATEUR ---
    if (currentTab === 'admin') {
        renderAdmin(grid);
        return;
    }
    if (currentTab === 'archonQuests') {
        if (controls) controls.style.display = 'none';
        renderArchonQuests(grid);
        return;
    }
    if (currentTab === 'artifacts') {
        grid.classList.remove('talents-view');
        const rarityFilters = document.getElementById('rarityFilters');
        if (rarityFilters) rarityFilters.style.display = 'none';
        renderArtifactSets(grid);
        return;
    }
    const rarityFilters = document.getElementById('rarityFilters');
    if (rarityFilters) rarityFilters.style.display = 'flex';
    grid.classList.remove('artifact-sets-grid');

    // --- VUES D'ORIGINE DU SITE ---
    if (currentTab === 'talents' || currentTab === 'constellations') {
        grid.classList.add('talents-view');
    } else {
        grid.classList.remove('talents-view');
    }

    let dataSource = (currentTab === 'talents' || currentTab === 'constellations') ? 'characters' : currentTab;
    if (!LOCAL_GENSHIN_DATA || !LOCAL_GENSHIN_DATA[dataSource]) return;

    let filtered = [...LOCAL_GENSHIN_DATA[dataSource]];

    // Récupération dynamique et directe de la valeur de recherche depuis le DOM
    const searchInputElem = document.getElementById('searchBox') || document.getElementById('searchInput');
    const searchQuery = searchInputElem ? searchInputElem.value.toLowerCase().trim() : '';

    if (searchQuery) {
        filtered = filtered.filter(item => item.name && item.name.toLowerCase().includes(searchQuery));
    }

    if (currentRarityFilter !== 'all') {
        filtered = filtered.filter(item => item.rarity === parseInt(currentRarityFilter));
    }

    if ((currentTab === 'characters' || currentTab === 'talents' || currentTab === 'constellations') && currentElementFilter !== 'all') {
        filtered = filtered.filter(char => {
            return getCharacterElement(char) === currentElementFilter;
        });
    }

    if (currentTab === 'weapons' && currentWeaponTypeFilter !== 'all') {
        filtered = filtered.filter(weapon => weapon.type === currentWeaponTypeFilter);
    }

    if (currentTab === 'characters' && currentWeaponTypeFilter !== 'all') {
        filtered = filtered.filter(char => char.weapon === currentWeaponTypeFilter);
    }

    filtered.sort((a, b) => {
        const nameA = a.name || '';
        const nameB = b.name || '';
        return alphaDirection === 'asc' ? nameA.localeCompare(nameB) : nameB.localeCompare(nameA);
    });

    filtered.forEach(item => {
        const card = document.createElement('div');
        card.className = `card stars-${item.rarity || 3}`;
        if (currentTab === 'characters' || currentTab === 'talents' || currentTab === 'constellations') card.setAttribute('data-owner-key', itemKey('characters', item));

        if (currentTab === 'characters') {
            if (!item.name || item.name === 'Non renseigné') {
                card.style.display = 'none';
                return;
            } else {
                card.style.display = 'block';
            }

            const elementValue = getCharacterElement(item);
            card.innerHTML = `
                <div class="media-container">
                    <img src="${escapeHtml(item.icon || '')}" class="item-thumb" alt="${escapeHtml(item.name || '')}">
                    <span class="badge" style="background-color: var(--input-bg)">${escapeHtml(elementValue || '')}</span>
                </div>
                <h3 style="font-size:1.1rem; margin:10px 0 5px 0;">${escapeHtml(item.name || '')}</h3>
                <div class="details">
                    <p style="margin:0; color:#aaa; font-size:0.9rem;">${escapeHtml(item.weapon || '')}</p>
                    <p style="margin:5px 0 0 0; color: var(--rarity-5);">${item.rarity ? '★'.repeat(item.rarity) : ''}</p>
                </div>
            `;
            card.addEventListener('click', () => openDetails(item, 'characters'));
        }
        else if (currentTab === 'weapons') {
            if (!item.name || item.name === 'Non renseigné') {
                card.style.display = 'none';
                return;
            } else {
                card.style.display = 'block';
            }

            card.innerHTML = `
                <div class="media-container">
                    <img src="${escapeHtml(item.icon || '')}" class="item-thumb" alt="${escapeHtml(item.name || '')}">
                    <span class="badge" style="background-color:#111">${escapeHtml(item.type || '')}</span>
                </div>
                <h3 style="font-size:1.1rem; margin:10px 0 5px 0;">${escapeHtml(item.name || '')}</h3>
                <div class="details">
                    <p style="margin:5px 0 0 0; color: var(--rarity-5);">${'★'.repeat(item.rarity || 3)}</p>
                </div>
            `;
            card.addEventListener('click', () => openDetails(item, 'weapons'));
        }
        else if (currentTab === 'talents') {
            const hasTalents = (item.normale && item.normale !== 'Non renseigné') ||
                (item.compétence && item.compétence !== 'Non renseigné') ||
                (item.ultime && item.ultime !== 'Non renseigné');

            if (!hasTalents) {
                card.style.display = 'none';
                return;
            } else {
                card.style.display = 'block';
            }

            const elementValue = getCharacterElement(item);
            let cardHTML = `
                <div class="media-container">
                    <img src="${escapeHtml(item.icon || '')}" class="item-thumb" alt="${escapeHtml(item.name || '')}">
                    <span class="badge" style="background-color: var(--input-bg)">${escapeHtml(elementValue || '')}</span>
                </div>
                <h3 style="font-size:1.2rem; margin:10px 0 5px 0; color: var(--primary-color);">${escapeHtml(item.name || '')}</h3>
            `;

            if (item.normale && item.normale !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">⚔️ Attaque Normale : ${sanitizeHtml(item.normale)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.desc || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.compétence && item.compétence !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">🌀 Compétence élémentaire (E) : ${sanitizeHtml(item.compétence)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.compdesc || 'Aucune description disponible.')}</p>
                        ${item.infocomp ? `<p class="talent-lore">${sanitizeHtml(item.infocomp)}</p>` : ''}
                    </div>
                `;
            }

            if (item.ultime && item.ultime !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">💥 Déchaînement élémentaire (Q) : ${sanitizeHtml(item.ultime)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.ultdesc || 'Aucune description disponible.')}</p>
                        ${item.infoult ? `<p class="talent-lore">${sanitizeHtml(item.infoult)}</p>` : ''}
                    </div>
                `;
            }

            if (item.élévation1 && item.élévation1 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">💥 Aptitude d'élévation n°1 : ${sanitizeHtml(item.élévation1)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.elevdesc1 || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.élévation2 && item.élévation2 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">💥 Aptitude d'élévation n°2 : ${sanitizeHtml(item.élévation2)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.elevdesc2 || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.passive1 && item.passive1 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">💥 Aptitude passive n°1 : ${sanitizeHtml(item.passive1)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.passdesc1 || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.passive2 && item.passive2 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">💥 Aptitude passive n°2 : ${sanitizeHtml(item.passive2)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.passdesc2 || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.supplémentaire && item.supplémentaire !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">💥 Aptitude supplémentaire : ${sanitizeHtml(item.supplémentaire)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.suppdesc || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            card.innerHTML = cardHTML;
            card.addEventListener('click', () => openDetails(item, 'characters'));
        }

        else if (currentTab === 'constellations') {
            const hasConstellations = item.c1 && item.c1 !== 'Non renseigné';

            if (!hasConstellations) {
                card.style.display = 'none';
                return;
            } else {
                card.style.display = 'block';
            }

            const elementValue = getCharacterElement(item);
            let cardHTML = `
                <div class="media-container">
                    <img src="${escapeHtml(item.icon || '')}" class="item-thumb" alt="${escapeHtml(item.name || '')}">
                    <span class="badge" style="background-color: var(--input-bg)">${escapeHtml(elementValue || '')}</span>
                </div>
                <h3 style="font-size:1.2rem; margin:10px 0 5px 0; color: var(--primary-color);">${escapeHtml(item.name || '')}</h3>
            `;

            if (item.c1 && item.c1 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">🌟 Constellation Niv.1 : ${sanitizeHtml(item.c1)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.c1desc || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.c2 && item.c2 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">🌟 Constellation Niv.2 : ${sanitizeHtml(item.c2)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.c2desc || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.c3 && item.c3 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">🌟 Constellation Niv.3 : ${sanitizeHtml(item.c3)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.c3desc || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.c4 && item.c4 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">🌟 Constellation Niv.4 : ${sanitizeHtml(item.c4)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.c4desc || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.c5 && item.c5 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">🌟 Constellation Niv.5 : ${sanitizeHtml(item.c5)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.c5desc || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            if (item.c6 && item.c6 !== 'Non renseigné') {
                cardHTML += `
                    <div class="talent-box">
                        <div class="talent-name">🌟 Constellation Niv.6 : ${sanitizeHtml(item.c6)}</div>
                        <p class="talent-desc">${sanitizeHtml(item.c6desc || 'Aucune description disponible.')}</p>
                    </div>
                `;
            }

            card.innerHTML = cardHTML;
            card.addEventListener('click', () => openDetails(item, 'characters'));
        }

        else if (currentTab === 'artifacts') {
            if (!item.name || item.name === 'Non renseigné') {
                card.style.display = 'none';
                return;
            } else {
                card.style.display = 'block';
            }

            card.innerHTML = `
                <div class="media-container">
                    <img src="${escapeHtml(item.icon || '')}" class="item-thumb" alt="${escapeHtml(item.name || '')}">
                    <span class="badge" style="background-color:#111">${escapeHtml(item.type || '')}</span>
                </div>
                <h3 style="font-size:1.1rem; margin:10px 0 5px 0;">${escapeHtml(item.name || '')}</h3>
                <div class="details">
                    <p style="margin:5px 0 0 0; color: var(--rarity-5);">${'★'.repeat(item.rarity || 3)}</p>
                </div>
            `;
            card.addEventListener('click', () => openDetails(item, 'artifacts'));
        }
        grid.appendChild(card);
    });
}

function openDetails(item, type) {
    const modal = document.getElementById('detailsModal');
    const body = document.getElementById('modalBody');
    if (!modal || !body) return;
    if (type === 'characters') body.setAttribute('data-owner-key', itemKey('characters', item));
    else body.removeAttribute('data-owner-key');

    let htmlContent = '';

    if (type === 'characters') {
        const elementValue = getCharacterElement(item);
        htmlContent = `
            <div class="modal-header">
                <img src="${escapeHtml(item.icon || '')}" class="modal-img">
                <div class="modal-title">
                    <h2>${escapeHtml(item.name || '')}</h2>
                    <p>${'★'.repeat(item.rarity || 5)} | Élément : <strong>${escapeHtml(elementValue || 'Inconnu')}</strong> | Arme : <strong>${escapeHtml(item.weapon || 'Inconnue')}</strong> | Élévation : <strong>${escapeHtml(item.elevation || 'N/A')}</strong></p>
                    <p style="font-style: italic; color: #aaa;">"${escapeHtml(item.description || '')}"</p>
                </div>
            </div>
            <div class="section-title">📊 Fiche d'Identité</div>
            <div class="substat-grid">
                <div><strong>Région :</strong> ${escapeHtml(item.nation || 'Inconnue')}</div>
                <div><strong>Affiliation :</strong> ${escapeHtml(item.affiliation || 'Aucune')}</div>
                <div><strong>Constellation :</strong> ${escapeHtml(item.constellation || 'Inconnue')}</div>
                <div><strong>Anniversaire :</strong> ${escapeHtml(item.anniversaire || 'Inconnu')}</div>
            </div>
        `;
    } else if (type === 'weapons') {
        htmlContent = `
            <div class="modal-header">
                <img src="${escapeHtml(item.icon || '')}" class="modal-img">
                <div class="modal-title">
                    <h2>${escapeHtml(item.name || '')}</h2>
                    <p>${'★'.repeat(item.rarity || 3)} | Catégorie : <strong>${escapeHtml(item.type || 'Inconnue')}</strong> | Stat. principale : <strong>${escapeHtml(item.main || 'N/A')}</strong> | Stat. secondaire : <strong>${escapeHtml(item.sub || 'N/A')}</strong></p>
                </div>
            </div>
            <div class="section-title">📊 Propriétés Légendaires</div>
            <div class="substat-grid">
                <div><strong>Rareté :</strong> ${escapeHtml(item.rarity || 3)} Étoiles</div>
                <div><strong>Disponibilité :</strong> ${escapeHtml(item.obtention || 'Inconnue')}</div>
            </div>
            <div class="section-title">📊 Description</div>
            <div class="substat-grid">
                <div style="display: flex; flex-direction: column; align-items: flex-start; gap: 8px;" class="weapon-effect-box">
                    <div class="talent-name">${sanitizeHtml(item.names || 'Non renseigné')}</div>
                    <p class="talent-desc">${sanitizeHtml(item.effect || 'Aucune description disponible.')}</p>
                    <p style="font-style: italic; color: #aaa;">"${sanitizeHtml(item.description || '')}"</p>
                </div>
            </div>
        `;
    } else {
        htmlContent = `
            <div class="modal-header">
                <img src="${escapeHtml(item.icon || '')}" class="modal-img">
                <div class="modal-title">
                    <h2>${escapeHtml(item.name || '')}</h2>
                    <p>${'★'.repeat(item.rarity || 3)} | Catégorie : <strong>${escapeHtml(item.type || 'Inconnue')}</strong></p>
                </div>
            </div>
            <div class="section-title">📊 Propriétés Légendaires</div>
            <div class="substat-grid">
                <div><strong>Rareté :</strong> ${escapeHtml(item.rarity || 3)} Étoiles</div>
                <div><strong>Disponibilité :</strong> ${escapeHtml(item.obtention || 'Inconnue')}</div>
            </div>
            <div class="section-title">📊 Description</div>
            <div class="substat-grid">
                <div style="display: flex; flex-direction: column; align-items: flex-start; gap: 8px;" class="weapon-effect-box">
                    <div class="talent-name">${sanitizeHtml(item.set || 'Non renseigné')}</div>
                    <p class="talent-desc">${sanitizeHtml(item.effect || 'Aucune description disponible.')}</p>
                    <p style="font-style: italic; color: #aaa;">"${sanitizeHtml(item.description || '')}"</p>
                </div>
            </div>
        `;
    }

    body.innerHTML = htmlContent;
    modal.classList.add('open');
}

function resetFilters() {
    currentElementFilter = 'all';
    currentWeaponTypeFilter = 'all';
    currentRarityFilter = 'all';
    const searchBox = document.getElementById('searchBox') || document.getElementById('searchInput');
    if (searchBox) searchBox.value = '';

    document.querySelectorAll('.filter-btn').forEach(btn => {
        if (btn.getAttribute('data-element') === 'all' ||
            btn.getAttribute('data-weapon-type') === 'all' ||
            btn.getAttribute('data-rarity') === 'all') {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });
}

function setupControls() {
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('.tab-btn').forEach(t => t.classList.remove('active'));
            e.target.classList.add('active');
            currentTab = e.target.getAttribute('data-tab');
            window.scrollTo({ top: 0 });   // on revient en haut (bandeau de publication, nouvel élément…)

            const elemFilters = document.getElementById('elementFilters');
            const weaponFilters = document.getElementById('weaponTypeFilters');
            const btnRarity3 = document.getElementById('btnRarity3');

            if (currentTab === 'characters' || currentTab === 'talents' || currentTab === 'constellations') {
                if (elemFilters) elemFilters.style.display = 'flex';
                if (weaponFilters) weaponFilters.style.display = (currentTab === 'characters') ? 'flex' : 'none';
            } else if (currentTab === 'weapons') {
                if (elemFilters) elemFilters.style.display = 'none';
                if (weaponFilters) weaponFilters.style.display = 'flex';
            } else if (currentTab === 'artifacts') {
                if (elemFilters) elemFilters.style.display = 'none';
                if (weaponFilters) weaponFilters.style.display = 'none';
            } else if (currentTab === 'admin' || currentTab === 'archonQuests') {
                if (elemFilters) elemFilters.style.display = 'none';
                if (weaponFilters) weaponFilters.style.display = 'none';
            } else {
                if (elemFilters) elemFilters.style.display = 'none';
                if (weaponFilters) weaponFilters.style.display = 'none';
            }

            if (btnRarity3) {
                if (currentTab === 'weapons') {
                    btnRarity3.style.display = 'inline-block';
                } else {
                    btnRarity3.style.display = 'none';
                }
            }

            resetFilters();
            render();
        });
    });

    // Écouteur de recherche robuste (gère searchBox et searchInput)
    const searchBox = document.getElementById('searchBox') || document.getElementById('searchInput');
    if (searchBox) {
        searchBox.addEventListener('input', () => {
            render();
        });
    }

    const sortAlphaBtn = document.getElementById('sortAlphaBtn');
    if (sortAlphaBtn) {
        sortAlphaBtn.addEventListener('click', () => {
            alphaDirection = (alphaDirection === 'asc') ? 'desc' : 'asc';
            sortAlphaBtn.innerText = `Tri : ${alphaDirection === 'asc' ? 'A-Z' : 'Z-A'}`;
            render();
        });
    }

    document.querySelectorAll('#rarityFilters .filter-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('#rarityFilters .filter-btn').forEach(b => b.classList.remove('active'));
            e.target.classList.add('active');
            currentRarityFilter = e.target.getAttribute('data-rarity');
            render();
        });
    });

    document.querySelectorAll('#elementFilters .filter-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('#elementFilters .filter-btn').forEach(b => b.classList.remove('active'));
            e.target.classList.add('active');
            currentElementFilter = e.target.getAttribute('data-element');
            render();
        });
    });

    document.querySelectorAll('#weaponTypeFilters .filter-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('#weaponTypeFilters .filter-btn').forEach(b => b.classList.remove('active'));
            e.target.classList.add('active');
            currentWeaponTypeFilter = e.target.getAttribute('data-weapon-type');
            render();
        });
    });

    const closeModal = document.getElementById('closeModal');
    if (closeModal) {
        closeModal.addEventListener('click', () => {
            const modal = document.getElementById('detailsModal');
            if (modal) modal.classList.remove('open');
        });
    }

    window.addEventListener('click', (e) => {
        const modal = document.getElementById('detailsModal');
        if (modal && e.target === modal) modal.classList.remove('open');
    });
}

// Initialisation sécurisée
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        setupControls();
        render();
        startLiveWatch();
    });
} else {
    setupControls();
    render();
    startLiveWatch();
}
