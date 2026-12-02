(function () {
    'use strict';
    const units = {zero:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90};
    const words = '(?:' + Object.keys(units).join('|') + ')';
    const num = '(?:\\d+(?:\\.\\d{1,2})?|' + words + '(?:[ -]hundred(?: and)?(?:[ -]' + words + '){0,2}|[ -]' + words + ')?)';
    function number(value) {
        if (/^\d+(?:\.\d{1,2})?$/.test(value)) return Number(value);
        const parts = value.toLowerCase().split(/[ -]+/).filter(x => x !== 'and');
        if (parts[1] === 'hundred' && units[parts[0]] >= 1 && units[parts[0]] <= 9) {
            return units[parts[0]] * 100 + (parts.length > 2 ? number(parts.slice(2).join(' ')) : 0);
        }
        if (parts.length === 1) return units[parts[0]];
        if (parts.length === 2 && units[parts[0]] >= 20 && units[parts[0]] % 10 === 0 && units[parts[1]] > 0 && units[parts[1]] < 10) return units[parts[0]] + units[parts[1]];
        return NaN;
    }
    function parseVoiceInventory(text) {
        if (typeof text !== 'string' || text.length > 2000) throw new Error('Use a shorter transcript.');
        const chunks = text.trim().replace(/[.!?]+$/, '').split(/\s*(?:;|,\s*(?:and\s+)?(?:add|create)\s+|\s+and\s+(?:add|create)\s+|\n)\s*/i);
        if (chunks.length > 20) throw new Error('Add at most 20 items at a time.');
        const re = new RegExp('^(?:add\\s+|create\\s+)?(' + num + ')\\s+(.+?)\\s+(?:at|for|priced at)\\s*(?:₹|rs\\.?\\s*|rupees?\\s+)?(' + num + ')(?:\\s*(?:rupees?|rs\\.?))?(?:\\s+(?:each|per (?:unit|piece|packet|bottle|item)))?$', 'i');
        return chunks.map(chunk => {
            const m = re.exec(chunk.trim());
            if (!m) throw new Error('Could not understand every item. Say: Add 20 rice packets at 60 rupees each. Separate items with "and add".');
            const stock = number(m[1].toLowerCase()), price = number(m[3].toLowerCase());
            const name = m[2].trim();
            if (!Number.isInteger(stock) || stock < 0 || stock > 100000000 || !Number.isFinite(price) || price <= 0 || price > 100000000 || !name || name.length > 120 || /[;,]|\band\s+add\b|\b(?:at|priced at|for)\s+(?:[0-9]+|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\b/i.test(name)) throw new Error('Check item names, quantities and prices.');
            return {name, stock, price, category:'Groceries', minStock:8, costPrice:null};
        });
    }
    if (typeof module === 'object' && module.exports) module.exports = {parseVoiceInventory};
    if (typeof document === 'undefined') return;
    const el = id => document.getElementById('voice-inventory-' + id);
    const dialog = el('dialog'), input = el('text'), rows = el('rows'), status = el('status'), save = el('save'), mic = el('mic'), extract = el('parse'), close = el('close');
    if (!dialog) return;
    let recognition = null, saving = false;
    const setStatus = message => { status.textContent = message; };
    function clearRows() { rows.replaceChildren(); save.disabled = true; }
    function stopMic() {
        if (recognition) {
            const old = recognition; recognition = null;
            old.onresult = old.onerror = old.onend = null;
            try { old.abort(); } catch (_) {}
        }
        mic.textContent = 'Start microphone';
    }
    function render(items) {
        clearRows();
        const categories = Array.from(document.getElementById('new-prod-category').options, o => o.value);
        items.forEach((item, index) => {
            const card = document.createElement('fieldset');
            card.className = 'grid grid-cols-2 sm:grid-cols-3 gap-2 border rounded-xl p-3';
            const legend = document.createElement('legend');
            legend.textContent = 'Item ' + (index + 1); card.append(legend);
            const fields = [['name','Item name','text',120],['stock','Quantity','number'],['price','Price (INR) per unit','number'],['category','Category','select'],['minStock','Low-stock threshold','number'],['costPrice','Cost (optional)','number']];
            fields.forEach(([key, title, type, max]) => {
                const label = document.createElement('label'); label.className = 'text-xs font-medium text-slate-700';
                label.textContent = title;
                const control = document.createElement(type === 'select' ? 'select' : 'input');
                if (type === 'select') categories.forEach(cat => { const opt = document.createElement('option'); opt.value = cat; opt.textContent = cat; control.append(opt); });
                else control.type = type;
                control.dataset.field = key;
                control.value = item[key] ?? '';
                control.className = 'block w-full border rounded-lg p-2 text-sm mt-1';
                control.required = key !== 'costPrice';
                if (max) control.maxLength = max;
                if (type === 'number') { control.min = key === 'price' ? '0.01' : '0'; control.max = '100000000'; control.step = ['price','costPrice'].includes(key) ? '0.01' : '1'; }
                label.append(control); card.append(label);
            });
            rows.append(card);
        });
        save.disabled = false;
        setStatus(items.length + ' item(s) extracted. Check prices, category and quantity before confirming.');
    }
    function parse() {
        stopMic(); clearRows();
        try { render(parseVoiceInventory(input.value)); }
        catch (err) { setStatus(err.message); }
    }
    el('open').addEventListener('click', () => { input.value = ''; clearRows(); setStatus('Speak or type item details. Nothing is saved until you confirm.'); dialog.showModal(); });
    close.addEventListener('click', () => { if (!saving) dialog.close(); });
    dialog.addEventListener('cancel', e => { if (saving) e.preventDefault(); });
    dialog.addEventListener('close', stopMic);
    input.addEventListener('input', () => { clearRows(); setStatus('Extract the edited transcript again.'); });
    extract.addEventListener('click', parse);
    mic.addEventListener('click', () => {
        if (recognition) { try { recognition.stop(); } catch (_) { stopMic(); } return; }
        const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!Recognition) { setStatus('Microphone recognition is unavailable in this browser. Type the details instead.'); return; }
        const active = new Recognition(); recognition = active;
        active.lang = 'en-IN'; active.interimResults = false; active.continuous = false;
        active.onresult = e => {
            if (recognition !== active || !dialog.open) return;
            input.value = Array.from(e.results).filter(r => r.isFinal).map(r => r[0].transcript).join(' ');
            parse();
        };
        active.onerror = e => { if (recognition !== active) return; stopMic(); setStatus('Speech recognition failed (' + e.error + '). You can type the details instead.'); };
        active.onend = () => { if (recognition === active) { stopMic(); setStatus('No final speech received. Try again or type the details.'); } };
        clearRows();
        try { active.start(); mic.textContent = 'Stop microphone'; setStatus('Listening...'); }
        catch (_) { stopMic(); setStatus('Microphone could not start. Check permissions or type the details.'); }
    });
    el('form').addEventListener('submit', async e => {
        e.preventDefault();
        if (saving || save.disabled || !rows.children.length) return;
        const items = Array.from(rows.children, card => {
            const item = {};
            card.querySelectorAll('[data-field]').forEach(control => {
                item[control.dataset.field] = control.type === 'number' ? (control.value === '' ? null : Number(control.value)) : control.value.trim();
            });
            return item;
        });
        if (items.some(item => !item.name || !item.category)) { setStatus('Enter a name and category for each item.'); return; }
        saving = true; stopMic(); save.disabled = mic.disabled = extract.disabled = close.disabled = input.disabled = true;
        Array.from(rows.querySelectorAll('input,select')).forEach(c => c.disabled = true);
        setStatus('Saving to your inventory...');
        try {
            const result = await window.saveVoiceInventory(items);
            clearRows(); input.value = '';
            if (result.refreshFailed) setStatus('Items saved. Reload the website to refresh the inventory.');
            else { dialog.close(); window.showToast(result.items.length + ' item(s) saved to inventory.', 'success'); }
        } catch (err) {
            clearRows();
            setStatus('Save could not be confirmed: ' + err.message + '. Check inventory before extracting and retrying.');
        } finally {
            saving = false; mic.disabled = extract.disabled = close.disabled = input.disabled = false;
        }
    });
})();
