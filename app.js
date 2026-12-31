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
  if(error) return status("Not synced yet: " + error.message);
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
    const img = new Image(), url = URL.createObjectURL(f);
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement("canvas");
      c.width = img.width * s; c.height = img.height * s;
      const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0,0,c.width,c.height); x.drawImage(img,0,0,c.width,c.height);
      URL.revokeObjectURL(url);
      const id = "img:" + uid(); put(id, c.toDataURL("image/jpeg", .8)); done(id);
    };
    img.onerror = () => alert("That image could not be read. Try a JPG or PNG.");
    img.src = url;
  };
  i.click();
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
  const link = (h, label, icon) => `<a href="#${h}" class="${(v||"profile") === h.split("/")[0] && (!h.includes("/") || id === h.split("/")[1]) ? "on" : ""}">${icon}<span>${esc(label)}</span></a>`;
  $("#side").innerHTML = link("profile","Profile","<span class=th>✨</span>") +
    link("wrapped","Wrapped","<span class=th>📊</span>") + link("archive","Archive","<span class=th>🗂️</span>") +
    link("settings","Settings","<span class=th>🎨</span>") + "<small>My tabs</small>" +
    pages().filter(p => !p.parent).map(p => link("page/" + p.id, p.name, thumb(p))).join("") +
    `<button id="newtab">+ New tab</button><small id="sync">${esc(syncState)}</small>`;
  $("#newtab").onclick = () => { const n = prompt("Tab name"); if(n?.trim()) go("page/" + addPage(n.trim()).id); };
}

function render(){
  if(!store) return;
  applyTheme(); nav();
  const [v, a] = location.hash.slice(1).split("/");
  const m = $("#main"); m.onclick = m.oninput = m.onchange = m.onkeydown = null;
  ({page: pageView, wrapped: wrappedView, archive: archiveView, settings: settingsView}[v] || profileView)(m, a);
}

/* ---------- block editor ---------- */
const TYPES = [["Text","p"],["Heading","h"],["• Bullet point","bullet"],["☐ Checkbox","check"],["❝ Quote","quote"],["— Divider","divider"],["▦ Table","table"],["📄 Subpage","page"]];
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
      else if(b.type === "page"){ const s = pages().find(p => p.id === b.page); body = s ? `<a class="card row" style="color:inherit;margin:4px 0" href="#page/${s.id}">${thumb(s)} <b>${esc(s.name)}</b></a>` : `<p class="mute">Deleted subpage</p>`; }
      else if(b.type === "table") body = `<div class="scroll"><table>${b.rows.map((r,y)=>`<tr>${r.map((c,x)=>`<td><input data-y="${y}" data-x="${x}" value="${esc(c)}"></td>`).join("")}</tr>`).join("")}</table></div><div class="row"><button data-t="r">+ row</button><button data-t="c">+ column</button><button data-t="-r">− row</button><button data-t="-c">− column</button></div>`;
      else {
        if(b.type === "bullet") lead = `<span style="padding-top:4px">•</span>`;
        if(b.type === "check") lead = `<input type="checkbox" ${b.done ? "checked" : ""}>`;
        body = `<textarea rows="1" placeholder="Write, or type /">${esc(b.text)}</textarea>`;
      }
      return `<div class="blk ${b.type} ${b.done ? "done" : ""}" data-i="${i}">${lead}<div class="body">${body}</div><button class="dots" aria-label="Block options">⋯</button></div>`;
    }).join("");
    box.querySelectorAll("textarea").forEach(grow);
    if(focus != null) box.children[focus]?.querySelector("textarea,td input")?.focus();
  }
  function setType(i, type){
    const b = blocks[i];
    if(type === "page"){
      const n = prompt("Subpage name"); if(!n?.trim()) return;
      const s = addPage(n.trim(), pid);
      blocks[i] = {id: b.id, type, page: s.id};
    } else if(type === "table") blocks[i] = {id: b.id, type, rows: [[b.text || "",""],["",""]]};
    else blocks[i] = {id: b.id, type, text: b.text || ""};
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
    if(t.tagName === "INPUT"){ b.rows[t.dataset.y][t.dataset.x] = t.value; return save(); }
    const short = {"- ":"bullet","[] ":"check","> ":"quote","# ":"h","---":"divider"}[t.value];
    if(short){ b.text = ""; return setType(i, short); }
    if(t.value.endsWith("/") && (t.value.length === 1 || /\s\/$/.test(t.value))){ b.text = t.value.slice(0,-1); t.value = b.text; save(); return commands(i); }
    b.text = t.value; grow(t); save();
  };
  box.onkeydown = e => {
    const t = e.target; if(t.tagName !== "TEXTAREA" || e.isComposing) return;
    const i = idx(t), b = blocks[i];
    if(e.key === "Enter" && !e.shiftKey){ e.preventDefault(); insert(i + 1, ["bullet","check"].includes(b.type) ? b.type : "p"); }
    else if(e.key === "Backspace" && !t.value && blocks.length > 1){ e.preventDefault(); blocks.splice(i,1); save(); draw(Math.max(0,i-1)); }
  };
  box.onclick = e => {
    const btn = e.target.closest("button"); if(!btn) return;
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
      ...(["page","table","divider"].includes(b.type) ? [] : [["Turn into…", () => commands(i)]]),
      ["Add below", () => insert(i+1)], ["Move up", () => move(-1)], ["Move down", () => move(1)],
      ["Delete", () => { if(b.type === "page" && pages().some(p=>p.id===b.page)){ if(!confirm("Delete this subpage and everything in it?")) return; removePage(b.page); nav(); }
        blocks.splice(i,1); if(!blocks.length) blocks.push({id:uid(),type:"p",text:""}); save(); draw(); }]
    ]);
  };
  $("#add").onclick = () => { insert(blocks.length); commands(blocks.length - 1); };
  $("#title").oninput = e => { savePages(pages().map(p => p.id === pid ? {...p, name: e.target.value} : p)); nav(); };
  $("#icon").onclick = () => pickImage(200, id => { savePages(pages().map(p => p.id === pid ? {...p, icon: id} : p)); render(); });
  $("#del").onclick = () => { if(!confirm("Delete this page and its subpages?")) return; removePage(pid); go(page.parent ? "page/" + page.parent : "profile"); };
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
    <h2>My ${goalYear} objective</h2><textarea id="memo" rows="4" placeholder="The one thing this year is about…">${esc(memo)}</textarea>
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
    else if(a === "delgoal"){ if(!confirm("Delete this goal?")) return; setGoals(all => all.filter(g => g.id !== b.closest("[data-g]").dataset.g)); }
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
const plain = b => b.type === "table" ? b.rows.map(r => r.join(" | ")).join("\n") : b.type === "divider" ? "———" : ({bullet:"• ",check:b.done?"☑ ":"☐ ",quote:"❝ "}[b.type] || "") + (b.text || "");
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
      <button data-y="${y}">Open ${y} recap</button></details>`; }).join("");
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
    <div class="card"><h3>Account</h3>${user ? `<p>${esc(user.email)}</p><button id="out">Log out</button>` : `<p class="mute">Not logged in. Data stays on this device only.</p><button id="connect">Connect account</button>`}</div>`;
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
  gate(`<h1>Welcome back</h1><form id="f"><input id="e" type="email" autocomplete="username" placeholder="Email" style="width:100%" required><br><br><input id="pw" type="password" autocomplete="current-password" placeholder="Password" style="width:100%" required><br><br><button class="pri">Log in</button></form><p id="err" class="mute"></p>${SUPABASE_URL ? "" : `<button id="reset">Change connection</button>`}`);
  $("#f").onsubmit = async e => { e.preventDefault();
    const {data, error} = await sb.auth.signInWithPassword({email: $("#e").value.trim(), password: $("#pw").value});
    if(error) return $("#err").textContent = error.message;
    user = data.user; start(); };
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
