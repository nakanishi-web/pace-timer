// DOM要素の取得
const purposeSelect = document.getElementById('purpose-select');
const targetMinutesInput = document.getElementById('target-minutes');
const presetRadios = document.querySelectorAll('input[name="target-preset"]');
const customMinutesWrapper = document.getElementById('custom-minutes-wrapper');
const timerDisplay = document.getElementById('timer-display');
const timerStatus = document.getElementById('timer-status');
const startBtn = document.getElementById('start-btn');
const pauseBtn = document.getElementById('pause-btn');
const resetBtn = document.getElementById('reset-btn');
const finishBtn = document.getElementById('finish-btn');
const logList = document.getElementById('log-list');
const exportCsvBtn = document.getElementById('export-csv-btn');
const clearAllBtn = document.getElementById('clear-all-btn');
const emptyLogMessage = document.getElementById('empty-log-message');
const todayTotalTimeDisplay = document.getElementById('today-total-time');

const DEFAULT_PAGE_TITLE = document.title || 'pace-timer-目的選択型フレキシブルタイマー';

const STORAGE_PRESET_KEY = 'pace_timer_target_preset';
const STORAGE_CUSTOM_MINUTES_KEY = 'pace_timer_custom_minutes';
const STORAGE_LOGS_KEY = 'pace_timer_logs';
const STORAGE_STATE_KEY = 'paceTimerState';
const STORAGE_LOGS_JSON_KEY = 'paceTimerLogsJson';
const STORAGE_LOGS_HTML_KEY = 'paceTimerLogsHtml';
const BGM_STORAGE_KEY = 'paceTimerBgmSettings';

const DEFAULT_BGM_SETTINGS = {
    enabled: false,
    track: 'audio/bgm1.mp3',
    volume: 50,
};

let timerId = null;
let elapsedSeconds = 0;    // 経過秒数（0からカウントアップ）
let accumulatedSeconds = 0;
let segmentStartTime = null;
let targetSeconds = 0;     // 目標秒数
let isRunning = false;     // 稼働中かどうか
let isPaused = false;      // 一時停止中かどうか
let hasReachedTarget = false;
let audioCtx = null;       // Web Audio API 用コンテキスト

function createBgmController() {
    const audio = new Audio();
    audio.loop = true;
    audio.preload = 'metadata';

    const enabledEl = document.getElementById('bgm-enabled');
    const trackEl = document.getElementById('bgm-track');
    const volumeEl = document.getElementById('bgm-volume');
    const volumeValueEl = document.getElementById('bgm-volume-value');

    let settings = loadSettings();
    let timerRunning = false;
    let pendingPlayOnInteraction = false;
    let isAttemptingPlay = false;

    function loadSettings() {
        try {
            const raw = localStorage.getItem(BGM_STORAGE_KEY);
            if (!raw) return { ...DEFAULT_BGM_SETTINGS };
            return { ...DEFAULT_BGM_SETTINGS, ...JSON.parse(raw) };
        } catch {
            return { ...DEFAULT_BGM_SETTINGS };
        }
    }

    function saveSettings() {
        try {
            localStorage.setItem(BGM_STORAGE_KEY, JSON.stringify(settings));
        } catch {
            // ストレージ制限時は無視して再生を優先
        }
    }

    function applyAudioState() {
        const normalizedSrc = new URL(settings.track, window.location.href).href;
        if (audio.src !== normalizedSrc) {
            audio.src = settings.track;
        }
        audio.volume = Math.min(1, Math.max(0, settings.volume / 100));
    }

    function updateRangeTrack() {
        if (!volumeEl) return;
        const min = Number(volumeEl.min) || 0;
        const max = Number(volumeEl.max) || 100;
        const val = Number(volumeEl.value);
        const ratio = max > min ? (val - min) / (max - min) : 0;

        const thumbSize = 16; // CSSのつまみ幅（16px）と合わせる
        const trackWidth = volumeEl.clientWidth;

        if (trackWidth > thumbSize) {
            const thumbCenterPx = thumbSize / 2 + (trackWidth - thumbSize) * ratio;
            volumeEl.style.setProperty('--bgm-split', `${thumbCenterPx}px`);
        } else {
            volumeEl.style.setProperty('--bgm-split', `${ratio * 100}%`);
        }
    }

    function syncUi() {
        if (enabledEl) enabledEl.checked = settings.enabled;
        if (trackEl) trackEl.value = settings.track;
        if (volumeEl) volumeEl.value = String(settings.volume);
        if (volumeValueEl) volumeValueEl.textContent = `${settings.volume}%`;
        updateRangeTrack();
    }

    async function updatePlayback() {
        applyAudioState();

        if (!settings.enabled || !timerRunning) {
            pendingPlayOnInteraction = false;
            audio.pause();
            return;
        }

        if (isAttemptingPlay) return;
        isAttemptingPlay = true;

        try {
            if (audio.paused) {
                await audio.play();
            }
            pendingPlayOnInteraction = false;
        } catch {
            // リロード直後などで自動再生がブロックされた場合は、次のユーザー操作で再開する
            pendingPlayOnInteraction = true;
        } finally {
            isAttemptingPlay = false;
        }
    }

    function syncWithTimer(running) {
        timerRunning = Boolean(running);
        updatePlayback();
    }

    function handleFirstUserInteraction() {
        if (settings.enabled && timerRunning && (pendingPlayOnInteraction || audio.paused)) {
            updatePlayback();
        }
    }

    window.addEventListener('pointerdown', handleFirstUserInteraction, { capture: true, passive: true });
    window.addEventListener('keydown', handleFirstUserInteraction, { capture: true, passive: true });
    window.addEventListener('resize', updateRangeTrack);

    if (enabledEl) {
        enabledEl.addEventListener('change', () => {
            settings.enabled = enabledEl.checked;
            saveSettings();
            updatePlayback();
        });
    }

    if (trackEl) {
        trackEl.addEventListener('change', () => {
            settings.track = trackEl.value;
            saveSettings();
            applyAudioState();
            audio.currentTime = 0;
            updatePlayback();
        });
    }

    if (volumeEl) {
        volumeEl.addEventListener('input', () => {
            settings.volume = Number(volumeEl.value);
            if (volumeValueEl) volumeValueEl.textContent = `${settings.volume}%`;
            updateRangeTrack();
            saveSettings();
            applyAudioState();
        });
    }

    syncUi();
    applyAudioState();

    return {
        syncWithTimer,
        updatePlayback,
        updateRangeTrack,
    };
}

const bgmController = createBgmController();

// Web Audio API の AudioContext を取得・再開する関数
function getAudioContext() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;

    if (!audioCtx) {
        audioCtx = new AudioContextClass();
    }
    if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
    }
    return audioCtx;
}

// 1回分の3連チャイム（C5 -> E5 -> G5）を再生するヘルパー関数
function playSingleChime(ctx, baseTime) {
    const notes = [
        { freq: 523.25, offset: 0,    duration: 0.28 }, // C5
        { freq: 659.25, offset: 0.20, duration: 0.28 }, // E5
        { freq: 783.99, offset: 0.40, duration: 0.42 }  // G5
    ];

    notes.forEach(({ freq, offset, duration }) => {
        const startTime = baseTime + offset;
        const oscillator = ctx.createOscillator();
        const gainNode = ctx.createGain();

        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(freq, startTime);

        gainNode.gain.setValueAtTime(0.0001, startTime);
        gainNode.gain.exponentialRampToValueAtTime(0.13, startTime + 0.025);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

        oscillator.connect(gainNode);
        gainNode.connect(ctx.destination);

        oscillator.start(startTime);
        oscillator.stop(startTime + duration + 0.02);
    });
}

// 目標到達時の通知音（3連チャイムを2回リピート・自動停止）を再生する関数
function playNotificationSound() {
    try {
        const ctx = getAudioContext();
        if (!ctx) return;

        const now = ctx.currentTime;
        const repeatGap = 1.5; // 1回目と2回目の間隔（秒）

        playSingleChime(ctx, now);
        playSingleChime(ctx, now + repeatGap);
    } catch (e) {
        // 音声再生に失敗してもタイマー処理は継続する
    }
}

// 秒数を "HH:MM:SS" 形式にフォーマットする関数
function formatTime(seconds) {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;

    const h = String(hrs).padStart(2, '0');
    const m = String(mins).padStart(2, '0');
    const s = String(secs).padStart(2, '0');

    return `${h}:${m}:${s}`;
}

function getElapsedSeconds() {
    if (isRunning && segmentStartTime !== null) {
        return accumulatedSeconds + Math.floor((Date.now() - segmentStartTime) / 1000);
    }
    return accumulatedSeconds;
}

// ブラウザタブ（<title>）に現在のタイマー状態を反映する関数
function syncDocumentTitle() {
    const formatted = formatTime(elapsedSeconds);

    if (isRunning) {
        const isOvertime = targetSeconds > 0 && elapsedSeconds >= targetSeconds;
        document.title = isOvertime
            ? `[超過 ${formatted}] ${DEFAULT_PAGE_TITLE}`
            : `[${formatted}] ${DEFAULT_PAGE_TITLE}`;
        return;
    }

    if (isPaused) {
        document.title = `[一時停止 ${formatted}] ${DEFAULT_PAGE_TITLE}`;
        return;
    }

    document.title = DEFAULT_PAGE_TITLE;
}

// タイマー表示枠（.timer-card）の状態クラスを同期する関数
function syncTimerVisualState() {
    if (!timerDisplay) return;

    timerDisplay.classList.remove('is-running', 'is-overtime');

    const isOvertime = elapsedSeconds >= targetSeconds && targetSeconds > 0 && (isRunning || isPaused);
    if (isOvertime) {
        timerDisplay.classList.add('is-overtime');
    } else if (isRunning) {
        timerDisplay.classList.add('is-running');
    }
}

// 画面のタイマー表示を更新する関数
function updateDisplay() {
    elapsedSeconds = getElapsedSeconds();
    timerDisplay.textContent = formatTime(elapsedSeconds);
    syncTimerVisualState();
    syncDocumentTitle();
}

// ラジオボタンの有効/無効を切り替える関数
function setPresetDisabled(disabled) {
    presetRadios.forEach((radio) => {
        radio.disabled = disabled;
    });
}

// 直接入力（分）の値を 1〜180 の整数に補正するバリデーション関数
function validateCustomMinutes() {
    let mins = parseInt(targetMinutesInput.value, 10);
    if (Number.isNaN(mins) || mins < 1) {
        mins = 1;
    } else if (mins > 180) {
        mins = 180;
    }
    targetMinutesInput.value = mins;
    return mins;
}

// ログが空のときの案内表示とボタンの有効状態を切り替える関数
function updateEmptyLogState() {
    const hasLogs = logList.children.length > 0;
    if (emptyLogMessage) {
        emptyLogMessage.hidden = hasLogs;
    }
    if (exportCsvBtn) {
        exportCsvBtn.disabled = !hasLogs;
    }
    if (clearAllBtn) {
        clearAllBtn.disabled = !hasLogs;
        clearAllBtn.style.opacity = hasLogs ? '1' : '0.4';
        clearAllBtn.style.cursor = hasLogs ? 'pointer' : 'default';
    }
    formatTodaySummary();
}

function getTodayString() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function formatTodaySummary() {
    const total = Array.from(logList.children).reduce((sum, item) => {
        if (item.dataset.date === getTodayString()) {
            return sum + (parseInt(item.dataset.seconds, 10) || 0);
        }
        return sum;
    }, 0);
    todayTotalTimeDisplay.textContent = formatTime(total);
}

function collectCurrentLogs() {
    return Array.from(logList.children).map(item => ({
        date: item.dataset.date || '',
        timeString: item.dataset.time || '',
        purposeText: item.dataset.purpose || '',
        elapsedText: item.dataset.elapsed || '00:00:00',
        elapsedSeconds: parseInt(item.dataset.seconds, 10) || 0,
    }));
}

function escapeCsvField(value) {
    const str = String(value ?? '');
    if (/[",\r\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

function buildLogsCsv(logs) {
    const header = ['日付', '時刻', '作業目的', '経過時間', '経過秒数'];
    const rows = logs.map(log => [
        log.date,
        log.timeString,
        log.purposeText,
        log.elapsedText,
        log.elapsedSeconds,
    ].map(escapeCsvField).join(','));

    return '\uFEFF' + [header.map(escapeCsvField).join(','), ...rows].join('\r\n');
}

function exportLogsToCsv() {
    const logs = collectCurrentLogs();
    if (logs.length === 0) return;

    const csvContent = buildLogsCsv(logs);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.download = `pace-timer-logs-${getTodayString()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => {
        URL.revokeObjectURL(url);
    }, 1000);
}

function saveLogs() {
    const logs = collectCurrentLogs();
    localStorage.setItem(STORAGE_LOGS_KEY, JSON.stringify(logs));
    localStorage.removeItem(STORAGE_LOGS_JSON_KEY);
    localStorage.removeItem(STORAGE_LOGS_HTML_KEY);
}

function renderLogItem(log) {
    const item = document.createElement('li');
    item.dataset.date = log.date || getTodayString();
    item.dataset.time = log.timeString || '';
    item.dataset.purpose = log.purposeText || '';
    item.dataset.elapsed = log.elapsedText || '00:00:00';
    item.dataset.seconds = String(log.elapsedSeconds || 0);

    const label = document.createElement('span');
    label.className = 'log-text';
    label.textContent = `[${item.dataset.time}] ${item.dataset.purpose} (計 ${item.dataset.elapsed})`;

    const status = document.createElement('span');
    status.className = 'log-status';
    status.textContent = '記録完了';

    const deleteButton = document.createElement('button');
    deleteButton.className = 'delete-log-btn';
    deleteButton.type = 'button';
    deleteButton.textContent = '×';
    deleteButton.setAttribute('aria-label', 'この作業ログを削除');
    deleteButton.addEventListener('click', () => {
        item.remove();
        saveLogs();
        updateEmptyLogState();
    });

    item.append(label, status, deleteButton);
    logList.prepend(item);
}

function restoreLogs() {
    const stored = localStorage.getItem(STORAGE_LOGS_KEY)
        || localStorage.getItem(STORAGE_LOGS_JSON_KEY)
        || localStorage.getItem(STORAGE_LOGS_HTML_KEY);
    if (!stored) {
        updateEmptyLogState();
        return;
    }

    let records;
    try {
        const parsed = JSON.parse(stored);
        records = Array.isArray(parsed) ? parsed : null;
    } catch (error) {
        records = null;
    }

    if (records) {
        records.slice().reverse().forEach(record => {
            const duration = record.elapsedText || formatTime(Number(record.seconds) || 0);
            const seconds = Number.isFinite(Number(record.elapsedSeconds))
                ? Number(record.elapsedSeconds)
                : Number(record.seconds) || parseDurationSeconds(duration);
            renderLogItem({
                date: record.date || getTodayString(),
                timeString: record.timeString || record.time,
                purposeText: record.purposeText || record.purpose,
                elapsedText: duration,
                elapsedSeconds: seconds,
            });
        });
    } else {
        const container = document.createElement('div');
        container.innerHTML = stored;
        Array.from(container.querySelectorAll('li')).reverse().forEach(item => {
            const text = item.querySelector('.log-text')?.textContent || item.textContent || '';
            const match = text.match(/^\s*\[(\d{2}:\d{2})\]\s*(.*?)\s*\(計\s*(\d{2}:\d{2}:\d{2})\)/);
            if (!match) return;
            renderLogItem({
                date: getTodayString(),
                timeString: match[1],
                purposeText: match[2],
                elapsedText: match[3],
                elapsedSeconds: parseDurationSeconds(match[3]),
            });
        });
    }
    saveLogs();
    updateEmptyLogState();
}

function parseDurationSeconds(value) {
    const match = String(value).match(/^(\d+):(\d{2}):(\d{2})$/);
    if (!match) return 0;
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

// 現在の目標時間設定を localStorage に保存する関数
function saveTargetSetting() {
    const selectedRadio = document.querySelector('input[name="target-preset"]:checked');
    if (selectedRadio) {
        localStorage.setItem(STORAGE_PRESET_KEY, selectedRadio.value);
    }

    const customMins = parseInt(targetMinutesInput.value, 10);
    if (!Number.isNaN(customMins) && customMins > 0) {
        localStorage.setItem(STORAGE_CUSTOM_MINUTES_KEY, String(customMins));
    }
}

// 保存された目標時間設定を復元する関数
function restoreTargetSetting() {
    const savedPreset = localStorage.getItem(STORAGE_PRESET_KEY);
    const savedCustomMinutes = parseInt(localStorage.getItem(STORAGE_CUSTOM_MINUTES_KEY), 10);

    let initialMinutes = 30;

    if (savedPreset === 'custom') {
        const customRadio = document.querySelector('input[name="target-preset"][value="custom"]');
        if (customRadio) {
            customRadio.checked = true;
        }
        customMinutesWrapper.hidden = false;

        initialMinutes = (!Number.isNaN(savedCustomMinutes) && savedCustomMinutes > 0)
            ? savedCustomMinutes
            : 30;
        targetMinutesInput.value = initialMinutes;
    } else if (['15', '30', '45', '60'].includes(savedPreset)) {
        const presetRadio = document.querySelector(`input[name="target-preset"][value="${savedPreset}"]`);
        if (presetRadio) {
            presetRadio.checked = true;
        }
        customMinutesWrapper.hidden = true;
        initialMinutes = parseInt(savedPreset, 10);
        targetMinutesInput.value = initialMinutes;
    } else {
        const defaultRadio = document.querySelector('input[name="target-preset"][value="30"]');
        if (defaultRadio) {
            defaultRadio.checked = true;
        }
        customMinutesWrapper.hidden = true;
        targetMinutesInput.value = initialMinutes;
    }

    targetSeconds = initialMinutes * 60;
}

function saveTimerState() {
    const elapsed = getElapsedSeconds();
    elapsedSeconds = elapsed;
    if (isRunning) {
        accumulatedSeconds = elapsed;
        segmentStartTime = Date.now();
    }

    const selectedRadio = document.querySelector('input[name="target-preset"]:checked');
    const state = {
        accumulatedSeconds: elapsed,
        segmentStartTime: isRunning ? segmentStartTime : null,
        targetSeconds,
        targetMinutes: Number(targetMinutesInput.value) || 30,
        presetValue: selectedRadio ? selectedRadio.value : 'custom',
        purposeValue: purposeSelect ? purposeSelect.value : '',
        isRunning,
        isPaused,
        hasReachedTarget,
        statusText: timerStatus.textContent,
        isOvertime: timerStatus.classList.contains('overtime'),
    };
    localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify(state));
}

function renderTimer() {
    const previousElapsed = elapsedSeconds;
    const currentElapsed = getElapsedSeconds();
    elapsedSeconds = currentElapsed;

    if (isRunning && targetSeconds > 0 && currentElapsed >= targetSeconds) {
        if (!hasReachedTarget && previousElapsed < targetSeconds) {
            timerStatus.textContent = '目標時間到達！マイペース継続中...';
            playNotificationSound();
            hasReachedTarget = true;
        } else if (currentElapsed > targetSeconds) {
            timerStatus.textContent = `超過タイム (+${formatTime(currentElapsed - targetSeconds)})`;
            hasReachedTarget = true;
        }
        timerStatus.classList.add('overtime');
    }

    updateDisplay(currentElapsed);
}

function startTimerInterval() {
    clearInterval(timerId);
    renderTimer();
    timerId = setInterval(renderTimer, 250);
}

function restoreTimerState() {
    const rawState = localStorage.getItem(STORAGE_STATE_KEY);
    if (rawState) {
        try {
            const state = JSON.parse(rawState);
            if (Number.isFinite(Number(state.targetMinutes))) {
                targetMinutesInput.value = Number(state.targetMinutes);
                const preset = ['15', '30', '45', '60'].includes(String(state.presetValue))
                    ? String(state.presetValue)
                    : 'custom';
                const radio = document.querySelector(`input[name="target-preset"][value="${preset}"]`);
                if (radio) radio.checked = true;
                customMinutesWrapper.hidden = preset !== 'custom';
            }
            targetSeconds = Number.isFinite(Number(state.targetSeconds))
                ? Number(state.targetSeconds)
                : (Number(targetMinutesInput.value) || 30) * 60;
            if (purposeSelect && state.purposeValue) {
                purposeSelect.value = state.purposeValue;
            }

            isRunning = Boolean(state.isRunning);
            isPaused = Boolean(state.isPaused);
            hasReachedTarget = Boolean(state.hasReachedTarget);
            timerStatus.classList.toggle('overtime', Boolean(state.isOvertime));

            if (isRunning && Number.isFinite(Number(state.segmentStartTime))) {
                const awaySeconds = Math.max(0, Math.floor((Date.now() - Number(state.segmentStartTime)) / 1000));
                accumulatedSeconds = (Number(state.accumulatedSeconds) || 0) + awaySeconds;
                segmentStartTime = Date.now();
                startBtn.disabled = true;
                pauseBtn.disabled = false;
                finishBtn.disabled = false;
                targetMinutesInput.disabled = true;
                setPresetDisabled(true);
                if (purposeSelect) purposeSelect.disabled = true;
                timerStatus.textContent = state.statusText || '計測中...';
                startTimerInterval();
                bgmController.syncWithTimer(true);
                saveTimerState();
                return;
            }

            accumulatedSeconds = Number(state.accumulatedSeconds) || 0;
            segmentStartTime = null;
            if (isPaused) {
                startBtn.disabled = false;
                startBtn.textContent = '再開';
                pauseBtn.disabled = true;
                finishBtn.disabled = false;
                targetMinutesInput.disabled = true;
                setPresetDisabled(true);
                if (purposeSelect) purposeSelect.disabled = true;
                timerStatus.textContent = '一時停止中';
            } else {
                isRunning = false;
                hasReachedTarget = false;
                startBtn.disabled = false;
                startBtn.textContent = 'スタート';
                pauseBtn.disabled = true;
                finishBtn.disabled = true;
                targetMinutesInput.disabled = false;
                setPresetDisabled(false);
                if (purposeSelect) purposeSelect.disabled = false;
                timerStatus.textContent = '待機中';
                timerStatus.classList.remove('overtime');
            }
            bgmController.syncWithTimer(false);
            updateDisplay(accumulatedSeconds);
            return;
        } catch (error) {
            console.error('タイマー状態の復元に失敗しました:', error);
        }
    }

    const legacyPaused = localStorage.getItem('pace_timer_state') === 'paused';
    const legacySeconds = parseInt(localStorage.getItem('pace_timer_paused_seconds'), 10) || 0;
    if (legacyPaused && legacySeconds > 0) {
        accumulatedSeconds = legacySeconds;
        isPaused = true;
        startBtn.textContent = '再開';
        pauseBtn.disabled = true;
        finishBtn.disabled = false;
        targetMinutesInput.disabled = true;
        setPresetDisabled(true);
        if (purposeSelect) purposeSelect.disabled = true;
        timerStatus.textContent = '一時停止中（復元）';
        bgmController.syncWithTimer(false);
        updateDisplay(accumulatedSeconds);
        return;
    }

    accumulatedSeconds = 0;
    segmentStartTime = null;
    isRunning = false;
    isPaused = false;
    hasReachedTarget = false;
    bgmController.syncWithTimer(false);
    updateDisplay(0);
}

// プリセット選択状態を反映する関数
function handlePresetChange() {
    const selectedRadio = document.querySelector('input[name="target-preset"]:checked');
    if (!selectedRadio) return;

    if (selectedRadio.value === 'custom') {
        customMinutesWrapper.hidden = false;
        const savedCustomMinutes = parseInt(localStorage.getItem(STORAGE_CUSTOM_MINUTES_KEY), 10);
        if (!Number.isNaN(savedCustomMinutes) && savedCustomMinutes > 0) {
            targetMinutesInput.value = savedCustomMinutes;
            if (!isRunning && !isPaused) {
                targetSeconds = savedCustomMinutes * 60;
            }
        }
        targetMinutesInput.focus();
    } else {
        customMinutesWrapper.hidden = true;
        const mins = parseInt(selectedRadio.value, 10) || 30;
        targetMinutesInput.value = mins;
        if (!isRunning && !isPaused) {
            targetSeconds = mins * 60;
        }
    }

    saveTargetSetting();
    saveTimerState();
}

presetRadios.forEach((radio) => {
    radio.addEventListener('change', handlePresetChange);
});

// 初期表示の設定（保存された設定があれば復元、表示は00:00:00から）
restoreTargetSetting();
elapsedSeconds = 0;
accumulatedSeconds = 0;
updateDisplay();

// 初期状態では「終了・記録」ボタンを無効化
finishBtn.disabled = true;

restoreLogs();
restoreTimerState();

// 目標時間の入力値が変わったら目標秒数を更新し、設定を保存
targetMinutesInput.addEventListener('input', () => {
    if (!isRunning && !isPaused) {
        const mins = parseInt(targetMinutesInput.value, 10);
        if (!Number.isNaN(mins) && mins >= 1 && mins <= 180) {
            targetSeconds = mins * 60;
            saveTargetSetting();
            saveTimerState();
        }
    }
});

// フォーカスが外れたとき・確定時に不正値（0以下や未入力）を補正
targetMinutesInput.addEventListener('change', () => {
    const validMins = validateCustomMinutes();
    if (!isRunning && !isPaused) {
        targetSeconds = validMins * 60;
    }
    saveTargetSetting();
    saveTimerState();
});

purposeSelect.addEventListener('change', saveTimerState);

// スタートボタンの処理
startBtn.addEventListener('click', () => {
    if (!isRunning) {
        // ユーザー操作のタイミングで AudioContext を有効化
        getAudioContext();

        // 再開でない場合は、現在の入力値をバリデーションして目標秒数として保持
        if (!isPaused) {
            const selectedRadio = document.querySelector('input[name="target-preset"]:checked');
            const mins = (selectedRadio && selectedRadio.value === 'custom')
                ? validateCustomMinutes()
                : (parseInt(targetMinutesInput.value, 10) || 30);
            targetSeconds = mins * 60;
            accumulatedSeconds = 0;
            hasReachedTarget = false;
            saveTargetSetting();
        }

        isRunning = true;
        isPaused = false;
        segmentStartTime = Date.now();
        startBtn.disabled = true;
        pauseBtn.disabled = false;
        finishBtn.disabled = false;
        targetMinutesInput.disabled = true;
        setPresetDisabled(true);
        purposeSelect.disabled = true;

        if (elapsedSeconds >= targetSeconds && targetSeconds > 0) {
            const overSec = elapsedSeconds - targetSeconds;
            timerStatus.textContent = overSec > 0 ? `超過タイム (+${formatTime(overSec)})` : "目標時間到達！マイペース継続中...";
            timerStatus.classList.add('overtime');
        } else {
            timerStatus.textContent = "計測中...";
            timerStatus.classList.remove('overtime');
        }
        syncTimerVisualState();

        // スタートしたら旧形式の一時停止データはクリア
        localStorage.removeItem('pace_timer_state');
        localStorage.removeItem('pace_timer_paused_seconds');
        saveTimerState();

        bgmController.syncWithTimer(true);
        startTimerInterval();
    }
});

// 一時停止ボタンの処理
pauseBtn.addEventListener('click', () => {
    if (isRunning) {
        elapsedSeconds = getElapsedSeconds();
        accumulatedSeconds = elapsedSeconds;
        segmentStartTime = null;
        clearInterval(timerId);
        isRunning = false;
        isPaused = true;
        bgmController.syncWithTimer(false);
        updateDisplay();
        startBtn.disabled = false;
        startBtn.textContent = "再開";
        pauseBtn.disabled = true;
        finishBtn.disabled = false;
        timerStatus.textContent = "一時停止中";
        syncTimerVisualState();

        //【リロード対策】一時停止した瞬間の状態と秒数を保存
        localStorage.setItem('pace_timer_state', 'paused');
        localStorage.setItem('pace_timer_paused_seconds', String(elapsedSeconds));
        saveTimerState();
    }
});

// リセット（純粋なやり直し）ボタンの処理
resetBtn.addEventListener('click', () => {
    if (isRunning && !confirm('計測中のタイマーをリセットしてもよろしいですか？')) {
        return;
    }

    clearInterval(timerId);
    isRunning = false;
    isPaused = false;
    segmentStartTime = null;
    accumulatedSeconds = 0;
    hasReachedTarget = false;
    bgmController.syncWithTimer(false);
    startBtn.disabled = false;
    startBtn.textContent = "スタート";
    pauseBtn.disabled = true;
    finishBtn.disabled = true;
    targetMinutesInput.disabled = false;
    setPresetDisabled(false);
    purposeSelect.disabled = false;

    // 経過時間をリセット
    elapsedSeconds = 0;
    timerStatus.textContent = "待機中";
    timerStatus.classList.remove('overtime');
    updateDisplay();

    // 保存データを消去
    localStorage.removeItem('pace_timer_state');
    localStorage.removeItem('pace_timer_paused_seconds');
    saveTimerState();
});

// 終了・記録ボタンの処理
finishBtn.addEventListener('click', () => {
    elapsedSeconds = getElapsedSeconds();
    if (elapsedSeconds >= 30) {
        addLog();
    }

    clearInterval(timerId);
    isRunning = false;
    isPaused = false;
    segmentStartTime = null;
    accumulatedSeconds = 0;
    hasReachedTarget = false;
    bgmController.syncWithTimer(false);
    startBtn.disabled = false;
    startBtn.textContent = "スタート";
    pauseBtn.disabled = true;
    finishBtn.disabled = true;
    targetMinutesInput.disabled = false;
    setPresetDisabled(false);
    purposeSelect.disabled = false;

    // タイマー初期化
    elapsedSeconds = 0;
    timerStatus.textContent = "待機中";
    timerStatus.classList.remove('overtime');
    updateDisplay();

    //【リロード対策】保存データを消去
    localStorage.removeItem('pace_timer_state');
    localStorage.removeItem('pace_timer_paused_seconds');
    saveTimerState();
});

// 入力欄やセレクトボックス等にフォーカスがあるか判定する関数
function isEditableTarget(target) {
    if (!(target instanceof Element)) return false;
    if (target.closest('input, textarea, select')) return true;
    if (target instanceof HTMLElement && target.isContentEditable) return true;
    return false;
}

// Spaceキーによるスタート／一時停止切り替え
document.addEventListener('keydown', (event) => {
    if (event.code !== 'Space' && event.key !== ' ') return;
    if (event.repeat) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return;

    event.preventDefault();

    if (isRunning && !pauseBtn.disabled) {
        pauseBtn.click();
    } else if (!isRunning && !startBtn.disabled) {
        startBtn.click();
    }
});

// ログ追加関数
function addLog() {
    const purposeText = purposeSelect.options[purposeSelect.selectedIndex].text;
    const now = new Date();
    const timeString = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    renderLogItem({
        date: getTodayString(),
        timeString,
        purposeText,
        elapsedText: formatTime(elapsedSeconds),
        elapsedSeconds,
    });
    saveLogs();
    updateEmptyLogState();
}

// CSV出力ボタンの処理
if (exportCsvBtn) {
    exportCsvBtn.addEventListener('click', exportLogsToCsv);
}

// 全削除ボタンの処理（「削除しますか？」の確認ダイアログ付き）
if (clearAllBtn) {
    clearAllBtn.addEventListener('click', () => {
        if (confirm('すべての作業ログを削除してもよろしいですか？')) {
            logList.innerHTML = '';
            localStorage.removeItem(STORAGE_LOGS_KEY);
            localStorage.removeItem(STORAGE_LOGS_JSON_KEY);
            localStorage.removeItem(STORAGE_LOGS_HTML_KEY);
            updateEmptyLogState();
        }
    });
}