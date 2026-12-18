"use strict";

const API = window.SURVEY_API || "";
const PREVIEW = !API;
const STORE = PREVIEW ? "bisindo-preview" : "bisindo-survey";
const STEPS = 3;
const SWIPE_DISTANCE = 90;
const REASONS = ["Bukan isyarat kata ini", "Gerakan salah", "Bentuk tangan salah", "Gerakan terpotong", "Gambar tidak jelas", "Bukan BISINDO"];

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

let manifest = null;
// { sessionId, sampleId, name, ratings: {videoId: rating}, pending: [videoId] }
let session = null;
let screen = "";

/* ---------- Server and storage ---------- */

class Friendly extends Error {}

async function call(action, data = {}) {
  if (PREVIEW) return previewCall(action);
  let body;
  try {
    // No custom headers: Apps Script cannot answer a CORS preflight.
    const response = await fetch(API, { method: "POST", body: JSON.stringify({ action, ...data }) });
    body = await response.json();
  } catch {
    throw new Error("Tidak ada sambungan. Periksa internet lalu coba lagi.");
  }
  if (!body.ok) throw body.retry ? new Error(body.error) : new Friendly(body.error);
  return body;
}

async function previewCall(action) {
  await wait(150);
  if (action !== "start") return {};
  if (!$("name").value) return { needsProfile: true };
  return { session: { sessionId: "preview", sampleId: manifest.sampleId, name: $("name").value, ratings: [] } };
}

function remember() {
  try {
    if (session) localStorage.setItem(STORE, JSON.stringify(session));
    else localStorage.removeItem(STORE);
  } catch { /* Private browsing: the server still has every sent answer. */ }
}

function recall() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE));
    return saved && saved.sampleId === manifest.sampleId ? saved : null;
  } catch {
    return null;
  }
}

function adopt(remote) {
  // Answers still waiting on this phone are newer than what the server has.
  const local = session || recall();
  const ratings = Object.fromEntries(remote.ratings.map((row) => [row.videoId, row]));
  const pending = local && local.sessionId === remote.sessionId ? local.pending : [];
  pending.forEach((id) => { ratings[id] = local.ratings[id]; });
  session = { ...remote, ratings, pending };
  remember();
}

/* Answers queue on the phone and are sent in order, several at once if the
   network is slow. Nothing leaves the queue until the server confirms it. */
let sending = false;
let retryTimer = 0;

async function sync() {
  clearTimeout(retryTimer);
  if (sending || !session || !session.pending.length) return showSaveState();
  sending = true;
  showSaveState();
  const owner = session;
  const batch = owner.pending.map((id) => owner.ratings[id]);
  let failed = false;
  try {
    await call("rate", { sessionId: owner.sessionId, ratings: batch });
    // An answer changed while sending is a new object, so it stays queued.
    owner.pending = owner.pending.filter((id) => !batch.includes(owner.ratings[id]));
    if (session === owner) remember();
  } catch {
    failed = true;
  }
  sending = false;
  showSaveState(failed);
  if (failed) retryTimer = setTimeout(sync, 5000);
  else if (session?.pending.length) sync();
}

function showSaveState(failed = false) {
  const waiting = session ? session.pending.length : 0;
  const node = $("saveState");
  node.classList.toggle("waiting", failed);
  if (PREVIEW || !session || (!waiting && !ratedCount())) node.textContent = "";
  else if (!waiting) node.textContent = "Tersimpan";
  else node.textContent = failed ? "Offline" : "Menyimpan";
  if (PREVIEW) $("doneSave").textContent = "Ini pratinjau. Jawaban tidak dikirim.";
  else if (waiting) $("doneSave").textContent = "Masih mengirim jawaban. Jangan tutup halaman ini.";
  else $("doneSave").textContent = "Semua jawaban sudah terkirim. Anda boleh menutup halaman ini.";
}

/* ---------- Screens ---------- */

function show(name) {
  screen = name;
  document.querySelectorAll("[data-screen]").forEach((node) => { node.hidden = node.dataset.screen !== name; });
  const node = document.querySelector(`[data-screen=${name}]`);
  const step = Number(node.dataset.step) || 0;
  $("main").classList.toggle("wide", name === "rate");
  $("steps").hidden = !step;
  if (step) {
    $("stepTrack").replaceChildren(...Array.from({ length: STEPS }, (_, i) => {
      const bar = document.createElement("i");
      bar.className = i < step ? "on" : "";
      return bar;
    }));
    $("stepTrack").setAttribute("aria-valuenow", step);
    $("stepCount").textContent = `${step}/${STEPS}`;
  }
  document.querySelectorAll("video").forEach((video) => { if (!node.contains(video)) video.pause(); });
  showError("");
  scrollTo(0, 0);
}

function showError(message) {
  const node = document.querySelector(`[data-screen=${screen}] .error`);
  if (!node) return;
  node.textContent = message;
  node.hidden = !message;
  if (message) node.scrollIntoView({ block: "center" });
}

async function busy(button, label, work) {
  const before = button.textContent;
  button.disabled = true;
  button.textContent = label;
  showError("");
  try {
    return await work();
  } catch (error) {
    showError(error.message);
    return null;
  } finally {
    button.disabled = false;
    if (button.textContent === label) button.textContent = before;
  }
}

const play = (video) => video.play().then(() => true, () => false);

/* ---------- Welcome and forms ---------- */

function welcome() {
  const sample = manifest.items.find((item) => item.word === "Halo") || manifest.items[0];
  if (!$("demoVideo").src) $("demoVideo").src = sample.src;
  $("resumeButton").hidden = !session;
  $("switchButton").hidden = !session;
  $("beginButton").hidden = Boolean(session);
  if (session) $("resumeButton").textContent = `Lanjutkan sebagai ${session.name}`;
  show("welcome");
  play($("demoVideo"));
}

const picked = (name) => document.querySelector(`input[name=${name}]:checked`)?.value || "";

function formData() {
  const role = picked("role");
  const deaf = role !== "expert";
  const expert = role !== "deaf";
  return {
    code: $("code").value,
    contact: $("contact").value,
    role,
    name: $("name").value,
    city: $("city").value,
    consent: $("consent").checked,
    profile: {
      deafSince: deaf ? picked("deafSince") : "",
      bisindoSince: picked("bisindoSince"),
      frequency: picked("frequency"),
      dialect: $("dialect").value,
      community: $("community").value,
      expertRole: expert ? $("expertRole").value : "",
      organization: expert ? $("organization").value : "",
      proof: expert ? $("proof").value : "",
    },
  };
}

function profileProblem({ name, city, role, consent, profile }) {
  const empty = (value) => value.trim().length < 2;
  if (empty(name)) return ["Isi nama lengkap.", "name"];
  if (empty(city)) return ["Isi kota.", "city"];
  if (role !== "expert" && !profile.deafSince) return ["Pilih sejak kapan Anda Tuli."];
  if (!profile.bisindoSince) return ["Pilih berapa lama Anda memakai BISINDO."];
  if (!profile.frequency) return ["Pilih seberapa sering Anda memakai BISINDO."];
  if (empty(profile.dialect)) return ["Isi BISINDO daerah mana.", "dialect"];
  if (role !== "deaf" && empty(profile.expertRole)) return ["Isi pekerjaan atau peran Anda.", "expertRole"];
  if (role !== "deaf" && empty(profile.organization)) return ["Isi lembaga.", "organization"];
  if (!consent) return ["Centang persetujuan dulu."];
  return null;
}

function bindForms() {
  $("beginButton").onclick = () => show("code");
  $("resumeButton").onclick = async () => {
    if (!PREVIEW) {
      try {
        adopt((await call("session", { sessionId: session.sessionId })).session);
      } catch (error) {
        // Offline: carry on from what this phone remembers.
        if (error instanceof Friendly) return show("code");
      }
    }
    startRating();
  };
  $("switchButton").onclick = () => {
    if (!PREVIEW && session.pending.length && !confirm("Ada jawaban yang belum terkirim. Tetap ganti orang?")) return;
    session = null;
    remember();
    document.querySelectorAll("form.screen").forEach((form) => form.reset());
    show("code");
  };
  $("stepBack").onclick = () => {
    if (screen === "code") welcome();
    else if (screen === "role") show("code");
    else if (screen === "profile") show("role");
  };

  document.querySelector("[data-screen=code]").onsubmit = async (event) => {
    event.preventDefault();
    const contact = $("contact").value.trim();
    if ($("code").value.trim().length < 2) return showError("Isi kode peserta.");
    if (!contact.includes("@") && contact.replace(/\D/g, "").length < 8) return showError("Isi nomor WhatsApp atau email.");
    const result = await busy(event.submitter, "Memeriksa…", () => call("start", { code: $("code").value, contact }));
    if (!result) return;
    if (!result.session) return show("role");
    adopt(result.session);
    startRating();
  };
  document.querySelector("[data-screen=role]").onsubmit = (event) => {
    event.preventDefault();
    const role = picked("role");
    if (!role) return showError("Pilih salah satu.");
    document.querySelector("[data-for=deaf]").hidden = role === "expert";
    document.querySelector("[data-for=expert]").hidden = role === "deaf";
    show("profile");
  };
  document.querySelector("[data-screen=profile]").onsubmit = async (event) => {
    event.preventDefault();
    const data = formData();
    const problem = profileProblem(data);
    if (problem) {
      if (problem[1]) $(problem[1]).focus();
      return showError(problem[0]);
    }
    const result = await busy(event.submitter, "Menyimpan…", () => call("start", data));
    if (!result) return;
    adopt(result.session);
    startRating();
  };
}

/* ---------- Rating ---------- */

let index = 0;
let current = null;
let upcoming = null;
let moving = false;
let watchedMs = 0;

const total = () => manifest.items.length;
const ratedCount = () => Object.keys(session.ratings).length;

function nextUnrated(from) {
  for (let step = 0; step < total(); step += 1) {
    const at = (from + step) % total();
    if (!session.ratings[manifest.items[at].id]) return at;
  }
  return -1;
}

// After the last unrated clip, someone going back through answers still moves on one by one.
function following() {
  const next = nextUnrated(index + 1);
  return next < 0 && index + 1 < total() ? index + 1 : next;
}

function startRating() {
  const at = nextUnrated(0);
  if (at < 0) return finish();
  show("rate");
  openAt(at);
  sync();
}

function finish() {
  const rows = Object.values(session.ratings);
  const valid = rows.filter((row) => row.verdict === "valid").length;
  $("doneText").textContent = `Anda menilai ${rows.length} video: ${valid} valid, ${rows.length - valid} tidak valid.`;
  $("stage").replaceChildren();
  current = null;
  upcoming = null;
  show("done");
  sync();
}

function makeClip(at) {
  const item = manifest.items[at];
  const takes = manifest.items.filter((other) => other.word === item.word);
  const before = session.ratings[item.id];
  const node = document.createElement("article");
  node.className = "clip";
  node.innerHTML = `
    <span class="stamp stamp-valid">Valid</span><span class="stamp stamp-invalid">Tidak valid</span>
    <div class="clip-head"><h1></h1><p></p></div>
    <div class="clip-video"><video muted loop playsinline preload="auto"></video>
      <span class="clip-play" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg></span></div>
    <div class="clip-foot"><span></span><button type="button" class="speed" aria-pressed="false">Lambat</button></div>`;
  node.querySelector("h1").textContent = item.word;
  let question = "Apakah isyarat ini benar?";
  if (before) question = before.verdict === "valid" ? "Jawaban Anda: valid" : `Jawaban Anda: tidak valid (${before.reason})`;
  node.querySelector(".clip-head p").textContent = question;
  node.querySelector(".clip-foot span").textContent = `Rekaman ${takes.indexOf(item) + 1} dari ${takes.length}`;

  const video = node.querySelector("video");
  const badge = node.querySelector(".clip-play");
  video.muted = true;
  video.src = item.src;
  video.onplaying = () => { badge.hidden = true; };
  video.onpause = () => { badge.hidden = false; };
  video.onerror = () => {
    const box = document.createElement("div");
    const retry = document.createElement("button");
    box.className = "clip-error";
    retry.type = "button";
    retry.className = "button secondary";
    retry.textContent = "Video gagal dimuat. Coba lagi";
    retry.onclick = () => openAt(at);
    box.append(retry);
    node.querySelector(".clip-video").replaceChildren(box);
  };
  const speed = node.querySelector(".speed");
  speed.onclick = () => {
    const slow = video.playbackRate === 1;
    video.playbackRate = slow ? 0.5 : 1;
    speed.setAttribute("aria-pressed", slow);
    play(video);
  };
  bindSwipe(node, video);
  return { at, node, video, badge, shownAt: 0 };
}

function openAt(at) {
  upcoming = null;
  current = makeClip(at);
  $("stage").replaceChildren(current.node);
  activate();
}

async function activate() {
  const clip = current;
  index = clip.at;
  clip.shownAt = Date.now();
  const word = document.createElement("span");
  word.className = "counter-word";
  word.textContent = "Video ";
  $("counter").replaceChildren(word, `${index + 1} dari ${total()}`);
  refreshJump();
  $("bar").style.width = `${(ratedCount() / total()) * 100}%`;
  $("previousButton").disabled = index === 0;
  $("live").textContent = `Video ${index + 1} dari ${total()}. ${manifest.items[index].word}.`;
  // The next clip loads now, so the slide is never followed by a blank card.
  const next = following();
  if (next >= 0 && next !== index) upcoming = makeClip(next);
  // Data saver and low power mode block autoplay. Then the play badge shows.
  if (!(await play(clip.video)) && clip === current) clip.badge.hidden = false;
}

const VERDICT = { valid: "valid", invalid: "tidak valid" };

function refreshJump() {
  const list = $("jump");
  if (list.options.length !== total()) {
    list.replaceChildren(...manifest.items.map((_, at) => new Option("", at)));
  }
  manifest.items.forEach((item, at) => {
    const answer = session.ratings[item.id];
    list.options[at].text = `${at + 1}. ${item.word}: ${answer ? VERDICT[answer.verdict] : "belum dinilai"}`;
  });
  list.value = index;
  // Once every video has an answer, people can stop reviewing at any point.
  const all = ratedCount() === total();
  $("finishButton").hidden = !all;
  $("saveState").hidden = all;
}

async function advance() {
  moving = true;
  const leaving = current;
  const at = following();
  leaving.video.pause();
  leaving.badge.hidden = true;
  if (at >= 0) {
    current = upcoming?.at === at ? upcoming : makeClip(at);
    $("stage").prepend(current.node);
  }
  upcoming = null;
  if (!reducedMotion()) {
    const timing = { duration: 360, easing: "cubic-bezier(.3,.7,.2,1)" };
    leaving.node.animate([{ transform: leaving.node.style.transform || "none" }, { transform: "translateY(108%)" }], { ...timing, fill: "forwards" });
    if (at >= 0) current.node.animate([{ transform: "translateY(-108%)" }, { transform: "none" }], timing);
    await wait(370);
  }
  leaving.node.remove();
  moving = false;
  if (at < 0) finish();
  else activate();
}

function commit(verdict, reason, watchMs) {
  const item = manifest.items[index];
  session.ratings[item.id] = {
    videoId: item.id,
    word: item.word,
    verdict,
    reason,
    watchMs,
    ratedAt: new Date().toISOString(),
  };
  if (!PREVIEW) session.pending = [...session.pending.filter((id) => id !== item.id), item.id];
  remember();
  sync();
  navigator.vibrate?.(15);
  advance();
}

const ready = () => screen === "rate" && !moving && current && !$("reasonDialog").open;

function chooseValid() {
  if (ready()) commit("valid", null, Date.now() - current.shownAt);
}

function chooseInvalid() {
  if (!ready()) return;
  watchedMs = Date.now() - current.shownAt; // Time spent writing the reason does not count.
  settle(current.node);
  current.video.pause();
  const parts = session.ratings[manifest.items[index].id]?.reason?.split("; ") || [];
  document.querySelectorAll("#reasonChips input").forEach((box) => { box.checked = parts.includes(box.value); });
  $("reasonText").value = parts.filter((part) => !REASONS.includes(part)).join("; ");
  updateReason();
  $("reasonDialog").showModal();
}

function readReason() {
  const chips = [...document.querySelectorAll("#reasonChips input:checked")].map((box) => box.value);
  return [...chips, $("reasonText").value.trim()].filter(Boolean).join("; ");
}

function updateReason() {
  $("reasonSubmit").disabled = readReason().length < 2;
}

function settle(node) {
  node.style.transition = "transform .2s";
  node.style.transform = "";
  node.querySelectorAll(".stamp").forEach((stamp) => { stamp.style.opacity = 0; });
}

function bindSwipe(node, video) {
  let start = null;
  node.addEventListener("pointerdown", (event) => {
    if (!ready() || event.button || event.target.closest("button")) return;
    start = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    node.style.transition = "none";
    try { node.setPointerCapture(event.pointerId); } catch { /* The finger already left. */ }
  });
  node.addEventListener("pointermove", (event) => {
    if (start?.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    if (Math.hypot(dx, event.clientY - start.y) > 10) start.moved = true;
    if (!start.moved) return;
    node.style.transform = `translateX(${dx}px) rotate(${dx / 30}deg)`;
    node.querySelector(".stamp-valid").style.opacity = Math.min(1, Math.max(0, -dx / SWIPE_DISTANCE));
    node.querySelector(".stamp-invalid").style.opacity = Math.min(1, Math.max(0, dx / SWIPE_DISTANCE));
  });
  const end = (event) => {
    if (start?.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const { moved } = start;
    start = null;
    if (event.type === "pointercancel") return settle(node);
    if (!moved) return void (video.paused ? play(video) : video.pause());
    if (dx <= -SWIPE_DISTANCE) return chooseValid();
    settle(node);
    if (dx >= SWIPE_DISTANCE) chooseInvalid();
  };
  node.addEventListener("pointerup", end);
  node.addEventListener("pointercancel", end);
}

function downloadAnswers() {
  const { name, sampleId, ratings } = session;
  const text = JSON.stringify({ name, sampleId, ratings: Object.values(ratings) }, null, 2);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  link.download = "penilaian-bisindo.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

function bindRating() {
  $("validButton").onclick = chooseValid;
  $("invalidButton").onclick = chooseInvalid;
  $("previousButton").onclick = () => { if (ready() && index > 0) openAt(index - 1); };
  $("jump").onchange = () => {
    const at = Number($("jump").value);
    if (ready() && at !== index) openAt(at);
    else $("jump").value = index;
  };
  $("finishButton").onclick = () => { if (ready()) finish(); };
  $("reviewButton").onclick = () => {
    show("rate");
    openAt(0);
  };
  $("downloadButton").onclick = downloadAnswers;

  $("reasonChips").append(...REASONS.map((reason) => {
    const label = document.createElement("label");
    const box = document.createElement("input");
    const name = document.createElement("span");
    box.type = "checkbox";
    box.value = reason;
    name.textContent = reason;
    label.append(box, name);
    return label;
  }));
  $("reasonForm").oninput = updateReason;
  $("reasonForm").onsubmit = (event) => {
    event.preventDefault();
    const reason = readReason();
    if (reason.length < 2) return;
    $("reasonDialog").close("sent");
    commit("invalid", reason, watchedMs);
  };
  $("reasonCancel").onclick = () => $("reasonDialog").close("cancel");
  $("reasonDialog").onclose = () => {
    if ($("reasonDialog").returnValue !== "sent" && current) play(current.video);
    $("reasonDialog").returnValue = "";
  };

  addEventListener("keydown", (event) => {
    if (!ready()) return;
    if (event.key === "ArrowLeft") chooseValid();
    else if (event.key === "ArrowRight") chooseInvalid();
  });
  addEventListener("online", sync);
  addEventListener("beforeunload", (event) => { if (session?.pending.length) event.preventDefault(); });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    if (ready()) play(current.video);
    sync();
  });
}

async function begin() {
  $("previewNote").hidden = !PREVIEW;
  document.body.classList.toggle("has-preview", PREVIEW);
  bindForms();
  bindRating();
  try {
    manifest = await (await fetch("manifest.json", { cache: "no-cache" })).json();
  } catch {
    $("main").textContent = "Halaman gagal dimuat. Periksa internet lalu muat ulang.";
    return;
  }
  session = recall();
  welcome();
}

begin();
