// DOM要素の取得
const purposeSelect = document.getElementById('purpose-select');
const targetMinutesInput = document.getElementById('target-minutes');
const timerDisplay = document.getElementById('timer-display');
const timerStatus = document.getElementById('timer-status');
const startBtn = document.getElementById('start-btn');
const pauseBtn = document.getElementById('pause-btn');
const resetBtn = document.getElementById('reset-btn');
const logList = document.getElementById('log-list');

const STORAGE_KEY_STATE = 'paceTimerState';
const STORAGE_KEY_LOGS_JSON = 'paceTimerLogsJson';
const STORAGE_KEY_LOGS_HTML = 'paceTimerLogsHtml';

let timerId = null;
let accumulatedSeconds = 0;      // 確定済みの経過秒数
let segmentStartTime = null;      // 現在の計測区間を開始したタイムスタンプ (ms)
let targetSeconds = 0;           // 目標秒数
let isRunning = false;           // 稼働中かどうか
let isPaused = false;            // 一時停止中かどうか
let hasReachedTarget = false;    // 目標到達表示の重複防止フラグ
let logs = [];                   // 構造化ログ配列 [{ id, time, purpose, seconds, status }]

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

// 現在の正確な経過秒数を算出する関数
function getElapsedSeconds() {
    if (isRunning && segmentStartTime !== null) {
        const diffSec = Math.max(0, Math.floor((Date.now() - segmentStartTime) / 1000));
        return accumulatedSeconds + diffSec;
    }
    return accumulatedSeconds;
}

// 画面のタイマー表示を更新する関数
function updateDisplay(elapsedSec = getElapsedSeconds()) {
    timerDisplay.textContent = formatTime(elapsedSec);
}

// タイマー状態を localStorage に保存する関数
function saveState() {
    const state = {
        accumulatedSeconds: getElapsedSeconds(),
        segmentStartTime: isRunning ? Date.now() : null,
        targetSeconds,
        targetMinutes: Number(targetMinutesInput.value) || 25,
        purposeValue: purposeSelect ? purposeSelect.value : '',
        isRunning,
        isPaused,
        hasReachedTarget,
        startBtnText: startBtn.textContent,
        statusText: timerStatus.textContent,
        isOvertime: timerStatus.classList.contains('overtime'),
    };
    localStorage.setItem(STORAGE_KEY_STATE, JSON.stringify(state));
}

// ログ配列を JSON として localStorage に保存する関数
function saveLogs() {
    localStorage.setItem(STORAGE_KEY_LOGS_JSON, JSON.stringify(logs));
}

// logs 配列をもとに画面のログ一覧を描画する関数
function renderLogs() {
    if (!logList) return;

    logList.innerHTML = '';
    logs.forEach((item) => {
        const liItem = document.createElement('li');
        liItem.dataset.id = item.id;

        const leftSpan = document.createElement('span');
        leftSpan.textContent = `[${item.time}] ${item.purpose} (計 ${formatTime(item.seconds)})`;

        const rightSpan = document.createElement('span');
        rightSpan.textContent = item.status || '記録完了';

        liItem.appendChild(leftSpan);
        liItem.appendChild(rightSpan);
        logList.appendChild(liItem);
    });
}

// 保存済みログを復元する関数
function restoreLogs() {
    const rawJson = localStorage.getItem(STORAGE_KEY_LOGS_JSON);
    if (rawJson) {
        try {
            const parsed = JSON.parse(rawJson);
            if (Array.isArray(parsed)) {
                logs = parsed.filter((item) => item && typeof item === 'object');
                renderLogs();
                return;
            }
        } catch (e) {
            logs = [];
        }
    }

    // 以前のHTML保存データが残っている場合の互換復元（1件ずつ配列化）
    const legacyHtml = localStorage.getItem(STORAGE_KEY_LOGS_HTML);
    if (legacyHtml && logList) {
        const tempDiv = document.createElement('div');
        tempDiv.innerHTML = legacyHtml;
        const items = Array.from(tempDiv.querySelectorAll('li'));
        if (items.length > 0) {
            logs = items.map((li, idx) => {
                const spans = li.querySelectorAll('span');
                const mainText = spans[0] ? spans[0].textContent.trim() : li.textContent.trim();
                const statusText = spans[1] ? spans[1].textContent.trim() : '記録完了';

                const match = mainText.match(/^\[(\d{2}:\d{2})\]\s+(.+?)\s+\(計\s+(\d{2}):(\d{2}):(\d{2})\)$/);
                if (match) {
                    const sec =
                        Number(match[3]) * 3600 +
                        Number(match[4]) * 60 +
                        Number(match[5]);
                    return {
                        id: `${Date.now()}-${idx}`,
                        time: match[1],
                        purpose: match[2],
                        seconds: sec,
                        status: statusText,
                    };
                }

                return {
                    id: `${Date.now()}-${idx}`,
                    time: '--:--',
                    purpose: mainText,
                    seconds: 0,
                    status: statusText,
                };
            });
            saveLogs();
            renderLogs();
            return;
        }
    }

    logs = [];
    renderLogs();
}

// 計測中のステータス（目標到達・超過タイム）と表示を更新する関数
function renderTimer() {
    const currentElapsed = getElapsedSeconds();

    if (isRunning) {
        if (currentElapsed >= targetSeconds) {
            if (!hasReachedTarget && currentElapsed === targetSeconds) {
                timerStatus.textContent = "目標時間到達！マイペース継続中...";
                timerStatus.classList.add('overtime');
                hasReachedTarget = true;
            } else {
                const overSec = Math.max(0, currentElapsed - targetSeconds);
                timerStatus.textContent = `超過タイム (+${formatTime(overSec)})`;
                timerStatus.classList.add('overtime');
                hasReachedTarget = true;
            }
        }
    }

    updateDisplay(currentElapsed);
}

// 計測ループを開始する関数
function startInterval() {
    clearInterval(timerId);
    renderTimer();
    timerId = setInterval(renderTimer, 250);
}

// 保存された状態とログを復元する関数
function restoreState() {
    restoreLogs();

    const rawState = localStorage.getItem(STORAGE_KEY_STATE);
    if (!rawState) {
        targetMinutesInput.value = 25;
        targetSeconds = 25 * 60;
        accumulatedSeconds = 0;
        segmentStartTime = null;
        hasReachedTarget = false;
        updateDisplay(0);
        return;
    }

    try {
        const state = JSON.parse(rawState);
        targetMinutesInput.value = state.targetMinutes ?? 25;
        targetSeconds = typeof state.targetSeconds === 'number'
            ? state.targetSeconds
            : (Number(targetMinutesInput.value) || 25) * 60;

        if (purposeSelect && state.purposeValue) {
            purposeSelect.value = state.purposeValue;
        }

        isRunning = Boolean(state.isRunning);
        isPaused = Boolean(state.isPaused);
        hasReachedTarget = Boolean(state.hasReachedTarget);

        if (isRunning && typeof state.segmentStartTime === 'number') {
            const baseElapsed = state.accumulatedSeconds || 0;
            const awaySec = Math.max(0, Math.floor((Date.now() - state.segmentStartTime) / 1000));
            accumulatedSeconds = baseElapsed + awaySec;
            segmentStartTime = Date.now();

            startBtn.disabled = true;
            startBtn.textContent = "スタート";
            pauseBtn.disabled = false;
            targetMinutesInput.disabled = true;
            if (purposeSelect) purposeSelect.disabled = true;
            timerStatus.textContent = state.statusText || "計測中...";
            timerStatus.classList.toggle('overtime', Boolean(state.isOvertime));

            saveState();
            startInterval();
        } else if (isPaused) {
            accumulatedSeconds = state.accumulatedSeconds || 0;
            segmentStartTime = null;

            startBtn.disabled = false;
            startBtn.textContent = "再開";
            pauseBtn.disabled = true;
            targetMinutesInput.disabled = true;
            if (purposeSelect) purposeSelect.disabled = true;
            timerStatus.textContent = "一時停止中";
            timerStatus.classList.toggle('overtime', Boolean(state.isOvertime));
            updateDisplay(accumulatedSeconds);
        } else {
            accumulatedSeconds = 0;
            segmentStartTime = null;
            isRunning = false;
            isPaused = false;
            hasReachedTarget = false;

            startBtn.disabled = false;
            startBtn.textContent = "スタート";
            pauseBtn.disabled = true;
            targetMinutesInput.disabled = false;
            if (purposeSelect) purposeSelect.disabled = false;
            timerStatus.textContent = "待機中";
            timerStatus.classList.remove('overtime');
            updateDisplay(0);
        }
    } catch (e) {
        targetMinutesInput.value = 25;
        targetSeconds = 25 * 60;
        updateDisplay(0);
    }
}

// 目標時間の入力値が変わったら目標秒数を更新
targetMinutesInput.addEventListener('input', () => {
    if (!isRunning && !isPaused) {
        const mins = parseInt(targetMinutesInput.value, 10) || 0;
        targetSeconds = mins * 60;
        saveState();
    }
});

if (purposeSelect) {
    purposeSelect.addEventListener('change', () => {
        saveState();
    });
}

// スタートボタンの処理
startBtn.addEventListener('click', () => {
    if (!isRunning) {
        if (!isPaused) {
            const mins = parseInt(targetMinutesInput.value, 10) || 25;
            targetSeconds = mins * 60;
            accumulatedSeconds = 0;
            hasReachedTarget = false;
        }

        isRunning = true;
        isPaused = false;
        segmentStartTime = Date.now();
        startBtn.disabled = true;
        pauseBtn.disabled = false;
        targetMinutesInput.disabled = true;
        if (purposeSelect) purposeSelect.disabled = true;
        timerStatus.textContent = "計測中...";
        timerStatus.classList.remove('overtime');

        saveState();
        startInterval();
    }
});

// 一時停止ボタンの処理
pauseBtn.addEventListener('click', () => {
    if (isRunning) {
        accumulatedSeconds = getElapsedSeconds();
        segmentStartTime = null;
        clearInterval(timerId);
        timerId = null;
        isRunning = false;
        isPaused = true;
        startBtn.disabled = false;
        startBtn.textContent = "再開";
        pauseBtn.disabled = true;
        timerStatus.textContent = "一時停止中";

        updateDisplay(accumulatedSeconds);
        saveState();
    }
});

// リセット（終了・記録）ボタンの処理
resetBtn.addEventListener('click', () => {
    const finalElapsedSeconds = getElapsedSeconds();

    // 💡 稼働中または一時停止中で、かつ「30秒以上」計測していた場合のみログに残す
    if ((isRunning || isPaused) && finalElapsedSeconds >= 30) {
        addLog(finalElapsedSeconds);
    }

    clearInterval(timerId);
    timerId = null;
    isRunning = false;
    isPaused = false;
    accumulatedSeconds = 0;
    segmentStartTime = null;
    hasReachedTarget = false;

    startBtn.disabled = false;
    startBtn.textContent = "スタート";
    pauseBtn.disabled = true;
    targetMinutesInput.disabled = false;
    if (purposeSelect) purposeSelect.disabled = false;

    timerStatus.textContent = "待機中";
    timerStatus.classList.remove('overtime');
    updateDisplay(0);
    saveState();
});

// ログ追加関数（JSON配列へ追加して描画・保存）
function addLog(recordedSeconds = getElapsedSeconds()) {
    const purposeText = purposeSelect ? purposeSelect.options[purposeSelect.selectedIndex].text : '作業';
    const now = new Date();
    const timeString = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const newLog = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        time: timeString,
        purpose: purposeText,
        seconds: recordedSeconds,
        status: '記録完了',
    };

    logs.unshift(newLog);
    saveLogs();
    renderLogs();
}

// ページ読み込み時に状態を復元
restoreState();