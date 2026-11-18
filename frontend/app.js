"use strict";
// EcoTransit commuter dashboard. Talks only to the REST API on the same server.
const POLL_MS = 3000;
const BUS_COLORS = ["#0f8f64", "#2f6fed", "#e8590c", "#9c36b5"];
const MODE_ICON = { car_petrol: "🚗", two_wheeler: "🏍️", auto_rickshaw: "🛺" };
const MODE_COLOR = { car_petrol: "#2f6fed", two_wheeler: "#e8590c", auto_rickshaw: "#9c36b5" };
const ALERT_ICON = { delay: "⏰", crowding: "👥", signal_lost: "📡", off_route: "🧭" };
const OCC_LABEL = ["Seats available", "Standing room", "Full"];

const S = { route: null, map: null, markers: {}, markerKey: {}, stopMarkers: {}, tbus: {}, colors: {},
            alertsKey: "", mode: null, modeLabels: {}, polling: false, auto: true };

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const shortName = (n) => String(n).replace(/^Demo\s+/i, "");
const fmtCo2 = (g) => (g < 1000 ? Math.round(g) + " g" : (g / 1000).toFixed(2) + " kg");
const fmtFuel = (l) => l.toFixed(l < 10 ? 2 : 1) + " L";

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

// Smoothly count a number up/down inside an element.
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
  $("conn").className = "live" + (ok ? "" : " off");
  $("conn").lastElementChild.textContent = ok ? "live" : "offline";
}

/* ---------------------------------------------------------------- setup */
async function init() {
  setInterval(() => { $("clock").textContent = new Date().toLocaleTimeString(); }, 1000);
  $("clock").textContent = new Date().toLocaleTimeString();

  const routes = await api("/api/routes");
  if (!routes.length) { $("arrivals").innerHTML = '<div class="empty">No route configured. Run: python -m backend.seed --reset</div>'; return; }
  S.route = routes[0];
  $("routeName").textContent = S.route.name;
  $("routeLen").textContent = (S.route.length_m / 1000).toFixed(1) + " km · " + S.route.stops.length + " stops";

  buildMap();
  buildTrack();
  const opts = S.route.stops.map((s, i) => `<option value="${s.id}">${i + 1}. ${esc(s.name)}</option>`).join("");
  $("stopSelect").innerHTML = opts; $("ecoFrom").innerHTML = opts; $("ecoTo").innerHTML = opts;
  $("ecoTo").selectedIndex = S.route.stops.length - 1;
  await buildModes();
  selectStop(S.route.stops[0].id, false);

  $("stopSelect").addEventListener("change", () => userSelect(+$("stopSelect").value));
  $("ecoBtn").addEventListener("click", logTrip);
  poll();
  setInterval(poll, POLL_MS);
}

function buildMap() {
  S.map = L.map("map");
  L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png", {
    subdomains: "abcd", maxZoom: 19, attribution: "&copy; OpenStreetMap contributors &copy; CARTO",
  }).addTo(S.map);
  L.polyline(S.route.points, { color: "#ffffff", weight: 11, opacity: 0.95 }).addTo(S.map);
  const line = L.polyline(S.route.points, { color: "#0f8f64", weight: 6, opacity: 0.95, lineCap: "round" }).addTo(S.map);
  S.map.fitBounds(line.getBounds(), { padding: [60, 60] });
  S.route.stops.forEach((s, i) => {
    const m = L.marker([s.lat, s.lon], {
      icon: L.divIcon({ className: "", html: `<div class="stop-pin" data-id="${s.id}">${i + 1}</div>`, iconSize: [0, 0] }),
      zIndexOffset: 100,
    }).addTo(S.map).bindTooltip(esc(s.name), { direction: "top", offset: [0, -14] });
    m.on("click", () => userSelect(s.id));
    S.stopMarkers[s.id] = m;
  });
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

function userSelect(id) { S.auto = false; selectStop(id); }

// Until the user chooses a stop, show the first stop that buses are still heading towards.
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
  document.querySelectorAll(".stop-pin").forEach((p) => p.classList.toggle("active", +p.dataset.id === +id));
  if (refresh) refreshArrivals().catch(() => {});
}

/* ----------------------------------------------------------------- poll */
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

function delayBadge(d) {
  if (d === null || d === undefined) return "";
  if (d >= 5) return `<span class="badge late">Late ~${Math.round(d)} min</span>`;
  if (d <= -2) return `<span class="badge early">Early ~${Math.round(-d)} min</span>`;
  return '<span class="badge ontime">On time</span>';
}
function occBadge(o, label) {
  return o === null || o === undefined ? "" : `<span class="badge occ${o}b">${esc(label || OCC_LABEL[o])}</span>`;
}

function renderBuses(buses) {
  const total = S.route.length_m;
  let active = 0;
  for (const b of buses) {
    if (!b.stale && !b.finished) active++;
    const col = colorFor(b.bus_id), occ = b.occupancy;
    const key = `${occ}|${b.stale}|${col}`;
    const html = `<div class="bus-pin${b.stale ? " stale" : ""}" style="--c:${col}"><i class="d ${occ === null || occ === undefined ? "occn" : "occ" + occ}"></i>🚌 ${esc(shortName(b.name))}</div>`;
    const popup = `<b>${esc(b.name)}</b><br>${Math.round(b.speed_kmph)} km/h` +
      (b.next_stop ? `<br>Next: ${esc(b.next_stop)}` : "<br>Trip finished") + (b.occupancy_label ? `<br>${esc(b.occupancy_label)}` : "");
    if (!S.markers[b.bus_id]) {
      S.markers[b.bus_id] = L.marker([b.lat, b.lon], {
        icon: L.divIcon({ className: "bus-marker", html, iconSize: [0, 0] }), zIndexOffset: 1000,
      }).addTo(S.map).bindPopup(popup);
      S.markerKey[b.bus_id] = key;
    } else {
      const m = S.markers[b.bus_id];
      m.setLatLng([b.lat, b.lon]).setPopupContent(popup);
      if (S.markerKey[b.bus_id] !== key) { m.setIcon(L.divIcon({ className: "bus-marker", html, iconSize: [0, 0] })); S.markerKey[b.bus_id] = key; }
    }
    // route progress strip
    let t = S.tbus[b.bus_id];
    if (!t) {
      t = document.createElement("div"); t.className = "tbus";
      t.innerHTML = `<span>${esc(shortName(b.name))}</span>`; t.style.setProperty("--c", col);
      $("track").appendChild(t); S.tbus[b.bus_id] = t;
    }
    t.style.left = Math.max(0, Math.min(100, b.progress_m / total * 100)) + "%";
    t.style.opacity = b.stale ? 0.4 : 1;
  }
  $("kBuses").textContent = `${active} / ${buses.length}`;
}

function renderFleet(buses) {
  $("fleet").innerHTML = buses.length ? buses.map((b) => {
    const o = b.occupancy;
    const seats = [0, 1, 2].map((i) => `<i class="${o !== null && o !== undefined && i <= o ? "on" + o : ""}"></i>`).join("");
    return `<div class="fleetrow" style="--c:${colorFor(b.bus_id)}"><span class="dot"></span>
      <div><b>${esc(b.name)}</b><small>${b.finished ? "Trip finished" : "Next: " + esc(b.next_stop || "-")} · ${Math.round(b.speed_kmph)} km/h</small></div>
      <div><div class="seats">${seats}</div>${delayBadge(b.delay_min)}</div></div>`;
  }).join("") : '<div class="empty">No buses are transmitting yet.<br>Start the simulator or switch on the bus unit.</div>';
}

function renderAlerts(alerts) {
  const key = JSON.stringify(alerts);
  if (key === S.alertsKey) return;
  S.alertsKey = key;
  $("toasts").innerHTML = alerts.map((a) => `<div class="toast ${esc(a.type)}"><span>${ALERT_ICON[a.type] || "ℹ️"}</span>${esc(a.message)}</div>`).join("");
}

async function refreshArrivals() {
  if (!S.route) return;
  const id = $("stopSelect").value;
  const res = await api(`/api/stops/${id}/eta`);
  $("arrivals").innerHTML = res.arrivals.length ? res.arrivals.map((a) => {
    const due = a.eta_s < 45;
    const big = due ? "Now" : Math.max(1, Math.round(a.eta_s / 60)), small = due ? "arriving" : "min";
    return `<div class="arrival" style="--c:${colorFor(a.bus_id)}"><div><b>${esc(a.bus_name)}</b>
      <div>${occBadge(a.occupancy, a.occupancy_label)}${delayBadge(a.delay_min)}${a.stale ? '<span class="badge stalebadge">No recent GPS</span>' : ""}</div></div>
      <div class="eta${due ? " due" : ""}"><strong>${big}</strong><small>${small}</small></div></div>`;
  }).join("") : '<div class="empty">No bus is heading to this stop right now.</div>';
  const first = res.arrivals[0];
  $("kNextLabel").textContent = "Next bus at " + res.stop.name.replace(/\s*\(sample\)/, "");
  $("kNext").textContent = first ? (first.eta_s < 45 ? "Arriving" : Math.max(1, Math.round(first.eta_s / 60)) + " min") : "-";
}

/* ------------------------------------------------------------------ eco */
async function refreshEco() {
  const [sum, daily] = await Promise.all([api("/api/eco/summary"), api("/api/eco/daily?days=7")]);
  setNum($("kCo2"), sum.co2_saved_g, fmtCo2);
  setNum($("kFuel"), sum.fuel_saved_l, fmtFuel);
  setNum($("sTrips"), sum.trips, (v) => Math.round(v).toLocaleString());
  setNum($("sKm"), sum.distance_km, (v) => Math.round(v).toLocaleString());
  setNum($("sCarKm"), sum.car_km_equivalent, (v) => Math.round(v).toLocaleString());
  const dn = $("demoNote");
  dn.hidden = !sum.demo_trips;
  dn.textContent = "includes simulated demo data";
  dn.title = sum.demo_trips + " of " + sum.trips + " trips are simulated sample data";
  renderChart(daily);
  renderSplit(sum.by_mode);
}

function renderChart(daily) {
  const W = 360, H = 150, top = 20, bot = 24, n = daily.length, bw = (W - 16) / n;
  const kg = daily.map((d) => d.co2_saved_g / 1000), max = Math.max(...kg, 0.1);
  if (!kg.some((v) => v > 0)) { $("chart").innerHTML = '<div class="empty">No trips logged yet. Log one above.</div>'; return; }
  let g = "";
  daily.forEach((d, i) => {
    const h = kg[i] / max * (H - top - bot), x = 8 + i * bw + bw * 0.16, w = bw * 0.68, y = H - bot - h;
    const wd = new Date(d.date + "T00:00:00").toLocaleDateString(undefined, { weekday: "short" }).slice(0, 3);
    g += `<rect class="bar${i === n - 1 ? " today" : ""}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(h, 1).toFixed(1)}" rx="5"><title>${esc(d.date)}: ${d.trips} trips, ${fmtCo2(d.co2_saved_g)} CO₂</title></rect>` +
         `<text x="${(x + w / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle">${kg[i].toFixed(1)}</text>` +
         `<text x="${(x + w / 2).toFixed(1)}" y="${H - 7}" text-anchor="middle">${esc(wd)}</text>`;
  });
  $("chart").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="CO2 saved per day">${g}</svg>`;
}

function renderSplit(byMode) {
  const total = byMode.reduce((a, m) => a + m.co2_saved_g, 0);
  if (!total) { $("split").innerHTML = '<div class="empty">Nothing to show yet.</div>'; return; }
  const bar = byMode.map((m) => `<i style="width:${(m.co2_saved_g / total * 100).toFixed(1)}%;background:${MODE_COLOR[m.alt_mode] || "#888"}"></i>`).join("");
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
    box.className = "result";
    const label = (S.modeLabels[r.alt_mode] || r.alt_mode).replace(/\s*\(.*\)/, "").toLowerCase();
    box.innerHTML = r.co2_saved_g > 0
      ? `<strong>${fmtCo2(r.co2_saved_g)} CO₂ saved</strong>${r.distance_km} km by bus instead of a ${esc(label)} · ${r.fuel_saved_l.toFixed(3)} L fuel`
      : `<strong>No CO₂ saving</strong>For this choice the bus share is not lower than a ${esc(label)} on ${r.distance_km} km.`;
    refreshEco().catch(() => {});
  } catch (e) { box.className = "result err"; box.textContent = e.message; }
}

init().catch((e) => { $("arrivals").innerHTML = `<div class="empty">Could not load: ${esc(e.message)}</div>`; setConn(false); });
