const SHEET_ID = '1qGOW2QyCU5q9IEplIIGzHcf0cQhwazm2qYP_bpqBhM4';
const SHEET_NAME = 'MTG';

let sheetCollection = new Map();

const sheetLoadingPhrases = [
    'Invocando el grimorio de la colección de Kamikaze...',
    'Sacando hechizos de Google Sheets de Kamikaze...',
    'Buscando cartas raras en la colección de Kamikaze...',
    'Preparando la sintonía entre mazo y colección de Kamikaze...',
];

const comparePhrases = [
    'Midiendo el poder del mazo contra Kamikaze...',
    'Forjando la comparativa en el horno del multiverso...',
    'Contando cartas como si fueran maná...',
    'Escaneando el mazo frente a la colección de Kamikaze...',
];

function normalizeName(value) {
    return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}
 
const scryfallCache = new Map();

function getRandomPhrase(list) {
    return list[Math.floor(Math.random() * list.length)];
}

function setProgressText(message) {
    document.getElementById('progress-text').textContent = message;
}

function normalizeScryfallName(name) {
    return normalizeName(name).replace(/"/g, '');
}

async function fetchScryfallCard(cardName) {
    const key = normalizeScryfallName(cardName);
    if (scryfallCache.has(key)) return scryfallCache.get(key);

    const exactUrl = `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(cardName)}`;
    let response = await fetch(exactUrl);
    if (!response.ok) {
        const searchUrl = `https://api.scryfall.com/cards/search?q=${encodeURIComponent(cardName)}`;
        response = await fetch(searchUrl);
    }

    if (!response.ok) {
        const result = { imageUrl: '', price: null };
        scryfallCache.set(key, result);
        return result;
    }

    const data = await response.json();
    const card = data.object === 'list' ? data.data?.[0] : data;
    const imageUrl = card?.image_uris?.small || card?.card_faces?.[0]?.image_uris?.small || '';
    const price = card?.prices?.usd || card?.prices?.usd_foil || card?.prices?.eur || null;
    const result = { imageUrl, price };
    scryfallCache.set(key, result);
    return result;
}

async function enrichCardsWithScryfall(cards) {
    setProgressText('Consultando Scryfall para miniaturas y precios...');
    await Promise.all(cards.map(async card => {
        const info = await fetchScryfallCard(card.name);
        card.imageUrl = info.imageUrl;
        card.price = info.price;
    }));
}

function toggleCompareProgress(show) {
    const progress = document.getElementById('compare-progress');
    const fill = progress?.querySelector('.progress-fill');
    if (!progress || !fill) return;
    progress.style.display = show ? 'block' : 'none';
    fill.classList.toggle('active', show);
}

/* ========================================
   GOOGLE SHEETS
   ======================================== */

async function fetchSheet() {
    const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json&headers=1&sheet=${encodeURIComponent(SHEET_NAME)}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error('No se pudo cargar Google Sheets');

    const text = await response.text();
    const match = text.match(/google\.visualization\.Query\.setResponse\((.*)\);?\s*$/s);
    if (!match) throw new Error('Formato de respuesta inesperado de Google Sheets');

    const data = JSON.parse(match[1]);
    const cols = (data.table.cols || []).map(c => String(c.label || c.id || '').trim());
    const nameColIdx = cols.findIndex(c => ['nombre', 'name', 'card', 'carta'].includes(c.toLowerCase()));
    const qtyColIdx = cols.findIndex(c => ['cantidad', 'qty', 'quantity', 'num'].includes(c.toLowerCase()));

    if (nameColIdx < 0) {
        throw new Error('No se encontró la columna de nombre en Google Sheets');
    }

    const map = new Map();
    for (const row of data.table.rows || []) {
        const nameCell = row.c[nameColIdx];
        if (!nameCell || nameCell.v == null) continue;
        const name = String(nameCell.v).trim();
        if (!name) continue;

        const normalized = normalizeName(name);
        const qtyCell = qtyColIdx >= 0 ? row.c[qtyColIdx] : null;
        const quantity = qtyCell && Number(qtyCell.v) ? Number(qtyCell.v) : null;

        const existing = map.get(normalized);
        if (existing) {
            if (quantity != null) {
                existing.quantity = (existing.quantity || 0) + quantity;
            }
        } else {
            map.set(normalized, { name, quantity });
        }
    }

    return map;
}

async function loadSheet() {
    const dot = document.getElementById('sheet-dot');
    const text = document.getElementById('sheet-text');
    const reloadBtn = document.getElementById('reload-sheet');
    const compareBtn = document.getElementById('compare-btn');

    dot.className = 'status-indicator loading';
    text.textContent = 'Cargando cartas...';
    setProgressText(getRandomPhrase(sheetLoadingPhrases));
    reloadBtn.style.display = 'none';
    compareBtn.disabled = true;

    try {
        sheetCollection = await fetchSheet();
        dot.className = 'status-indicator ok';
        text.textContent = `${sheetCollection.size} cartas cargadas`;
        setProgressText('Colección lista para la comparativa. ¡Vamos allá!');
        compareBtn.disabled = false;
    } catch (err) {
        console.error(err);
        dot.className = 'status-indicator error';
        text.textContent = 'Error al cargar las cartas. Intenta de nuevo.';
        setProgressText(err.message.includes('No se encontró') ? err.message : 'El hechizo falló. Presiona recargar y prueba otra vez.');
    }

    reloadBtn.style.display = 'inline-block';
}

/* ========================================
   FETCH CON PROXY FALLBACK
   ======================================== */

async function fetchJsonWithProxyFallback(apiUrl) {
    const proxies = [
        url => url,
        url => `https://api.allorigins.cf/raw?url=${encodeURIComponent(url)}`,
        url => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`,
        url => `https://thingproxy.freeboard.io/fetch/${encodeURIComponent(url)}`,
        url => `https://corsproxy.io/?${encodeURIComponent(url)}`,
    ];

    const errors = [];
    for (const buildUrl of proxies) {
        const requestUrl = buildUrl(apiUrl);
        try {
            const response = await fetch(requestUrl);
            if (!response.ok) {
                throw new Error(`HTTP ${response.status} ${response.statusText}`);
            }
            const data = await response.json();
            if (!data || typeof data !== 'object') {
                throw new Error('Respuesta inválida');
            }
            return data;
        } catch (err) {
            errors.push(`${requestUrl} -> ${err.message}`);
        }
    }

    throw new Error(`No se pudo obtener el mazo de Moxfield. ${errors.join(' | ')}`);
}

/* ========================================
   MOXFIELD
   ======================================== */

function extractDeckId(url) {
    const match = url.match(/moxfield\.com\/decks\/([a-zA-Z0-9_-]+)/);
    return match ? match[1] : null;
}

async function fetchMoxfieldDeck(deckId) {
    const apiUrl = `https://api.moxfield.com/v2/decks/all/${deckId}`;
    return fetchJsonWithProxyFallback(apiUrl);
}

/* ========================================
   COMPARE
   ======================================== */

function compareCards(deckCards, sheetMap) {
    const found = [];
    const notFound = [];

    for (const card of deckCards) {
        const name = card.card ? card.card.name : card.name || '';
        const quantity = Number(card.quantity || 0);
        const normalized = normalizeName(name);
        const sheetEntry = sheetMap.get(normalized);

        if (sheetEntry) {
            found.push({
                name,
                quantity,
                available: sheetEntry.quantity,
            });
        } else {
            notFound.push({ name, quantity });
        }
    }

    return { found, notFound };
}

/* ========================================
   UI
   ======================================== */

async function compareDeck() {
    const urlInput = document.getElementById('moxfield-url');
    const errorText = document.getElementById('error-text');
    const progressText = document.getElementById('progress-text');
    const compareBtn = document.getElementById('compare-btn');
    const resultsDiv = document.getElementById('results');

    const url = urlInput.value.trim();
    errorText.textContent = '';
    setProgressText('');

    if (!url) {
        errorText.textContent = 'Introduce un enlace de Moxfield';
        setProgressText('Escribe el enlace y te mostraré qué cartas tienes.');
        return;
    }

    const deckId = extractDeckId(url);
    if (!deckId) {
        errorText.textContent = 'Enlace de Moxfield no válido. Formato: https://moxfield.com/decks/XXXX';
        setProgressText('Revisa el formato del enlace y vuelve a intentarlo.');
        return;
    }

    compareBtn.disabled = true;
    compareBtn.textContent = 'Comparando...';
    toggleCompareProgress(true);
    setProgressText(getRandomPhrase(comparePhrases));
    resultsDiv.style.display = 'none';

    try {
        const deckData = await fetchMoxfieldDeck(deckId);
        const mainboard = Array.isArray(deckData.mainboard) ? deckData.mainboard : Object.values(deckData.mainboard || {});
        const result = compareCards(mainboard, sheetCollection);

        await enrichCardsWithScryfall(result.found);

        const totalCards = mainboard.reduce((sum, card) => sum + (Number(card.quantity) || 0), 0);
        const totalAvailable = result.found.reduce((sum, card) => sum + card.quantity, 0);

        document.getElementById('total-cards').textContent = totalCards;
        document.getElementById('found-cards').textContent = totalAvailable;
        document.querySelector('.found-badge').textContent = `${result.found.length} tipos`;

        renderTable('found-table', result.found, 'found-name');

        resultsDiv.style.display = 'block';
        setProgressText('¡Comparativa lista! Ya puedes ver qué cartas del mazo están disponibles en Kamikaze.');
    } catch (err) {
        console.error(err);
        errorText.textContent = 'Error al cargar el mazo. Verifica el enlace público de Moxfield.';
        setProgressText('No se pudo completar la comparación. Revisa el enlace y vuelve a intentar.');
        resultsDiv.style.display = 'none';
    } finally {
        toggleCompareProgress(false);
        compareBtn.disabled = false;
        compareBtn.textContent = 'Comparar';
    }
}

function renderTable(tbodyId, cards, nameClass) {
    const tbody = document.getElementById(tbodyId);
    if (cards.length === 0) {
        tbody.innerHTML = `<tr><td colspan="3" class="empty-msg">Ninguna carta</td></tr>`;
        return;
    }
    tbody.innerHTML = cards.map(card => {
        const quantity = card.quantity != null ? card.quantity : 0;
        const priceText = card.price ? `$${card.price}` : '—';
        const imageHtml = card.imageUrl ? `<img src="${escapeHtml(card.imageUrl)}" alt="${escapeHtml(card.name)}" class="card-thumb" loading="lazy"/>` : `<div class="card-thumb placeholder">?</div>`;
        return `<tr>
            <td class="card-info">
                <div class="thumb-wrap">${imageHtml}</div>
                <div>
                    <div class="${nameClass}">${escapeHtml(card.name)}</div>
                    <div class="card-subtext">Scryfall</div>
                </div>
            </td>
            <td class="text-right qty">${quantity}</td>
            <td class="text-right price">${priceText}</td>
        </tr>`;
    }).join('');
}

function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/[&<>]/g, m => {
        if (m === '&') return '&amp;';
        if (m === '<') return '&lt;';
        if (m === '>') return '&gt;';
        return m;
    });
}

/* ========================================
   INIT
   ======================================== */

document.addEventListener('DOMContentLoaded', loadSheet);
