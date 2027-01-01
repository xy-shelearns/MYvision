"use strict";
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = n => String(n).padStart(2, "0");
const now = () => new Date();
const ym = d => d.getFullYear() + "-" + pad(d.getMonth() + 1);
const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

/* ---------- storage: local cache + cloud sync ---------- */
let sb = null, user = null, store = {}, dirty = new Set(), timer, syncState = "";
const ls = {
  get(k){ try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k,v){ try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } }
};
let idb;
function openDB(){ return new Promise(res => { try {
  const r = indexedDB.open("myvision", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("kv");
  r.onsuccess = () => res(r.result); r.onerror = () => res(null);
} catch { res(null); } }); }
const ns = () => "cache:" + (user ? user.id : "local");
function idbGet(k){ return new Promise(res => { if(!idb) return res(null);
  const r = idb.transaction("kv").objectStore("kv").get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(null); }); }
function saveLocal(){ if(idb) idb.transaction("kv","readwrite").objectStore("kv").put({store, dirty:[...dirty]}, ns()); }

const get = (k, d) => store[k]?.v ?? d;
function put(k, v){
  store[k] = {v, t: now().toISOString()};
  dirty.add(k); saveLocal();
  clearTimeout(timer); timer = setTimeout(push, 800);
}
function status(s){ syncState = s; const e = $("#sync"); if(e) e.textContent = s; }
async function push(){
  if(!user) return status("Saved on this device only");
  if(!dirty.size) return status("Synced");
  const sent = [...dirty].map(k => ({k, t: store[k].t}));
  const rows = sent.map(({k}) => ({user_id: user.id, key: k, value: store[k].v, updated_at: store[k].t}));
  const {error} = await sb.from("kv").upsert(rows);
  if(error) return status("Not synced yet : " + error.message);
  sent.forEach(({k,t}) => { if(store[k].t === t) dirty.delete(k); });
  saveLocal(); status("Synced");
}
async function pull(){
  if(!user) return;
  let from = 0;
  for(;;){
    const {data, error} = await sb.from("kv").select("key,value,updated_at").order("key").range(from, from + 199);
    if(error) return status("Offline: " + error.message);
    for(const r of data){
      const mine = store[r.key];
      if(!mine || !dirty.has(r.key) || Date.parse(r.updated_at) > Date.parse(mine.t)){
        store[r.key] = {v: r.value, t: r.updated_at}; dirty.delete(r.key);
      }
    }
    if(data.length < 200) break; from += 200;
  }
  saveLocal(); await push();
}

/* ---------- images ---------- */
function pickImage(max, done){
  const i = document.createElement("input"); i.type = "file"; i.accept = "image/*";
  i.onchange = () => { const f = i.files[0]; if(!f) return;
    const keep = data => { const id = "img:" + uid(); put(id, data); done(id); };
    const still = () => { const img = new Image(), url = URL.createObjectURL(f);
    img.onload = () => { URL.revokeObjectURL(url); crop(img, max, keep); };
    img.onerror = () => alert("That image could not be read. Try a JPG or PNG.");
    img.src = url; };
    f.slice(0, 200).text().then(head => {
      if(f.type === "image/gif" || (f.type === "image/webp" && head.includes("ANIM"))){
        if(f.size > 6e6) return alert("Animated file too large (6 MB max).");
        const r = new FileReader(); r.onload = () => keep(r.result); r.readAsDataURL(f);
      } else still();
    }); };
  i.click();
}
function crop(img, max, keep){
  const d = document.createElement("dialog");
  d.innerHTML = `<p>Drag to position the image.</p><canvas style="max-width:100%;max-height:55vh;touch-action:none;cursor:move"></canvas>
    <p><label>Format <select><option value="0">Original</option><option value="1">Square</option><option value="0.8">Portrait 4:5</option><option value="1.7778">Landscape 16:9</option><option value="3">Banner 3:1</option></select></label></p>
    <p><label>Zoom <input type="range" min="1" max="4" step="0.01" value="1"></label></p><button data-ok>Confirm</button> <button data-no>Cancel</button>`;
  document.body.append(d);
  const c = d.querySelector("canvas"), x = c.getContext("2d"), sel = d.querySelector("select"), zoom = d.querySelector("input");
  let cx = img.width / 2, cy = img.height / 2, last = null;
  const view = () => { const r = +sel.value || img.width / img.height, w = Math.min(img.width, img.height * r) / zoom.value; return [w, w / r]; };
  const draw = () => { const [w,h] = view(), k = Math.min(1, max / Math.max(w,h));
    cx = Math.min(Math.max(cx, w/2), img.width - w/2); cy = Math.min(Math.max(cy, h/2), img.height - h/2);
    c.width = w*k; c.height = h*k; x.fillStyle = "#fff"; x.fillRect(0,0,c.width,c.height); x.drawImage(img, cx-w/2, cy-h/2, w, h, 0, 0, c.width, c.height); };
  c.onpointerdown = e => { last = e; c.setPointerCapture(e.pointerId); };
  c.onpointermove = e => { if(!last) return; const k = view()[0] / c.clientWidth; cx -= (e.clientX - last.clientX)*k; cy -= (e.clientY - last.clientY)*k; last = e; draw(); };
  c.onpointerup = () => last = null;
  sel.onchange = zoom.oninput = draw;
  d.onclose = () => d.remove();
  d.querySelector("[data-no]").onclick = () => d.close();
  d.querySelector("[data-ok]").onclick = () => { keep(c.toDataURL("image/jpeg", .8)); d.close(); };
  draw(); d.showModal();
}
function linkView(b){
  let u; try{ u = new URL(b.url); }catch{ return embed(b.url) || `<p class="mute">Invalid link.</p>`; }
  if(u.protocol !== "https:") return `<p class="mute">The link must start with https://.</p>`;
  const h = u.hostname.replace(/^(www|m)\./, ""), yt = h === "youtu.be" ? u.pathname.slice(1) : h === "youtube.com" ? u.searchParams.get("v") || u.pathname.match(/^\/(shorts|live)\/([\w-]+)/)?.[2] : "";
  const mode = b.mode || "player", title = esc(b.title || h + u.pathname), color = hex(b.color) ? `color:${b.color}` : "";
  const a = inner => `<a href="${esc(u.href)}" target="_blank" rel="noopener" style="${color}">${inner}</a>`;
  if(mode === "text") return a("🔗 " + title);
  const thumb = src(b.thumb) || (yt ? `https://img.youtube.com/vi/${encodeURIComponent(yt)}/hqdefault.jpg` : "");
  if(mode === "card") return a(`${thumb ? `<img src="${esc(thumb)}" alt="" style="width:100%;max-height:220px;object-fit:cover;border-radius:12px">` : ""}<div><b>${title}</b><br><small>${esc(h)}</small></div>`);
  const ig = h === "instagram.com" && u.pathname.match(/\/(p|reel|tv)\/([\w-]+)/);
  const player = ig ? `<iframe src="https://www.instagram.com/${ig[1]}/${ig[2]}/embed" style="width:100%;max-width:420px;height:560px;border:0" loading="lazy"></iframe>` : embed(b.url);
  return player + (b.title || ig ? `<div>${a(title)}</div>` : "");
}
function linkDialog(b, done){
  const d = document.createElement("dialog");
  d.innerHTML = `<p><label>Displayed title <input data-k="title" value="${esc(b.title)}"></label></p>
    <p><label>Display <select data-k="mode">${[["player","Embedded player"],["card","Preview with thumbnail"],["text","Simple link"]].map(([v,l]) => `<option value="${v}" ${(b.mode || "player") === v ? "selected" : ""}>${l}</option>`).join("")}</select></label></p>
    <p><label>Link colour <input type="color" data-k="color" value="${hex(b.color) || "#a83279"}"></label></p>
    <button data-thumb>Choose thumbnail</button> <button data-ok>Done</button>`;
  document.body.append(d); d.onclose = () => d.remove();
  d.oninput = e => { const k = e.target.dataset.k; if(k){ b[k] = e.target.value; done(); } };
  d.querySelector("[data-thumb]").onclick = () => { d.close(); pickImage(800, img => { b.thumb = img; b.mode = "card"; done(); }); };
  d.querySelector("[data-ok]").onclick = () => d.close();
  d.showModal();
}
function embed(url){
  let u; try{ u = new URL(url); }catch{ return ""; }
  if(u.protocol !== "https:") return "";
  const h = u.hostname.replace(/^(www|m)\./, ""), p = u.pathname;
  const frame = (link, height) => `<iframe src="${esc(link)}" style="width:100%;border:0;border-radius:12px;${height}" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe>`;
  const wide = "aspect-ratio:16/9";
  const yt = h === "youtu.be" ? p.slice(1) : h === "youtube.com" ? u.searchParams.get("v") || p.match(/^\/(shorts|embed|live)\/([\w-]+)/)?.[2] : "";
  if(yt) return frame("https://www.youtube.com/embed/" + encodeURIComponent(yt), wide);
  if(h === "vimeo.com" && /^\/\d+/.test(p)) return frame("https://player.vimeo.com/video/" + p.match(/\d+/)[0], wide);
  if(h === "open.spotify.com") return frame("https://open.spotify.com/embed" + p.replace(/^\/intl-\w+/, ""), "height:152px");
  if(h === "soundcloud.com") return frame("https://w.soundcloud.com/player/?url=" + encodeURIComponent(url), "height:166px");
  if(/\.(mp4|webm)$/i.test(p)) return `<video src="${esc(u.href)}" controls playsinline style="width:100%"></video>`;
  if(/\.(mp3|m4a|wav|ogg)$/i.test(p)) return `<audio src="${esc(u.href)}" controls style="width:100%"></audio>`;
  if(/\.(gif|jpe?g|png|webp)$/i.test(p)) return `<img src="${esc(u.href)}" alt="" style="max-width:100%">`;
  return `<a class="card row" href="${esc(u.href)}" target="_blank" rel="noopener">🔗 ${esc(h + p)}</a>`;
}
const FONTS = [["Default",""],["Classic","Georgia,serif"],["Modern","Arial,sans-serif"],["Elegant","'Palatino Linotype',Palatino,serif"],["Handwritten","'Segoe Print','Bradley Hand',cursive"],["Typewriter","'Courier New',monospace"]];
FONTS.push(["Times New Roman","'Times New Roman',serif"],["Arial","Arial,sans-serif"],["Calibri","Calibri,Carlito,sans-serif"],["Verdana","Verdana,sans-serif"],["Comic Sans","'Comic Sans MS',cursive"]);
const MORE = "Lora,Merriweather,Playfair Display,Cormorant Garamond,EB Garamond,Libre Baskerville,Cinzel,Roboto,Open Sans,Montserrat,Poppins,Nunito,Quicksand,Raleway,Oswald,Bebas Neue,Dancing Script,Great Vibes,Pacifico,Sacramento,Parisienne,Caveat,Kalam,Indie Flower,Shadows Into Light,Patrick Hand,Gochi Hand,Comic Neue,Bangers,Luckiest Guy,Chewy,Fredoka,Bubblegum Sans,Lobster,Press Start 2P,VT323,Pixelify Sans,Silkscreen,DotGothic16,Creepster,Monoton,Special Elite,Courier Prime,Amiri".split(",");
const gf = (name, extra = "") => { const href = "https://fonts.googleapis.com/css2?family=" + encodeURIComponent(name) + extra;
  if(![...document.querySelectorAll("link")].some(l => l.getAttribute("href") === href)){ const l = document.createElement("link"); l.rel = "stylesheet"; l.href = href; document.head.append(l); } };
function loadFonts(){
  get("fonts", []).forEach(n => { if(!MORE.includes(n)) return; gf(n); if(!FONTS.some(f => f[0] === n)) FONTS.push([n, `'${n}',sans-serif`]); });
}
function fontLibrary(done){
  const d = document.createElement("dialog"), have = () => get("fonts", []);
  const draw = () => { d.innerHTML = `<h3>More fonts</h3><div style="max-height:55vh;overflow:auto">${MORE.map(n => `<div class="row" style="margin:6px 0"><span class="grow" style="font-family:'${n}';font-size:22px">${n}</span><button data-f="${n}" ${have().includes(n) ? "disabled" : ""}>${have().includes(n) ? "Added ✓" : "⬇ Download"}</button></div>`).join("")}</div><button data-close>Done</button>`; };
  MORE.forEach(n => gf(n, "&text=" + encodeURIComponent(n)));
  d.onclick = e => { const n = e.target.dataset.f; if(n){ put("fonts", [...have(), n]); loadFonts(); draw(); } if("close" in e.target.dataset) d.close(); };
  d.onclose = () => { d.remove(); done(); };
  draw(); document.body.append(d); d.showModal();
}
const hex = v => /^#[0-9a-f]{6}$/i.test(v) ? v : "";
function css(t = {}){
  return [hex(t.color) && `color:${t.color}`, hex(t.bg) && `background:${t.bg}`, FONTS[t.font]?.[1] && `font-family:${FONTS[t.font][1]}`,
    +t.size && `font-size:${+t.size}px`, t.bold && "font-weight:700", t.italic && "font-style:italic", t.underline && "text-decoration:underline"].filter(Boolean).map(r => r + "!important").join(";");
}
function styleForm(box, value, change, marks){
  loadFonts();
  const t = {...value};
  box.innerHTML = `<p><label>Font <select data-k="font">${FONTS.map((f,i) => `<option value="${i}" ${+t.font === i ? "selected" : ""}>${f[0]}</option>`).join("")}</select></label> <button type="button" data-more>More fonts…</button></p>
    <p><label>Size <input type="number" data-k="size" min="10" max="72" placeholder="auto" value="${+t.size || ""}"></label></p>
    ${[["color","Text colour"],["bg","Background / highlight colour"]].map(([k,l]) => `<p><label>${l} <input type="color" data-k="${k}" value="${hex(t[k]) || (k === "bg" ? "#fff3a3" : "#a83279")}"></label> <input data-k="${k}" size="8" placeholder="#a83279" value="${hex(t[k])}" aria-label="Code for ${l}"></p>`).join("")}
    ${marks ? [["bold","Bold"],["italic","Italic"],["underline","Underline"]].map(([k,l]) => `<label><input type="checkbox" data-k="${k}" ${t[k] ? "checked" : ""}> ${l}</label> `).join("") : ""}
    <p><button data-reset>Reset</button></p>`;
  box.oninput = e => { e.stopPropagation(); const el = e.target, k = el.dataset.k; if(!k) return;
    t[k] = el.type === "checkbox" ? el.checked : el.value;
    if((k === "color" || k === "bg") && hex(el.value)) box.querySelectorAll(`[data-k=${k}]`).forEach(o => { if(o !== el) o.value = el.value; });
    change({...t}); };
  box.querySelector("[data-more]").onclick = () => fontLibrary(() => styleForm(box, t, change, marks));
  box.querySelector("[data-reset]").onclick = () => { change({}); styleForm(box, {}, change, marks); };
}
function styleDialog(value, change){
  const d = document.createElement("dialog"), body = document.createElement("div"), ok = document.createElement("button");
  ok.textContent = "Done"; ok.onclick = () => d.close(); d.onclose = () => d.remove();
  d.append(body, ok); document.body.append(d); styleForm(body, value, change, true); d.showModal();
}
function titleStyle(){
  let e = document.getElementById("tstyle");
  if(!e){ e = document.createElement("style"); e.id = "tstyle"; document.head.append(e); }
  const r = css(get("titleStyle", {}));
  e.textContent = r ? `main h1,main h2,main h3,#title{${r}}` : "";
}
function iconSize(){
  let e = document.getElementById("isize");
  if(!e){ e = document.createElement("style"); e.id = "isize"; document.head.append(e); }
  const n = Math.min(64, Math.max(20, +get("iconSize", 34) || 34));
  e.textContent = `#side .th{width:${n}px!important;height:${n}px!important;min-width:${n}px;font-size:${Math.round(n*.6)}px;display:inline-flex;align-items:center;justify-content:center;overflow:hidden;object-fit:cover}#side .th img{width:100%;height:100%;object-fit:cover}`;
}
function wallpaper(){
  document.getElementById("wall")?.remove();
  const w = get("wall"); if(!w) return;
  const link = w.url || src(w.img); if(!link) return;
  const e = document.createElement(/\.(mp4|webm)(\?|$)/i.test(link) ? "video" : "img");
  e.id = "wall"; e.src = link; e.muted = e.autoplay = e.loop = e.playsInline = true;
  e.style.cssText = "position:fixed;inset:0;width:100%;height:100%;object-fit:cover;z-index:-1;opacity:.45;pointer-events:none";
  document.body.append(e);
}
function wallSettings(m){
  const box = document.createElement("section");
  box.innerHTML = `<h3>Wallpaper</h3><div class="row"><button>Choose an image or GIF</button><button>Paste a link (GIF or MP4)</button><button>Remove</button></div>`;
  const [a,b,c] = box.querySelectorAll("button"), set = v => { put("wall", v); wallpaper(); };
  a.onclick = () => pickImage(1600, img => set({img}));
  b.onclick = () => { const url = prompt("Direct link starting with https:// and ending in .gif or .mp4"); if(url?.startsWith("https://")) set({url: url.trim()}); };
  c.onclick = () => set(null);
  box.insertAdjacentHTML("beforeend", `<h3>Icon size</h3><input type="range" min="20" max="64" value="${+get("iconSize", 34)}" aria-label="Icon size">`);
  box.querySelector("input[type=range]").oninput = e => { e.stopPropagation(); put("iconSize", +e.target.value); iconSize(); };
  box.insertAdjacentHTML("beforeend", `<h3>Heading style</h3><div></div>`);
  styleForm(box.lastElementChild, get("titleStyle", {}), v => { put("titleStyle", v); titleStyle(); });
  m.append(box);
}
const src = id => { const d = id && get(id); return typeof d === "string" && /^data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+$/.test(d) ? d : ""; };

/* ---------- theme ---------- */
const theme = () => get("theme", {mode: "light", accent: "#a83279"});
function applyTheme(){
  const t = theme(), a = /^#[0-9a-f]{6}$/i.test(t.accent) ? t.accent : "#a83279";
  const [r,g,b] = [1,3,5].map(i => parseInt(a.substr(i,2),16));
  const root = document.documentElement;
  root.dataset.mode = t.mode; root.style.setProperty("--accent", a);
  root.style.setProperty("--on", (r*299+g*587+b*114)/1000 > 150 ? "#17121a" : "#ffffff");
}
function hsl2hex(h,s,l){ const a = s*Math.min(l,1-l), f = n => { const k=(n+h/30)%12; return pad2(Math.round(255*(l-a*Math.max(-1,Math.min(k-3,9-k,1))))); }; return "#"+f(0)+f(8)+f(4); }
const pad2 = n => n.toString(16).padStart(2,"0");

/* ---------- pages & tabs ---------- */
const pages = () => get("pages", []);
const savePages = p => put("pages", p);
const blocksOf = id => get("page:" + id, [{id: uid(), type: "p", text: ""}]);
function addPage(name, parent = null){
  const p = {id: uid(), name, parent, icon: null};
  savePages([...pages(), p]); put("page:" + p.id, [{id: uid(), type: "p", text: ""}]);
  return p;
}
function removePage(id){
  const all = pages(), gone = new Set([id]);
  let grew = true;
  while(grew){ grew = false; all.forEach(p => { if(gone.has(p.parent) && !gone.has(p.id)){ gone.add(p.id); grew = true; } }); }
  savePages(all.filter(p => !gone.has(p.id)));
  gone.forEach(g => put("page:" + g, []));
}
const thumb = (p, fallback = "📄") => src(p.icon) ? `<img class="th" src="${src(p.icon)}" alt="">` : `<span class="th">${fallback}</span>`;

/* ---------- dialog ---------- */
const dlg = $("#dlg");
function menu(title, items){
  dlg.innerHTML = `<h3>${esc(title)}</h3><div class="list">${items.map((x,i)=>`<button data-i="${i}">${esc(x[0])}</button>`).join("")}<button data-i="-1">Cancel</button></div>`;
  dlg.onclick = e => { const b = e.target.closest("button"); if(!b) return; dlg.close(); const x = items[b.dataset.i]; if(x) x[1](); };
  dlg.showModal();
}

/* ---------- router ---------- */
function go(h){ if(location.hash === "#" + h) render(); else location.hash = h; }
window.addEventListener("hashchange", () => { document.body.classList.remove("open"); render(); window.scrollTo(0,0); });
$("#menu").onclick = e => { e.stopPropagation(); document.body.classList.toggle("open"); };
$("#main").addEventListener("click", () => document.body.classList.remove("open"));

function nav(){
  const [v, id] = location.hash.slice(1).split("/");
  const link = (h, label, icon) => `<a href="#${h}" class="${(v||"today") === h.split("/")[0] && (!h.includes("/") || id === h.split("/")[1]) ? "on" : ""}">${icon}<span>${esc(label)}</span></a>`;
  const icon = i => `<span class="th">${i}</span>`;
  $("#side").innerHTML = "<small>My space</small>" +
    [["today","Home","🏠"],["profile","Profile and goals","✨"],["todo","Tasks","✅"],["library","Library","📚"],["wrapped","Wrapped","📊"],["archive","Archive","🗂️"],["settings","Settings","🎨"]].map(([r,l,i]) => link(r, l, icon(i))).join("") +
    "<small>My tabs</small>" + pages().filter(p => !p.parent).map(p => link("page/" + p.id, p.name, thumb(p))).join("") +
    `<button id="newtab">+ New tab</button><small id="sync">${esc(syncState)}</small>`;
  $("#newtab").onclick = () => { const n = prompt("Tab name"); if(n?.trim()) go("page/" + addPage(n.trim()).id); };
}
const GROUPS = [["My work","work"],["My dreams","dreams"],["Self care","care"],["My tabs","other"]];

function render(){
  if(!store) return;
  applyTheme(); nav();
  const [v, a] = location.hash.slice(1).split("/");
  const m = $("#main"); m.onclick = m.oninput = m.onchange = m.onkeydown = null;
  ({page: pageView, wrapped: wrappedView, archive: archiveView, settings: settingsView, today: todayView, todo: todoView, library: libraryView,  profile: profileView}[v] || todayView)(m, a);
  if(v === "settings") wallSettings(m);
  wallpaper();
  loadFonts();
  iconSize();
  titleStyle();
}

/* ---------- vision board ---------- */
function visionView(m){
  const list = get("visions", []), done = list.filter(v => v.done).length;
  const p = get("profile", {});
  const set = fn => put("visions", fn(get("visions", [])));
  m.innerHTML = `<header class="vhead" style="${src(p.visionBanner) ? `background-image:linear-gradient(0deg,#000a,#0001),url(${src(p.visionBanner)})` : ""}">
      <div><h1>My vision</h1><p>What I am building, one picture at a time.</p></div>
      <div class="row"><span>${done} achieved out of ${list.length}</span><button data-a="cover">Change cover</button><button data-a="add">Add a dream</button></div></header>
    ${list.length ? "" : `<p class="mute">Your board is empty. Add a first dream, then its photo.</p>`}
    <div class="board">${list.map(v => `<article class="dream${v.done ? " done" : ""}" data-v="${v.id}">
      <button class="pic" data-a="img" style="${src(v.img) ? `background-image:url(${src(v.img)})` : ""}" aria-label="Choose a photo">${src(v.img) ? "" : "Add a photo"}</button>
      <input data-f="title" value="${esc(v.title)}" placeholder="My dream" aria-label="Dream">
      <input data-f="next" value="${esc(v.next)}" placeholder="Next step" aria-label="Next step">
      <div class="row"><label class="grow"><input type="checkbox" ${v.done ? "checked" : ""}> Achieved</label><button data-a="del" aria-label="Delete">✕</button></div></article>`).join("")}</div>`;
  m.oninput = e => { const t = e.target, card = t.closest("[data-v]"); if(!card) return;
    const patch = t.type === "checkbox" ? {done: t.checked} : {[t.dataset.f]: t.value};
    set(all => all.map(v => v.id === card.dataset.v ? {...v, ...patch} : v));
    if(t.type === "checkbox") render(); };
  m.onclick = e => { const b = e.target.closest("button"); if(!b) return; const a = b.dataset.a, id = b.closest("[data-v]")?.dataset.v;
    if(a === "add"){ set(all => [...all, {id: uid(), title: "", next: "", img: null, done: false}]); render(); }
    else if(a === "cover") pickImage(1400, img => { put("profile", {...get("profile",{}), visionBanner: img}); render(); });
    else if(a === "img") pickImage(900, img => { set(all => all.map(v => v.id === id ? {...v, img} : v)); render(); });
    else if(a === "del" && confirm("Delete this dream?")){ set(all => all.filter(v => v.id !== id)); render(); }
  };
}

/* ---------- today, to-do, timer ---------- */
const tasks = () => get("tasks", []);
const addTask = () => { put("tasks", [{id: uid(), title: "", text: "", date: now().toISOString()}, ...tasks()]); go("todo"); };
const dur = ms => { const s = Math.floor(ms / 1000); return [s / 3600, s / 60 % 60, s % 60].map(n => String(Math.floor(n)).padStart(2, "0")).join(":"); };
const elapsed = r => r ? r.acc + (r.start ? Date.now() - r.start : 0) : 0;
let tick;
setInterval(() => document.querySelectorAll("[data-clock]").forEach(c => { if(+c.dataset.start) c.textContent = dur(elapsed({acc: +c.dataset.acc, start: +c.dataset.start})); }), 500);
function todayView(m){
  m.oninput = m.onchange = null;
  const banner = src(get("todayBanner"));
  m.innerHTML = `<header class="vhead" style="min-height:260px;flex-direction:column;justify-content:center;align-items:center;text-align:center;${banner ? `background-image:linear-gradient(#0003,#0006),url(${banner})` : ""}">
      <h1>${esc(now().toLocaleDateString("en-GB", {weekday: "long", day: "numeric", month: "long"}))}</h1>
      <div class="row"><button data-a="task">+ Add a task</button><button data-a="banner">Add a banner</button></div></header>
    <h3>Instants <button data-a="shot" aria-label="Add a photo">+</button></h3>${shotGrid(instants().filter(i => i.date === day()))}`;
  m.onclick = e => { const a = e.target.closest("button")?.dataset.a;
    if(a === "task") addTask();
    if(a === "shot") addInstant();
    if(a === "delshot") delInstant(e);
    if(a === "banner") pickImage(1600, img => { put("todayBanner", img); render(); }); };
}
function todoView(m){
  m.onchange = null;
  const notes = get("todoMode", "notes") === "notes", colors = ["#fff3a3","#ffd6e7","#d5ecff","#dcf5d0"];
  m.innerHTML = `<h1>Tasks</h1><div class="row"><button data-a="add">+ Add a task</button><button data-a="mode">${notes ? "Show titles" : "Show sticky notes"}</button></div>
    <div style="display:grid;gap:14px;margin-top:16px;grid-template-columns:${notes ? "repeat(auto-fill,minmax(160px,1fr))" : "1fr"}">${tasks().map((t,i) => `<article data-t="${t.id}" style="background:${colors[i % 4]};color:#221c24;border-radius:10px;padding:10px;box-shadow:0 4px 12px #0002">
      <input data-f="title" value="${esc(t.title)}" placeholder="Title" style="width:100%;border:0;background:transparent;color:inherit;font-weight:700">
      ${notes ? `<textarea data-f="text" rows="5" placeholder="Write…" style="width:100%;border:0;background:transparent;color:inherit">${esc(t.text)}</textarea>` : ""}
      <div class="row"><small class="grow">${esc(new Date(t.date).toLocaleDateString("en-GB"))}</small><button data-a="del" aria-label="Delete">✕</button></div></article>`).join("")}</div>`;
  m.oninput = e => { const id = e.target.closest("[data-t]")?.dataset.t, f = e.target.dataset.f; if(id && f) put("tasks", tasks().map(t => t.id === id ? {...t, [f]: e.target.value} : t)); };
  m.onclick = e => { const b = e.target.closest("button"); if(!b) return; const a = b.dataset.a;
    if(a === "add") return addTask();
    if(a === "mode") put("todoMode", notes ? "titles" : "notes");
    if(a === "del"){ if(!confirm("Delete this task?")) return; put("tasks", tasks().filter(t => t.id !== b.closest("[data-t]").dataset.t)); }
    render(); };
}

/* ---------- instants + gallery ---------- */
document.documentElement.lang = "en";
document.head.insertAdjacentHTML("beforeend", `<style>.vhead,.banner{border-radius:24px!important;overflow:hidden}
.vhead{display:flex;flex-wrap:wrap;gap:12px;padding:18px;align-items:flex-end;justify-content:space-between;color:#fff;background:linear-gradient(120deg,var(--accent),#2a1050) center/cover}
.vhead h1{margin:0;color:inherit}#side small{margin-top:14px;display:block}</style>`);
const day = () => ym(now()) + "-" + pad(now().getDate());
const instants = () => get("instants", []);
const media = i => { const d = get(i.media); if(!/^data:(image|video)\/[\w.+-]+;base64,[A-Za-z0-9+/=]+$/.test(d || "")) return "";
  return `<figure data-n="${i.id}" style="margin:0">${d.startsWith("data:video") ? `<video src="${d}" controls playsinline` : `<img src="${d}" alt=""`} style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:12px"><button data-a="delshot" aria-label="Delete">✕</button></figure>`; };
const shotGrid = list => `<div style="display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(150px,1fr))">${list.map(media).join("")}</div>`;
function addInstant(){
  const i = document.createElement("input"); i.type = "file"; i.accept = "image/*";
  i.onchange = () => { const f = i.files[0]; if(!f) return;
    const keep = data => { const id = "img:" + uid(); put(id, data); put("instants", [...instants(), {id: uid(), media: id, date: day()}]); render(); };
    const read = () => { const r = new FileReader(); r.onload = () => keep(r.result); r.readAsDataURL(f); };
    if(!f.type.startsWith("image/")) return alert("Photos only. Videos are not allowed.");
    if(f.type === "image/gif") return f.size > 6e6 ? alert("GIF too large (6 MB max).") : read();
    const img = new Image(), url = URL.createObjectURL(f);
    img.onload = () => { URL.revokeObjectURL(url); const k = Math.min(1, 1200 / Math.max(img.width, img.height)), c = document.createElement("canvas");
      c.width = img.width * k; c.height = img.height * k; c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); keep(c.toDataURL("image/jpeg", .8)); };
    img.onerror = () => alert("That file could not be read."); img.src = url; };
  i.click();
}
function delInstant(e){
  const id = e.target.closest("[data-n]")?.dataset.n; if(!id || !confirm("Delete this instant?")) return;
  const hit = instants().find(i => i.id === id); if(hit) put(hit.media, null);
  put("instants", instants().filter(i => i.id !== id)); render();
}
let galYear = "";
function galleryView(m){
  m.oninput = m.onchange = null;
  const past = instants().filter(i => i.date < day()), years = [...new Set([String(now().getFullYear()), ...past.map(i => i.date.slice(0, 4))])].sort().reverse();
  const mine = past.filter(i => i.date.startsWith(galYear)).sort((a,b) => b.date.localeCompare(a.date));
  m.innerHTML = galYear ? `<button data-a="back">← Gallery</button><h1>${galYear}</h1>${[...new Set(mine.map(i => i.date))].map(d => `<h3>${new Date(d + "T12:00").toLocaleDateString("en-GB", {day: "numeric", month: "long"})}</h3>${shotGrid(mine.filter(i => i.date === d))}`).join("") || `<p class="mute">Nothing here yet. Today’s instants arrive tomorrow.</p>`}`
    : `<h1>Gallery</h1><div class="row" style="flex-wrap:wrap">${years.map(y => `<button class="card" data-y="${y}" style="font-size:22px">📁 ${y} · ${past.filter(i => i.date.startsWith(y)).length}</button>`).join("")}</div>`;
  m.onclick = e => { const b = e.target.closest("button"); if(!b) return;
    if(b.dataset.a === "delshot") return delInstant(e);
    galYear = b.dataset.y || ""; render(); };
}

/* ---------- timer and goal blocks ---------- */
function clockText(b){
  if(b.start > Date.now()) return "Starts in " + Math.ceil((b.start - Date.now()) / 1000);
  const ms = (+b.acc || 0) + (b.start ? Date.now() - b.start : 0);
  if(!b.down) return dur(ms);
  return ms >= b.secs * 1000 ? "Time’s up!" : dur(b.secs * 1000 - ms + 999);
}
setInterval(() => document.querySelectorAll(".tclock[data-start]:not([data-start=''])").forEach(e => {
  e.textContent = clockText({start: +e.dataset.start, acc: +e.dataset.acc, down: !!e.dataset.secs, secs: +e.dataset.secs});
}), 500);
function addGoal(text, next, due){
  const id = uid(), date = /^\d{4}-\d{2}-\d{2}$/.test(due || "");
  put("goals", [...get("goals", []), {id, year: now().getFullYear(), text, next: [next, date ? "" : due].filter(Boolean).join(" · "), due: date ? due : "", done: false}]);
  return id;
}
function goalDialog(done){
  const d = document.createElement("dialog");
  d.innerHTML = `<h3>New goal</h3><p><input data-g="text" placeholder="Goal"></p><p><input data-g="next" placeholder="Next step"></p><p><label>Deadline <input data-g="due" type="date"></label></p><button data-ok>Save</button> <button data-no>Cancel</button>`;
  document.body.append(d); d.onclose = () => d.remove();
  d.querySelector("[data-no]").onclick = () => d.close();
  d.querySelector("[data-ok]").onclick = () => { const v = k => d.querySelector(`[data-g=${k}]`).value.trim(); if(!v("text")) return; const id = addGoal(v("text"), v("next"), v("due")); d.close(); done(id); };
  d.showModal();
}

/* ---------- library ---------- */
const cats = () => get("cats", []), items = () => get("items", []).map(i => ({...i, status: OLD[i.status] || i.status, format: OLD[i.format] || i.format}));
const OLD = {"Pas commencé":"Not started","En cours":"In progress","Terminé":"Done","Physique":"Physical","Numérique":"Digital"};
const STATUS = ["Not started","In progress","Done"];
const filt = {};
let libYear = "";
const yr = v => String(v || "").slice(0, 4);
const inYear = i => !libYear || yr(i.added) === libYear || yr(i.doneDate) === libYear || (libYear === String(now().getFullYear()) && i.status !== STATUS[2]);
const yearBar = () => { const ys = [...new Set([String(now().getFullYear()), "2026", ...items().flatMap(i => [yr(i.added), yr(i.doneDate)])].filter(Boolean))].sort();
  return `<div class="row" style="flex-wrap:wrap">${["", ...ys].map(y => `<button data-y="${y}" class="${libYear === y ? "pri" : ""}">${y || "All"}</button>`).join("")}</div>`; };
const bg = id => src(id) ? `background-image:url(${src(id)});background-size:cover;background-position:center;` : "";
function libraryView(m, cid){
  if(!document.getElementById("libcss")) document.head.insertAdjacentHTML("beforeend", `<style id="libcss">main:has(.lib){max-width:none}
    .lgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:18px;margin-top:16px}
    .tile{aspect-ratio:3/4;border:0;border-radius:12px;background-color:#8882;color:inherit;display:flex;align-items:flex-end;padding:0;overflow:hidden}.tile span{background:#fffd;color:#221c24;width:100%;padding:6px}
    .shelf{display:flex;flex-wrap:wrap;align-items:flex-end;column-gap:3px;row-gap:22px;padding:18px 12px 12px;border-radius:12px;min-height:60vh;align-content:flex-start;background-color:transparent;border:1px solid #8884;margin-top:14px}
    .spine{writing-mode:vertical-rl;width:38px;height:170px;border:0;border-radius:3px;padding:8px 4px;overflow:hidden;color:#fff;font-size:13px;box-shadow:inset -5px 0 8px #0005,0 9px 0 var(--wood)}
    .deco{height:90px;width:70px;border:0;background:center bottom/contain no-repeat;box-shadow:0 9px 0 var(--wood)}
    .lamp{background:radial-gradient(ellipse at top,#ffd98a66,transparent 70%);text-align:center;padding:16px}</style>`);
  m.oninput = m.onchange = null;
  const c = cats().find(x => x.id === cid);
  const saveCat = patch => { put("cats", cats().map(x => x.id === c.id ? {...x, ...patch} : x)); render(); };
  if(!c){
    m.innerHTML = `<div class="lib"><h1>My Library ${libYear}</h1>${yearBar()}<button data-a="cat">+ Add a category</button>
      <div class="lgrid">${cats().map(x => `<button class="tile" data-c="${x.id}" style="${bg(x.cover)}"><span>${esc(x.name)} · ${items().filter(i => i.cat === x.id && inYear(i)).length}</span></button>`).join("")}</div></div>`;
    m.onclick = e => { const b = e.target.closest("button"); if(!b) return;
      if("y" in b.dataset){ libYear = b.dataset.y; return render(); }
      if(b.dataset.c) return go("library/" + b.dataset.c);
      const name = prompt("Category name (Books, Films, Podcasts…)"); if(!name?.trim()) return;
      put("cats", [...cats(), {id: uid(), name: name.trim(), view: confirm("OK = shelf\nCancel = list of titles") ? "shelf" : "titles"}]); render(); };
    return;
  }
  const f = filt[c.id] ||= {}, all = items().filter(i => i.cat === c.id);
  const list = all.filter(i => inYear(i) && ["genre","author","format","status"].every(k => !f[k] || i[k] === f[k]) && (!f.rate || +i.rate >= +f.rate) && (!f.fav || i.fav));
  const opts = (k, label, values) => `<select data-k="${k}" aria-label="${label}"><option value="">${label}</option>${values.map(v => `<option ${f[k] === String(v) ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>`;
  const uniq = k => [...new Set(all.map(i => i[k]).filter(Boolean))];
  const shelf = c.view === "shelf", wood = hex(c.wood) || "#8a5a3b";
  m.innerHTML = `<div class="lib"><div class="row"><button data-a="back">← Library</button><h1 class="grow">${esc(c.name)} ${libYear}</h1></div>${yearBar()}
    <div class="row" style="flex-wrap:wrap"><button data-a="item">+ Add</button><button data-a="view">${shelf ? "View titles" : "View shelf"}</button><button data-a="cover">Cover</button>
      ${shelf ? `<label>Shelf <input type="color" data-k="wood" value="${wood}"></label><button data-a="tex">Texture</button><button data-a="deco">+ Decoration</button>` : ""}</div>
    <div class="row" style="flex-wrap:wrap">${opts("genre","Genre",uniq("genre"))}${opts("author","Author",uniq("author"))}${opts("format","Format",["Physical","Digital"])}${opts("status","Status",STATUS)}${opts("rate","Min. rating",[1,2,3,4,5])}<label><input type="checkbox" data-k="fav" ${f.fav ? "checked" : ""}> Favourites</label></div>
    ${shelf ? `<div class="shelf" style="--wood:${wood};${bg(c.tex)}">${list.map((i,n) => `<button class="spine" data-i="${i.id}" style="background:hsl(${(n * 67) % 360} 35% 35%);${bg(i.cover)}text-shadow:0 0 4px #000">${i.fav ? "★ " : ""}${esc(i.title)}</button>`).join("")}${(c.deco || []).map((d,n) => `<button class="deco" data-d="${n}" style="background-image:url(${src(d)})" aria-label="Decoration"></button>`).join("")}</div>`
    : list.map(i => `<button class="card row" data-i="${i.id}" style="width:100%;text-align:left"><span class="grow">${i.fav ? "★ " : ""}${esc(i.title)}</span><small>${esc(i.author)} · ${i.rate || "–"}/5${i.added ? " · added " + new Date(i.added).toLocaleDateString("en-GB") : ""}</small></button>`).join("")}</div>`;
  m.onchange = e => { const t = e.target, k = t.dataset.k; if(!k) return; if(k === "wood") return saveCat({wood: t.value}); f[k] = t.type === "checkbox" ? t.checked : t.value; render(); };
  m.onclick = e => { const b = e.target.closest("button"); if(!b) return; const a = b.dataset.a;
    if("y" in b.dataset){ libYear = b.dataset.y; return render(); }
    if(b.dataset.i) return itemDialog(b.dataset.i);
    if(b.dataset.d) return confirm("Remove this decoration?") && saveCat({deco: c.deco.filter((_,n) => n !== +b.dataset.d)});
    if(a === "back") go("library");
    if(a === "view") saveCat({view: shelf ? "titles" : "shelf"});
    if(a === "cover") pickImage(700, cover => saveCat({cover}));
    if(a === "tex") pickImage(1400, tex => saveCat({tex}));
    if(a === "deco") pickImage(300, d => saveCat({deco: [...(c.deco || []), d]}));
    if(a === "item"){ const title = prompt("Title"); if(!title?.trim()) return; const id = uid(); put("items", [...items(), {id, cat: c.id, title: title.trim(), added: now().toISOString().slice(0, 10)}]); render(); itemDialog(id); } };
}
function itemDialog(id){
  const d = document.createElement("dialog"); d.style.cssText = "width:min(640px,94vw)";
  const it = () => items().find(i => i.id === id), set = patch => put("items", items().map(i => i.id === id ? {...i, ...patch} : i));
  const draw = () => { const i = it(), pct = +i.total ? Math.min(100, Math.round(100 * (+i.at || 0) / +i.total)) : 0;
    const field = (k,l,type="text") => `<p><label>${l}<br><input data-k="${k}" type="${type}" value="${esc(i[k])}" style="width:100%"></label></p>`;
    const area = (k,l) => `<p><label>${l}<br><textarea data-k="${k}" rows="3" style="width:100%">${esc(i[k])}</textarea></label></p>`;
    const pick = (k,l,v) => `<p><label>${l} <select data-k="${k}">${v.map(x => `<option ${String(i[k] || v[0]) === String(x) ? "selected" : ""}>${x}</option>`).join("")}</select></label></p>`;
    d.innerHTML = `<div class="${theme().mode === "dark" ? "lamp" : ""}" style="text-align:center">${src(i.cover) ? `<img src="${src(i.cover)}" alt="" style="max-height:220px;max-width:100%">` : ""}<br><button data-a="cover">Cover image</button> <button data-a="fav">${i.fav ? "★ Favourite" : "☆ Add to favourites"}</button></div>
      ${field("title","Title")}${field("author","Author / creator")}${field("genre","Genre")}${field("link","Link (video, podcast, website)","url")}${i.link ? linkView({url: i.link, mode: "card"}) : ""}
      ${pick("format","Format",["Physical","Digital"])}${pick("status","Status",STATUS)}${pick("rate","Rating out of 5",["–",1,2,3,4,5])}
      ${field("added","Date added","date")}${field("start","Start date","date")}${field("doneDate","Finish date","date")}${field("total","Length (pages or minutes)","number")}${field("at","Where I am up to","number")}
      <progress max="100" value="${pct}" style="width:100%"></progress><small>${pct}% done · ${100 - pct}% left</small>
      ${area("summary","Summary")}${area("liked","What I liked")}${area("disliked","What I disliked")}${area("opinion","My opinion and reflections")}
      <button data-a="ok">Done</button> <button data-a="del">Delete</button>`; };
  d.oninput = e => { const k = e.target.dataset.k; if(k) set({[k]: e.target.value}); };
  d.onchange = e => { const k = e.target.dataset.k; if(k === "status" && e.target.value === STATUS[2]) if(!it().doneDate) set({doneDate: now().toISOString().slice(0, 10)}); if(["status","total","at","link"].includes(k)) draw(); };
  d.onclick = e => { const a = e.target.dataset.a;
    if(a === "ok") d.close();
    if(a === "fav"){ set({fav: !it().fav}); draw(); }
    if(a === "cover") pickImage(600, cover => { set({cover}); draw(); });
    if(a === "del" && confirm("Delete ?")){ put("items", items().filter(i => i.id !== id)); d.close(); } };
  d.onclose = () => { d.remove(); render(); };
  draw(); document.body.append(d); d.showModal();
}

/* ---------- block editor ---------- */
const TYPES = [["Text","p"],["Heading","h"],["• Bullet point","bullet"],["☐ Checkbox","check"],["❝ Quote","quote"],["— Divider","divider"],["▦ Table","table"],["📄 Subpage","page"],["⏱️ Timer","timer"],["🎯 Goal","goal"],["🖼️ Image or GIF","media"],["🔗 Video, music or link","embed"],["⏱️ Timer","timer"]];
function pageView(m, pid){
  const page = pages().find(p => p.id === pid);
  if(!page) return go("profile");
  const blocks = structuredClone(blocksOf(pid));
  const save = () => put("page:" + pid, blocks);
  const trail = []; for(let p = page; p?.parent;){ p = pages().find(x => x.id === p.parent); if(p) trail.unshift(p); }
  m.innerHTML = `<div class="crumb">${trail.map(p=>`<a href="#page/${p.id}">${esc(p.name)}</a> / `).join("")}</div>
    <div class="row"><button id="icon" title="Change thumbnail">${thumb(page,"🖼️")}</button><input id="title" class="grow" value="${esc(page.name)}" style="font:600 24px Georgia,serif"><button id="del">Delete</button></div>
    <p class="mute">Type / for commands, or tap + Add block.</p><div id="blocks"></div><button class="pri" id="add">+ Add block</button>`;
  const box = $("#blocks", m);
  const grow = t => { t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; };
  function draw(focus){
    box.innerHTML = blocks.map((b,i) => {
      let body, lead = "";
      if(b.type === "divider") body = "<hr>";
      else if(b.type === "media") body = `<img src="${src(b.img)}" alt="" style="width:${+b.w || 100}%;border-radius:12px"><label class="row mute">Size <input type="range" min="20" max="100" value="${+b.w || 100}"></label>`;
      else if(b.type === "timer") body = `<div class="card"><input class="ttask" value="${esc(b.task)}" placeholder="What are you working on?" style="width:100%">
        <p class="tclock" data-start="${+b.start || ""}" data-acc="${+b.acc || 0}" data-secs="${b.down ? +b.secs : ""}" style="font-size:38px;margin:6px;text-align:center">${clockText(b)}</p>
        <div class="row"><button class="tm" data-t="go">${b.start ? "Pause" : b.acc ? "Resume" : "Start"}</button><button class="tm" data-t="end">End</button><button class="tm" data-t="set">Set</button></div>
        <small class="mute">${+b.lead ? b.lead + " s countdown · " : ""}${+b.secs ? "Duration " + dur(b.secs * 1000) + " · " : ""}Total: ${dur(get("sessions", []).filter(x => x.block === b.id).reduce((n,x) => n + x.ms, 0))}</small></div>`;
      else if(b.type === "goal"){ const g = get("goals", []).find(g => g.id === b.goal);
        body = g ? `<label class="card row"><input type="checkbox" class="gdone" ${g.done ? "checked" : ""}><span class="grow">🎯 <b>${esc(g.text)}</b><br><small>${esc([g.next, g.due].filter(Boolean).join(" · "))}</small></span></label>` : `<p class="mute">This goal was deleted.</p>`; }
      else if(b.type === "embed") body = linkView(b) + `<div><button class="ed">Edit appearance</button></div>`;
      else if(b.type === "timer") body = `<div class="card"><input class="tname" value="${esc(b.name)}" placeholder="What are you working on?">
        <p data-clock data-acc="${+b.acc || 0}" data-start="${+b.start || 0}" style="font-size:40px;text-align:center;margin:8px">${dur(elapsed(b))}</p>
        <div class="row"><button class="tgo">${b.start ? "Pause" : b.acc ? "Resume" : "Start"}</button><button class="tend">End</button></div>
        <small>${(b.log || []).length} session(s) · total ${dur((b.log || []).reduce((n,x) => n + x.ms, 0))}</small></div>`;
      else if(b.type === "page"){ const s = pages().find(p => p.id === b.page); body = s ? `<a class="card row" style="color:inherit;margin:4px 0" href="#page/${s.id}">${thumb(s)} <b>${esc(s.name)}</b></a>` : `<p class="mute">Deleted subpage</p>`; }
      else if(b.type === "table") body = `<div class="scroll"><table>${b.rows.map((r,y)=>`<tr>${r.map((c,x)=>`<td><input data-y="${y}" data-x="${x}" value="${esc(c)}"></td>`).join("")}</tr>`).join("")}</table></div><div class="row"><button data-t="r">+ row</button><button data-t="c">+ column</button><button data-t="-r">− row</button><button data-t="-c">− column</button></div>`;
      else {
        if(b.type === "bullet") lead = `<span style="padding-top:4px">•</span>`;
        if(b.type === "check") lead = `<input type="checkbox" ${b.done ? "checked" : ""}>`;
        body = `<textarea rows="1" style="${css(b.s)}" placeholder="Write, or type /">${esc(b.text)}</textarea>`;
      }
      return `<div class="blk ${b.type} ${b.done ? "done" : ""}" data-i="${i}">${lead}<div class="body">${body}</div>${["page","table","divider","media","embed","timer"].includes(b.type) ? "" : `<button class="aa" aria-label="Text style" title="Bold, italic, colour, font">Aa</button>`}<button class="dots" aria-label="Block options">⋯</button></div>`;
    }).join("");
    box.querySelectorAll("textarea").forEach(grow);
    if(focus != null) box.children[focus]?.querySelector("textarea,td input")?.focus();
  }
  function place(i, data){
    blocks[i] = {id: uid(), ...data};
    if(i === blocks.length - 1) blocks.push({id: uid(), type: "p", text: ""});
    save(); draw();
  }
  function command(i, text){
    const [name, x, y, z] = text.split(";").map(v => v.trim()), cmd = name.toLowerCase();
    if(cmd === "/"){ blocks[i].text = ""; draw(); commands(i); }
    else if(cmd === "/timer" || cmd === "/goal") setType(i, cmd.slice(1));
    else if(cmd === "/settimer"){
      const secs = (x || "").split(":").reduce((n, p) => n * 60 + (+p || 0), 0);
      place(i, {type: "timer", secs, down: secs > 0, lead: /^(yes|oui)$/i.test(y) ? Math.max(0, parseInt(z, 10) || 0) : 0, task: "", acc: 0});
    } else if(cmd === "/setgoal" && x) place(i, {type: "goal", goal: addGoal(x, "", y)});
    else return false;
    return true;
  }
  function setType(i, type){
    if(type === "timer") return place(i, {type: "timer", secs: 0, down: false, task: "", acc: 0});
    if(type === "goal") return goalDialog(g => place(i, {type: "goal", goal: g}));
    const b = blocks[i];
    if(type === "timer"){ const at = b.text ? i + 1 : i; blocks.splice(at, b.text ? 0 : 1, {id: uid(), type, name: "", acc: 0, start: null, log: []});
      if(at === blocks.length - 1) blocks.push({id: uid(), type: "p", text: ""}); save(); return draw(); }
    if(type === "media" || type === "embed"){
      const add = extra => { const at = b.text ? i + 1 : i; blocks.splice(at, b.text ? 0 : 1, {id: uid(), type, ...extra});
        if(at === blocks.length - 1) blocks.push({id: uid(), type: "p", text: ""}); save(); draw(); };
      if(type === "media") return pickImage(900, img => add({img, w: 100}));
      const url = prompt("Paste the link (https://…)"); if(url?.trim()) add({url: url.trim()}); return;
    }
    if(type === "page"){
      const n = prompt("Subpage name"); if(!n?.trim()) return;
      const s = addPage(n.trim(), pid);
      blocks[i] = {id: b.id, type, page: s.id};
    } else if(type === "table") blocks[i] = {id: b.id, type, rows: [[b.text || "",""],["",""]]};
    else blocks[i] = {id: b.id, type, text: b.text || "", s: b.s};
    let f = i;
    if(["divider","page","table"].includes(type) && i === blocks.length - 1){ blocks.push({id: uid(), type: "p", text: ""}); if(type !== "table") f = i + 1; }
    save(); draw(f);
  }
  const insert = (i, type = "p") => { blocks.splice(i, 0, {id: uid(), type, text: ""}); save(); draw(i); };
  const commands = i => menu("Turn into", TYPES.map(([l,t]) => [l, () => setType(i,t)]));
  const idx = el => +el.closest(".blk").dataset.i;

  box.oninput = e => {
    const t = e.target, i = idx(t), b = blocks[i];
    if(t.type === "checkbox"){ b.done = t.checked; b.doneAt = t.checked ? now().toISOString() : null; save(); t.closest(".blk").classList.toggle("done", t.checked); return; }
    if(t.classList.contains("tname")){ b.name = t.value; return save(); }
    if(t.classList.contains("gdone")){ put("goals", get("goals", []).map(g => g.id === b.goal ? {...g, done: t.checked, doneAt: t.checked ? now().toISOString() : null} : g)); return draw(); }
    if(t.classList.contains("ttask")){ b.task = t.value; return save(); }
    if(t.type === "range"){ b.w = +t.value; t.closest(".blk").querySelector("img").style.width = b.w + "%"; return save(); }
    if(t.tagName === "INPUT"){ b.rows[t.dataset.y][t.dataset.x] = t.value; return save(); }
    const short = {"- ":"bullet","[] ":"check","> ":"quote","# ":"h","---":"divider"}[t.value];
    if(short){ b.text = ""; return setType(i, short); }
    if(/\s\/$/.test(t.value) && !t.value.startsWith("/")){ b.text = t.value.slice(0,-1); t.value = b.text; save(); return commands(i); }
    b.text = t.value; grow(t); save();
  };
  box.onkeydown = e => {
    const t = e.target; if(t.tagName !== "TEXTAREA" || e.isComposing) return;
    const i = idx(t), b = blocks[i];
    const mark = (e.ctrlKey || e.metaKey) && {b: "bold", i: "italic", u: "underline"}[e.key.toLowerCase()];
    if(mark){ e.preventDefault(); b.s = {...b.s, [mark]: !b.s?.[mark]}; save(); t.style.cssText = css(b.s); return; }
    if(e.key === "Enter" && !e.shiftKey && t.value.startsWith("/") && command(i, t.value)) e.preventDefault();
    else if(e.key === "Enter" && !e.shiftKey){ e.preventDefault(); insert(i + 1, ["bullet","check"].includes(b.type) ? b.type : "p"); }
    else if(e.key === "Backspace" && !t.value && blocks.length > 1){ e.preventDefault(); blocks.splice(i,1); save(); draw(Math.max(0,i-1)); }
  };
  box.onclick = e => {
    const btn = e.target.closest("button"); if(!btn) return;
    if(btn.classList.contains("tm")){ const bl = blocks[btn.closest(".blk").dataset.i], ms = (bl.acc || 0) + (bl.start ? Math.max(0, Date.now() - bl.start) : 0), act = btn.dataset.t;
      if(act === "go") Object.assign(bl, bl.start ? {acc: ms, start: null} : {start: Date.now() + (bl.acc ? 0 : (bl.lead || 0) * 1000)});
      if(act === "end"){ if(ms) put("sessions", [...get("sessions", []), {task: bl.task || "Untitled", ms: bl.down ? Math.min(ms, bl.secs * 1000) : ms, date: now().toISOString(), block: bl.id}]); Object.assign(bl, {acc: 0, start: null}); }
      if(act === "set"){ const v = prompt("Duration as hours:minutes:seconds", "0:25:0"); if(v === null) return; bl.secs = v.split(":").reduce((n,p) => n * 60 + (+p || 0), 0); bl.down = bl.secs > 0; bl.lead = confirm("Countdown before starting?\nOK = yes, Cancel = no") ? Math.max(0, parseInt(prompt("How many seconds?", "10"), 10) || 0) : 0; }
      save(); return draw(); }
    if(btn.classList.contains("ed")){ const bl = blocks[btn.closest(".blk").dataset.i]; return linkDialog(bl, () => { save(); draw(); }); }
    if(btn.classList.contains("tgo") || btn.classList.contains("tend")){ const bl = blocks[btn.closest(".blk").dataset.i];
      if(btn.classList.contains("tgo")){ if(bl.start){ bl.acc = elapsed(bl); bl.start = null; } else bl.start = Date.now(); }
      else { const ms = elapsed(bl); if(ms) bl.log = [...(bl.log || []), {ms, date: now().toISOString()}]; bl.acc = 0; bl.start = null; }
      save(); return draw(); }
    if(btn.classList.contains("aa")){ const bl = blocks[btn.closest(".blk").dataset.i]; return styleDialog(bl.s, v => { bl.s = v; save(); draw(); }); }
    const i = idx(btn), b = blocks[i], op = btn.dataset.t;
    if(op){
      if(op === "r") b.rows.push(b.rows[0].map(() => ""));
      if(op === "c") b.rows.forEach(r => r.push(""));
      if(op === "-r" && b.rows.length > 1 && confirm("Remove the last row?")) b.rows.pop();
      if(op === "-c" && b.rows[0].length > 1 && confirm("Remove the last column?")) b.rows.forEach(r => r.pop());
      save(); return draw();
    }
    const move = d => { const j = i + d; if(j < 0 || j >= blocks.length) return; [blocks[i], blocks[j]] = [blocks[j], blocks[i]]; save(); draw(); };
    menu("Block", [
      ...(["page","table","divider","media","embed","timer"].includes(b.type) ? [] : [["Turn into…", () => commands(i)]]),
      ...(["page","table","divider","media","embed","timer"].includes(b.type) ? [] : [["🎨 Text style…", () => styleDialog(b.s, v => { b.s = v; save(); draw(); })]]),
      ["Add below", () => insert(i+1)], ["Move up", () => move(-1)], ["Move down", () => move(1)],
      ["Delete", () => { if(b.type === "page" && pages().some(p=>p.id===b.page)){ if(!confirm("Delete cette sous-page et tout son contenu ?")) return; removePage(b.page); nav(); }
        blocks.splice(i,1); if(!blocks.length) blocks.push({id:uid(),type:"p",text:""}); save(); draw(); }]
    ]);
  };
  $("#add").onclick = () => { insert(blocks.length); commands(blocks.length - 1); };
  $("#title").oninput = e => { savePages(pages().map(p => p.id === pid ? {...p, name: e.target.value} : p)); nav(); };
  if($("#group")) $("#group").onchange = e => { savePages(pages().map(p => p.id === pid ? {...p, group: e.target.value} : p)); render(); };
  $("#icon").onclick = () => pickImage(200, id => { savePages(pages().map(p => p.id === pid ? {...p, icon: id} : p)); render(); });
  $("#del").onclick = () => { if(!confirm("Delete cette page et ses sous-pages ?")) return; removePage(pid); go(page.parent ? "page/" + page.parent : "profile"); };
  draw();
}

/* ---------- profile & goals ---------- */
let goalYear = now().getFullYear();
function profileView(m){
  const p = get("profile", {}), Y = now().getFullYear();
  const goals = get("goals", []), memo = get("memo:" + goalYear, "");
  const mine = goals.filter(g => g.year === goalYear);
  const left = goals.filter(g => g.year === goalYear - 1 && !g.done && !goals.some(x => x.from === g.id));
  m.innerHTML = `<div class="banner" id="banner" style="${src(p.banner) ? `background-image:url(${src(p.banner)})` : ""}"></div>
    <div class="avatar" id="avatar" style="${src(p.avatar) ? `background-image:url(${src(p.avatar)})` : ""}"></div>
    <div class="row"><button data-a="banner">Change banner</button><button data-a="avatar">Change photo</button></div>
    <div class="card"><input data-p="name" placeholder="Your name" value="${esc(p.name)}" style="width:100%;font:600 22px Georgia,serif"><textarea data-p="bio" rows="3" placeholder="Bio">${esc(p.bio)}</textarea></div>
    <div class="row">${[Y-1,Y,Y+1].map(y => `<button data-y="${y}" class="${y===goalYear?"pri":""}">${y}</button>`).join("")}</div>
    <h2>My objective ${goalYear}</h2><textarea id="memo" rows="4" placeholder="The one thing this year is about…">${esc(memo)}</textarea>
    <h2>Goals <span class="mute">${mine.filter(g=>g.done).length}/${mine.length} done</span></h2>
    ${mine.map(g => `<div class="card goal row" data-g="${g.id}"><input type="checkbox" ${g.done?"checked":""}><div class="grow">
      <input data-f="text" value="${esc(g.text)}" placeholder="Goal" style="width:100%;font-weight:600">
      <input data-f="next" value="${esc(g.next)}" placeholder="Next step" style="width:100%">
      <input data-f="due" type="date" value="${esc(g.due)}"></div><button data-a="delgoal">✕</button></div>`).join("")}
    <div class="row"><button class="pri" data-a="goal">+ Add goal</button>${left.length ? `<button data-a="carry">Carry over ${left.length} unfinished</button>` : ""}</div>`;
  const setGoals = fn => put("goals", fn(get("goals", [])));
  m.oninput = e => { const t = e.target;
    if(t.dataset.p) put("profile", {...get("profile",{}), [t.dataset.p]: t.value});
    else if(t.id === "memo") put("memo:" + goalYear, t.value);
    else if(t.closest("[data-g]")){ const id = t.closest("[data-g]").dataset.g;
      const patch = t.type === "checkbox" ? {done: t.checked, doneAt: t.checked ? now().toISOString() : null} : {[t.dataset.f]: t.value};
      setGoals(all => all.map(g => g.id === id ? {...g, ...patch} : g));
      if(t.type === "checkbox") render(); }
  };
  m.onclick = e => { const b = e.target.closest("button"); if(!b) return; const a = b.dataset.a;
    if(b.dataset.y) goalYear = +b.dataset.y;
    else if(a === "banner" || a === "avatar") return pickImage(a === "banner" ? 1400 : 400, id => { put("profile", {...get("profile",{}), [a]: id}); render(); });
    else if(a === "goal") setGoals(all => [...all, {id: uid(), year: goalYear, text: "", next: "", due: "", done: false}]);
    else if(a === "carry") setGoals(all => [...all, ...left.map(g => ({...g, id: uid(), from: g.id, year: goalYear}))]);
    else if(a === "delgoal"){ if(!confirm("Delete cet objectif ?")) return; setGoals(all => all.filter(g => g.id !== b.closest("[data-g]").dataset.g)); }
    render();
  };
}

/* ---------- wrapped: month, trimester, year ---------- */
let sel = {mode: "month", month: ym(now()), q: Math.floor(now().getMonth()/3), year: now().getFullYear()};
const metrics = () => get("metrics", [{id:"saved",name:"Money saved",how:"sum"},{id:"study",name:"Study hours",how:"sum"},{id:"apps",name:"Applications sent",how:"sum"}]);
const monthData = k => get("month:" + k, {values: {}, wins: "", lessons: "", focus: ""});
const keysFor = (y, q) => Array.from({length: q == null ? 12 : 3}, (_,i) => y + "-" + pad((q == null ? 0 : q*3) + i + 1));
function countDone(keys){
  const hit = d => d && keys.includes(ym(new Date(d)));
  const goals = get("goals", []).filter(g => g.done && !g.from && hit(g.doneAt) || g.done && g.from && hit(g.doneAt)).length;
  let tasks = 0;
  pages().forEach(p => blocksOf(p.id).forEach(b => { if(b.type === "check" && b.done && hit(b.doneAt)) tasks++; }));
  return {goals, tasks};
}
function total(metric, keys){
  const v = keys.map(k => monthData(k).values?.[metric.id]).filter(x => x !== "" && x != null).map(Number);
  if(!v.length) return null;
  const s = v.reduce((a,b) => a+b, 0);
  return Math.round((metric.how === "avg" ? s / v.length : s) * 100) / 100;
}
function chart(labels, values){
  const nums = values.map(v => v ?? 0), hi = Math.max(0, ...nums), lo = Math.min(0, ...nums), span = hi - lo || 1;
  const w = 340 / labels.length, zero = 16 + hi / span * 100;
  return `<svg viewBox="0 0 340 145" width="100%">${labels.map((l,i) => { const h = Math.abs(nums[i]) / span * 100, x = i*w + w*.15, y = nums[i] >= 0 ? zero - h : zero;
    return `<rect x="${x}" y="${y}" width="${w*.7}" height="${h}" rx="4" fill="var(--accent)"/>${values[i] != null ? `<text x="${x+w*.35}" y="${nums[i] >= 0 ? y-3 : y+h+11}" text-anchor="middle">${esc(values[i])}</text>` : ""}<text x="${x+w*.35}" y="140" text-anchor="middle">${esc(l)}</text>`; }).join("")}</svg>`;
}
function summary(keys, labels, groups){
  const c = countDone(keys);
  return `<div class="row"><div class="stat"><b>${c.goals}</b>goals reached</div><div class="stat"><b>${c.tasks}</b>boxes checked</div></div>` +
    metrics().map(mt => `<div class="card"><b>${esc(mt.name)}</b> <span class="mute">${mt.how === "avg" ? "average" : "total"}: ${total(mt,keys) ?? "–"}</span>${chart(labels, groups.map(g => total(mt,g)))}</div>`).join("");
}
const memos = keys => keys.map(k => { const d = monthData(k); if(!(d.wins || d.lessons || d.focus)) return "";
  return `<div class="card"><b>${MONTHS[+k.slice(5)-1]} ${k.slice(0,4)}</b>${[["Wins",d.wins],["Lessons",d.lessons],["Next focus",d.focus]].filter(x=>x[1]).map(([a,b])=>`<div><span class="mute">${a}</span><br>${esc(b).replace(/\n/g,"<br>")}</div>`).join("")}</div>`; }).join("");
function wrappedView(m){
  const {mode, month, q, year} = sel;
  let html = `<h1>Wrapped</h1><div class="row">${[["month","Month"],["tri","Trimester"],["year","Year"]].map(([k,l])=>`<button data-m="${k}" class="${mode===k?"pri":""}">${l}</button>`).join("")}</div><div class="row" style="margin:8px 0">`;
  if(mode === "month"){
    const d = monthData(month), prev = new Date(+month.slice(0,4), +month.slice(5)-2, 1), c = countDone([month]);
    html += `<input type="month" id="month" value="${month}"></div><div class="row"><div class="stat"><b>${c.goals}</b>goals reached</div><div class="stat"><b>${c.tasks}</b>boxes checked</div></div>` +
      metrics().map(mt => { const cur = total(mt,[month]), old = total(mt,[ym(prev)]), diff = cur != null && old != null ? Math.round((cur-old)*100)/100 : null;
        return `<div class="card row" data-id="${mt.id}"><div class="grow"><b>${esc(mt.name)}</b><br><span class="mute">${diff == null ? "No comparison yet" : (diff >= 0 ? "▲ +" : "▼ ") + diff + " vs last month"}</span></div><input type="number" step="any" inputmode="decimal" data-v="${mt.id}" value="${esc(d.values?.[mt.id])}" style="width:110px"><button data-del="${mt.id}">✕</button></div>`; }).join("") +
      `<button data-a="metric">+ Track something else</button>` +
      [["wins","Wins"],["lessons","Lessons"],["focus","Focus for next month"]].map(([k,l]) => `<h3>${l}</h3><textarea rows="3" data-k="${k}">${esc(d[k])}</textarea>`).join("");
  } else if(mode === "tri"){
    const keys = keysFor(year, q);
    html += `<input type="number" id="year" value="${year}" style="width:100px">${[0,1,2,3].map(i=>`<button data-q="${i}" class="${q===i?"pri":""}">T${i+1}</button>`).join("")}</div><p class="mute">${MONTHS[q*3]} to ${MONTHS[q*3+2]} ${year}</p>` +
      summary(keys, keys.map(k => MONTHS[+k.slice(5)-1]), keys.map(k => [k])) + memos(keys);
  } else {
    html += `<input type="number" id="year" value="${year}" style="width:100px"></div>` +
      summary(keysFor(year), ["T1","T2","T3","T4"], [0,1,2,3].map(i => keysFor(year,i))) + memos(keysFor(year));
  }
  m.innerHTML = html;
  m.oninput = e => { const t = e.target; if(!t.dataset.v && !t.dataset.k) return;
    const d = structuredClone(monthData(sel.month)); d.values ||= {};
    if(t.dataset.v) d.values[t.dataset.v] = t.value; else d[t.dataset.k] = t.value;
    put("month:" + sel.month, d); };
  m.onchange = e => { const t = e.target;
    if(t.id === "month" && t.value){ sel.month = t.value; render(); }
    else if(t.id === "year" && +t.value > 1900){ sel.year = +t.value; render(); } };
  m.onclick = e => { const b = e.target.closest("button"); if(!b) return;
    if(b.dataset.m) sel.mode = b.dataset.m;
    else if(b.dataset.q) sel.q = +b.dataset.q;
    else if(b.dataset.del){ if(!confirm("Stop tracking this? Past numbers stay stored.")) return; put("metrics", metrics().filter(x => x.id !== b.dataset.del)); }
    else if(b.dataset.a === "metric"){ const n = prompt("What do you want to track?"); if(!n?.trim()) return;
      const how = confirm("OK = average it over time (e.g. a grade).\nCancel = add it up (e.g. money, hours).") ? "avg" : "sum";
      put("metrics", [...metrics(), {id: uid(), name: n.trim(), how}]); }
    render(); };
}

/* ---------- archive & year comparison ---------- */
function years(){
  const s = new Set([now().getFullYear()]);
  Object.keys(store).forEach(k => { const x = k.match(/^(?:month|memo|archive):(\d{4})/); if(x) s.add(+x[1]); });
  get("goals", []).forEach(g => s.add(g.year));
  return [...s].sort((a,b) => b-a);
}
function rollover(){
  const last = now().getFullYear() - 1, seen = get("lastYear");
  // Freeze a copy of the pages the first time the app is opened in a new year.
  if(seen && seen <= last && !store["archive:" + seen])
    put("archive:" + seen, {pages: pages(), content: Object.fromEntries(pages().map(p => [p.id, blocksOf(p.id)]))});
  if(seen !== now().getFullYear()) put("lastYear", now().getFullYear());
}
const plain = b => b.type === "embed" ? b.url : b.type === "table" ? b.rows.map(r => r.join(" | ")).join("\n") : b.type === "divider" ? "———" : ({bullet:"• ",check:b.done?"☑ ":"☐ ",quote:"❝ "}[b.type] || "") + (b.text || "");
function archiveView(m){
  const ys = years(), goals = get("goals", []);
  const row = (label, fn) => `<tr><td style="padding:6px 10px"><b>${esc(label)}</b></td>${ys.map(y => `<td style="padding:6px 10px">${esc(fn(y))}</td>`).join("")}</tr>`;
  m.innerHTML = `<h1>Archive</h1><h3>Compare years</h3><div class="scroll"><table>${row("", y => y)}
    ${row("Goals reached", y => goals.filter(g => g.year===y && g.done).length + "/" + goals.filter(g => g.year===y).length)}
    ${row("Boxes checked", y => countDone(keysFor(y)).tasks)}
    ${metrics().map(mt => row(mt.name, y => total(mt, keysFor(y)) ?? "–")).join("")}</table></div>` +
    ys.map(y => { const a = get("archive:" + y);
      return `<details class="card"><summary><b>${y}</b></summary><p>${esc(get("memo:"+y, "No objective written")).replace(/\n/g,"<br>")}</p>
      ${goals.filter(g=>g.year===y).map(g=>`<div>${g.done?"☑":"☐"} ${esc(g.text)}</div>`).join("")}${memos(keysFor(y))}
      ${a ? `<h3>Pages as they were</h3>${a.pages.map(p=>`<details><summary>${esc(p.name)}</summary><div style="white-space:pre-wrap">${esc((a.content[p.id]||[]).map(plain).join("\n"))}</div></details>`).join("")}` : ""}
      <button data-y="${y}">Open recap ${y}</button></details>`; }).join("");
  m.onclick = e => { const y = e.target.dataset?.y; if(y){ sel = {...sel, mode: "year", year: +y}; go("wrapped"); } };
}

/* ---------- settings ---------- */
function settingsView(m){
  const t = theme();
  m.innerHTML = `<h1>Settings</h1><div class="card"><div class="row"><button data-mode="light" class="${t.mode==="light"?"pri":""}">☀️ Light</button><button data-mode="dark" class="${t.mode==="dark"?"pri":""}">🌙 Dark</button></div>
    <h3>Secondary color</h3><canvas id="wheel" width="220" height="220"></canvas>
    <label class="mute">Brightness <input type="range" id="light" min="20" max="80" value="45" style="width:100%"></label>
    <div class="row"><input id="hex" class="grow" value="${esc(t.accent)}" maxlength="7" placeholder="#a83279"><button class="pri" id="apply">Apply code</button></div></div>
    <div class="card"><h3>Backup</h3><div class="row"><button id="exp">Download backup</button><button id="imp">Restore backup</button></div></div>
    <div class="card"><h3>Account</h3>${user ? `<p>${esc(user.email)}</p><button id="out">Log out</button>` : `<p class="mute">Not logged in. Data stays on this device.</p><button id="connect">Connect account</button>`}</div>`;
  const c = $("#wheel"), x = c.getContext("2d");
  const drawWheel = () => {
    x.clearRect(0,0,220,220);
    for(let h = 0; h < 360; h++){
      const g = x.createRadialGradient(110,110,0,110,110,110), l = $("#light").value;
      g.addColorStop(0, `hsl(${h},0%,${l}%)`); g.addColorStop(1, `hsl(${h},100%,${l}%)`);
      x.fillStyle = g; x.beginPath(); x.moveTo(110,110); x.arc(110,110,110,(h-.7)*Math.PI/180,(h+.7)*Math.PI/180); x.fill();
    }
  };
  const setColor = v => { put("theme", {...theme(), accent: v}); applyTheme(); $("#hex").value = v; };
  const pick = e => { const r = c.getBoundingClientRect(), dx = (e.clientX-r.left)/r.width*220-110, dy = (e.clientY-r.top)/r.height*220-110;
    setColor(hsl2hex((Math.atan2(dy,dx)*180/Math.PI+360)%360, Math.min(1,Math.hypot(dx,dy)/110), $("#light").value/100)); };
  drawWheel(); $("#light").oninput = drawWheel;
  c.onpointerdown = e => { c.setPointerCapture(e.pointerId); pick(e); };
  c.onpointermove = e => { if(e.buttons) pick(e); };
  $("#apply").onclick = () => { let v = $("#hex").value.trim().replace(/^#?/,"#");
    if(/^#[0-9a-f]{3}$/i.test(v)) v = "#" + [...v.slice(1)].map(a=>a+a).join("");
    /^#[0-9a-f]{6}$/i.test(v) ? setColor(v.toLowerCase()) : alert("Use a hex code like #a83279"); };
  m.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => { put("theme", {...theme(), mode: b.dataset.mode}); render(); });
  $("#exp").onclick = () => { const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(store)], {type: "application/json"}));
    a.download = "myvision-backup-" + ym(now()) + ".json"; a.click(); };
  $("#imp").onclick = () => { const i = document.createElement("input"); i.type = "file"; i.accept = ".json,application/json";
    i.onchange = async () => { try { const d = JSON.parse(await i.files[0].text());
      if(!confirm("Replace matching data with this backup?")) return;
      Object.entries(d).forEach(([k,o]) => { if(o && "v" in o) put(k, o.v); }); render();
    } catch { alert("That is not a valid backup file."); } };
    i.click(); };
  if($("#out")) $("#out").onclick = async () => { await push(); if(dirty.size && !confirm("Some changes are not synced yet. Log out anyway?")) return; await sb.auth.signOut(); location.reload(); };
  if($("#connect")) $("#connect").onclick = () => { ls.set("skip", false); location.reload(); };
}

/* ---------- login & start ---------- */
function gate(html){ document.body.classList.add("gate"); $("#side").style.display = $("#menu").style.display = "none"; $("#main").style.margin = "0 auto"; $("#main").style.maxWidth = "420px"; $("#main").innerHTML = html; }
function ungate(){ $("#side").style.display = $("#menu").style.display = $("#main").style.margin = $("#main").style.maxWidth = ""; }
const skipBtn = `<p><button id="skip">Try it on this device without an account</button></p>`;
async function boot(){
  idb = await openDB();
  const cfg = SUPABASE_URL ? {url: SUPABASE_URL, key: SUPABASE_KEY} : ls.get("cfg");
  if(ls.get("skip")) return start();
  if(!cfg){
    gate(`<h1>Connect your space</h1><p class="mute">Paste the two values from Supabase (see the guide).</p><input id="u" placeholder="Project URL" style="width:100%"><br><br><input id="k" placeholder="Publishable key" style="width:100%"><br><br><button class="pri" id="save">Connect</button>${skipBtn}`);
    $("#save").onclick = () => { const url = $("#u").value.trim(), key = $("#k").value.trim();
      if(!/^https:\/\/.+/.test(url) || !key) return alert("Paste both values.");
      if(key.startsWith("sb_secret_")) return alert("That is the secret key. Use the publishable key.");
      ls.set("cfg", {url, key}); location.reload(); };
    $("#skip").onclick = () => { ls.set("skip", true); start(); };
    return;
  }
  if(!window.supabase){ $("#main").textContent = "Could not load the login service. Check your connection and reload."; return; }
  sb = window.supabase.createClient(cfg.url, cfg.key);
  const {data} = await sb.auth.getSession();
  if(data.session){ user = data.session.user; return start(); }
  welcome();
}
function welcome(){
  const big = 'style="width:100%;padding:14px;margin-bottom:12px"';
  gate(`<h1 style="text-align:center;margin-top:18vh">My Vision</h1><p class="mute" style="text-align:center">Your goals, your pages, your year.</p>
    <button class="pri" id="toUp" ${big}>Sign up</button><button id="toIn" ${big}>Log in</button>`);
  $("#toUp").onclick = () => authScreen(true);
  $("#toIn").onclick = () => authScreen(false);
}
function authScreen(signup, note = "", email = ""){
  const field = 'style="width:100%;margin-bottom:12px"';
  gate(`<h1>${signup ? "Create your account" : "Welcome back"}</h1><form id="f">
    <input id="e" type="email" autocomplete="username" placeholder="Email" value="${esc(email)}" ${field} required>
    <input id="pw" type="password" autocomplete="${signup ? "new-password" : "current-password"}" placeholder="${signup ? "Choose a password (8+ characters)" : "Password"}" ${signup ? 'minlength="8"' : ""} ${field} required>
    ${signup ? `<input id="pw2" type="password" autocomplete="new-password" placeholder="Type the password again" ${field} required>` : ""}
    <button class="pri">${signup ? "Sign up" : "Log in"}</button></form>
    <p id="err" class="mute" role="alert">${esc(note)}</p>
    <p><button id="swap">${signup ? "I already have an account" : "Create an account"}</button></p>
    <p><button id="back">← Back</button></p>
    ${SUPABASE_URL ? "" : `<button id="reset">Change connection</button>`}`);
  $("#back").onclick = welcome;
  const say = t => { $("#err").textContent = t; };
  $("#swap").onclick = () => authScreen(!signup, "", $("#e").value);
  $("#f").onsubmit = async ev => {
    ev.preventDefault();
    const address = $("#e").value.trim(), password = $("#pw").value;
    if(signup && password !== $("#pw2").value) return say("The two passwords don't match.");
    const button = $("#f button"); button.disabled = true; say("One moment…");
    const {data, error} = signup
      ? await sb.auth.signUp({email: address, password, options: {emailRedirectTo: location.origin + location.pathname}})
      : await sb.auth.signInWithPassword({email: address, password});
    button.disabled = false;
    if(error) return say(error.message);
    if(!data.session) return authScreen(false, "Check your email and tap the confirmation link, then log in. Already have an account? Just log in.", address);
    user = data.session.user; start();
  };
  if($("#reset")) $("#reset").onclick = () => { try { localStorage.removeItem("cfg"); } catch {} location.reload(); };
}
async function start(){
  ungate();
  const c = await idbGet(ns());
  store = c?.store || {}; dirty = new Set(c?.dirty || []);
  // First login on a device that was used without an account: bring that data along.
  const local = user ? await idbGet("cache:local") : null;
  await pull();
  if(local?.store && !c && !Object.keys(store).length && confirm("Upload the data already on this device to your account?"))
    Object.entries(local.store).forEach(([k,o]) => put(k, o.v));
  rollover(); render(); status(user ? (dirty.size ? "Not synced yet" : "Synced") : "Saved on this device only");
}
document.addEventListener("visibilitychange", async () => {
  if(document.visibilityState === "hidden") return push();
  if(user){ await pull(); rollover(); if(!/INPUT|TEXTAREA/.test(document.activeElement?.tagName) && !dlg.open) render(); }
});
window.addEventListener("online", push);
boot();
