(() => {
  "use strict";

  // Kode = derajat. 090 = atas, 270 = bawah (tukar di sini kalau terbalik).
  const ELEVATION_MAP = new Map([
    ["000", { label: "Level", degrees: 0 }],
    ["022", { label: "Upper side 1/2", degrees: 22.5 }],
    ["045", { label: "Upper side", degrees: 45 }],
    ["067", { label: "Upper side 3/4", degrees: 67.5 }],
    ["090", { label: "Top", degrees: 90 }],
    ["270", { label: "Bottom", degrees: -90 }],
    ["292", { label: "Lower side 3/4", degrees: -67.5 }],
    ["315", { label: "Lower side", degrees: -45 }],
    ["337", { label: "Lower side 1/2", degrees: -22.5 }],
  ]);

  const els = {
    input: document.querySelector("#folderInput"),
    viewer: document.querySelector("#viewer"),
    canvas: document.querySelector("#canvas"),
    status: document.querySelector("#status"),
    message: document.querySelector("#message"),
    elevation: document.querySelector("#elevationSlider"),
    rotation: document.querySelector("#rotationSlider"),
    frame: document.querySelector("#frameSlider"),
    elevationValue: document.querySelector("#elevationValue"),
    rotationValue: document.querySelector("#rotationValue"),
    frameValue: document.querySelector("#frameValue"),
    filename: document.querySelector("#filenameValue"),
    downloadRaw: document.querySelector("#downloadRaw"),
  };

  const state = {
    files: [],
    records: [],
    mode: null,
    elevations: [],
    rotations: [],
    sequence: [],
    currentElevation: 0,
    currentRotation: 0,
    currentFrame: 0,
    cache: new Map(),
    loading: new Map(),
    rawFiles: new Map(),
    currentRecord: null,
    requestId: 0,
  };

  const IMAGE_EXTS = new Set(["png", "webp", "jpg", "jpeg"]);

  function setStatus(text) { els.status.textContent = text; }
  function warn(text) { els.message.textContent = text; els.message.classList.remove("hidden"); }
  function clearWarn() { els.message.classList.add("hidden"); }

  function fmtDegrees(n) {
    return Number.isInteger(n) ? `${n}°` : `${n.toFixed(1)}°`;
  }

  const stemOf = name => name.toLowerCase().replace(/\.[^.]+$/, "");

  // 022 -> 22.5, 067 -> 67.5, 337 -> 337.5
  function codeDegrees(code) {
    const half = Math.round(Number(code) / 22.5) * 22.5;
    return Math.abs(half - Number(code)) <= 0.5 ? half : Number(code);
  }

  function parsePath(path) {
    const slash = path.replaceAll("\\", "/");
    const parts = slash.split("/");
    const name = parts.pop();
    const lower = name.toLowerCase();
    const dot = lower.lastIndexOf(".");
    if (dot < 1) return null;
    const ext = lower.slice(dot + 1);
    if (!IMAGE_EXTS.has(ext)) return null;

    const stem = name.slice(0, dot);
    const tokens = stem.split("_");
    if (!tokens.length) return null;

    // Parse strictly from the end.
    const last = tokens.at(-1);
    const second = tokens.at(-2);

    if (/^\d{3,}$/.test(last) && second && /^\d{3}$/.test(second)) {
      return { kind: "360", elevation: second, rotation: last.slice(-3), name, ext, path: slash };
    }
    if (/^\d{3}$/.test(last)) {
      return { kind: "singleRotation", rotation: last, name, ext, path: slash };
    }
    if (/^\d{1,}$/.test(last)) {
      return { kind: "sequence", frame: Number(last), frameText: last, name, ext, path: slash };
    }
    return null;
  }

  function classify(files) {
    const parsed = [];
    let skipped = 0;
    for (const file of files) {
      const rel = file.webkitRelativePath || file.name;
      const p = parsePath(rel);
      if (!p) { skipped++; continue; }
      p.file = file;
      parsed.push(p);
    }

    // Prefer actual/preview directories. The directory is detected from the relative path.
    const normalize = s => s.replaceAll("\\", "/").split("/").map(x => x.toLowerCase());
    const originals = new Map(), previews = new Map();
    for (const p of parsed) {
      const parts = normalize(p.path);
      const idxOriginal = parts.indexOf("raw") >= 0 ? parts.indexOf("raw") : parts.indexOf("asli");
      const idxPreview = parts.indexOf("preview");
      const key = p.name.toLowerCase();
      if (idxOriginal >= 0) originals.set(key, p);
      else if (idxPreview >= 0) previews.set(key, p);
    }

    // If no asli/preview folders are present, use all parsed files as one source.
    const source = (originals.size || previews.size)
      ? [...new Map([...originals, ...previews].map(([k, v]) => [k, v])).values()]
      : parsed;

    const has360 = source.some(p => p.kind === "360");
    const hasSeq = source.some(p => p.kind === "sequence");

    if (has360 && hasSeq) {
      // Mixed datasets: choose the richer family and count the rest as skipped.
      const n360 = source.filter(p => p.kind === "360").length;
      const nseq = source.filter(p => p.kind === "sequence").length;
      return build360(source.filter(p => p.kind === "360"), skipped + Math.min(n360, nseq));
    }
    if (has360) return build360(source.filter(p => p.kind === "360"), skipped);
    if (hasSeq) return buildSequence(source.filter(p => p.kind === "sequence"), skipped);
    return { mode: "invalid", skipped, count: 0 };
  }

  function build360(items, skipped) {
    const map = new Map();
    for (const p of items) {
      const key = `${p.elevation}|${p.rotation}`;
      const existing = map.get(key);
      // Prefer preview WebP, then PNG/JPEG; but originals are never discarded as fallback.
      if (!existing || score(p) > score(existing)) map.set(key, p);
    }
    const records = [...map.values()];
    const elevations = [...new Set(records.map(r => r.elevation))].sort((a, b) => elevationNumeric(a) - elevationNumeric(b));
    const rotations = [...new Set(records.map(r => r.rotation))].sort((a, b) => Number(a) - Number(b));
    const hasElevation = records.some(r => r.elevation && ELEVATION_MAP.has(r.elevation));
    const mode = hasElevation ? "360" : "360-no-elevation";
    return { mode, records, elevations, rotations, skipped, count: records.length };
  }

  function buildSequence(items, skipped) {
    const map = new Map();
    for (const p of items) {
      if (!map.has(p.frame)) map.set(p.frame, p);
      else if (score(p) > score(map.get(p.frame))) map.set(p.frame, p);
    }
    const sequence = [...map.values()].sort((a, b) => a.frame - b.frame);
    return { mode: "sequence", sequence, skipped, count: sequence.length };
  }

  function score(p) {
    const ext = p.ext;
    const parts = p.path.toLowerCase().split("/");
    const preview = parts.includes("preview");
    return (preview ? 100 : 0) + (ext === "webp" ? 20 : ext === "png" ? 10 : 0);
  }

  function elevationNumeric(code) {
    const map = ELEVATION_MAP.get(code);
    return map ? map.degrees : Number(code);
  }

  function circularDistance(a, b) {
    const x = Number(a), y = Number(b);
    const d = Math.abs(x - y) % 360;
    return Math.min(d, 360 - d);
  }

  function chooseRecord(elevCode, rotCode) {
    const exact = state.records.find(r => r.elevation === elevCode && r.rotation === rotCode);
    if (exact) return exact;

    const elevTarget = elevationNumeric(elevCode);
    const sameElev = state.records.filter(r => r.elevation === elevCode);
    if (sameElev.length) {
      const eligible = sameElev.filter(r => Number(r.rotation) <= Number(rotCode));
      if (eligible.length) {
        return eligible.reduce((best, r) =>
          Number(r.rotation) > Number(best.rotation) ? r : best, eligible[0]);
      }
      // Circular fallback only when there is no non-overpassing rotation.
      return sameElev.reduce((best, r) =>
        circularDistance(r.rotation, rotCode) < circularDistance(best.rotation, rotCode) ? r : best, sameElev[0]);
    }

    const lowerElevs = state.elevations.filter(e => elevationNumeric(e) <= elevTarget);
    const chosenElev = lowerElevs.at(-1) ?? state.elevations[0];
    const lowerRecords = state.records.filter(r => r.elevation === chosenElev);
    if (!lowerRecords.length) return null;

    const eligible = lowerRecords.filter(r => Number(r.rotation) <= Number(rotCode));
    if (eligible.length) {
      return eligible.reduce((best, r) =>
        Number(r.rotation) > Number(best.rotation) ? r : best, eligible[0]);
    }
    return lowerRecords.reduce((best, r) =>
      circularDistance(r.rotation, rotCode) < circularDistance(best.rotation, rotCode) ? r : best, lowerRecords[0]);
  }

  function selectedPath(record) {
    const base = record.name.toLowerCase();
    const all = state.files.filter(f => f.name.toLowerCase() === base);
    const preview = all.find(f => {
      const parts = (f.webkitRelativePath || f.name).toLowerCase().replaceAll("\\", "/").split("/");
      return parts.includes("preview");
    });
    return preview || record.file;
  }

  function findRawFile(record) {
    if (!record) return null;
    const base = stemOf(record.name);
    const all = state.files.filter(f => stemOf(f.name) === base);
    return all.find(f => {
      const parts = (f.webkitRelativePath || f.name).toLowerCase().replaceAll("\\", "/").split("/");
      return parts.includes("raw") || parts.includes("asli");
    }) || null;
  }

  function setCurrentRecord(record) {
    state.currentRecord = record || null;
    els.filename.textContent = record ? record.name : "—";
    els.downloadRaw.disabled = !findRawFile(record);
  }

  async function loadImage(record) {
    if (!record) return null;
    const key = record.path;
    if (state.cache.has(key)) return state.cache.get(key);
    if (state.loading.has(key)) return state.loading.get(key);

    const promise = new Promise((resolve, reject) => {
      const img = new Image();
      const file = selectedPath(record);
      const url = file.url || URL.createObjectURL(file);
      img.onload = () => { if (!file.url) URL.revokeObjectURL(url); state.cache.set(key, img); resolve(img); };
      img.onerror = () => { if (!file.url) URL.revokeObjectURL(url); reject(new Error("Image load failed")); };
      img.src = url;
    }).finally(() => state.loading.delete(key));

    state.loading.set(key, promise);
    return promise;
  }

  function unloadFar() {
    const keep = new Set();
    if (state.mode === "sequence") {
      for (let i = Math.max(0, state.currentFrame - 1); i <= Math.min(state.sequence.length - 1, state.currentFrame + 1); i++) keep.add(state.sequence[i].path);
    } else {
      const ei = state.currentElevation;
      const ri = state.currentRotation;
      for (const e of [ei - 1, ei, ei + 1]) {
        for (const r of [ri - 1, ri, ri + 1]) {
          const ec = state.elevations[e];
          const rc = state.rotations[(r + state.rotations.length) % state.rotations.length];
          if (ec && rc) {
            const rec = chooseRecord(ec, rc);
            if (rec) keep.add(rec.path);
          }
        }
      }
    }
    for (const [key] of state.cache) {
      if (!keep.has(key)) state.cache.delete(key);
    }
  }

  async function show360() {
    const eCode = state.elevations[state.currentElevation];
    const rCode = state.rotations[state.currentRotation];
    const rec = chooseRecord(eCode, rCode);
    if (!rec) return;
    setCurrentRecord(rec);
    const id = ++state.requestId;
    let img;
    try { img = await loadImage(rec); }
    catch { if (id === state.requestId) warn(`Gagal memuat ${rec.name}`); return; }
    if (id !== state.requestId) return;
    draw(img);
    unloadFar();
    const em = ELEVATION_MAP.get(rec.elevation);
    els.elevationValue.textContent = `${em?.label || rec.elevation} (${em ? fmtDegrees(em.degrees) : "—"})`;
    els.rotationValue.textContent = `${rec.rotation} (${fmtDegrees(codeDegrees(rec.rotation))})`;
  }

  async function showSequence() {
    const rec = state.sequence[state.currentFrame];
    if (!rec) return;
    setCurrentRecord(rec);
    const id = ++state.requestId;
    let img;
    try { img = await loadImage(rec); }
    catch { if (id === state.requestId) warn(`Gagal memuat ${rec.name}`); return; }
    if (id !== state.requestId) return;
    draw(img);
    unloadFar();
    els.frameValue.textContent = `Frame ${String(rec.frame).padStart(4, "0")} / ${String(state.sequence.at(-1).frame).padStart(4, "0")}`;
  }

  function draw(img) {
    const maxW = Math.max(1, els.canvas.parentElement.clientWidth - 4);
    const maxH = Math.max(1, Math.min(window.innerHeight * .70, els.canvas.parentElement.clientHeight || window.innerHeight * .70));
    const ratio = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight, 1);
    els.canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
    els.canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const ctx = els.canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, els.canvas.width, els.canvas.height);
    ctx.drawImage(img, 0, 0, els.canvas.width, els.canvas.height);
  }

  function configureUI(result) {
    state.mode = result.mode;
    state.records = result.records || [];
    state.elevations = result.elevations || [];
    state.rotations = result.rotations || [];
    state.sequence = result.sequence || [];
    state.currentElevation = Math.max(0, state.elevations.indexOf("000"));
    state.currentRotation = 0;
    state.currentFrame = 0;
    state.cache.clear();

    els.viewer.classList.remove("hidden");
    els.elevation.disabled = !(state.mode === "360" && state.elevations.length > 1);
    els.rotation.disabled = !(state.mode !== "sequence" && state.rotations.length > 1);
    els.frame.disabled = state.mode !== "sequence" || state.sequence.length <= 1;

    if (state.mode === "sequence") {
      els.elevation.value = 0; els.rotation.value = 0;
      els.frame.min = 0; els.frame.max = Math.max(0, state.sequence.length - 1); els.frame.value = 0;
      els.elevationValue.textContent = "—";
      els.rotationValue.textContent = "—";
      showSequence();
    } else {
      els.elevation.min = 0; els.elevation.max = Math.max(0, state.elevations.length - 1); els.elevation.value = state.currentElevation;
      els.rotation.min = 0; els.rotation.max = Math.max(0, state.rotations.length - 1); els.rotation.value = 0;
      els.frameValue.textContent = "—";
      show360();
    }
  }

  els.input.addEventListener("change", () => {
    state.cache.clear();

    state.files = [...els.input.files];
    clearWarn();
    const result = classify(state.files);

    if (result.mode === "invalid") {
      els.viewer.classList.add("hidden");
      setStatus("No valid images found.");
      return;
    }

    configureUI(result);
    const skipped = result.skipped || 0;
    const label = result.mode === "sequence" ? "Image sequence" : result.mode === "360-no-elevation" ? "360 without elevation" : "360";
    setStatus(`${label} · ${result.count} usable images${skipped ? ` · ${skipped} skipped` : ""}`);
    if (skipped) warn(`${skipped} file(s) were skipped because they did not match a supported filename pattern.`);
  });

  els.elevation.addEventListener("input", () => {
    state.currentElevation = Number(els.elevation.value);
    show360();
  });
  els.rotation.addEventListener("input", () => {
    state.currentRotation = Number(els.rotation.value);
    show360();
  });
  els.frame.addEventListener("input", () => {
    state.currentFrame = Number(els.frame.value);
    showSequence();
  });
  els.downloadRaw.addEventListener("click", () => {
    const raw = findRawFile(state.currentRecord);
    if (!raw) return;
    const url = URL.createObjectURL(raw);
    const a = document.createElement("a");
    a.href = url;
    a.download = raw.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // Contoh bawaan: daftar nama ada di demo/files.js (jalan juga lewat file://)
  function loadDemo() {
    const names = window.DEMO_FILES;
    if (!names?.length) return;
    state.files = names.map(name => ({ name, webkitRelativePath: `demo/${name}`, url: `demo/${encodeURIComponent(name)}` }));
    const result = classify(state.files);
    if (result.mode === "invalid") return;
    configureUI(result);
    setStatus(`Contoh · ${result.count} gambar. Pilih folder untuk memakai dataset sendiri.`);
  }
  loadDemo();

  window.addEventListener("resize", () => {
    const rec = state.mode === "sequence" ? state.sequence[state.currentFrame] : chooseRecord(state.elevations[state.currentElevation], state.rotations[state.currentRotation]);
    const img = rec && state.cache.get(rec.path);
    if (img) draw(img);
  });
})();