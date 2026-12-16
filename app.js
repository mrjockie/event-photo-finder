{
// ---------- settings ----------
const C = Object.assign({ GOOGLE_API_KEY: '', DEFAULT_FOLDER_LINK: '', INDEX_FILE_NAME: 'photo-finder-index.json', THUMB_SIZE: 1280 }, window.APP_CONFIG || {});
const API = C.API_BASE || 'https://www.googleapis.com/drive/v3';
const PREVIEW_UNDER = 0.65;   // keep a small preview for any photo this close (loosest slider end + margin)
const MIN_FACE_PX = 20;       // faces smaller than this are too blurry to compare
const Q = 250;                // descriptor quantization scale (int8)

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
const ls = { get(k) { try { return localStorage.getItem(k) } catch { return null } }, set(k, v) { try { localStorage.setItem(k, v) } catch {} } };

const S = {
  ready: false, refs: [], roots: [], resourceKeys: {}, photos: [], faces: new Map(),
  scanned: false, running: false, stop: false, thr: 0.5, sel: new Set(), matches: [],
  thumbOk: 0, thumbFail: 0, thumbMode: 'thumb', lbIndex: -1, folderKey: '', newlyScanned: 0,
};

// ---------- small UI helpers ----------
let toastT;
function toast(msg, ms = 3500) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); }
function showErr(el, msg) { el.textContent = msg || ''; el.hidden = !msg; }
function apiKey() { return C.GOOGLE_API_KEY || $('#apikey').value.trim(); }
function updateGo() { $('#go').disabled = !S.ready || S.running || !S.refs.length; }

// ---------- links ----------
function parseLinks(text) {
  const out = [];
  for (const raw of text.split(/[\s,]+/).filter(Boolean)) {
    const m = raw.match(/\/folders\/([\w-]{10,})/) || raw.match(/[?&]id=([\w-]{10,})/) || raw.match(/^([\w-]{20,})$/);
    if (!m) continue;
    const rk = raw.match(/[?&]resourcekey=([\w-]+)/);
    if (rk) S.resourceKeys[m[1]] = rk[1];
    if (!out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

// ---------- Google Drive ----------
async function api(path, params = {}, raw = false) {
  const u = new URL(API + path);
  u.searchParams.set('key', apiKey());
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) u.searchParams.set(k, v);
  const headers = {};
  const rk = Object.entries(S.resourceKeys).map(([id, k]) => id + '/' + k).join(',');
  if (rk) headers['X-Goog-Drive-Resource-Keys'] = rk;
  for (let a = 0; ; a++) {
    let r;
    try { r = await fetch(u, { headers }); }
    catch (e) { if (a < 3) { await sleep(1000 * 2 ** a); continue; } throw new Error('Network problem. Check your connection and try again.'); }
    if (r.ok) return raw ? r : r.json();
    if ((r.status === 429 || r.status >= 500) && a < 4) { await sleep(1000 * 2 ** a); continue; }
    let msg = r.statusText, reason = '';
    try { const j = await r.json(); msg = j.error.message; reason = (j.error.details || []).map(d => d.reason).filter(Boolean)[0] || j.error.errors?.[0]?.reason || ''; } catch {}
    const e = new Error(msg); e.status = r.status; e.reason = reason; throw e;
  }
}
function driveError(e) {
  if (e.status === 404) return 'Folder not found. Check the link, and that it is shared as "Anyone with the link".';
  if (e.status === 400 && /key/i.test(e.message)) return 'The Google API key is not valid. See README.md.';
  if (e.status === 403 && /downloadQuota/i.test(e.reason + e.message)) return 'Google limits how often one file can be downloaded per day. Try again later, or open it in Google Drive.';
  if (e.reason === 'API_KEY_HTTP_REFERRER_BLOCKED') return 'The API key does not allow this website. In Google Cloud, add ' + location.origin + '/* under Website restrictions.';
  if (e.reason === 'API_KEY_SERVICE_BLOCKED') return 'The API key is not allowed to use Google Drive. In Google Cloud, add Google Drive API under API restrictions.';
  if (e.reason === 'SERVICE_DISABLED') return 'Google Drive API is not turned on in the API key\'s project. Enable it in Google Cloud, then wait 5 minutes.';
  if (e.status === 403) return 'Google refused the request: ' + e.message + (e.reason ? ' [' + e.reason + ']' : '');
  return e.message || 'Something went wrong.';
}

async function listAll(rootIds, onProgress) {
  const photos = [], indexFiles = [];
  const queue = [];
  let folders = 0;
  for (const id of rootIds) {
    const meta = await api('/files/' + id, { fields: 'id,name,mimeType', supportsAllDrives: true });
    if (meta.mimeType !== 'application/vnd.google-apps.folder') throw Object.assign(new Error('This link is a single file, not a folder. Paste the folder link.'), {});
    S.roots.push(meta.name);
    queue.push({ id, path: meta.name });
  }
  while (queue.length) {
    if (S.stop) break;
    const f = queue.shift(); folders++;
    let pageToken;
    do {
      const r = await api('/files', {
        q: `'${f.id}' in parents and trashed=false`,
        fields: 'nextPageToken,files(id,name,mimeType,thumbnailLink,size,md5Checksum,modifiedTime,imageMediaMetadata(width,height),resourceKey)',
        pageSize: 1000, pageToken, supportsAllDrives: true, includeItemsFromAllDrives: true, orderBy: 'name',
      });
      for (const x of r.files || []) {
        if (x.resourceKey) S.resourceKeys[x.id] = x.resourceKey;
        if (x.mimeType === 'application/vnd.google-apps.folder') queue.push({ id: x.id, path: f.path + ' / ' + x.name });
        else if (x.mimeType.startsWith('image/')) photos.push({ ...x, folder: f.path });
        else if (x.name === C.INDEX_FILE_NAME) indexFiles.push(x);
      }
      pageToken = r.nextPageToken;
      onProgress(photos.length, folders);
    } while (pageToken);
  }
  return { photos, indexFiles };
}

// ---------- descriptor packing (int8 + base64, ~170 chars per face) ----------
function pack(d) { const q = new Int8Array(128); for (let i = 0; i < 128; i++) q[i] = Math.max(-127, Math.min(127, Math.round(d[i] * Q))); let s = ''; for (const b of new Uint8Array(q.buffer)) s += String.fromCharCode(b); return btoa(s); }
function unpack(s) { const b = atob(s), q = new Int8Array(128), d = new Float32Array(128); for (let i = 0; i < 128; i++) q[i] = (b.charCodeAt(i) << 24) >> 24; for (let i = 0; i < 128; i++) d[i] = q[i] / Q; return d; }
const r4 = n => Math.round(n * 1e4) / 1e4;
function toStored(faces) { return faces.map(f => [r4(f.b[0]), r4(f.b[1]), r4(f.b[2]), r4(f.b[3]), pack(f.d)]); }
function fromStored(arr) { return arr.map(a => ({ b: a.slice(0, 4), d: unpack(a[4]) })); }

// ---------- local cache (IndexedDB) ----------
let dbP;
function db() {
  if (!dbP) dbP = new Promise(res => {
    try { const o = indexedDB.open('photo-finder', 1); o.onupgradeneeded = () => o.result.createObjectStore('faces'); o.onsuccess = () => res(o.result); o.onerror = () => res(null); }
    catch { res(null); }
  });
  return dbP;
}
function cacheKey(p) { return p.id + ':' + (p.md5Checksum || p.modifiedTime || '') + ':' + S.thumbSize; }
async function cacheGet(keys) {
  const d = await db(); if (!d) return {};
  return new Promise(res => {
    const out = {}; const st = d.transaction('faces').objectStore('faces');
    let left = keys.length; if (!left) return res(out);
    for (const k of keys) { const rq = st.get(k); rq.onsuccess = () => { if (rq.result) out[k] = rq.result; if (!--left) res(out); }; rq.onerror = () => { if (!--left) res(out); }; }
  });
}
async function cachePut(k, v) { const d = await db(); if (!d) return; try { d.transaction('faces', 'readwrite').objectStore('faces').put(v, k); } catch {} }

// ---------- face model ----------
let opts, cv, cx;
async function initModel() {
  try {
    const tf = faceapi.tf;
    try { await tf.setBackend('webgl'); } catch { await tf.setBackend('cpu'); }
    await tf.ready();
    await Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromUri('models'),
      faceapi.nets.faceLandmark68Net.loadFromUri('models'),
      faceapi.nets.faceRecognitionNet.loadFromUri('models'),
    ]);
    opts = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.4, maxResults: 100 });
    cv = document.createElement('canvas'); cx = cv.getContext('2d', { willReadFrequently: true });
    // No warm-up here: preparing the graphics card freezes the page for several seconds,
    // so it happens on first use (the selfie), after a "please wait" message is shown.
    S.ready = true;
    $('#model').textContent = 'Face recognition ready' + (tf.getBackend() === 'cpu' ? ' (slow mode: this browser has no graphics acceleration).' : '.');
  } catch (e) {
    console.error(e);
    $('#model').textContent = 'Could not start face recognition in this browser. Try the latest Chrome, Edge or Safari.';
  }
  updateGo();
}

// one detection at a time (the GPU is shared); downloads run in parallel
let lock = Promise.resolve();
function detectSerial(src, maxSide) { const p = lock.then(() => detect(src, maxSide)); lock = p.catch(() => {}); return p; }
async function detect(src, maxSide) {
  const w = src.width, h = src.height, k = Math.min(1, maxSide / Math.max(w, h));
  cv.width = Math.round(w * k); cv.height = Math.round(h * k);
  cx.drawImage(src, 0, 0, cv.width, cv.height);
  const res = await faceapi.detectAllFaces(cv, opts).withFaceLandmarks().withFaceDescriptors();
  return res.filter(r => r.detection.box.width >= MIN_FACE_PX).map(r => {
    const b = r.detection.box;
    return { b: [b.x / cv.width, b.y / cv.height, b.width / cv.width, b.height / cv.height], d: r.descriptor };
  });
}
function smallPreview(src, side = 420) {
  const k = Math.min(1, side / Math.max(src.width, src.height));
  const c = document.createElement('canvas'); c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(b => r(b ? URL.createObjectURL(b) : ''), 'image/jpeg', 0.8));
}

// ---------- selfies ----------
async function addSelfies(files) {
  showErr($('#referr'));
  if (!S.ready) { showErr($('#referr'), 'Face recognition is still loading. Try again in a moment.'); return; }
  const msg = $('#model'), before = msg.textContent;
  msg.textContent = S.warm ? 'Reading your face…' : 'Reading your face… The first time takes a few seconds and the page may pause.';
  await new Promise(r => requestAnimationFrame(() => setTimeout(r, 50)));   // let the message appear before the heavy work
  for (const file of files) {
    if (S.refs.length >= 5) { showErr($('#referr'), 'Up to 5 photos of yourself is enough.'); break; }
    let bmp;
    try { bmp = await createImageBitmap(file); } catch { showErr($('#referr'), `Could not open "${file.name}". Use a JPEG or PNG photo.`); continue; }
    const faces = await detectSerial(bmp, 1024);
    if (!faces.length) { showErr($('#referr'), 'No face found in that photo. Use a clear, front-facing photo with good light.'); continue; }
    const f = faces.reduce((a, b) => (b.b[2] * b.b[3] > a.b[2] * a.b[3] ? b : a));   // the biggest face is you
    const [x, y, w, h] = f.b, pad = 0.35;
    const sx = Math.max(0, (x - w * pad) * bmp.width), sy = Math.max(0, (y - h * pad) * bmp.height);
    const sw = Math.min(bmp.width - sx, w * (1 + 2 * pad) * bmp.width), sh = Math.min(bmp.height - sy, h * (1 + 2 * pad) * bmp.height);
    const c = document.createElement('canvas'); c.width = c.height = 144;
    c.getContext('2d').drawImage(bmp, sx, sy, sw, sh, 0, 0, 144, 144);
    S.refs.push({ d: f.d, img: c.toDataURL('image/jpeg', 0.85) });
    if (faces.length > 1) toast('Several faces found. We used the biggest one. Remove it if that is not you.');
  }
  S.warm = true; msg.textContent = before;
  renderRefs(); updateGo();
  if (S.scanned) renderResults();
}
function renderRefs() {
  $('#refs').innerHTML = S.refs.map((r, i) => `<div class="ref"><img src="${r.img}" alt="Your face ${i + 1}"><button data-i="${i}" aria-label="Remove">×</button></div>`).join('');
}

// ---------- matching ----------
function dist(a, b) { let s = 0; for (let i = 0; i < 128; i++) { const t = a[i] - b[i]; s += t * t; } return Math.sqrt(s); }
function best(faces) {
  let bd = Infinity, bi = -1;
  faces.forEach((f, i) => { for (const r of S.refs) { const d = dist(r.d, f.d); if (d < bd) { bd = d; bi = i; } } });
  return { d: bd, i: bi };
}
function computeMatches() {
  const out = [];
  if (!S.refs.length) return out;
  for (const p of S.photos) {
    const f = S.faces.get(p.id); if (!f || !f.length) continue;
    const m = best(f);
    if (m.d <= S.thr) out.push({ p, d: m.d, box: f[m.i].b });
  }
  return out.sort((a, b) => a.d - b.d);
}

// ---------- scanning ----------
function thumbUrl(p, size) { return p.thumbnailLink ? p.thumbnailLink.replace(/=s\d+(-c)?$/, '') + '=s' + size : ''; }
async function loadPhoto(p) {
  if (S.thumbMode === 'thumb' && p.thumbnailLink) {
    try {
      const r = await fetch(thumbUrl(p, S.thumbSize), { credentials: 'omit' });
      if (r.ok) { const b = await createImageBitmap(await r.blob()); S.thumbOk++; return b; }
    } catch {}
    S.thumbFail++;
    if (S.thumbFail >= 3 && S.thumbOk === 0) S.thumbMode = 'full';   // this browser/network blocks thumbnails: use originals
  }
  const r = await api('/files/' + p.id, { alt: 'media', supportsAllDrives: true }, true);
  return createImageBitmap(await r.blob());
}

async function loadIndexFiles(files) {
  let n = 0;
  for (const f of files) {
    try {
      const r = await api('/files/' + f.id, { alt: 'media', supportsAllDrives: true }, true);
      const j = await r.json();
      for (const [id, arr] of Object.entries(j.photos || {})) if (!S.faces.has(id)) { S.faces.set(id, fromStored(arr)); n++; }
    } catch (e) { console.warn('index file skipped', e); }
  }
  return n;
}

async function run() {
  showErr($('#goerr'));
  if (!apiKey()) { showErr($('#goerr'), 'A Google API key is needed. See the Setup box and README.md.'); $('#keycard').hidden = false; return; }
  if (!C.GOOGLE_API_KEY) ls.set('pf-key', apiKey());
  const ids = S.folderIds || parseLinks($('#links').value);
  if (!ids.length) { showErr($('#goerr'), 'Paste the Google Drive folder link first.'); return; }
  const fk = ids.join(',') + '|' + ($('#thorough').checked ? 't' : 'n');
  if (S.scanned && fk === S.folderKey) { renderResults(); return; }   // already scanned: matching is instant

  S.running = true; S.stop = false; $('#stop').hidden = false; updateGo();
  S.folderIds = ids; S.folderKey = fk; S.roots = []; S.photos = []; S.faces = new Map(); S.scanned = false; S.newlyScanned = 0; S.sel.clear();
  S.thumbSize = $('#thorough').checked ? Math.max(C.THUMB_SIZE, 1800) : C.THUMB_SIZE;
  $('#prog').hidden = false; $('#rhead').hidden = false; $('#empty').hidden = true;
  const pstat = $('#pstat'), pbar = $('#pbar');
  pbar.style.width = '2%';
  try {
    pstat.textContent = 'Reading the folder…';
    const { photos, indexFiles } = await listAll(ids, (n, f) => { pstat.textContent = `Found ${n} photos in ${f} folder${f > 1 ? 's' : ''}…`; });
    S.photos = photos;
    $('#evname').textContent = S.roots.join(' · ');
    lockFolder(S.roots.join(' · '));
    if (!photos.length) throw new Error('No photos found in this folder.');

    if (indexFiles.length) { pstat.textContent = 'Loading the organizer’s face index…'; await loadIndexFiles(indexFiles); }
    const todo0 = photos.filter(p => !S.faces.has(p.id));
    if (!$('#nocache').checked && todo0.length) {
      const got = await cacheGet(todo0.map(cacheKey));
      for (const p of todo0) { const v = got[cacheKey(p)]; if (v) S.faces.set(p.id, fromStored(v)); }
    }
    const todo = photos.filter(p => !S.faces.has(p.id));
    const total = photos.length, known = total - todo.length;
    let done = 0, failed = 0;
    const t0 = performance.now();
    const tick = () => {
      const pct = (known + done) / total;
      pbar.style.width = Math.max(2, pct * 100) + '%';
      let eta = '';
      if (done > 4) { const s = (performance.now() - t0) / done * (todo.length - done) / 1000; eta = s > 90 ? ` · about ${Math.round(s / 60)} min left` : ` · about ${Math.max(5, Math.round(s / 5) * 5)} s left`; }
      pstat.textContent = `Checked ${known + done} of ${total} photos${eta}` + (failed ? ` · ${failed} could not be read` : '');
    };
    tick(); renderResults();
    let lastRender = 0;
    let next = 0;
    const worker = async () => {
      while (next < todo.length && !S.stop) {
        const p = todo[next++];
        try {
          const bmp = await loadPhoto(p);
          const faces = await detectSerial(bmp, S.thumbSize);
          S.faces.set(p.id, faces); S.newlyScanned++;
          cachePut(cacheKey(p), toStored(faces));
          if (S.refs.length && faces.length && best(faces).d <= PREVIEW_UNDER) p.preview = await smallPreview(bmp);
          bmp.close?.();
        } catch (e) { failed++; console.warn('skip', p.name, e); if (e.status === 403 && /key|referer|referrer/i.test(e.message)) throw e; }
        done++; tick();
        if (performance.now() - lastRender > 1200) { lastRender = performance.now(); renderResults(); }
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    pstat.textContent = S.stop ? `Stopped. Checked ${known + done} of ${total} photos.` : `Done. Checked all ${total} photos` + (failed ? ` (${failed} could not be read)` : '') + '.';
    pbar.style.width = S.stop ? pbar.style.width : '100%';
    if (!S.stop) S.scanned = true;
  } catch (e) {
    console.error(e);
    showErr($('#goerr'), e.status ? driveError(e) : e.message);
  }
  S.running = false; $('#stop').hidden = true; updateGo();
  $('#mkindex').disabled = !S.faces.size;
  $('#go').textContent = 'Search again';
  renderResults();
}

function lockFolder(name) {
  $('#foldername').textContent = name || 'Event folder';
  $('#folderset').hidden = false; $('#folderin').hidden = true;
}

// ---------- results ----------
function renderResults() {
  S.matches = computeMatches();
  const n = S.matches.length;
  $('#rtitle').textContent = S.refs.length ? `${n} photo${n === 1 ? '' : 's'} of you` : 'Add a photo of yourself';
  $('#rsub').textContent = S.photos.length ? `Searched ${S.faces.size} of ${S.photos.length} photos${S.roots.length ? ' in ' + S.roots.join(', ') : ''}` : '';
  $('#selrow').hidden = !n;
  $('#grid').innerHTML = S.matches.map((m, i) => {
    const p = m.p, src = p.preview || thumbUrl(p, 400), strong = m.d < S.thr - 0.06;
    return `<div class="ph${S.sel.has(p.id) ? ' sel' : ''}" data-i="${i}">
      <button class="im" data-act="open" aria-label="Preview ${esc(p.name)}"><img loading="lazy" src="${esc(src)}" alt="" referrerpolicy="no-referrer"></button>
      <button class="chk" data-act="sel" aria-label="Select ${esc(p.name)}" aria-pressed="${S.sel.has(p.id)}">${S.sel.has(p.id) ? '✓' : ''}</button>
      <span class="tag${strong ? ' hi' : ''}">${strong ? 'Strong match' : 'Possible'}</span>
      <div class="meta"><span title="${esc(p.folder + ' / ' + p.name)}">${esc(p.name)}</span><button class="dl" data-act="dl">Download</button></div>
    </div>`;
  }).join('');
  if (!n && !S.running && S.scanned) $('#grid').innerHTML = `<div class="empty" style="grid-column:1/-1">No photos matched yet. Move the strictness slider toward "More photos", or add another photo of yourself.</div>`;
  updateDock();
}
function updateDock() {
  const k = S.sel.size;
  $('#selcount').textContent = `${k} selected`;
  $('#dock').classList.toggle('on', k > 0);
  $('#share').hidden = !(isMobile && navigator.canShare);
}

// ---------- downloads ----------
async function fetchOriginal(p) { const r = await api('/files/' + p.id, { alt: 'media', supportsAllDrives: true }, true); return r.blob(); }
function saveBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function downloadOne(p) {
  toast(`Downloading ${p.name}…`);
  try { saveBlob(await fetchOriginal(p), p.name); }
  catch (e) { toast(driveError(e) + ' Opening it in Google Drive instead.', 6000); window.open('https://drive.google.com/uc?export=download&id=' + encodeURIComponent(p.id), '_blank', 'noopener'); }
}
function selectedPhotos() { return S.matches.map(m => m.p).filter(p => S.sel.has(p.id)); }
function uniqueName(name, used) {
  if (!used.has(name)) { used.add(name); return name; }
  const dot = name.lastIndexOf('.'), base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
  let i = 2; while (used.has(`${base} (${i})${ext}`)) i++;
  const n = `${base} (${i})${ext}`; used.add(n); return n;
}
let busy = false;
async function downloadZip() {
  if (busy) return; busy = true;
  const list = selectedPhotos();
  const limit = (isMobile ? 300 : 900) * 1024 * 1024;   // split big downloads so the browser does not run out of memory
  const parts = []; let cur = [], size = 0;
  for (const p of list) { const s = +p.size || 8e6; if (cur.length && size + s > limit) { parts.push(cur); cur = []; size = 0; } cur.push(p); size += s; }
  if (cur.length) parts.push(cur);
  const base = (S.roots[0] || 'event-photos').replace(/[^\w\- ]+/g, '').trim() || 'event-photos';
  let done = 0, failed = 0;
  try {
    for (let pi = 0; pi < parts.length; pi++) {
      const zip = new JSZip(), used = new Set();
      let next = 0;
      const worker = async () => {
        while (next < parts[pi].length) {
          const p = parts[pi][next++];
          try { zip.file(uniqueName(p.name, used), await fetchOriginal(p), { binary: true }); }
          catch (e) { failed++; console.warn(e); }
          done++; $('#zip').textContent = `Downloading ${done}/${list.length}…`;
        }
      };
      await Promise.all(Array.from({ length: 3 }, worker));
      $('#zip').textContent = 'Packing ZIP…';
      const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      saveBlob(blob, parts.length > 1 ? `${base} - my photos part ${pi + 1}.zip` : `${base} - my photos.zip`);
    }
    toast(failed ? `${list.length - failed} photos saved. ${failed} could not be downloaded (Google may be limiting downloads). Try again later.` : `${list.length} photos saved.`, 6000);
  } catch (e) { toast('ZIP failed: ' + e.message + '. Try "Download one by one".', 6000); }
  $('#zip').textContent = 'Download ZIP'; busy = false;
}
async function downloadEach() {
  if (busy) return; busy = true;
  const list = selectedPhotos(); let i = 0;
  for (const p of list) {
    $('#one').textContent = `Downloading ${++i}/${list.length}…`;
    try { saveBlob(await fetchOriginal(p), p.name); } catch (e) { toast(p.name + ': ' + driveError(e)); }
    await sleep(500);
  }
  $('#one').textContent = 'Download one by one'; busy = false;
  toast('Done. If only some photos saved, allow "multiple downloads" in your browser and try again.', 6000);
}
// phones: share sheet → "Save image" puts originals in the photo gallery. 10 at a time; the share must start from a tap.
let shareFiles = null, shareQueue = [];
async function sharePhones() {
  if (shareFiles) {
    const files = shareFiles; shareFiles = null;
    try { await navigator.share({ files }); } catch (e) { if (e.name !== 'AbortError') toast('Could not open the share sheet. Use Download ZIP.'); }
    if (shareQueue.length) prepShare(); else { $('#share').textContent = 'Save to phone'; }
    return;
  }
  shareQueue = selectedPhotos().slice();
  prepShare();
}
async function prepShare() {
  const chunk = shareQueue.splice(0, 10);
  $('#share').textContent = `Preparing ${chunk.length}…`;
  const files = [];
  for (const p of chunk) { try { const b = await fetchOriginal(p); files.push(new File([b], p.name, { type: b.type || p.mimeType })); } catch {} }
  if (!files.length || !navigator.canShare({ files })) { toast('This phone cannot save photos this way. Use Download ZIP.'); $('#share').textContent = 'Save to phone'; return; }
  shareFiles = files;
  $('#share').textContent = `Tap to save ${files.length} photo${files.length > 1 ? 's' : ''}` + (shareQueue.length ? ` (${shareQueue.length} more after)` : '');
}

// ---------- lightbox ----------
function openLb(i) {
  const m = S.matches[i]; if (!m) return;
  S.lbIndex = i;
  const img = $('#lbimg'), box = $('#lbbox');
  $('#lbname').textContent = `${m.p.folder} / ${m.p.name}`;
  box.hidden = true;
  img.onload = () => { const [x, y, w, h] = m.box; Object.assign(box.style, { left: x * 100 + '%', top: y * 100 + '%', width: w * 100 + '%', height: h * 100 + '%' }); box.hidden = false; };
  img.onerror = () => { if (m.p.preview && img.src !== m.p.preview) img.src = m.p.preview; };
  img.src = thumbUrl(m.p, 1600) || m.p.preview;
  img.referrerPolicy = 'no-referrer';
  $('#lb').classList.add('on'); $('#lbx').focus();
}
function closeLb() { $('#lb').classList.remove('on'); S.lbIndex = -1; }

// ---------- organizer tools ----------
function downloadIndex() {
  const photos = {};
  for (const p of S.photos) { const f = S.faces.get(p.id); if (f) photos[p.id] = toStored(f); }
  const j = { app: 'event-photo-finder', version: 1, created: new Date().toString(), folder: S.roots.join(' · '), thumbSize: S.thumbSize, photos };
  saveBlob(new Blob([JSON.stringify(j)], { type: 'application/json' }), C.INDEX_FILE_NAME);
  toast(`Saved ${C.INDEX_FILE_NAME}. Upload it into the main event folder in Google Drive.`, 7000);
}
async function copyShareLink() {
  const ids = S.folderIds || parseLinks($('#links').value);
  if (!ids.length) { toast('Paste the event folder link first.'); return; }
  const url = location.origin + location.pathname + '?folder=' + ids.join(',');
  try { await navigator.clipboard.writeText(url); toast('Link copied. Share it with attendees: ' + url, 7000); }
  catch { toast(url, 12000); }
}

// ---------- events ----------
$('#cam').addEventListener('change', e => { addSelfies([...e.target.files]); e.target.value = ''; });
$('#pick').addEventListener('change', e => { addSelfies([...e.target.files]); e.target.value = ''; });
const drop = $('#drop');
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); addSelfies([...e.dataTransfer.files].filter(f => f.type.startsWith('image/'))); });
$('#refs').addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (!b) return; S.refs.splice(+b.dataset.i, 1); renderRefs(); updateGo(); if (S.scanned || S.running) renderResults(); });
$('#go').addEventListener('click', run);
$('#stop').addEventListener('click', () => { S.stop = true; $('#pstat').textContent = 'Stopping…'; });
$('#changefolder').addEventListener('click', () => { if (S.running) return; $('#folderset').hidden = true; $('#folderin').hidden = false; S.folderIds = null; S.roots = []; S.scanned = false; $('#go').textContent = 'Find my photos'; $('#links').focus(); });
let thrT;
$('#thr').addEventListener('input', e => { S.thr = +e.target.value; clearTimeout(thrT); thrT = setTimeout(renderResults, 80); });
$('#grid').addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const i = +b.closest('.ph').dataset.i, m = S.matches[i]; if (!m) return;
  if (b.dataset.act === 'open') openLb(i);
  else if (b.dataset.act === 'dl') downloadOne(m.p);
  else { S.sel.has(m.p.id) ? S.sel.delete(m.p.id) : S.sel.add(m.p.id); renderResults(); }
});
$('#selall').addEventListener('click', () => { S.matches.forEach(m => S.sel.add(m.p.id)); renderResults(); });
$('#selnone').addEventListener('click', () => { S.sel.clear(); renderResults(); });
$('#zip').addEventListener('click', downloadZip);
$('#one').addEventListener('click', downloadEach);
$('#share').addEventListener('click', sharePhones);
$('#lbx').addEventListener('click', closeLb);
$('#lbprev').addEventListener('click', () => openLb((S.lbIndex - 1 + S.matches.length) % S.matches.length));
$('#lbnext').addEventListener('click', () => openLb((S.lbIndex + 1) % S.matches.length));
$('#lbdl').addEventListener('click', () => { const m = S.matches[S.lbIndex]; if (m) downloadOne(m.p); });
document.addEventListener('keydown', e => {
  if (S.lbIndex < 0) return;
  if (e.key === 'Escape') closeLb(); else if (e.key === 'ArrowLeft') $('#lbprev').click(); else if (e.key === 'ArrowRight') $('#lbnext').click();
});
$('#mkindex').addEventListener('click', downloadIndex);
$('#sharelink').addEventListener('click', copyShareLink);

// ---------- start ----------
if (!C.GOOGLE_API_KEY) { $('#keycard').hidden = false; $('#apikey').value = ls.get('pf-key') || ''; }
const qs = new URLSearchParams(location.search);
const preset = qs.get('folder') || C.DEFAULT_FOLDER_LINK;
if (preset) {
  $('#links').value = preset.split(',').map(s => s.trim()).join('\n');
  const ids = parseLinks($('#links').value);
  if (ids.length) {
    lockFolder('Event folder is ready');
    S.folderIds = ids;
    if (apiKey()) api('/files/' + ids[0], { fields: 'name', supportsAllDrives: true }).then(m => { $('#foldername').textContent = m.name; $('#evname').textContent = m.name; }).catch(() => {});
  }
}
initModel();
}
