const state = {
  manifest: null,
  activeLesson: null,
  activeItems: [],
  activeIndex: -1,
  stopAfterCurrent: false,
  shouldResetPdfOnOpen: false,
  progress: loadProgress(),
};

const els = {
  lessonList: document.querySelector("#lessonList"),
  courseStats: document.querySelector("#courseStats"),
  activeLessonMeta: document.querySelector("#activeLessonMeta"),
  activeLessonTitle: document.querySelector("#activeLessonTitle"),
  audioGrid: document.querySelector("#audioGrid"),
  extrasGrid: document.querySelector("#extrasGrid"),
  pdfLink: document.querySelector("#pdfLink"),
  pdfPages: document.querySelector("#pdfPages"),
  pdfFrameWrap: document.querySelector("#pdfFrameWrap"),
  togglePdfButton: document.querySelector("#togglePdfButton"),
  audioPlayer: document.querySelector("#audioPlayer"),
  nowCode: document.querySelector("#nowCode"),
  nowTitle: document.querySelector("#nowTitle"),
  timeLabel: document.querySelector("#timeLabel"),
  timeFill: document.querySelector("#timeFill"),
  playButton: document.querySelector("#playButton"),
  prevButton: document.querySelector("#prevButton"),
  nextButton: document.querySelector("#nextButton"),
  loopToggle: document.querySelector("#loopToggle"),
  speedSelect: document.querySelector("#speedSelect"),
  resetProgressButton: document.querySelector("#resetProgressButton"),
  showExtrasButton: document.querySelector("#showExtrasButton"),
  extrasDialog: document.querySelector("#extrasDialog"),
  closeExtrasButton: document.querySelector("#closeExtrasButton"),
};

init();

async function init() {
  try {
    if (window.IRODORI_MANIFEST) {
      state.manifest = window.IRODORI_MANIFEST;
    } else {
      const response = await fetch("./data/manifest.json");
      if (!response.ok) {
        throw new Error(`Manifest request failed: ${response.status}`);
      }
      state.manifest = await response.json();
    }
    renderLessons();
    renderExtras();
    bindEvents();
    selectLesson(state.manifest.lessons[0]?.id);
  } catch (error) {
    els.activeLessonTitle.textContent = "無法載入教材資料";
    els.activeLessonMeta.textContent = error.message;
  }
}

function bindEvents() {
  els.playButton.addEventListener("click", togglePlayback);
  els.prevButton.addEventListener("click", () => moveTrack(-1));
  els.nextButton.addEventListener("click", () => moveTrack(1));
  els.loopToggle.addEventListener("change", () => {
    els.audioPlayer.loop = els.loopToggle.checked;
  });
  els.speedSelect.addEventListener("change", () => {
    els.audioPlayer.playbackRate = Number(els.speedSelect.value);
  });
  els.audioPlayer.addEventListener("play", () => {
    els.playButton.textContent = "Ⅱ";
    els.playButton.title = "暫停";
    els.playButton.setAttribute("aria-label", "暫停");
    updateCardPlaybackButtons();
  });
  els.audioPlayer.addEventListener("pause", () => {
    els.playButton.textContent = "▶";
    els.playButton.title = "播放";
    els.playButton.setAttribute("aria-label", "播放");
    updateCardPlaybackButtons();
  });
  els.audioPlayer.addEventListener("loadedmetadata", updateAudioProgress);
  els.audioPlayer.addEventListener("timeupdate", updateAudioProgress);
  els.audioPlayer.addEventListener("ended", () => {
    updateAudioProgress();
    if (els.loopToggle.checked) {
      return;
    }
    markDone(currentItem()?.code, true);
    if (state.stopAfterCurrent) {
      state.stopAfterCurrent = false;
      return;
    }
    moveTrack(1, { autoplay: true });
  });
  els.togglePdfButton.addEventListener("click", togglePdf);
  els.resetProgressButton.addEventListener("click", resetProgress);
  els.showExtrasButton.addEventListener("click", () => els.extrasDialog.showModal());
  els.closeExtrasButton.addEventListener("click", () => els.extrasDialog.close());
}

function loadProgress() {
  try {
    return JSON.parse(localStorage.getItem("irodori-a1-progress") || "{}");
  } catch {
    return {};
  }
}

function saveProgress() {
  localStorage.setItem("irodori-a1-progress", JSON.stringify(state.progress));
}

function lessonProgress(lesson) {
  const total = lesson.audioItems.length;
  if (!total) return { done: 0, total, percent: 0 };
  const done = lesson.audioItems.filter((item) => state.progress[item.code]).length;
  return { done, total, percent: Math.round((done / total) * 100) };
}

function renderLessons() {
  const lessons = state.manifest.lessons;
  els.courseStats.textContent = `${lessons.length} 課 / ${state.manifest.stats.totalAudioCount} 音頻`;
  els.lessonList.innerHTML = lessons.map((lesson) => {
    const progress = lessonProgress(lesson);
    return `
      <button class="lesson-button" type="button" data-lesson-id="${lesson.id}">
        <strong>${escapeHtml(lesson.title)}</strong>
        <span class="lesson-progress">${progress.done}/${progress.total}</span>
        <small>${lesson.pageCount} 頁 PDF</small>
        <div class="progress-track" aria-hidden="true">
          <span class="progress-fill" style="width: ${progress.percent}%"></span>
        </div>
      </button>
    `;
  }).join("");

  els.lessonList.querySelectorAll("[data-lesson-id]").forEach((button) => {
    button.addEventListener("click", () => selectLesson(button.dataset.lessonId));
  });
}

function selectLesson(lessonId) {
  const lesson = state.manifest.lessons.find((item) => item.id === lessonId);
  if (!lesson) return;

  state.activeLesson = lesson;
  state.activeItems = lesson.audioItems;
  state.activeIndex = -1;
  els.activeLessonMeta.textContent = `${lesson.id} / ${lesson.pageCount} 頁 / ${lesson.audioItems.length} 音頻`;
  els.activeLessonTitle.textContent = lessonHeading(lesson);
  els.pdfLink.href = lesson.pdf;
  els.pdfFrameWrap.classList.add("is-hidden");
  els.togglePdfButton.textContent = "顯示可點擊 PDF";
  state.shouldResetPdfOnOpen = true;
  els.audioPlayer.pause();
  els.audioPlayer.removeAttribute("src");
  els.audioPlayer.load();
  state.stopAfterCurrent = false;
  updateNowPlaying(null);
  updateAudioProgress();
  renderAudioGrid();
  renderPdfPages();
  resetPdfScroll();
  resetLessonViewport();
  updateLessonActiveState();
}

function lessonHeading(lesson) {
  return lesson.title.replace(/^L\d{2}\s+/, "");
}

function resetPdfScroll() {
  els.pdfFrameWrap.scrollTop = 0;
  els.pdfFrameWrap.scrollLeft = 0;
  els.pdfPages.scrollTop = 0;
  els.pdfPages.scrollLeft = 0;
}

function resetPdfScrollAfterLayout() {
  resetPdfScroll();
  requestAnimationFrame(() => {
    resetPdfScroll();
    requestAnimationFrame(resetPdfScroll);
  });
  window.setTimeout(resetPdfScroll, 250);
}

function resetLessonViewport() {
  const top = Math.max(0, document.querySelector(".study-panel").offsetTop - 12);
  window.scrollTo({ top, left: 0, behavior: "auto" });
}

function updateLessonActiveState() {
  els.lessonList.querySelectorAll(".lesson-button").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.lessonId === state.activeLesson?.id);
  });
}

function renderAudioGrid() {
  els.audioGrid.innerHTML = state.activeItems.map((item, index) => audioCardTemplate(item, index)).join("");
  bindAudioCards(els.audioGrid, state.activeItems);
}

function renderPdfPages() {
  const pages = state.activeLesson?.pdfMarks || [];
  const itemsByCode = new Map(state.activeItems.map((item, index) => [item.code, { item, index }]));
  els.pdfPages.innerHTML = pages.map((page) => {
    const marks = page.marks
      .filter((mark) => itemsByCode.has(mark.code))
      .map((mark) => {
        const left = (mark.x / page.width) * 100;
        const top = mark.origin === "top-left"
          ? (mark.y / page.height) * 100
          : ((page.height - mark.y) / page.height) * 100;
        return `
          <button
            class="pdf-mark"
            type="button"
            data-pdf-code="${mark.code}"
            style="left: ${left}%; top: ${top}%"
            title="播放 ${mark.code}"
            aria-label="播放 ${mark.code}"
          >${mark.code}</button>
        `;
      })
      .join("");
    return `
      <section
        class="pdf-page"
        data-page-label="P.${page.page}"
        style="aspect-ratio: ${page.width} / ${page.height}"
      >
        <img src="${page.image}" alt="${state.activeLesson.title} 第 ${page.page} 頁" loading="lazy">
        ${marks}
      </section>
    `;
  }).join("");

  els.pdfPages.querySelectorAll("[data-pdf-code]").forEach((button) => {
    button.addEventListener("click", () => {
      const match = itemsByCode.get(button.dataset.pdfCode);
      if (!match) return;
      playItem(state.activeItems, match.index, { stopAfterCurrent: true });
    });
  });
}

function renderExtras() {
  els.extrasGrid.innerHTML = state.manifest.extras.map((item, index) => audioCardTemplate(item, index)).join("");
  bindAudioCards(els.extrasGrid, state.manifest.extras);
}

function bindAudioCards(root, items) {
  root.querySelectorAll("[data-play-index]").forEach((button) => {
    button.addEventListener("click", () => {
      toggleCardPlayback(items, Number(button.dataset.playIndex));
    });
  });
  root.querySelectorAll("[data-replay-index]").forEach((button) => {
    button.addEventListener("click", () => {
      playItem(items, Number(button.dataset.replayIndex), { restart: true });
    });
  });
  root.querySelectorAll("[data-done-code]").forEach((button) => {
    button.addEventListener("click", () => {
      const code = button.dataset.doneCode;
      markDone(code, !state.progress[code]);
    });
  });
}

function audioCardTemplate(item, index) {
  const done = Boolean(state.progress[item.code]);
  const isCurrent = currentItem()?.code === item.code;
  const isPlaying = isCurrent && !els.audioPlayer.paused;
  const playIcon = isPlaying ? "Ⅱ" : "▶";
  const playLabel = isPlaying ? "暫停" : "播放";
  const meta = item.category && item.category !== item.label
    ? `<span class="audio-meta">${escapeHtml(item.category)}</span>`
    : "";
  const duration = item.duration ? formatTime(item.duration) : "--:--";
  return `
    <article class="audio-card ${done ? "is-done" : ""}" data-audio-code="${item.code}">
      <div class="audio-main">
        <span class="audio-code">${item.code}</span>
        <strong>${escapeHtml(item.label)}</strong>
        ${meta}
        <span class="audio-duration">${duration}</span>
      </div>
      <div class="audio-actions">
        <button class="icon-button" type="button" data-replay-index="${index}" title="重新播放 ${item.code}" aria-label="重新播放 ${item.code}">↻</button>
        <button class="icon-button" type="button" data-play-index="${index}" title="${playLabel} ${item.code}" aria-label="${playLabel} ${item.code}">${playIcon}</button>
        <button class="icon-button done-button ${done ? "is-done" : ""}" type="button" data-done-code="${item.code}" title="完成" aria-label="完成">✓</button>
      </div>
    </article>
  `;
}

function playItem(items, index, options = {}) {
  const item = items[index];
  if (!item) return;
  state.activeItems = items;
  state.activeIndex = index;
  state.stopAfterCurrent = Boolean(options.stopAfterCurrent);
  if (els.audioPlayer.src !== new URL(item.file, window.location.href).href) {
    els.audioPlayer.src = item.file;
  }
  if (options.restart) {
    els.audioPlayer.currentTime = 0;
  }
  els.audioPlayer.playbackRate = Number(els.speedSelect.value);
  updateNowPlaying(item);
  updateAudioProgress();
  highlightActiveCard(item.code);
  const playPromise = els.audioPlayer.play();
  if (playPromise && options.reportErrors !== false) {
    playPromise
      .then(updateCardPlaybackButtons)
      .catch(() => {
        els.nowTitle.textContent = "瀏覽器阻止了自動播放，請再按一次播放";
        updateCardPlaybackButtons();
      });
  }
}

function toggleCardPlayback(items, index) {
  const item = items[index];
  if (!item) return;
  if (currentItem()?.code === item.code && !els.audioPlayer.paused) {
    els.audioPlayer.pause();
    return;
  }
  playItem(items, index);
}

function currentItem() {
  return state.activeItems[state.activeIndex] || null;
}

function togglePlayback() {
  if (!els.audioPlayer.src) {
    playItem(state.activeItems, 0);
    return;
  }
  if (els.audioPlayer.paused) {
    els.audioPlayer.play();
  } else {
    els.audioPlayer.pause();
  }
}

function moveTrack(direction, options = {}) {
  if (!state.activeItems.length) return;
  const nextIndex = state.activeIndex < 0
    ? 0
    : Math.min(Math.max(state.activeIndex + direction, 0), state.activeItems.length - 1);
  if (nextIndex === state.activeIndex && direction > 0) return;
  playItem(state.activeItems, nextIndex, options);
}

function updateNowPlaying(item) {
  els.nowCode.textContent = item?.code || "";
  els.nowTitle.textContent = item ? item.label : "尚未選擇音頻";
}

function updateAudioProgress() {
  const current = Number.isFinite(els.audioPlayer.currentTime)
    ? els.audioPlayer.currentTime
    : 0;
  const duration = Number.isFinite(els.audioPlayer.duration)
    ? els.audioPlayer.duration
    : 0;
  const percent = duration > 0 ? Math.min((current / duration) * 100, 100) : 0;
  els.timeLabel.textContent = `${formatTime(current)} / ${formatTime(duration)}`;
  els.timeFill.style.width = `${percent}%`;
}

function formatTime(value) {
  const totalSeconds = Math.max(0, Math.floor(value || 0));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function highlightActiveCard(code) {
  document.querySelectorAll(".audio-card").forEach((card) => {
    card.classList.toggle("is-active", card.dataset.audioCode === code);
  });
  updateCardPlaybackButtons();
  document.querySelectorAll(".pdf-mark").forEach((mark) => {
    mark.classList.toggle("is-active", mark.dataset.pdfCode === code);
  });
}

function updateCardPlaybackButtons() {
  const current = currentItem();
  document.querySelectorAll(".audio-card").forEach((card) => {
    const button = card.querySelector("[data-play-index]");
    if (!button) return;
    const isPlaying = current?.code === card.dataset.audioCode && !els.audioPlayer.paused;
    const label = isPlaying ? "暫停" : "播放";
    button.textContent = isPlaying ? "Ⅱ" : "▶";
    button.title = `${label} ${card.dataset.audioCode}`;
    button.setAttribute("aria-label", `${label} ${card.dataset.audioCode}`);
  });
}

function markDone(code, value) {
  if (!code) return;
  if (value) {
    state.progress[code] = true;
  } else {
    delete state.progress[code];
  }
  saveProgress();
  renderLessons();
  renderAudioGrid();
  renderExtras();
  updateLessonActiveState();
  if (currentItem()) {
    highlightActiveCard(currentItem().code);
  }
}

function resetProgress() {
  state.activeItems.forEach((item) => {
    delete state.progress[item.code];
  });
  saveProgress();
  renderLessons();
  renderAudioGrid();
  renderExtras();
  updateLessonActiveState();
}

function togglePdf() {
  const isHidden = els.pdfFrameWrap.classList.toggle("is-hidden");
  els.togglePdfButton.textContent = isHidden ? "顯示可點擊 PDF" : "隱藏可點擊 PDF";
  if (!isHidden && state.shouldResetPdfOnOpen) {
    resetPdfScrollAfterLayout();
    state.shouldResetPdfOnOpen = false;
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
