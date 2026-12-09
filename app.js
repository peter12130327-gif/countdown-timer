(() => {
  const MAX_TOTAL_SECONDS = 99 * 3600 + 59 * 60 + 59;
  const RING_RADIUS = 124;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
  const DEFAULT_TITLE = "倒數計時器 | Countdown Timer";

  // DOM Elements
  const timeDisplay = document.getElementById("time-display");
  const targetSummary = document.getElementById("target-summary");
  const statusBadge = document.getElementById("status-badge");
  const progressCircle = document.getElementById("progress-circle");
  const alarmBanner = document.getElementById("alarm-banner");
  const adjustPanel = document.getElementById("adjust-panel");

  const inputHours = document.getElementById("input-hours");
  const inputMinutes = document.getElementById("input-minutes");
  const inputSeconds = document.getElementById("input-seconds");

  const startPauseBtn = document.getElementById("start-pause-btn");
  const resetBtn = document.getElementById("reset-btn");
  const stopAlarmBtn = document.getElementById("stop-alarm-btn");
  const testSoundBtn = document.getElementById("test-sound-btn");

  const soundTypeSelect = document.getElementById("sound-type");
  const volumeSlider = document.getElementById("volume-slider");
  const volumeValue = document.getElementById("volume-value");

  const stepButtons = document.querySelectorAll(".step-btn");
  const quickButtons = document.querySelectorAll(".chip-btn");
  const presetButtons = document.querySelectorAll(".preset-btn");

  // Initialize SVG progress ring
  progressCircle.style.strokeDasharray = `${RING_CIRCUMFERENCE}`;
  progressCircle.style.strokeDashoffset = "0";

  // Timer State
  let state = "idle"; // 'idle' | 'running' | 'paused' | 'alarming'
  let configuredSeconds = 300; // Default 5 minutes
  let totalDurationMs = configuredSeconds * 1000;
  let remainingMs = totalDurationMs;
  let endTime = 0;

  let rafId = null;
  let fallbackIntervalId = null;
  let alarmIntervalId = null;
  let titleFlashIntervalId = null;
  let titleFlashToggle = false;

  // Web Audio Context
  let audioCtx = null;

  function ensureAudioContext() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!audioCtx) {
      audioCtx = new AudioContextClass();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function getVolume() {
    const raw = Number(volumeSlider.value);
    return Number.isFinite(raw) ? Math.min(1, Math.max(0, raw / 100)) : 0.8;
  }

  function playTone(ctx, startTime, freq, duration, type, peakGain) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peakGain), startTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  function triggerSoundPattern() {
    const ctx = ensureAudioContext();
    const vol = getVolume();
    if (!ctx || vol <= 0) return;

    const now = ctx.currentTime;
    const mode = soundTypeSelect.value;

    if (mode === "chime") {
      const level = vol * 0.38;
      playTone(ctx, now, 1046.5, 0.22, "sine", level);
      playTone(ctx, now + 0.16, 1318.51, 0.25, "sine", level);
      playTone(ctx, now + 0.34, 1567.98, 0.42, "sine", level);
    } else if (mode === "urgent") {
      const level = vol * 0.35;
      for (let i = 0; i < 4; i += 1) {
        const t = now + i * 0.18;
        const freq = i % 2 === 0 ? 1174.66 : 880;
        playTone(ctx, t, freq, 0.13, "sawtooth", level * 0.55);
        playTone(ctx, t, freq, 0.13, "sine", level * 0.55);
      }
    } else {
      // Classic electronic beep-beep-beep
      const level = vol * 0.35;
      [0, 0.18, 0.36].forEach((offset) => {
        playTone(ctx, now + offset, 880, 0.12, "triangle", level);
        playTone(ctx, now + offset, 1760, 0.12, "sine", level * 0.28);
      });
    }
  }

  function pad2(num) {
    return String(num).padStart(2, "0");
  }

  function splitSeconds(totalSec) {
    const clamped = Math.max(0, Math.min(MAX_TOTAL_SECONDS, Math.floor(totalSec)));
    const hours = Math.floor(clamped / 3600);
    const minutes = Math.floor((clamped % 3600) / 60);
    const seconds = clamped % 60;
    return { hours, minutes, seconds };
  }

  function formatDisplay(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const { hours, minutes, seconds } = splitSeconds(totalSec);
    if (hours > 0) {
      return {
        text: `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`,
        hasHours: true,
      };
    }
    return {
      text: `${pad2(minutes)}:${pad2(seconds)}`,
      hasHours: false,
    };
  }

  function syncInputsFromConfigured() {
    const { hours, minutes, seconds } = splitSeconds(configuredSeconds);
    inputHours.value = String(hours);
    inputMinutes.value = String(minutes);
    inputSeconds.value = String(seconds);
    targetSummary.textContent = `設定時間：${pad2(hours)} 小時 ${pad2(minutes)} 分 ${pad2(seconds)} 秒`;
  }

  function highlightActivePreset() {
    presetButtons.forEach((btn) => {
      const presetSec = Number(btn.dataset.preset);
      btn.classList.toggle("active", presetSec === configuredSeconds);
    });
  }

  function updateProgressRing() {
    if (totalDurationMs <= 0) {
      progressCircle.style.strokeDashoffset = `${RING_CIRCUMFERENCE}`;
      return;
    }
    const ratio = Math.max(0, Math.min(1, remainingMs / totalDurationMs));
    const offset = RING_CIRCUMFERENCE * (1 - ratio);
    progressCircle.style.strokeDashoffset = `${offset}`;
  }

  function renderDisplay() {
    const { text, hasHours } = formatDisplay(remainingMs);
    timeDisplay.textContent = text;
    timeDisplay.classList.toggle("has-hours", hasHours);
    updateProgressRing();

    if (state === "running") {
      document.title = `${text} - 倒數計時中`;
    } else if (state === "paused") {
      document.title = `${text} (已暫停) - 倒數計時器`;
    } else if (state === "idle") {
      document.title = DEFAULT_TITLE;
    }
  }

  function updateUIState() {
    document.body.classList.toggle("is-running", state === "running");
    document.body.classList.toggle("is-paused", state === "paused");
    document.body.classList.toggle("is-alarming", state === "alarming");

    adjustPanel.classList.toggle("is-locked", state !== "idle");
    alarmBanner.classList.toggle("hidden", state !== "alarming");

    if (state === "idle") {
      statusBadge.textContent = configuredSeconds > 0 ? "準備就緒" : "請設定時間";
      startPauseBtn.textContent = "開始倒數";
      startPauseBtn.classList.remove("is-warning");
      startPauseBtn.disabled = configuredSeconds <= 0;
      resetBtn.disabled = false;
    } else if (state === "running") {
      statusBadge.textContent = "倒數計時中";
      startPauseBtn.textContent = "暫停";
      startPauseBtn.classList.add("is-warning");
      startPauseBtn.disabled = false;
      resetBtn.disabled = false;
    } else if (state === "paused") {
      statusBadge.textContent = "已暫停";
      startPauseBtn.textContent = "繼續倒數";
      startPauseBtn.classList.remove("is-warning");
      startPauseBtn.disabled = false;
      resetBtn.disabled = false;
    } else if (state === "alarming") {
      statusBadge.textContent = "時間到！";
      startPauseBtn.textContent = "重新開始";
      startPauseBtn.classList.remove("is-warning");
      startPauseBtn.disabled = false;
      resetBtn.disabled = false;
    }
  }

  function setConfiguredSeconds(newSeconds) {
    if (state !== "idle") return;
    configuredSeconds = Math.max(0, Math.min(MAX_TOTAL_SECONDS, Math.round(newSeconds)));
    totalDurationMs = configuredSeconds * 1000;
    remainingMs = totalDurationMs;
    syncInputsFromConfigured();
    highlightActivePreset();
    renderDisplay();
    updateUIState();
  }

  function readSecondsFromInputs() {
    const h = Math.max(0, Math.min(99, parseInt(inputHours.value, 10) || 0));
    const m = Math.max(0, Math.min(59, parseInt(inputMinutes.value, 10) || 0));
    const s = Math.max(0, Math.min(59, parseInt(inputSeconds.value, 10) || 0));
    return h * 3600 + m * 60 + s;
  }

  function clearTimerLoops() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (fallbackIntervalId !== null) {
      clearInterval(fallbackIntervalId);
      fallbackIntervalId = null;
    }
  }

  function stopAlarmEffects() {
    if (alarmIntervalId !== null) {
      clearInterval(alarmIntervalId);
      alarmIntervalId = null;
    }
    if (titleFlashIntervalId !== null) {
      clearInterval(titleFlashIntervalId);
      titleFlashIntervalId = null;
    }
  }

  function startAlarm() {
    clearTimerLoops();
    stopAlarmEffects();
    remainingMs = 0;
    state = "alarming";
    renderDisplay();
    updateUIState();

    // Immediate audio + repeat every 1.15s while flashing
    triggerSoundPattern();
    alarmIntervalId = setInterval(triggerSoundPattern, 1150);

    // Flash browser tab title as well
    titleFlashToggle = false;
    document.title = "⏰ 時間到！ - 倒數計時器";
    titleFlashIntervalId = setInterval(() => {
      titleFlashToggle = !titleFlashToggle;
      document.title = titleFlashToggle ? "⚠️ 倒數結束！ - 倒數計時器" : "⏰ 時間到！ - 倒數計時器";
    }, 650);
  }

  function tick() {
    if (state !== "running") return;
    remainingMs = Math.max(0, endTime - performance.now());
    renderDisplay();

    if (remainingMs <= 0) {
      startAlarm();
      return;
    }
    rafId = requestAnimationFrame(tick);
  }

  function startTimer() {
    ensureAudioContext();
    if (state === "alarming") {
      resetTimer();
    }
    if (configuredSeconds <= 0) return;

    if (state === "idle") {
      totalDurationMs = configuredSeconds * 1000;
      remainingMs = totalDurationMs;
    }

    endTime = performance.now() + remainingMs;
    state = "running";
    updateUIState();
    renderDisplay();

    clearTimerLoops();
    rafId = requestAnimationFrame(tick);
    // Background-tab fallback so completion triggers accurately even when RAF is throttled
    fallbackIntervalId = setInterval(() => {
      if (state !== "running") return;
      const left = endTime - performance.now();
      if (left <= 0) {
        startAlarm();
      } else {
        remainingMs = left;
        renderDisplay();
      }
    }, 250);
  }

  function pauseTimer() {
    if (state !== "running") return;
    remainingMs = Math.max(0, endTime - performance.now());
    clearTimerLoops();
    state = "paused";
    renderDisplay();
    updateUIState();
  }

  function resetTimer() {
    clearTimerLoops();
    stopAlarmEffects();
    state = "idle";
    totalDurationMs = configuredSeconds * 1000;
    remainingMs = totalDurationMs;
    renderDisplay();
    updateUIState();
  }

  function stopAlarm() {
    if (state !== "alarming") return;
    resetTimer();
  }

  // Event Listeners: Primary Controls
  startPauseBtn.addEventListener("click", () => {
    if (state === "running") {
      pauseTimer();
    } else {
      startTimer();
    }
  });

  resetBtn.addEventListener("click", () => {
    ensureAudioContext();
    resetTimer();
  });

  stopAlarmBtn.addEventListener("click", stopAlarm);

  testSoundBtn.addEventListener("click", () => {
    ensureAudioContext();
    triggerSoundPattern();
  });

  // Manual Numeric Inputs
  [inputHours, inputMinutes, inputSeconds].forEach((input) => {
    input.addEventListener("input", () => {
      if (state !== "idle") return;
      const sec = readSecondsFromInputs();
      configuredSeconds = sec;
      totalDurationMs = configuredSeconds * 1000;
      remainingMs = totalDurationMs;
      const { hours, minutes, seconds } = splitSeconds(configuredSeconds);
      targetSummary.textContent = `設定時間：${pad2(hours)} 小時 ${pad2(minutes)} 分 ${pad2(seconds)} 秒`;
      highlightActivePreset();
      renderDisplay();
      updateUIState();
    });

    input.addEventListener("blur", () => {
      if (state !== "idle") return;
      setConfiguredSeconds(readSecondsFromInputs());
    });

    input.addEventListener("focus", () => {
      input.select();
    });
  });

  // Per-unit Stepper Buttons (+ / -)
  stepButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state !== "idle") return;
      ensureAudioContext();
      const unit = btn.dataset.unit;
      const delta = Number(btn.dataset.delta);
      let { hours, minutes, seconds } = splitSeconds(configuredSeconds);

      if (unit === "hours") {
        hours = (hours + delta + 100) % 100;
      } else if (unit === "minutes") {
        minutes = (minutes + delta + 60) % 60;
      } else if (unit === "seconds") {
        seconds = (seconds + delta + 60) % 60;
      }

      setConfiguredSeconds(hours * 3600 + minutes * 60 + seconds);
    });
  });

  // Quick Add/Subtract Chips
  quickButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state !== "idle") return;
      ensureAudioContext();
      const addSec = Number(btn.dataset.addSeconds);
      setConfiguredSeconds(configuredSeconds + addSec);
    });
  });

  // Preset Time Chips
  presetButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state !== "idle") return;
      ensureAudioContext();
      const presetSec = Number(btn.dataset.preset);
      setConfiguredSeconds(presetSec);
    });
  });

  // Volume & Sound Options
  volumeSlider.addEventListener("input", () => {
    volumeValue.textContent = `${volumeSlider.value}%`;
  });

  soundTypeSelect.addEventListener("change", () => {
    ensureAudioContext();
    triggerSoundPattern();
  });

  // Keyboard Shortcuts
  document.addEventListener("keydown", (event) => {
    const tag = document.activeElement?.tagName;
    const isTypingInput = tag === "INPUT" && document.activeElement.type === "number";

    if (event.key === "Escape" && state === "alarming") {
      event.preventDefault();
      stopAlarm();
      return;
    }

    if (isTypingInput) {
      if (event.key === "Enter") {
        document.activeElement.blur();
        if (state === "idle" && configuredSeconds > 0) {
          startTimer();
        }
      }
      return;
    }

    if (event.code === "Space") {
      event.preventDefault();
      if (state === "running") {
        pauseTimer();
      } else if (state === "alarming") {
        stopAlarm();
      } else {
        startTimer();
      }
    } else if (event.key.toLowerCase() === "r") {
      event.preventDefault();
      resetTimer();
    }
  });

  // Initial Render
  syncInputsFromConfigured();
  highlightActivePreset();
  renderDisplay();
  updateUIState();
})();
