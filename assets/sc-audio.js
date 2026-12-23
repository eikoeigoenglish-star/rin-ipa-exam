/* SC audio player V5.15: standalone module. Uses its own storage key only. */
(() => {
  "use strict";
  const DATA_DIR = "../data/sc-audio/";
  const STORAGE_KEY = "ipa-sc-audio-progress-v1";
  const SKIP_SECONDS = 10;
  const SAVE_INTERVAL_MS = 5000;
  const END_MARGIN = 1; // 末尾1秒以内は「聴き終えた」とみなす
  const $ = (id) => document.getElementById(id);
  const audio = $("audio");
  const seek = $("seek");
  const playButton = $("play-button");

  let tracks = [];            // 連続再生の順番に並んだ16音声
  let index = -1;
  let ready = false;          // 再生時間を取得し、保存位置へ移動済み
  let pending = 0;            // readyになったら移動する位置
  let lastPosition = 0;
  let wantPlay = false;       // 利用者が再生を求めているか
  let failed = false;
  let seekBlocked = false;    // 配信元が部分取得に非対応
  let scrubbing = false;
  let lastSaved = 0;
  let rate = 1;
  let waitingTimer = 0;
  const errorIds = new Set();

  /* ---------- 保存 ---------- */
  let memory = {version: 1, lastTrack: null, positions: {}};
  let storageOK = true;

  function readStore() {
    if (!storageOK) return memory;
    let raw;
    try { raw = localStorage.getItem(STORAGE_KEY); }
    catch (_) { storageOK = false; return memory; }
    let value = null;
    try { value = JSON.parse(raw || "null"); } catch (_) { /* 壊れた値は空として扱う */ }
    const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
    const clean = {version: 1, lastTrack: null, positions: {}};
    if (isObject(value)) {
      if (typeof value.lastTrack === "string") clean.lastTrack = value.lastTrack;
      if (isObject(value.positions)) {
        for (const [id, pos] of Object.entries(value.positions)) {
          if (Number.isFinite(pos) && pos > 0) clean.positions[id] = pos;
        }
      }
    }
    memory = clean;
    return clean;
  }
  // 別タブの記録を消さないよう、毎回読み直して必要な項目だけ更新する
  function updateStore(change) {
    const store = readStore();
    change(store);
    memory = store;
    if (!storageOK) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); }
    catch (_) { storageOK = false; }
  }
  function savedPosition(track) {
    const pos = readStore().positions[track.id];
    return pos > 0 && pos < track.durationSec ? pos : 0;
  }
  function savePosition() {
    const track = tracks[index];
    // pending > 0 は保存位置への移動がまだ済んでいない状態。0秒で上書きしない
    if (!track || !ready || seekBlocked || pending > 0) return;
    const pos = audio.currentTime;
    const finished = audio.ended || pos >= audio.duration - END_MARGIN;
    lastSaved = Date.now();
    updateStore((store) => {
      if (finished || pos < 1) delete store.positions[track.id];
      else store.positions[track.id] = Math.round(pos * 10) / 10;
    });
    renderTrack(track);
  }

  /* ---------- 表示 ---------- */
  function elt(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function clock(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "--:--";
    const s = Math.floor(seconds);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
  }
  function spoken(seconds) {
    const s = Math.max(0, Math.floor(seconds) || 0);
    return `${Math.floor(s / 60)}分${s % 60}秒`;
  }
  const fullName = (track) => `${track.fieldId} ${track.fieldName} ${track.label}`;
  const speedLabel = (value) => `${Number.isInteger(value) ? value.toFixed(1) : value}×`;

  function setStatus(text, isError = false) {
    clearTimeout(waitingTimer);
    const node = $("player-status");
    if (node.textContent !== text) node.textContent = text;
    node.classList.toggle("is-error", isError);
  }
  function renderTrack(track) {
    const current = tracks[index] === track;
    const saved = savedPosition(track);
    let note = "";
    if (errorIds.has(track.id)) note = "読み込めません";
    else if (current && !audio.paused) note = "再生中";
    else if (saved) note = `${current ? "選択中・" : ""}続き ${clock(saved)}`;
    else if (current) note = "選択中";
    else note = "最初から";
    track.note.textContent = note;
    track.button.classList.toggle("is-error", errorIds.has(track.id));
    if (current) track.button.setAttribute("aria-current", "true");
    else track.button.removeAttribute("aria-current");
    track.card.classList.toggle("is-current", tracks[index]?.fieldId === track.fieldId);
  }
  function renderPlaying() {
    const playing = !audio.paused && !audio.ended;
    playButton.classList.toggle("is-playing", playing);
    playButton.setAttribute("aria-label", playing ? "一時停止" : "再生");
    $("dock").classList.toggle("is-playing", playing);
    refreshTip();
    if (tracks[index]) renderTrack(tracks[index]);
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = playing ? "playing" : "paused";
  }
  function showTime(position) {
    const duration = ready ? audio.duration : NaN;
    $("time-current").textContent = clock(position);
    $("time-total").textContent = clock(duration);
    seek.disabled = !ready;
    seek.max = ready ? String(Math.floor(duration)) : "0";
    if (!scrubbing) seek.value = String(Math.floor(position));
    seek.style.setProperty("--played", ready ? `${Math.min(100, position / duration * 100)}%` : "0%");
    seek.setAttribute("aria-valuetext", ready ? `${spoken(position)}、全体 ${spoken(duration)}` : "再生時間を取得中");
  }
  const position = () => (ready ? audio.currentTime : pending);

  /* ---------- 再生 ---------- */
  function openSource() {
    ready = false;
    failed = false;
    audio.src = DATA_DIR + encodeURIComponent(tracks[index].file);
    audio.load();
    applyRate();
    setStatus("読み込み中…");
    showTime(pending);
  }
  function selectTrack(next, {play = false} = {}) {
    if (!tracks[next]) return;
    savePosition();
    audio.pause();
    index = next;
    const track = tracks[index];
    scrubbing = false;
    seekBlocked = false;
    errorIds.delete(track.id);
    pending = lastPosition = savedPosition(track);
    updateStore((store) => { store.lastTrack = track.id; });
    $("title-field").textContent = `${track.fieldId} ${track.fieldName}`;
    $("title-part").textContent = ` ${track.label}`;
    $("player-title").title = fullName(track);
    openSource();
    tracks.forEach(renderTrack);
    setMediaMetadata(track);
    if (play) startPlayback();
    else { wantPlay = false; renderPlaying(); }
  }
  function startPlayback() {
    if (index < 0) return;
    wantPlay = true;
    if (failed) { // 失敗後の再生ボタンは再読み込みを兼ねる
      errorIds.delete(tracks[index].id);
      pending = lastPosition;
      openSource();
    }
    const requested = index;
    const promise = audio.play();
    if (!promise) return;
    promise.catch((error) => {
      // 教材の切り替えや読み込み失敗による中断は、それぞれの処理側で表示する
      if (requested !== index || error.name === "AbortError" || error.name === "NotSupportedError") return;
      wantPlay = false;
      renderPlaying();
      setStatus(error.name === "NotAllowedError"
        ? "自動で再生できませんでした。再生ボタンを押してください。"
        : "再生できませんでした。もう一度再生ボタンを押してください。", true);
    });
  }
  function togglePlayback() {
    if (audio.paused) startPlayback();
    else { wantPlay = false; audio.pause(); }
  }
  function seekTo(target) {
    if (!Number.isFinite(target)) return;
    if (!ready) {
      pending = lastPosition = Math.max(0, Math.min(target, tracks[index]?.durationSec ?? 0));
      showTime(pending);
      return;
    }
    const safe = Math.max(0, Math.min(target, audio.duration));
    if (safe > 0 && !canSeek()) { reportSeekBlocked(); return; }
    audio.currentTime = safe;
    showTime(safe);
  }
  function canSeek() {
    const ranges = audio.seekable;
    return ranges.length > 0 && ranges.end(ranges.length - 1) > 0;
  }
  function reportSeekBlocked() {
    seekBlocked = true; // 保存済みの位置を0秒で上書きしない
    showTime(audio.currentTime);
    setStatus("この配信環境では再生位置を移動できません。start_local.py か GitHub Pages で開いてください。", true);
  }
  function applyRate() {
    audio.defaultPlaybackRate = rate;
    audio.playbackRate = rate;
    $("speed-value").textContent = speedLabel(rate);
    $("speed-button").setAttribute("aria-label", `再生速度 ${speedLabel(rate)}`);
    speedItems().forEach((item) => item.setAttribute("aria-checked", String(Number(item.dataset.rate) === rate)));
    updatePositionState();
  }

  /* ---------- ロック画面などの操作（対応ブラウザのみ） ---------- */
  function setMediaMetadata(track) {
    if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;
    navigator.mediaSession.metadata = new MediaMetadata({title: fullName(track), artist: "SC音声学習", album: "IPA高度試験対策"});
  }
  function updatePositionState() {
    if (!ready || !navigator.mediaSession?.setPositionState) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: audio.duration, playbackRate: audio.playbackRate,
        position: Math.min(audio.currentTime, audio.duration),
      });
    } catch (_) { /* 表示用の情報なので失敗しても再生は続ける */ }
  }
  function setupMediaSession() {
    if (!("mediaSession" in navigator)) return;
    const actions = {
      play: startPlayback,
      pause: () => { wantPlay = false; audio.pause(); },
      seekbackward: (d) => seekTo(position() - (d.seekOffset || SKIP_SECONDS)),
      seekforward: (d) => seekTo(position() + (d.seekOffset || SKIP_SECONDS)),
      seekto: (d) => seekTo(d.seekTime),
    };
    for (const [name, handler] of Object.entries(actions)) {
      try { navigator.mediaSession.setActionHandler(name, handler); } catch (_) { /* 未対応の操作 */ }
    }
  }

  /* ---------- イベント ---------- */
  function setupAudioEvents() {
    audio.addEventListener("loadedmetadata", () => {
      if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
      if (pending >= audio.duration - END_MARGIN) pending = 0;
      ready = true;
      errorIds.delete(tracks[index].id);
      if (pending > 0) {
        if (canSeek()) audio.currentTime = pending;
        else { reportSeekBlocked(); return; }
      }
      showTime(pending);
      lastPosition = pending;
      updatePositionState();
      // 自動再生できなかった旨の案内が出ているときは消さない
      if (audio.paused && !$("player-status").classList.contains("is-error")) {
        setStatus(pending > 0 ? `${clock(pending)} から再開` : "再生できます");
      }
      renderTrack(tracks[index]);
    });
    // 一部のモバイルブラウザは再生開始時に先頭へ戻すため、一度だけ補正する
    audio.addEventListener("playing", () => {
      if (ready && !seekBlocked && pending > 3 && audio.currentTime < 1) audio.currentTime = pending;
      pending = 0;
      if (!seekBlocked) setStatus("再生中");
      renderPlaying();
    });
    audio.addEventListener("play", renderPlaying);
    audio.addEventListener("pause", () => {
      if (!audio.paused) return; // 切り替え前の音声の遅れて届いた通知
      if (!audio.ended && ready) {
        wantPlay = false;
        savePosition();
        if (!failed && !seekBlocked) setStatus("一時停止中");
      }
      renderPlaying();
    });
    audio.addEventListener("waiting", () => {
      clearTimeout(waitingTimer);
      waitingTimer = setTimeout(() => { if (wantPlay && !failed) setStatus("読み込み中…"); }, 500);
    });
    audio.addEventListener("timeupdate", () => {
      if (!ready) return;
      lastPosition = audio.currentTime;
      if (!scrubbing) showTime(lastPosition);
      if (!audio.paused && Date.now() - lastSaved >= SAVE_INTERVAL_MS) savePosition();
    });
    audio.addEventListener("seeked", () => {
      if (!ready) return;
      pending = 0;
      savePosition();
      updatePositionState();
      if (wantPlay && !audio.paused && !seekBlocked) setStatus("再生中");
    });
    audio.addEventListener("ratechange", updatePositionState);
    // ループがオンのときは audio.loop が優先され、ended は発生しない
    audio.addEventListener("ended", () => {
      savePosition();
      const advance = wantPlay && isOn("auto-switch");
      wantPlay = false;
      if (advance && index + 1 < tracks.length) {
        selectTrack(index + 1, {play: true});
        return;
      }
      renderPlaying();
      setStatus(advance ? "最後の音声まで再生しました" : "再生が終わりました");
    });
    audio.addEventListener("error", () => {
      if (index < 0 || !audio.error) return;
      const position = lastPosition;
      ready = false;
      failed = true;
      wantPlay = false;
      pending = lastPosition = position;
      audio.pause();
      errorIds.add(tracks[index].id);
      showTime(position);
      renderPlaying();
      setStatus(`「${fullName(tracks[index])}」を読み込めませんでした。再生ボタンで再試行するか、ほかの教材を選んでください。`, true);
    });
  }

  const isOn = (id) => $(id).getAttribute("aria-checked") === "true";
  function setupControls() {
    playButton.addEventListener("click", togglePlayback);
    $("back-button").addEventListener("click", () => seekTo(position() - SKIP_SECONDS));
    $("forward-button").addEventListener("click", () => seekTo(position() + SKIP_SECONDS));

    // ドラッグ中は時刻だけを動かし、離したときに一度だけ移動する
    seek.addEventListener("input", () => {
      scrubbing = true;
      showTime(Number(seek.value));
    });
    seek.addEventListener("change", () => {
      scrubbing = false;
      seekTo(Number(seek.value));
    });
    for (const name of ["pointerup", "pointercancel", "blur"]) {
      seek.addEventListener(name, () => setTimeout(() => { scrubbing = false; }, 300));
    }

    setupSpeedMenu();
    setupVolume();
    setupTips();
    for (const id of ["loop-switch", "auto-switch"]) {
      $(id).addEventListener("click", () => { setSwitch(id, !isOn(id)); showTip($(id), 3000); });
      setSwitch(id, false);
    }

    document.addEventListener("keydown", (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || index < 0) return;
      const target = event.target;
      if (target.closest("input,[role=menu],.volume-panel")) return;
      if (event.key === " " && !target.closest("button,a")) {
        event.preventDefault();
        if (!event.repeat) togglePlayback();
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        seekTo(position() + (event.key === "ArrowLeft" ? -SKIP_SECONDS : SKIP_SECONDS));
      }
    });

    window.addEventListener("pagehide", savePosition);
    document.addEventListener("visibilitychange", () => { if (document.hidden) savePosition(); });
  }
  function setSwitch(id, on) {
    $(id).setAttribute("aria-checked", String(on));
    const loop = isOn("loop-switch");
    const waiting = loop && isOn("auto-switch");
    audio.loop = loop;
    $("loop-desc").textContent = "選択中の音声を繰り返します";
    $("auto-desc").textContent = waiting ? "ループを優先中のため待機しています" : "終わったら次の音声へ進みます";
    $("auto-caption").textContent = waiting ? "待機中" : "連続再生";
    $("auto-switch").classList.toggle("is-waiting", waiting);
    $("priority-note").textContent = waiting ? "両方オンのときはループを優先します。次の音声へは進みません。" : "";
  }

  /* ---------- 速度メニュー ---------- */
  const speedItems = () => [...$("speed-menu").querySelectorAll("[role=menuitemradio]")];
  function openSpeedMenu() {
    hideTip();
    $("speed-menu").hidden = false;
    $("speed-button").setAttribute("aria-expanded", "true");
    speedItems().find((item) => item.getAttribute("aria-checked") === "true").focus();
  }
  function closeSpeedMenu(returnFocus) {
    if ($("speed-menu").hidden) return;
    if (returnFocus) $("speed-button").focus({preventScroll: true});
    $("speed-menu").hidden = true;
    $("speed-button").setAttribute("aria-expanded", "false");
  }
  function setupSpeedMenu() {
    const button = $("speed-button");
    const menu = $("speed-menu");
    const columns = 3; // CSSの3列×2段に合わせた上下キーの移動量
    button.addEventListener("click", () => { if (menu.hidden) openSpeedMenu(); else closeSpeedMenu(true); });
    button.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      openSpeedMenu();
    });
    menu.addEventListener("click", (event) => {
      const item = event.target.closest("[role=menuitemradio]");
      if (!item) return;
      rate = Number(item.dataset.rate);
      applyRate();
      closeSpeedMenu(true);
    });
    menu.addEventListener("keydown", (event) => {
      const items = speedItems();
      const now = items.indexOf(document.activeElement);
      const moves = {ArrowRight: now + 1, ArrowLeft: now - 1, ArrowDown: now + columns, ArrowUp: now - columns, Home: 0, End: items.length - 1};
      if (event.key === "Escape") {
        event.preventDefault();
        closeSpeedMenu(true);
      } else if (event.key === "Tab") {
        closeSpeedMenu(true); // 速度ボタンへ戻してから、通常のTab移動に任せる
      } else if (event.key in moves) {
        event.preventDefault();
        items[(moves[event.key] + items.length) % items.length].focus();
      }
    });
    document.addEventListener("pointerdown", (event) => {
      if (!menu.contains(event.target) && !button.contains(event.target)) closeSpeedMenu(false);
    });
  }

  /* ---------- 音量 ---------- */
  function renderVolume() {
    const percent = Math.round(audio.volume * 100);
    const silent = audio.muted || percent === 0;
    const button = $("volume-button");
    button.classList.toggle("is-muted", silent);
    button.classList.toggle("is-loud", !silent && percent >= 50);
    button.setAttribute("aria-label", silent ? "音量 消音中" : `音量 ${percent}%`);
    $("mute-button").setAttribute("aria-pressed", String(audio.muted));
    $("mute-button").textContent = audio.muted ? "消音中" : "消音";
    $("volume").value = String(percent);
    $("volume").style.setProperty("--played", `${audio.muted ? 0 : percent}%`);
    $("volume").setAttribute("aria-valuetext", audio.muted ? `${percent}%（消音中）` : `${percent}%`);
    $("volume-value").textContent = `${percent}%`;
    refreshTip();
  }
  // iPhone・iPadのブラウザは、Webページからの音量変更を受け付けない（消音は可能）
  function canChangeVolume() {
    const probe = document.createElement("audio");
    probe.volume = 0.5;
    return probe.volume === 0.5;
  }
  function closeVolumePanel(returnFocus) {
    if ($("volume-panel").hidden) return;
    if (returnFocus) $("volume-button").focus({preventScroll: true});
    $("volume-panel").hidden = true;
    $("volume-button").setAttribute("aria-expanded", "false");
  }
  function setupVolume() {
    const button = $("volume-button");
    const panel = $("volume-panel");
    const adjustable = canChangeVolume();
    $("volume").hidden = $("volume-value").hidden = !adjustable;
    $("volume-note").hidden = adjustable;
    button.addEventListener("click", () => {
      if (!panel.hidden) { closeVolumePanel(true); return; }
      hideTip();
      panel.hidden = false;
      button.setAttribute("aria-expanded", "true");
      $(adjustable ? "volume" : "mute-button").focus({preventScroll: true});
    });
    $("volume").addEventListener("input", () => {
      audio.volume = Number($("volume").value) / 100;
      audio.muted = false;
    });
    $("mute-button").addEventListener("click", () => { audio.muted = !audio.muted; });
    audio.addEventListener("volumechange", renderVolume);
    panel.addEventListener("keydown", (event) => {
      const last = event.target.id === (adjustable ? "volume" : "mute-button");
      // 最後の項目からのTabは、音量ボタンへ戻してから通常の移動に任せる
      if (event.key === "Escape" || (event.key === "Tab" && !event.shiftKey && last)) closeVolumePanel(true);
    });
    panel.addEventListener("focusout", (event) => {
      const next = event.relatedTarget;
      if (next && next !== button && !panel.contains(next)) closeVolumePanel(false);
    });
    document.addEventListener("pointerdown", (event) => {
      if (!panel.contains(event.target) && !button.contains(event.target)) closeVolumePanel(false);
    });
    renderVolume();
  }

  /* ---------- 操作名と状態の吹き出し ---------- */
  let tipTarget = null;
  let tipTimer = 0;
  function tipText(button) {
    const name = button.getAttribute("aria-label");
    if (button.getAttribute("role") !== "switch") return name;
    const description = $(button.getAttribute("aria-describedby")).textContent;
    return `${name}：${isOn(button.id) ? "オン" : "オフ"}（${description}）`;
  }
  function refreshTip() {
    if (!tipTarget) return;
    const tip = $("player-tip");
    tip.textContent = tipText(tipTarget);
    const dock = $("dock").getBoundingClientRect();
    const target = tipTarget.getBoundingClientRect();
    const center = target.left + target.width / 2 - dock.left;
    const left = Math.max(0, Math.min(center - tip.offsetWidth / 2, dock.width - tip.offsetWidth - 2));
    tip.style.left = `${left}px`;
  }
  function showTip(button, duration = 0) {
    if (!$("speed-menu").hidden || !$("volume-panel").hidden) return;
    clearTimeout(tipTimer);
    tipTarget = button;
    $("player-tip").hidden = false;
    refreshTip();
    if (duration) tipTimer = setTimeout(hideTip, duration);
  }
  function hideTip() {
    clearTimeout(tipTimer);
    tipTarget = null;
    $("player-tip").hidden = true;
  }
  function setupTips() {
    for (const button of $("dock").querySelectorAll(".controls button, #volume-button")) {
      button.addEventListener("pointerenter", (event) => { if (event.pointerType === "mouse") showTip(button); });
      button.addEventListener("pointerleave", (event) => { if (event.pointerType === "mouse") hideTip(); });
      button.addEventListener("focus", () => { if (button.matches(":focus-visible")) showTip(button); });
      button.addEventListener("blur", hideTip);
    }
    document.addEventListener("keydown", (event) => { if (event.key === "Escape") hideTip(); });
  }

  /* ---------- 一覧 ---------- */
  function buildList(fields) {
    const list = $("field-list");
    for (const field of fields) {
      const card = elt("li", "field");
      const heading = elt("h3");
      heading.append(elt("span", "field-num", field.id), elt("span", "", field.name));
      const parts = elt("div", "parts");
      for (const part of field.parts) {
        const track = {...part, fieldId: field.id, fieldName: field.name, card};
        const number = tracks.push(track) - 1;
        const button = elt("button", "track");
        button.type = "button";
        const top = elt("span", "track-top");
        top.append(elt("span", "sr-only", `${field.id} ${field.name}`), elt("strong", "", part.label), elt("span", "track-time", clock(part.durationSec)));
        track.button = button;
        track.note = elt("span", "track-note");
        button.append(top, track.note);
        button.addEventListener("click", () => {
          if (number === index) togglePlayback();
          else selectTrack(number, {play: true});
        });
        parts.append(button);
      }
      card.append(heading, parts);
      list.append(card);
    }
    tracks.forEach(renderTrack);
  }
  function validFields(fields) {
    return Array.isArray(fields) && fields.length > 0 && fields.every((field) =>
      typeof field.id === "string" && typeof field.name === "string" && Array.isArray(field.parts) &&
      field.parts.every((part) => typeof part.id === "string" && typeof part.label === "string" &&
        typeof part.file === "string" && part.durationSec > 0));
  }
  async function init() {
    try {
      const response = await fetch(`${DATA_DIR}manifest.json`, {cache: "no-store"});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!validFields(data.fields)) throw new Error("教材一覧の形式が正しくありません");
      setupAudioEvents();
      setupControls();
      setupMediaSession();
      buildList(data.fields);
      $("player").hidden = false;
      const last = tracks.findIndex((track) => track.id === readStore().lastTrack);
      selectTrack(Math.max(0, last));
      $("list-status").textContent = storageOK ? "" : "このブラウザでは再生位置を保存できません。ページを閉じると続きから再生できなくなります。";
    } catch (error) {
      const status = $("list-status");
      status.classList.add("is-error");
      status.textContent = `教材一覧を読み込めませんでした。Webサーバ経由でページを開いてください。（${error.message}）`;
    }
  }
  init();
})();
