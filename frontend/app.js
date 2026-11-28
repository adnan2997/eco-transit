"use strict";
/**
 * EcoTransit — Commuter & College Transport Tracker
 * Pure Vanilla JS frontend.
 */

const POLL_MS = 3000;
const BUS_COLORS = ["#087F5B", "#1D4ED8", "#D97706", "#7C3AED", "#0E7490", "#DC2626"];
const MODE_ICON = { car_petrol: "🚗", two_wheeler: "🏍️", auto_rickshaw: "🛺" };
const MODE_COLOR = { car_petrol: "#1D4ED8", two_wheeler: "#D97706", auto_rickshaw: "#7C3AED" };
const ALERT_ICON = { delay: "⏰", crowding: "👥", signal_lost: "📡", off_route: "🧭" };
const OCC_LABEL = ["Seats Available", "Standing Room", "Full"];

const S = {
  routes: [],
  route: null,
  map: null,
  routeLine: null,
  routeLineWhite: null,
  markers: {},
  markerKey: {},
  stopMarkers: {},
  tbus: {},
  colors: {},
  alertsKey: "",
  mode: null,
  modeLabels: {},
  polling: false,
  auto: true,
  activeFilter: "all"
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const shortName = (n) => String(n).replace(/^Demo\s+/i, "");
const fmtCo2 = (g) => (g < 1000 ? Math.round(g) + " g" : (g / 1000).toFixed(2) + " kg");
const fmtKm = (km) => Number(km).toFixed(1) + " km";

async function api(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    throw new Error(typeof body.detail === "string" ? body.detail : r.statusText);
  }
  return r.json();
}

function colorFor(id) {
  if (!S.colors[id]) {
    S.colors[id] = BUS_COLORS[Object.keys(S.colors).length % BUS_COLORS.length];
  }
  return S.colors[id];
}

function setNum(el, to, fmt) {
  if (!el) return;
  const from = parseFloat(el.dataset.v || 0);
  el.dataset.v = to;
  if (from === to) { el.textContent = fmt(to); return; }
  const t0 = performance.now(), dur = 600;
  const tick = (t) => {
    const k = Math.min(1, (t - t0) / dur);
    el.textContent = fmt(from + (to - from) * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function setConn(ok) {
  const box = $("liveStatus");
  const txt = $("liveStatusText");
  if (!box || !txt) return;
  box.className = "live-status" + (ok ? "" : " offline");
  txt.textContent = ok ? "LIVE TRACKING" : "OFFLINE";
}

function tickClock() {
  const el = $("clock");
  if (!el) return;
  const now = new Date();
  el.textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/* ══════════════════════════════════════════════════
   INITIALIZATION
   ══════════════════════════════════════════════════ */
async function init() {
  tickClock();
  setInterval(tickClock, 1000);

  initBottomNav();
  initActivityButtons();

  const routes = await api("/api/routes");
  if (!routes || !routes.length) {
    const arr = $("arrivals");
    if (arr) arr.innerHTML = '<div class="empty-state">No routes configured. Run database seed.</div>';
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

  await switchRoute(0);
  await buildModes();

  const ecoBtn = $("ecoBtn");
  if (ecoBtn) ecoBtn.addEventListener("click", logTrip);

  const stopSel = $("stopSelect");
  if (stopSel) {
    stopSel.addEventListener("change", () => userSelect(+stopSel.value));
  }

  // Poll server
  poll();
  setInterval(poll, POLL_MS);
}

function initBottomNav() {
  document.querySelectorAll(".bnav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".bnav-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const targetId = btn.dataset.target;
      const el = $(targetId);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });
}

function initActivityButtons() {
  document.querySelectorAll(".activity-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".activity-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      S.activeFilter = btn.dataset.filter || "all";
      // Visually react or center on route
      if (S.map && S.routeLine) {
        S.map.fitBounds(S.routeLine.getBounds(), { padding: [30, 30] });
      }
    });
  });
}

/* ══════════════════════════════════════════════════
   ROUTE SWITCHING
   ══════════════════════════════════════════════════ */
async function switchRoute(idx) {
  const route = S.routes[idx];
  if (!route) return;
  S.route = route;
  S.auto = true;

  if ($("routeName")) $("routeName").textContent = route.name;
  if ($("routeLen")) {
    $("routeLen").textContent = (route.length_m / 1000).toFixed(1) + " km · " + route.stops.length + " stops";
  }

  // Clear existing map markers & lines
  if (S.map) {
    Object.values(S.markers).forEach((m) => S.map.removeLayer(m));
    Object.values(S.stopMarkers).forEach((m) => S.map.removeLayer(m));
    if (S.routeLine) S.map.removeLayer(S.routeLine);
    if (S.routeLineWhite) S.map.removeLayer(S.routeLineWhite);
  }
  if ($("track")) $("track").innerHTML = "";
  S.markers = {};
  S.markerKey = {};
  S.stopMarkers = {};
  S.tbus = {};
  S.colors = {};

  if (!S.map) {
    buildMap();
  } else {
    addRouteToMap();
  }

  buildTrack();

  const opts = route.stops.map((s, i) =>
    `<option value="${s.id}">${i + 1}. ${esc(s.name)}</option>`).join("");

  if ($("stopSelect")) $("stopSelect").innerHTML = opts;
  if ($("ecoFrom")) $("ecoFrom").innerHTML = opts;
  if ($("ecoTo")) {
    $("ecoTo").innerHTML = opts;
    $("ecoTo").selectedIndex = route.stops.length - 1;
  }

  selectStop(route.stops[0].id, false);

  if ($("arrivals")) $("arrivals").innerHTML = '<div class="loading-state">Updating arrivals…</div>';
  if ($("fleet")) $("fleet").innerHTML = '<div class="loading-state">Updating fleet…</div>';
}

/* ══════════════════════════════════════════════════
   LEAFLET MAP
   ══════════════════════════════════════════════════ */
function buildMap() {
  S.map = L.map("map", { zoomControl: false });
  L.control.zoom({ position: "topright" }).addTo(S.map);

  L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png", {
    subdomains: "abcd",
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap &copy; CARTO",
  }).addTo(S.map);

  addRouteToMap();
}

function addRouteToMap() {
  if (!S.route || !S.route.points || !S.route.points.length) return;

  S.routeLineWhite = L.polyline(S.route.points, {
    color: "#ffffff",
    weight: 10,
    opacity: 0.9,
    lineCap: "round"
  }).addTo(S.map);

  S.routeLine = L.polyline(S.route.points, {
    color: "#087F5B",
    weight: 5.5,
    opacity: 0.95,
    lineCap: "round"
  }).addTo(S.map);

  S.map.fitBounds(S.routeLine.getBounds(), { padding: [35, 35] });

  // Add stop markers
  S.route.stops.forEach((s, i) => {
    const icon = L.divIcon({
      className: "",
      html: `<div class="stop-pin" data-id="${s.id}">${i + 1}</div>`,
      iconSize: [0, 0]
    });
    const m = L.marker([s.lat, s.lon], { icon, zIndexOffset: 100 })
      .addTo(S.map)
      .bindTooltip(esc(s.name), { direction: "top", offset: [0, -14] });

    m.on("click", () => userSelect(s.id));
    S.stopMarkers[s.id] = m;
  });
}

function buildTrack() {
  const track = $("track");
  if (!track || !S.route) return;
  const total = S.route.length_m;
  const n = S.route.stops.length;

  let h = '<div class="tl"></div>';
  S.route.stops.forEach((s, i) => {
    const pct = ((s.dist_m / total) * 100).toFixed(2);
    const cls = i === 0 ? "first" : (i === n - 1 ? "last" : "");
    h += `<div class="tstop" style="left:${pct}%;" data-id="${s.id}" title="${esc(s.name)}"></div>`;
    h += `<div class="slabel ${cls}" style="left:${pct}%;">${esc(s.name)}</div>`;
  });
  track.innerHTML = h;

  track.querySelectorAll(".tstop").forEach((el) => {
    el.addEventListener("click", () => userSelect(+el.dataset.id));
  });
}

/* ══════════════════════════════════════════════════
   STOP & USER SELECTION
   ══════════════════════════════════════════════════ */
function userSelect(id) {
  S.auto = false;
  selectStop(id);
}

function autoPickStop(buses) {
  if (!S.auto || !S.route) return;
  const running = buses.filter((b) => !b.finished && b.route_id === S.route.id);
  if (!running.length) return;
  const rear = Math.min(...running.map((b) => b.progress_m));
  const next = S.route.stops.find((s) => s.dist_m > rear + 15) || S.route.stops[S.route.stops.length - 1];
  const stopSel = $("stopSelect");
  if (stopSel && +stopSel.value !== next.id) {
    selectStop(next.id, false);
  }
}

function selectStop(id, refresh = true) {
  const stopSel = $("stopSelect");
  if (stopSel) stopSel.value = id;

  document.querySelectorAll(".stop-pin").forEach((p) => {
    p.classList.toggle("active", +p.dataset.id === +id);
  });
  document.querySelectorAll(".tstop").forEach((p) => {
    p.classList.toggle("active", +p.dataset.id === +id);
  });

  if (refresh) refreshArrivals().catch(() => {});
}

/* ══════════════════════════════════════════════════
   POLL SERVER
   ══════════════════════════════════════════════════ */
async function poll() {
  if (S.polling) return;
  S.polling = true;
  try {
    const [buses, alerts] = await Promise.all([
      api("/api/buses/live"),
      api("/api/alerts")
    ]);

    renderBuses(buses);
    renderFleet(buses);
    renderAlerts(alerts);
    autoPickStop(buses);

    await Promise.all([refreshArrivals(), refreshEco()]);
    setConn(true);
  } catch (e) {
    setConn(false);
  } finally {
    S.polling = false;
  }
}

/* ══════════════════════════════════════════════════
   BUS MARKERS & FLEET RENDERING
   ══════════════════════════════════════════════════ */
function renderBuses(buses) {
  if (!S.route) return;
  const total = S.route.length_m;
  let active = 0;

  for (const b of buses) {
    if (b.route_id !== S.route.id) continue;
    if (!b.stale && !b.finished) active++;

    const col = colorFor(b.bus_id);
    const occ = b.occupancy;
    const occColor = occ === 0 ? "var(--occ0)" : occ === 1 ? "var(--occ1)" : "var(--occ2)";
    const key = `${occ}|${b.stale}|${col}`;

    const html = `
      <div class="bus-pin${b.stale ? " stale" : ""}" style="--c:${col}">
        <span class="d" style="background:${occColor}"></span>
        🚌 ${esc(shortName(b.name))}
      </div>`;

    const popup = `
      <div style="font-size:12px; line-height:1.4;">
        <strong>${esc(b.name)}</strong><br>
        Speed: ${Math.round(b.speed_kmph)} km/h<br>
        ${b.next_stop ? `Next: <b>${esc(b.next_stop)}</b>` : "Trip completed"}<br>
        Status: ${b.occupancy_label ? esc(b.occupancy_label) : OCC_LABEL[occ] || "Normal"}
      </div>`;

    if (!S.markers[b.bus_id]) {
      S.markers[b.bus_id] = L.marker([b.lat, b.lon], {
        icon: L.divIcon({ className: "bus-marker", html, iconSize: [0, 0] }),
        zIndexOffset: 1000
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

    // Route progress strip bus pin
    const track = $("track");
    if (track) {
      let t = S.tbus[b.bus_id];
      if (!t) {
        t = document.createElement("div");
        t.className = "tbus";
        t.innerHTML = `<span>${esc(shortName(b.name))}</span>`;
        t.style.setProperty("--c", col);
        track.appendChild(t);
        S.tbus[b.bus_id] = t;
      }
      t.style.left = Math.max(0, Math.min(100, (b.progress_m / total) * 100)) + "%";
      t.style.opacity = b.stale ? "0.45" : "1";
    }
  }

  const busCountBadge = $("busCountBadge");
  if (busCountBadge) busCountBadge.textContent = `${active} active on route`;
  const kBusesBadge = $("kBusesBadge");
  if (kBusesBadge) kBusesBadge.textContent = `${active} active`;
}

function renderFleet(buses) {
  const fleetEl = $("fleet");
  if (!fleetEl) return;

  const relevant = S.route ? buses.filter((b) => b.route_id === S.route.id) : buses;
  if (!relevant.length) {
    fleetEl.innerHTML = '<div class="empty-state">No buses transmitting on this route yet.</div>';
    return;
  }

  fleetEl.innerHTML = relevant.map((b) => {
    const o = b.occupancy;
    const seats = [0, 1, 2].map((i) =>
      `<i class="${o !== null && o !== undefined && i <= o ? "on" + o : ""}"></i>`).join("");
    const delayTxt = b.delay_min >= 4 ? `<span class="badge badge-red">Late ~${Math.round(b.delay_min)}m</span>`
      : b.delay_min <= -2 ? `<span class="badge badge-green">Early</span>`
      : `<span class="badge badge-blue">On time</span>`;

    return `
      <div class="fleet-item" style="--c:${colorFor(b.bus_id)}">
        <span class="fleet-color-indicator"></span>
        <div class="fleet-main">
          <div class="fleet-title">${esc(b.name)}</div>
          <div class="fleet-desc">
            ${b.finished ? "Trip complete" : "Heading to " + esc(b.next_stop || "campus")} · ${Math.round(b.speed_kmph)} km/h
          </div>
        </div>
        <div class="fleet-extra">
          <div class="seats-gauge">${seats}</div>
          ${delayTxt}
        </div>
      </div>`;
  }).join("");
}

function renderAlerts(alerts) {
  const key = JSON.stringify(alerts);
  if (key === S.alertsKey) return;
  S.alertsKey = key;

  const container = $("alertsContainer");
  const mapToasts = $("mapToasts");

  if (!alerts || !alerts.length) {
    if (container) container.innerHTML = "";
    if (mapToasts) mapToasts.innerHTML = "";
    return;
  }

  const html = alerts.map((a) => `
    <div class="alert-toast ${esc(a.type)}">
      <span>${ALERT_ICON[a.type] || "⚠️"}</span>
      <span>${esc(a.message)}</span>
    </div>`).join("");

  if (container) container.innerHTML = html;
  if (mapToasts) mapToasts.innerHTML = html;
}

/* ══════════════════════════════════════════════════
   ARRIVALS & ETAS
   ══════════════════════════════════════════════════ */
async function refreshArrivals() {
  if (!S.route) return;
  const stopSel = $("stopSelect");
  if (!stopSel || !stopSel.value) return;
  const id = stopSel.value;

  const res = await api(`/api/stops/${id}/eta`);
  const arrEl = $("arrivals");
  if (!arrEl) return;

  if (!res.arrivals || !res.arrivals.length) {
    arrEl.innerHTML = '<div class="empty-state">No buses currently en route to this stop.</div>';
    if ($("kNextBadge")) $("kNextBadge").textContent = "No bus incoming";
    return;
  }

  arrEl.innerHTML = res.arrivals.map((a) => {
    const due = a.eta_s < 45;
    const big = due ? "Due" : Math.max(1, Math.round(a.eta_s / 60));
    const small = due ? "now" : "min";
    const occCls = a.occupancy === 0 ? "badge-green" : a.occupancy === 1 ? "badge-amber" : "badge-red";
    const occLabel = a.occupancy_label || OCC_LABEL[a.occupancy] || "Available";

    const delayBadge = a.delay_min >= 4 ? `<span class="badge badge-red">Late ~${Math.round(a.delay_min)}m</span>`
      : a.delay_min <= -2 ? `<span class="badge badge-green">Early</span>`
      : `<span class="badge badge-blue">On time</span>`;

    return `
      <div class="arrival-row" style="--c:${colorFor(a.bus_id)}">
        <div>
          <div class="arrival-bus-name">${esc(a.bus_name)}</div>
          <div class="arrival-badges">
            <span class="badge ${occCls}">${esc(occLabel)}</span>
            ${delayBadge}
            ${a.stale ? '<span class="badge badge-neutral">Signal weak</span>' : ""}
          </div>
        </div>
        <div class="arrival-eta">
          <div class="eta-number ${due ? "due" : ""}">${big}</div>
          <div class="eta-unit">${small}</div>
        </div>
      </div>`;
  }).join("");

  const first = res.arrivals[0];
  const badge = $("kNextBadge");
  if (badge && first) {
    badge.textContent = first.eta_s < 45 ? "Next bus arriving now" : `Next bus in ~${Math.round(first.eta_s / 60)} min`;
  }
}

/* ══════════════════════════════════════════════════
   ECO CALCULATOR & SUMMARY
   ══════════════════════════════════════════════════ */
async function buildModes() {
  const modes = await api("/api/eco/modes");
  modes.forEach((m) => { S.modeLabels[m.id] = m.label; });
  S.mode = modes[0].id;

  const modePills = $("modePills");
  if (modePills) {
    modePills.innerHTML = modes.map((m) =>
      `<button type="button" class="mode-pill${m.id === S.mode ? " sel" : ""}" data-mode="${esc(m.id)}">
        <span>${MODE_ICON[m.id] || "🚗"}</span>
        ${esc(m.label.replace(/\s*\(.*\)/, ""))}
      </button>`).join("");

    modePills.addEventListener("click", (e) => {
      const b = e.target.closest(".mode-pill");
      if (!b) return;
      S.mode = b.dataset.mode;
      document.querySelectorAll(".mode-pill").forEach((p) => p.classList.toggle("sel", p === b));
    });
  }
}

async function refreshEco() {
  const [sum, daily] = await Promise.all([
    api("/api/eco/summary"),
    api("/api/eco/daily?days=7")
  ]);

  setNum($("kCo2"), sum.co2_saved_g, fmtCo2);
  setNum($("sKm"), sum.distance_km, fmtKm);
  setNum($("sCarKm"), sum.car_km_equivalent, fmtKm);

  if ($("sTrips")) $("sTrips").textContent = Math.round(sum.trips).toLocaleString();
  if ($("sKm2")) $("sKm2").textContent = Math.round(sum.distance_km).toLocaleString();
  if ($("sCarKm2")) $("sCarKm2").textContent = Math.round(sum.car_km_equivalent).toLocaleString();

  renderChart(daily);
  renderSplit(sum.by_mode);
}

function renderChart(daily) {
  const chartEl = $("chart");
  if (!chartEl) return;
  const W = 360, H = 130, top = 16, bot = 22, n = daily.length, bw = (W - 16) / n;
  const kg = daily.map((d) => d.co2_saved_g / 1000);
  const max = Math.max(...kg, 0.1);

  if (!kg.some((v) => v > 0)) {
    chartEl.innerHTML = '<div class="empty-state" style="padding:16px;">No commute trips logged this week yet.</div>';
    return;
  }

  let g = "";
  daily.forEach((d, i) => {
    const h = (kg[i] / max) * (H - top - bot);
    const x = 8 + i * bw + bw * 0.16;
    const w = bw * 0.68;
    const y = H - bot - h;
    const wd = new Date(d.date + "T00:00:00").toLocaleDateString(undefined, { weekday: "short" }).slice(0, 3);

    g += `<rect class="cbar${i === n - 1 ? " today" : ""}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(h, 1.5).toFixed(1)}">
            <title>${esc(d.date)}: ${d.trips} trips, ${fmtCo2(d.co2_saved_g)} CO₂</title>
          </rect>
          <text x="${(x + w / 2).toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle">${kg[i] > 0 ? kg[i].toFixed(1) : ""}</text>
          <text x="${(x + w / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(wd)}</text>`;
  });

  chartEl.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="CO2 saved per day">${g}</svg>`;
}

function renderSplit(byMode) {
  const splitEl = $("split");
  if (!splitEl) return;
  const total = byMode.reduce((a, m) => a + m.co2_saved_g, 0);

  if (!total) {
    splitEl.innerHTML = '<div class="empty-state" style="padding:12px;">Log your first trip above.</div>';
    return;
  }

  const bar = byMode.map((m) =>
    `<i style="width:${((m.co2_saved_g / total) * 100).toFixed(1)}%;background:${MODE_COLOR[m.alt_mode] || "#888"}"></i>`).join("");

  const legend = byMode.map((m) =>
    `<span><i style="background:${MODE_COLOR[m.alt_mode] || "#888"}"></i>${esc((S.modeLabels[m.alt_mode] || m.alt_mode).replace(/\s*\(.*\)/, ""))} ${((m.co2_saved_g / total) * 100).toFixed(0)}%</span>`).join("");

  splitEl.innerHTML = `<div class="split-bar">${bar}</div><div class="split-legend">${legend}</div>`;
}

async function logTrip() {
  const box = $("ecoResult");
  if (!box) return;
  box.hidden = false;

  const ecoFrom = $("ecoFrom");
  const ecoTo = $("ecoTo");
  if (!ecoFrom || !ecoTo) return;

  try {
    const r = await api("/api/eco/trip", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        from_stop_id: +ecoFrom.value,
        to_stop_id: +ecoTo.value,
        alt_mode: S.mode
      })
    });

    box.className = "eco-result";
    const label = (S.modeLabels[r.alt_mode] || r.alt_mode).replace(/\s*\(.*\)/, "").toLowerCase();
    box.innerHTML = r.co2_saved_g > 0
      ? `<strong>${fmtCo2(r.co2_saved_g)} CO₂ Saved!</strong>
         <span>${r.distance_km} km by campus bus instead of a ${esc(label)} · Saved ~${r.fuel_saved_l.toFixed(3)} L fuel</span>`
      : `<strong>No CO₂ saving</strong>
         <span>For this short segment, bus emissions per passenger exceed a ${esc(label)}.</span>`;

    refreshEco().catch(() => {});
  } catch (e) {
    box.className = "eco-result err";
    box.textContent = e.message;
  }
}

/* ══════════════════════════════════════════════════
   BOOT
   ══════════════════════════════════════════════════ */
init().catch((e) => {
  const arrivalsEl = $("arrivals");
  if (arrivalsEl) arrivalsEl.innerHTML = `<div class="empty-state">Could not load: ${esc(e.message)}</div>`;
  setConn(false);
});
