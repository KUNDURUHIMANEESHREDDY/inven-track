/* Browser-only Qwen runtime. Lazy-loading avoids impacting normal InvenTrack startup. */
(function () {
    'use strict';
    let worker = null;
    let serial = 0;
    const pending = new Map();
    let stateListener = function() {};
    function available() {
        return Boolean(window.isSecureContext && navigator.gpu && typeof Worker !== 'undefined');
    }
    function notify(state, details) {
        stateListener(state, details || {});
        const typing = document.querySelector('#ai-typing-indicator .ai-typing-text');
        if (typing) {
            typing.textContent = state === 'downloading' ? 'Downloading on-device Qwen' +
                (Number.isFinite(details && details.percent) ? ' · ' + details.percent + '%' : '') + '…'
                : state === 'generating' ? 'Qwen is generating locally…'
                : state === 'loading' ? 'Loading on-device Qwen…'
                : state === 'failed' ? 'Local Qwen failed' : 'InvenTrack AI is thinking…';
        }
    }
    function resetWorker(message) {
        const old = worker; worker = null;
        if (old) old.terminate();
        for (const task of pending.values()) {
            clearTimeout(task.timer);
            task.reject(new Error(message));
        }
        pending.clear();
        notify('failed', {});
    }
    function getWorker() {
        if (!available()) {
            throw new Error('This browser does not support WebGPU. Select an assigned cloud model instead.');
        }
        if (!worker) {
            worker = new Worker('/qwen_worker.bundle.js', { type: 'module' });
            worker.onmessage = function(event) {
                const data = event.data || {};
                if (data.type === 'status') {
                    notify(data.state, data);
                } else if (data.type === 'result' || data.type === 'error') {
                    const task = pending.get(data.id);
                    if (!task) return;
                    pending.delete(data.id);
                    clearTimeout(task.timer);
                    if (data.type === 'error') task.reject(new Error(data.message || 'Qwen failed'));
                    else task.resolve(data.text);
                }
            };
            worker.onerror = function() {
                resetWorker('Qwen worker crashed. Try again or select a cloud model.');
            };
        }
        return worker;
    }
    function run(type, instruction, message) {
        if (pending.size) return Promise.reject(new Error('Local Qwen is busy. Wait for the current request or cancel it.'));
        return new Promise(function(resolve, reject) {
            const id = ++serial;
            try {
                const active = getWorker();
                const timer = setTimeout(() => resetWorker('Local Qwen timed out. Retry or select a cloud model.'), 240000);
                pending.set(id, { resolve, reject, timer });
                active.postMessage({ id, type, instruction, message });
            } catch (error) {
                const task = pending.get(id);
                if (task) clearTimeout(task.timer);
                pending.delete(id);
                reject(error);
            }
        });
    }
    window.invenQwen = {
        available,
        cancel: function() { resetWorker('Local Qwen request cancelled.'); },
        load: function() { return run('load', '', ''); },
        generate: function(instruction, message) { return run('generate', instruction, message); },
        set onStatus(listener) { stateListener = typeof listener === 'function' ? listener : function() {}; },
    };
})();
