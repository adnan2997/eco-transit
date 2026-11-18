"use strict";
// EcoTransit – app.js  (mobile-first UI)
const POLL_MS = 3000;
const BUS_COLORS  = ["#0f8f64", "#2f6fed", "#e8590c", "#9c36b5"];
const MODE_ICON   = { car_petrol: "🚗", two_wheeler: "🏍️", auto_rickshaw: "🛺" };
const MODE_COLOR  = { car_petrol: "#2f6fed", two_wheeler: "#e8590c", auto_rickshaw: "#9c36b5" };
const ALERT_ICON  = { delay: "⏰", crowding: "👥", signal_lost: "📡", off_route: "🧭" };
const OCC_LABEL   = ["Seats available", "Standing room", "Full"];

const S = {
  routes: [],          // all routes from API
  route: null,         // currently active route
  map: null,
  routeLine: null,     // Leaflet polyline for the route
  markers: {}, markerKey: {}, stopMarkers: {},
  tbus: {}, colors: {}, alertsKey: "",
  mode: null, modeLabels: {},
  polling: false, auto: true,
  activeFilter: "all",
};

const $  = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const shortName = (n) => String(n).replace(/^Demo\s+/i, "");
const fmtCo2    = (g) => g < 1000 ? Math.round(g) + " g" : (g / 1000).toFixed(2) + " kg";
const fmtFuel   = (l) => l.toFixed(l < 10 ? 2 : 1) + " L";

async function api(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    throw new Error(typeof body.detail === "string" ? body.detail : r.statusText);
  }
  return r.json();
}

function colorFor(id) {
  if (!S.colors[id]) S.colors[id] = BUS_COLORS[Object.keys(S.colors).length % BUS_COLORS.length];
  return S.colors[id];
}

function setNum(el, to, fmt) {
  const from = parseFloat(el.dataset.v || 0);
  el.dataset.v = to;
  if (from === to) { el.textContent = fmt(to); return; }
  const t0 = performance.now(), dur = 700;
  const tick = (t) => {
    const k = Math.min(1, (t - t0) / dur);
    el.textContent = fmt(from + (to - from) * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function setConn(ok) {
  $("conn-dot").className   = "conn-dot" + (ok ? "" : " off");
  $("conn-label").textContent = ok ? "live" : "offline";
}

/* ══════════════════════════════════════════════════
   CLOCK
   ══════════════════════════════════════════════════ */
function tickClock() {
  const now = new Date();
  $("clock").textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/* ══════════════════════════════════════════════════
   NAV & TABS
   ══════════════════════════════════════════════════ */
function initNav() {
  document.querySelectorAll(".nav-btn[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab, btn));
  });

  // Eco FAB → toggles eco panel on the explore screen
  document.querySelector(".nav-btn[data-eco]").addEventListener("click", () => {
    // Switch to explore tab first
    const exploreBtn = document.querySelector(".nav-btn[data-tab='tab-explore']");
    switchTab("tab-explore", exploreBtn);
    // Activate the "Eco trips" pill
    activatePill("teal");
  });

  // Settings toggles
  $("alertToggle").addEventListener("click", () => {
    $("alertToggle").classList.toggle("active");
    $("alertToggle").textContent = $("alertToggle").classList.contains("active") ? "On" : "Off";
  });
  $("darkToggle").addEventListener("click", () => {
    $("darkToggle").classList.toggle("active");
    $("darkToggle").textContent = $("darkToggle").classList.contains("active") ? "On" : "Off";
  });
}

function switchTab(tabId, btn) {
  document.querySelectorAll(".tab-screen").forEach((s) => s.classList.remove("active"));
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
  $(tabId).classList.add("active");
  if (btn) btn.classList.add("active");
  // Re-invalidate map size after tab switch
  if (tabId === "tab-explore" && S.map) {
    setTimeout(() => S.map.invalidateSize(), 150);
  }
}

/* ══════════════════════════════════════════════════
   PILL TOGGLE  (Live / Eco trips)
   ══════════════════════════════════════════════════ */
function initPills() {
  $("pillPopular").addEventListener("click", () => activatePill("orange"));
  $("pillFree").addEventListener("click",    () => activatePill("teal"));
}

function activatePill(color) {
  const isOrange = color === "orange";
  $("pillPopular").classList.toggle("active", isOrange);
  $("pillFree").classList.toggle("active",    !isOrange);
  $("kpiPanel").classList.toggle("hidden",    !isOrange);
  $("ecoPanel").classList.toggle("hidden",    isOrange);
}

/* ══════════════════════════════════════════════════
   FILTER BUTTON
   ══════════════════════════════════════════════════ */
function initFilter() {
  $("filterBtn").addEventListener("click", () => {
    $("filterPanel").classList.toggle("hidden");
  });
  document.querySelectorAll(".fpill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".fpill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      S.activeFilter = btn.dataset.f;
    });
  });
}

/* ══════════════════════════════════════════════════
   SEARCH
   ══════════════════════════════════════════════════ */
function initSearch() {
  $("searchInput").addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    if (!S.route) return;
    // Highlight matching stops on map
    S.route.stops.forEach((s) => {
      const el = document.querySelector(`.stop-pin[data-id="${s.id}"]`);
      if (!el) return;
      const match = !q || s.name.toLowerCase().includes(q);
      el.style.opacity = match ? "1" : "0.3";
    });
  });
}

/* ══════════════════════════════════════════════════
   ACTIVITY GRID
   ══════════════════════════════════════════════════ */
function initActivityGrid() {
  document.querySelectorAll(".activity-item").forEach((item) => {
    item.addEventListener("click", () => {
      document.querySelectorAll(".activity-item").forEach((i) => i.classList.remove("active"));
      item.classList.add("active");
      const type = item.dataset.type;
      // Filter fleet / arrivals visually (placeholder – map always shows all)
      S.activeFilter = type === "all" ? "all" : type;
    });
  });
}

/* ══════════════════════════════════════════════════
   INIT
   ══════════════════════════════════════════════════ */
async function init() {
  tickClock();
  setInterval(tickClock, 10000);

  initNav();
  initPills();
  initFilter();
  initSearch();

  const routes = await api("/api/routes");
  if (!routes.length) {
    $("arrivals").innerHTML = '<div class="empty">No route configured. Run: python -m backend.seed --reset</div>';
    return;
  }
  S.routes = routes;

  // Build route selector dropdown
  const rsel = $("routeSelect");
  if (rsel) {
    rsel.innerHTML = routes.map((r, i) =>
      `<option value="${i}">${esc(r.name)}</option>`).join("");
    rsel.addEventListener("change", () => switchRoute(+rsel.value));
  }

  // Wire activity grid items to routes by index
  document.querySelectorAll(".activity-item").forEach((item, i) => {
    item.addEventListener("click", () => {
      document.querySelectorAll(".activity-item").forEach((x) => x.classList.remove("active"));
      item.classList.add("active");
      if (routes[i]) switchRoute(i);
    });
  });

  await switchRoute(0);
  await buildModes();
  $("ecoBtn").addEventListener("click", logTrip);
}

async function switchRoute(idx) {
  const route = S.routes[idx];
  if (!route) return;
  S.route = route;
  S.auto = true;

  // Update route name display
  const rn = $("routeName");
  const rl = $("routeLen");
  if (rn) rn.textContent = route.name;
  if (rl) rl.textContent = (route.length_m / 1000).toFixed(1) + " km · " + route.stops.length + " stops";

  // Clear existing map layers
  if (S.map) {
    Object.values(S.markers).forEach((m) => S.map.removeLayer(m));
    Object.values(S.stopMarkers).forEach((m) => S.map.removeLayer(m));
    if (S.routeLine) { S.map.removeLayer(S.routeLine._white); S.map.removeLayer(S.routeLine); }
    Object.values(S.tbus).forEach((t) => t.remove());
  }
  S.markers = {}; S.markerKey = {}; S.stopMarkers = {}; S.tbus = {}; S.colors = {};

  if (!S.map) {
    buildMap();
  } else {
    addRouteToMap();
  }

  buildTrack();

  const opts = route.stops.map((s, i) =>
    `<option value="${s.id}">${i + 1}. ${esc(s.name)}</option>`).join("");
  $("stopSelect").innerHTML = opts;
  $("ecoFrom").innerHTML    = opts;
  $("ecoTo").innerHTML      = opts;
  $("ecoTo").selectedIndex  = route.stops.length - 1;

  selectStop(route.stops[0].id, false);

  // Clear arrivals
  $("arrivals").innerHTML = '<div class="empty">Loading…</div>';
  $("fleet").innerHTML    = '';
}

/* ══════════════════════════════════════════════════
   MAP
   ══════════════════════════════════════════════════ */
function buildMap() {
  S.map = L.map("map", { zoomControl: false });
  L.control.zoom({ position: "topright" }).addTo(S.map);
  L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png", {
    subdomains: "abcd", maxZoom: 19,
    attribution: "&copy; OpenStreetMap contributors &copy; CARTO",
  }).addTo(S.map);
  addRouteToMap();
}

function addRouteToMap() {
  const whiteOutline = L.polyline(S.route.points, { color: "#ffffff", weight: 10, opacity: 0.9 }).addTo(S.map);
  const line = L.polyline(S.route.points, { color: "#0f8f64", weight: 5.5, opacity: 0.95, lineCap: "round" }).addTo(S.map);
  S.routeLine = line;
  S.routeLine._white = whiteOutline;
  S.map.fitBounds(line.getBounds(), { padding: [44, 44] });
  S.route.stops.forEach((s, i) => {
    const m = L.marker([s.lat, s.lon], {
      icon: L.divIcon({ className: "", html: `<div class="stop-pin" data-id="${s.id}">${i + 1}</div>`, iconSize: [0, 0] }),
      zIndexOffset: 100,
    }).addTo(S.map).bindTooltip(esc(s.name), { direction: "top", offset: [0, -14] });
    m.on("click", () => userSelect(s.id));
    S.stopMarkers[s.id] = m;
  });
  // start polling for the new route
  poll();
  setInterval(poll, POLL_MS);
}

function buildTrack() {
  const total = S.route.length_m, n = S.route.stops.length;
  let h = '<div class="line"></div>';
  S.route.stops.forEach((s, i) => {
    const pct = (s.dist_m / total * 100).toFixed(2);
    const cls = i === 0 ? "first" : i === n - 1 ? "last" : "";
    h += `<div class="stop" style="left:${pct}%"></div><div class="slabel ${cls}" style="left:${pct}%">${esc(s.name)}</div>`;
  });
  $("track").innerHTML = h;
}

async function buildModes() {
  const modes = await api("/api/eco/modes");
  modes.forEach((m) => { S.modeLabels[m.id] = m.label; });
  S.mode = modes[0].id;
  $("modePills").innerHTML = modes.map((m) =>
    `<button type="button" class="pill${m.id === S.mode ? " sel" : ""}" data-mode="${esc(m.id)}"><span>${MODE_ICON[m.id] || "🚘"}</span>${esc(m.label.replace(/\s*\(.*\)/, ""))}</button>`).join("");
  $("modePills").addEventListener("click", (e) => {
    const b = e.target.closest(".pill"); if (!b) return;
    S.mode = b.dataset.mode;
    document.querySelectorAll(".pill").forEach((p) => p.classList.toggle("sel", p === b));
  });
}

/* ══════════════════════════════════════════════════
   STOP SELECTION
   ══════════════════════════════════════════════════ */
function userSelect(id) { S.auto = false; selectStop(id); }

function autoPickStop(buses) {
  if (!S.auto) return;
  const running = buses.filter((b) => !b.finished);
  if (!running.length) return;
  const rear = Math.min(...running.map((b) => b.progress_m));
  const next = S.route.stops.find((s) => s.dist_m > rear + 15) || S.route.stops[S.route.stops.length - 1];
  if (+$("stopSelect").value !== next.id) selectStop(next.id, false);
}

function selectStop(id, refresh = true) {
  $("stopSelect").value = id;
  document.querySelectorAll(".stop-pin").forEach((p) =>
    p.classList.toggle("active", +p.dataset.id === +id));
  if (refresh) refreshArrivals().catch(() => {});
}

/* ══════════════════════════════════════════════════
   POLL
   ══════════════════════════════════════════════════ */
async function poll() {
  if (S.polling) return;
  S.polling = true;
  try {
    const [buses, alerts] = await Promise.all([api("/api/buses/live"), api("/api/alerts")]);
    renderBuses(buses); renderFleet(buses); renderAlerts(alerts); autoPickStop(buses);
    await Promise.all([refreshArrivals(), refreshEco()]);
    setConn(true);
  } catch (e) { setConn(false); }
  finally { S.polling = false; }
}

/* ══════════════════════════════════════════════════
   BADGES
   ══════════════════════════════════════════════════ */
function delayBadge(d) {
  if (d === null || d === undefined) return "";
  if (d >= 5)  return `<span class="badge late">Late ~${Math.round(d)} min</span>`;
  if (d <= -2) return `<span class="badge early">Early ~${Math.round(-d)} min</span>`;
  return '<span class="badge ontime">On time</span>';
}
function occBadge(o, label) {
  return o === null || o === undefined ? "" : `<span class="badge occ${o}b">${esc(label || OCC_LABEL[o])}</span>`;
}

/* ══════════════════════════════════════════════════
   RENDER BUSES
   ══════════════════════════════════════════════════ */
function renderBuses(buses) {
  const total = S.route.length_m;
  let active = 0;
  for (const b of buses) {
    if (!b.stale && !b.finished) active++;
    const col = colorFor(b.bus_id), occ = b.occupancy;
    const key  = `${occ}|${b.stale}|${col}`;
    const html = `<div class="bus-pin${b.stale ? " stale" : ""}" style="--c:${col}"><i class="d ${occ === null || occ === undefined ? "occn" : "occ" + occ}"></i>🚌 ${esc(shortName(b.name))}</div>`;
    const popup = `<b>${esc(b.name)}</b><br>${Math.round(b.speed_kmph)} km/h` +
      (b.next_stop ? `<br>Next: ${esc(b.next_stop)}` : "<br>Trip finished") +
      (b.occupancy_label ? `<br>${esc(b.occupancy_label)}` : "");
    if (!S.markers[b.bus_id]) {
      S.markers[b.bus_id] = L.marker([b.lat, b.lon], {
        icon: L.divIcon({ className: "bus-marker", html, iconSize: [0, 0] }), zIndexOffset: 1000,
      }).addTo(S.map).bindPopup(popup);
      S.markerKey[b.bus_id] = key;
    } else {
      const m = S.markers[b.bus_id];
      m.setLatLng([b.lat, b.lon]).setPopupContent(popup);
      if (S.markerKey[b.bus_id] !== key) {
        m.setIcon(L.divIcon({ className: "bus-marker", html, iconSize: [0, 0] }));
        S.markerKey[b.bus_id] = key;
      }
    }
    // route progress strip
    let t = S.tbus[b.bus_id];
    if (!t) {
      t = document.createElement("div"); t.className = "tbus";
      t.innerHTML = `<span>${esc(shortName(b.name))}</span>`;
      t.style.setProperty("--c", col);
      $("track").appendChild(t); S.tbus[b.bus_id] = t;
    }
    t.style.left    = Math.max(0, Math.min(100, b.progress_m / total * 100)) + "%";
    t.style.opacity = b.stale ? 0.4 : 1;
  }
  $("kBuses").textContent = `${active} / ${buses.length}`;
}

function renderFleet(buses) {
  $("fleet").innerHTML = buses.length ? buses.map((b) => {
    const o = b.occupancy;
    const seats = [0, 1, 2].map((i) =>
      `<i class="${o !== null && o !== undefined && i <= o ? "on" + o : ""}"></i>`).join("");
    return `<div class="fleetrow" style="--c:${colorFor(b.bus_id)}">
      <span class="dot"></span>
      <div><b>${esc(b.name)}</b><small>${b.finished ? "Trip finished" : "Next: " + esc(b.next_stop || "-")} · ${Math.round(b.speed_kmph)} km/h</small></div>
      <div><div class="seats">${seats}</div>${delayBadge(b.delay_min)}</div></div>`;
  }).join("") : '<div class="empty">No buses are transmitting yet.<br>Start the simulator or switch on the bus unit.</div>';
}

function renderAlerts(alerts) {
  const key = JSON.stringify(alerts);
  if (key === S.alertsKey) return;
  S.alertsKey = key;
  $("toasts").innerHTML = alerts.map((a) =>
    `<div class="toast ${esc(a.type)}"><span>${ALERT_ICON[a.type] || "ℹ️"}</span>${esc(a.message)}</div>`).join("");
}

/* ══════════════════════════════════════════════════
   ARRIVALS
   ══════════════════════════════════════════════════ */
async function refreshArrivals() {
  if (!S.route) return;
  const id  = $("stopSelect").value;
  const res = await api(`/api/stops/${id}/eta`);
  $("arrivals").innerHTML = res.arrivals.length ? res.arrivals.map((a) => {
    const due = a.eta_s < 45;
    const big = due ? "Now" : Math.max(1, Math.round(a.eta_s / 60)), small = due ? "arriving" : "min";
    return `<div class="arrival" style="--c:${colorFor(a.bus_id)}">
      <div><b>${esc(a.bus_name)}</b>
        <div>${occBadge(a.occupancy, a.occupancy_label)}${delayBadge(a.delay_min)}${a.stale ? '<span class="badge stalebadge">No recent GPS</span>' : ""}</div>
      </div>
      <div class="eta${due ? " due" : ""}"><strong>${big}</strong><small>${small}</small></div></div>`;
  }).join("") : '<div class="empty">No bus is heading to this stop right now.</div>';
  const first = res.arrivals[0];
  $("kNextLabel").textContent = "Next at " + res.stop.name.replace(/\s*\(sample\)/, "");
  $("kNext").textContent = first ? (first.eta_s < 45 ? "Arriving" : Math.max(1, Math.round(first.eta_s / 60)) + " min") : "-";
}

/* ══════════════════════════════════════════════════
   ECO
   ══════════════════════════════════════════════════ */
async function refreshEco() {
  const [sum, daily] = await Promise.all([api("/api/eco/summary"), api("/api/eco/daily?days=7")]);
  setNum($("kCo2"),  sum.co2_saved_g,       fmtCo2);
  setNum($("kFuel"), sum.fuel_saved_l,       fmtFuel);
  setNum($("sTrips"),  sum.trips,            (v) => Math.round(v).toLocaleString());
  setNum($("sKm"),     sum.distance_km,      (v) => Math.round(v).toLocaleString());
  setNum($("sCarKm"),  sum.car_km_equivalent,(v) => Math.round(v).toLocaleString());
  renderChart(daily);
  renderSplit(sum.by_mode);
}

function renderChart(daily) {
  const W = 340, H = 140, top = 18, bot = 22, n = daily.length, bw = (W - 12) / n;
  const kg = daily.map((d) => d.co2_saved_g / 1000), max = Math.max(...kg, 0.1);
  if (!kg.some((v) => v > 0)) {
    $("chart").innerHTML = '<div class="empty">No trips logged yet. Log one above.</div>'; return;
  }
  let g = "";
  daily.forEach((d, i) => {
    const h = kg[i] / max * (H - top - bot), x = 6 + i * bw + bw * .16, w = bw * .68, y = H - bot - h;
    const wd = new Date(d.date + "T00:00:00").toLocaleDateString(undefined, { weekday: "short" }).slice(0, 3);
    g += `<rect class="bar${i === n - 1 ? " today" : ""}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(h, 1).toFixed(1)}" rx="4"><title>${esc(d.date)}: ${d.trips} trips, ${fmtCo2(d.co2_saved_g)} CO₂</title></rect>` +
         `<text x="${(x + w / 2).toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle">${kg[i].toFixed(1)}</text>` +
         `<text x="${(x + w / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(wd)}</text>`;
  });
  $("chart").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="CO2 saved per day">${g}</svg>`;
}

function renderSplit(byMode) {
  const total = byMode.reduce((a, m) => a + m.co2_saved_g, 0);
  if (!total) { $("split").innerHTML = '<div class="empty">Nothing to show yet.</div>'; return; }
  const bar    = byMode.map((m) => `<i style="width:${(m.co2_saved_g / total * 100).toFixed(1)}%;background:${MODE_COLOR[m.alt_mode] || "#888"}"></i>`).join("");
  const legend = byMode.map((m) => `<span><i style="background:${MODE_COLOR[m.alt_mode] || "#888"}"></i>${esc((S.modeLabels[m.alt_mode] || m.alt_mode).replace(/\s*\(.*\)/, ""))} ${(m.co2_saved_g / total * 100).toFixed(0)}%</span>`).join("");
  $("split").innerHTML = `<div class="splitbar">${bar}</div><div class="splitlegend">${legend}</div>`;
}

async function logTrip() {
  const box = $("ecoResult");
  box.hidden = false;
  try {
    const r = await api("/api/eco/trip", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from_stop_id: +$("ecoFrom").value, to_stop_id: +$("ecoTo").value, alt_mode: S.mode }),
    });
    box.className = "eco-result";
    const label = (S.modeLabels[r.alt_mode] || r.alt_mode).replace(/\s*\(.*\)/, "").toLowerCase();
    box.innerHTML = r.co2_saved_g > 0
      ? `<strong>${fmtCo2(r.co2_saved_g)} CO₂ saved</strong>${r.distance_km} km by bus instead of a ${esc(label)} · ${r.fuel_saved_l.toFixed(3)} L fuel`
      : `<strong>No CO₂ saving</strong>For this choice the bus share is not lower than a ${esc(label)} on ${r.distance_km} km.`;
    refreshEco().catch(() => {});
  } catch (e) { box.className = "eco-result err"; box.textContent = e.message; }
}

/* ══════════════════════════════════════════════════
   BOOT
   ══════════════════════════════════════════════════ */
init().catch((e) => {
  $("arrivals").innerHTML = `<div class="empty">Could not load: ${esc(e.message)}</div>`;
  setConn(false);
});
