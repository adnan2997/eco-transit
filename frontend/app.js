"use strict";
/**
 * EcoTransit — Mobile-First Public Transportation Tracking
 * BMSIT&M College Transit System
 */

const POLL_MS = 3000;
const BUS_COLORS = ["#087F5B", "#1D4ED8", "#D97706", "#7C3AED", "#0E7490", "#DC2626"];
const MODE_ICON = { car_petrol: "🚗", two_wheeler: "🏍️", auto_rickshaw: "🛺" };
const MODE_COLOR = { car_petrol: "#1D4ED8", two_wheeler: "#D97706", auto_rickshaw: "#7C3AED" };
const ALERT_ICON = { delay: "⏰", crowding: "👥", signal_lost: "📡", off_route: "🧭" };
const OCC_LABEL = ["Seats Available", "Standing Room", "Full"];

// Official BMSIT&M Route Coordinators from College Transport Schedule
const ROUTE_DIRECTORY = [
  {
    num: "Route 02",
    title: "Shanthi Nagar / MG Road → BMSIT&M",
    timing: "7:05 AM – 8:20 AM",
    coord: "Mrs. Manju C",
    phone: "7411470092"
  },
  {
    num: "Route 03",
    title: "Devegowda Petrol Bunk → BMSIT&M",
    timing: "6:50 AM – 8:20 AM",
    coord: "Mr. Lokesh",
    phone: "9901291639"
  },
  {
    num: "Route 04",
    title: "Uttarahalli Bus Stand → BMSIT&M",
    timing: "6:57 AM – 8:20 AM",
    coord: "Dr. Varun VL",
    phone: "9742455132"
  },
  {
    num: "Route 09",
    title: "8th Mile Bus Stop → BMSIT&M",
    timing: "7:20 AM – 8:20 AM",
    coord: "Mr. Raju",
    phone: "9632487736"
  }
];

const S = {
  routes: [],
  route: null,
  routeIndex: 0,
  mainMap: null,
  miniMap: null,
  mainPolyline: null,
  mainPolylineWhite: null,
  miniPolyline: null,
  markers: {},
  markerKey: {},
  miniMarkers: {},
  stopMarkers: {},
  tbus: {},
  colors: {},
  alertsKey: "",
  mode: null,
  modeLabels: {},
  polling: false,
  auto: true,
  currentStopId: null
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const shortName = (n) => String(n).replace(/^Demo\s+/i, "");
const fmtCo2 = (g) => (g < 1000 ? Math.round(g) + " g" : (g / 1000).toFixed(2) + " kg");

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
  const pill = $("livePill");
  const txt = $("liveText");
  if (!pill || !txt) return;
  pill.className = "live-pill" + (ok ? "" : " offline");
  txt.textContent = ok ? "LIVE" : "OFFLINE";
}

function updateStatusClock() {
  const now = new Date();
  const timeStr = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if ($("statusClock")) $("statusClock").textContent = timeStr;

  const hr = now.getHours();
  let greeting = "Good evening 👋";
  if (hr < 12) greeting = "Good morning 👋";
  else if (hr < 17) greeting = "Good afternoon 👋";
  if ($("greetingTime")) $("greetingTime").textContent = greeting;
}

/* ══════════════════════════════════════════════════
   NAVIGATION & TAB SWITCHING
   ══════════════════════════════════════════════════ */
function initTabNavigation() {
  document.querySelectorAll(".dock-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tabId = btn.dataset.tab;
      switchTab(tabId);
    });
  });

  const openFullMapBtn = $("openFullMapBtn");
  if (openFullMapBtn) {
    openFullMapBtn.addEventListener("click", () => switchTab("tab-map"));
  }

  const quickLogBtn = $("quickLogBtn");
  if (quickLogBtn) {
    quickLogBtn.addEventListener("click", () => switchTab("tab-eco"));
  }

  const mapRecenterBtn = $("mapRecenterBtn");
  if (mapRecenterBtn) {
    mapRecenterBtn.addEventListener("click", () => {
      if (S.mainMap && S.mainPolyline) {
        S.mainMap.fitBounds(S.mainPolyline.getBounds(), { padding: [40, 40] });
      }
    });
  }
}

function switchTab(tabId) {
  document.querySelectorAll(".tab-screen").forEach((s) => s.classList.remove("active"));
  document.querySelectorAll(".dock-btn").forEach((b) => b.classList.remove("active"));

  const targetScreen = $(tabId);
  if (targetScreen) targetScreen.classList.add("active");

  const activeBtn = document.querySelector(`.dock-btn[data-tab="${tabId}"]`);
  if (activeBtn) activeBtn.classList.add("active");

  // Invalidate Leaflet maps when shown
  if (tabId === "tab-map" && S.mainMap) {
    setTimeout(() => {
      S.mainMap.invalidateSize();
      if (S.mainPolyline) S.mainMap.fitBounds(S.mainPolyline.getBounds(), { padding: [40, 40] });
    }, 150);
  } else if (tabId === "tab-home" && S.miniMap) {
    setTimeout(() => {
      S.miniMap.invalidateSize();
      if (S.miniPolyline) S.miniMap.fitBounds(S.miniPolyline.getBounds(), { padding: [20, 20] });
    }, 150);
  }
}

/* ══════════════════════════════════════════════════
   APP INITIALIZATION
   ══════════════════════════════════════════════════ */
async function init() {
  updateStatusClock();
  setInterval(updateStatusClock, 1000);

  initTabNavigation();
  initSearch();
  renderRoutesDirectory();

  const routes = await api("/api/routes");
  if (!routes || !routes.length) {
    if ($("sheetArrivalsList")) {
      $("sheetArrivalsList").innerHTML = '<div class="empty-state">No route configured. Run database seed.</div>';
    }
    return;
  }
  S.routes = routes;

  renderRoutePills();
  initRouteDropdowns();

  await switchRoute(0);
  await buildModes();

  const submitBtn = $("submitEcoTripBtn");
  if (submitBtn) submitBtn.addEventListener("click", logTrip);

  const quickStopSel = $("quickStopSelect");
  if (quickStopSel) {
    quickStopSel.addEventListener("change", () => userSelect(+quickStopSel.value));
  }

  // Poll telemetry
  poll();
  setInterval(poll, POLL_MS);
}

/* ══════════════════════════════════════════════════
   SEARCH COMPONENT
   ══════════════════════════════════════════════════ */
function initSearch() {
  const input = $("homeSearchInput");
  const dropdown = $("searchResultsDropdown");
  const clearBtn = $("searchClearBtn");
  if (!input || !dropdown) return;

  input.addEventListener("input", () => {
    const q = input.value.trim().toLowerCase();
    if (clearBtn) clearBtn.classList.toggle("hidden", !q);

    if (!q) {
      dropdown.classList.add("hidden");
      dropdown.innerHTML = "";
      return;
    }

    const matches = [];
    S.routes.forEach((route, rIdx) => {
      route.stops.forEach((stop) => {
        if (stop.name.toLowerCase().includes(q)) {
          matches.push({ stop, route, rIdx });
        }
      });
    });

    if (!matches.length) {
      dropdown.innerHTML = '<div class="empty-state" style="padding:10px;">No matching stops found</div>';
      dropdown.classList.remove("hidden");
      return;
    }

    dropdown.innerHTML = matches.slice(0, 5).map((m) => `
      <div class="search-item" data-ridx="${m.rIdx}" data-stopid="${m.stop.id}">
        <span class="search-item-icon">🚏</span>
        <div class="search-item-info">
          <div class="search-item-title">${esc(m.stop.name)}</div>
          <div class="search-item-sub">${esc(m.route.name)}</div>
        </div>
      </div>`).join("");

    dropdown.querySelectorAll(".search-item").forEach((item) => {
      item.addEventListener("click", async () => {
        const rIdx = +item.dataset.ridx;
        const stopId = +item.dataset.stopid;
        input.value = "";
        if (clearBtn) clearBtn.classList.add("hidden");
        dropdown.classList.add("hidden");

        if (rIdx !== S.routeIndex) await switchRoute(rIdx);
        userSelect(stopId);
        switchTab("tab-map");
      });
    });

    dropdown.classList.remove("hidden");
  });

  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      input.value = "";
      clearBtn.classList.add("hidden");
      dropdown.classList.add("hidden");
    });
  }
}

/* ══════════════════════════════════════════════════
   ROUTE PILLS & DROPDOWNS
   ══════════════════════════════════════════════════ */
function renderRoutePills() {
  const container = $("routePillsScroll");
  if (!container) return;

  container.innerHTML = S.routes.map((r, i) => {
    const label = r.name.match(/Route\s*\d+/i)?.[0] || `Route ${i + 1}`;
    return `<button class="route-pill${i === S.routeIndex ? " active" : ""}" data-idx="${i}">
      🚌 ${esc(label)}
    </button>`;
  }).join("");

  container.querySelectorAll(".route-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      const idx = +pill.dataset.idx;
      switchRoute(idx);
    });
  });

  if ($("totalRoutesBadge")) {
    $("totalRoutesBadge").textContent = `${S.routes.length} Active Routes`;
  }
}

function initRouteDropdowns() {
  const mapSel = $("mapRouteSelect");
  if (mapSel) {
    mapSel.innerHTML = S.routes.map((r, i) => `<option value="${i}">${esc(r.name)}</option>`).join("");
    mapSel.addEventListener("change", () => switchRoute(+mapSel.value));
  }
}

/* ══════════════════════════════════════════════════
   ROUTE SWITCHING
   ══════════════════════════════════════════════════ */
async function switchRoute(idx) {
  const route = S.routes[idx];
  if (!route) return;
  S.route = route;
  S.routeIndex = idx;
  S.auto = true;

  document.querySelectorAll(".route-pill").forEach((p, i) => {
    p.classList.toggle("active", i === idx);
  });

  if ($("mapRouteSelect")) $("mapRouteSelect").value = idx;
  if ($("previewRouteName")) $("previewRouteName").textContent = route.name;
  if ($("sheetRouteTitle")) $("sheetRouteTitle").textContent = route.name;

  const shortRouteTag = route.name.match(/Route\s*\d+/i)?.[0] || "CAMPUS";
  if ($("heroRouteBadge")) $("heroRouteBadge").textContent = shortRouteTag.toUpperCase();

  // Reset markers
  if (S.mainMap) {
    Object.values(S.markers).forEach((m) => S.mainMap.removeLayer(m));
    Object.values(S.stopMarkers).forEach((m) => S.mainMap.removeLayer(m));
    if (S.mainPolyline) S.mainMap.removeLayer(S.mainPolyline);
    if (S.mainPolylineWhite) S.mainMap.removeLayer(S.mainPolylineWhite);
  }
  if (S.miniMap) {
    Object.values(S.miniMarkers).forEach((m) => S.miniMap.removeLayer(m));
    if (S.miniPolyline) S.miniMap.removeLayer(S.miniPolyline);
  }

  S.markers = {};
  S.markerKey = {};
  S.miniMarkers = {};
  S.stopMarkers = {};
  S.tbus = {};
  S.colors = {};

  if (!S.mainMap) {
    buildMainMap();
  } else {
    drawRouteOnMainMap();
  }

  if (!S.miniMap) {
    buildMiniMap();
  } else {
    drawRouteOnMiniMap();
  }

  buildTrack();

  const stopOpts = route.stops.map((s, i) => `<option value="${s.id}">${i + 1}. ${esc(s.name)}</option>`).join("");
  if ($("quickStopSelect")) $("quickStopSelect").innerHTML = stopOpts;
  if ($("ecoFromStop")) $("ecoFromStop").innerHTML = stopOpts;
  if ($("ecoToStop")) {
    $("ecoToStop").innerHTML = stopOpts;
    $("ecoToStop").selectedIndex = route.stops.length - 1;
  }

  selectStop(route.stops[0].id, false);
}

const MAP_STYLES = [
  { name: "Google Streets", url: "https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}", maxZoom: 20, attr: "&copy; Google Maps", icon: "🗺️" },
  { name: "Google Satellite", url: "https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}", maxZoom: 20, attr: "&copy; Google Maps", icon: "🛰️" },
  { name: "OpenStreetMap", url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", maxZoom: 19, attr: "&copy; OpenStreetMap contributors", icon: "🌐" }
];
let currentMapStyleIdx = 0;
let mainTileLayer = null;

/* ══════════════════════════════════════════════════
   LEAFLET MAP CREATION (High-Detail Google Maps & OSM)
   ══════════════════════════════════════════════════ */
function buildMainMap() {
  S.mainMap = L.map("mainMap", { zoomControl: false });
  L.control.zoom({ position: "bottomright" }).addTo(S.mainMap);

  const style = MAP_STYLES[currentMapStyleIdx];
  mainTileLayer = L.tileLayer(style.url, {
    maxZoom: style.maxZoom,
    attribution: style.attr
  }).addTo(S.mainMap);

  const layerToggleBtn = $("mapLayerToggleBtn");
  if (layerToggleBtn) {
    layerToggleBtn.addEventListener("click", () => {
      currentMapStyleIdx = (currentMapStyleIdx + 1) % MAP_STYLES.length;
      const nextStyle = MAP_STYLES[currentMapStyleIdx];
      if (mainTileLayer && S.mainMap) {
        S.mainMap.removeLayer(mainTileLayer);
      }
      mainTileLayer = L.tileLayer(nextStyle.url, {
        maxZoom: nextStyle.maxZoom,
        attribution: nextStyle.attr
      }).addTo(S.mainMap);
      layerToggleBtn.textContent = nextStyle.icon;
      layerToggleBtn.title = `Current: ${nextStyle.name} (Click to switch)`;
    });
  }

  drawRouteOnMainMap();
}

function drawRouteOnMainMap() {
  if (!S.route || !S.route.points || !S.route.points.length) return;

  S.mainPolylineWhite = L.polyline(S.route.points, {
    color: "#ffffff",
    weight: 9,
    opacity: 0.95,
    lineCap: "round"
  }).addTo(S.mainMap);

  S.mainPolyline = L.polyline(S.route.points, {
    color: "#087F5B",
    weight: 5.5,
    opacity: 0.95,
    lineCap: "round"
  }).addTo(S.mainMap);

  S.mainMap.fitBounds(S.mainPolyline.getBounds(), { padding: [35, 35] });

  // Add stops to main map with enriched details
  S.route.stops.forEach((s, i) => {
    const icon = L.divIcon({
      className: "",
      html: `<div class="stop-pin" data-id="${s.id}">${i + 1}</div>`,
      iconSize: [0, 0]
    });
    const stopTooltip = `<b>Stop ${i + 1}: ${esc(s.name)}</b><br><span style="color:#64748B;">~${(s.dist_m / 1000).toFixed(1)} km from start</span>`;
    const m = L.marker([s.lat, s.lon], { icon, zIndexOffset: 100 })
      .addTo(S.mainMap)
      .bindTooltip(stopTooltip, { direction: "top", offset: [0, -12] });

    m.on("click", () => userSelect(s.id));
    S.stopMarkers[s.id] = m;
  });
}

function buildMiniMap() {
  const container = $("homeMiniMap");
  if (!container) return;

  S.miniMap = L.map("homeMiniMap", {
    zoomControl: false,
    dragging: false,
    touchZoom: false,
    scrollWheelZoom: false,
    doubleClickZoom: false
  });

  L.tileLayer("https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}", {
    maxZoom: 20
  }).addTo(S.miniMap);

  drawRouteOnMiniMap();
}

function drawRouteOnMiniMap() {
  if (!S.miniMap || !S.route || !S.route.points || !S.route.points.length) return;

  S.miniPolyline = L.polyline(S.route.points, {
    color: "#087F5B",
    weight: 4.5,
    opacity: 0.95,
    lineCap: "round"
  }).addTo(S.miniMap);

  S.miniMap.fitBounds(S.miniPolyline.getBounds(), { padding: [15, 15] });
}

/* ══════════════════════════════════════════════════
   ROUTE TRACK (HORIZONTAL TIMELINE)
   ══════════════════════════════════════════════════ */
function buildTrack() {
  const track = $("mainTrack");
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
   STOP SELECTION & TELEMETRY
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
  selectStop(next.id, false);
}

function selectStop(id, refresh = true) {
  S.currentStopId = id;
  const stop = S.route.stops.find((s) => s.id === +id);

  if ($("quickStopSelect")) $("quickStopSelect").value = id;
  if ($("heroStopName") && stop) $("heroStopName").textContent = stop.name;
  if ($("sheetStopName") && stop) $("sheetStopName").textContent = stop.name;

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

/**
 * BMSIT&M College Bus Seating Capacity System
 * Standard College Bus: 52 Seats + 20 Standing Capacity = 72 Total Capacity
 *
 * Grading System:
 * - Grade A: Comfortable (0-50% load, plenty of seats available)
 * - Grade B: Moderate (51-85% load, few seats left, standing empty)
 * - Grade C: Standing Room Only (100% seats full, standing available)
 * - Grade D: Bus Full / Overcrowded (Seats full + standing near/at limit)
 */
function getCapacityDetails(occupancyLevel) {
  const TOTAL_SEATS = 52;
  const TOTAL_STANDING = 20;
  const TOTAL_CAP = TOTAL_SEATS + TOTAL_STANDING; // 72

  let seatedTaken = 20;
  let standingTaken = 0;
  let grade = "Grade A";
  let gradeLabel = "Comfortable";
  let gradeClass = "grade-a";

  if (occupancyLevel === 0 || occupancyLevel === null || occupancyLevel === undefined) {
    // Green: Plenty of seats available
    seatedTaken = 20;
    standingTaken = 0;
    grade = "Grade A";
    gradeLabel = "Comfortable";
    gradeClass = "grade-a";
  } else if (occupancyLevel === 1) {
    // Amber: Standing room only, all 52 seats occupied
    seatedTaken = 52;
    standingTaken = 10;
    grade = "Grade C";
    gradeLabel = "Standing Only";
    gradeClass = "grade-c";
  } else {
    // Red: Bus full / crowded
    seatedTaken = 52;
    standingTaken = 19;
    grade = "Grade D";
    gradeLabel = "Bus Full";
    gradeClass = "grade-d";
  }

  const seatsLeft = Math.max(0, TOTAL_SEATS - seatedTaken);
  const standingLeft = Math.max(0, TOTAL_STANDING - standingTaken);
  const totalLoadPct = Math.round(((seatedTaken + standingTaken) / TOTAL_CAP) * 100);

  return {
    TOTAL_SEATS,
    TOTAL_STANDING,
    TOTAL_CAP,
    seatedTaken,
    standingTaken,
    seatsLeft,
    standingLeft,
    totalLoadPct,
    grade,
    gradeLabel,
    gradeClass
  };
}

/* ══════════════════════════════════════════════════
   RENDER BUSES ON MAPS & TIMELINE
   ══════════════════════════════════════════════════ */
function renderBuses(buses) {
  if (!S.route) return;
  const total = S.route.length_m;

  for (const b of buses) {
    if (b.route_id !== S.route.id) continue;

    const col = colorFor(b.bus_id);
    const occ = b.occupancy;
    const occColor = occ === 0 ? "var(--occ-green)" : occ === 1 ? "var(--occ-amber)" : "var(--occ-red)";
    const cap = getCapacityDetails(occ);
    const key = `${occ}|${b.stale}|${col}`;

    const html = `
      <div class="bus-pin${b.stale ? " stale" : ""}" style="--c:${col}">
        <span class="d" style="background:${occColor}"></span>
        🚌 ${esc(shortName(b.name))}
      </div>`;

    const popup = `
      <div style="font-size:12px; line-height:1.5; min-width:190px;">
        <strong style="color:#087F5B; font-size:13px;">🚌 ${esc(b.name)}</strong><br>
        <div style="display:flex; align-items:center; gap:5px; margin:4px 0;">
          <span class="hero-grade-badge ${cap.gradeClass}" style="font-size:10px; padding:2px 6px;">${cap.grade} · ${cap.gradeLabel}</span>
        </div>
        <div style="margin:4px 0; color:#334155; font-size:11.5px;">
          💺 <b>${cap.seatsLeft} / ${cap.TOTAL_SEATS}</b> seats remaining<br>
          🧍 <b>${cap.standingLeft} / ${cap.TOTAL_STANDING}</b> standing spots free<br>
          ⚡ Speed: <b>${Math.round(b.speed_kmph)} km/h</b><br>
          ${b.next_stop ? `📍 Next: <b>${esc(b.next_stop)}</b>` : "🏁 Arrived at BMSIT&M"}
        </div>
      </div>`;

    // Main map marker
    if (S.mainMap) {
      if (!S.markers[b.bus_id]) {
        S.markers[b.bus_id] = L.marker([b.lat, b.lon], {
          icon: L.divIcon({ className: "bus-marker", html, iconSize: [0, 0] }),
          zIndexOffset: 1000
        }).addTo(S.mainMap).bindPopup(popup);
        S.markerKey[b.bus_id] = key;
      } else {
        const m = S.markers[b.bus_id];
        m.setLatLng([b.lat, b.lon]).setPopupContent(popup);
        if (S.markerKey[b.bus_id] !== key) {
          m.setIcon(L.divIcon({ className: "bus-marker", html, iconSize: [0, 0] }));
          S.markerKey[b.bus_id] = key;
        }
      }
    }

    // Mini map marker (Home screen preview)
    if (S.miniMap) {
      if (!S.miniMarkers[b.bus_id]) {
        S.miniMarkers[b.bus_id] = L.marker([b.lat, b.lon], {
          icon: L.divIcon({
            className: "bus-marker",
            html: `<div style="width:14px;height:14px;border-radius:50%;background:${col};border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.3);"></div>`,
            iconSize: [0, 0]
          }),
          zIndexOffset: 1000
        }).addTo(S.miniMap);
      } else {
        S.miniMarkers[b.bus_id].setLatLng([b.lat, b.lon]);
      }
    }

    // Progress timeline
    const track = $("mainTrack");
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
}

/* ══════════════════════════════════════════════════
   ARRIVALS & HERO CARD UPDATE
   ══════════════════════════════════════════════════ */
async function refreshArrivals() {
  if (!S.route || !S.currentStopId) return;

  const res = await api(`/api/stops/${S.currentStopId}/eta`);
  const sheetList = $("sheetArrivalsList");

  if (!res.arrivals || !res.arrivals.length) {
    if (sheetList) {
      sheetList.innerHTML = '<div class="empty-state">No buses currently en route to this stop.</div>';
    }
    if ($("heroEtaNum")) $("heroEtaNum").textContent = "--";
    if ($("heroEtaUnit")) $("heroEtaUnit").textContent = "none";
    if ($("heroBusName")) $("heroBusName").textContent = "No active bus";
    if ($("capRemainingSummary")) $("capRemainingSummary").textContent = "STANDBY";
    if ($("statSeatsRemaining")) $("statSeatsRemaining").textContent = "52";
    if ($("statStandingRemaining")) $("statStandingRemaining").textContent = "20";
    if ($("statTotalOccupancyPct")) $("statTotalOccupancyPct").textContent = "0%";
    if ($("capBarSeated")) $("capBarSeated").style.width = "0%";
    if ($("capBarStanding")) $("capBarStanding").style.width = "0%";
    return;
  }

  const first = res.arrivals[0];
  const cap = getCapacityDetails(first.occupancy);

  // Update Hero Arrival Card on Home screen
  if ($("heroBusName")) $("heroBusName").textContent = first.bus_name;
  const due = first.eta_s < 45;
  if ($("heroEtaNum")) $("heroEtaNum").textContent = due ? "Due" : Math.max(1, Math.round(first.eta_s / 60));
  if ($("heroEtaUnit")) $("heroEtaUnit").textContent = due ? "now" : "min";

  // Capacity Grade Badge
  const gradeBadge = $("heroCapacityGradeBadge");
  if (gradeBadge) {
    gradeBadge.className = `hero-grade-badge ${cap.gradeClass}`;
    gradeBadge.textContent = `${cap.grade.toUpperCase()} · ${cap.gradeLabel.toUpperCase()}`;
  }

  // Seating Capacity Summary Pill
  const capSummary = $("capRemainingSummary");
  if (capSummary) {
    if (cap.seatsLeft > 0) {
      capSummary.textContent = `${cap.seatsLeft} SEATS REMAINING`;
      capSummary.style.background = "#E6FCF5";
      capSummary.style.color = "#087F5B";
    } else if (cap.standingLeft > 0) {
      capSummary.textContent = `${cap.standingLeft} STANDING LEFT`;
      capSummary.style.background = "#FFF9DB";
      capSummary.style.color = "#F59F00";
    } else {
      capSummary.textContent = "BUS FULL";
      capSummary.style.background = "#FFE3E3";
      capSummary.style.color = "#E03131";
    }
  }

  // Visual Bars
  if ($("capBarSeated")) {
    $("capBarSeated").style.width = `${((cap.seatedTaken / cap.TOTAL_CAP) * 100).toFixed(1)}%`;
  }
  if ($("capBarStanding")) {
    $("capBarStanding").style.width = `${((cap.standingTaken / cap.TOTAL_CAP) * 100).toFixed(1)}%`;
  }

  // Exact Numbers
  if ($("statSeatsRemaining")) $("statSeatsRemaining").textContent = cap.seatsLeft;
  if ($("statStandingRemaining")) $("statStandingRemaining").textContent = cap.standingLeft;
  if ($("statTotalOccupancyPct")) $("statTotalOccupancyPct").textContent = `${cap.totalLoadPct}%`;

  // Hero Speed & Next Stop
  if ($("heroSpeedVal")) {
    $("heroSpeedVal").textContent = `${Math.round(first.speed_kmph || 28)} km/h`;
  }

  // Update sheet list on Live Map screen
  if (sheetList) {
    sheetList.innerHTML = res.arrivals.map((a) => {
      const isDue = a.eta_s < 45;
      const num = isDue ? "Now" : Math.max(1, Math.round(a.eta_s / 60));
      const unit = isDue ? "due" : "min";
      const aCap = getCapacityDetails(a.occupancy);

      return `
        <div class="sheet-arrival-row" style="--c:${colorFor(a.bus_id)}">
          <div>
            <div class="sheet-arrival-bus">${esc(a.bus_name)}</div>
            <div style="font-size:0.72rem; color:var(--muted); display:flex; align-items:center; gap:6px; margin-top:3px;">
              <span class="hero-grade-badge ${aCap.gradeClass}" style="font-size:0.58rem; padding:1px 5px;">${aCap.grade}</span>
              <span><b>${aCap.seatsLeft}</b> seats left</span>
              <span>·</span>
              <span><b>${aCap.standingLeft}</b> standing</span>
            </div>
          </div>
          <div class="sheet-arrival-eta">
            <strong>${num}</strong>
            <span>${unit}</span>
          </div>
        </div>`;
    }).join("");
  }
}

/* ══════════════════════════════════════════════════
   ALERTS DISPLAY
   ══════════════════════════════════════════════════ */
function renderAlerts(alerts) {
  const key = JSON.stringify(alerts);
  if (key === S.alertsKey) return;
  S.alertsKey = key;

  const box = $("homeAlertsBox");
  if (!box) return;

  if (!alerts || !alerts.length) {
    box.innerHTML = "";
    return;
  }

  box.innerHTML = alerts.map((a) => `
    <div class="alert-card">
      <span>${ALERT_ICON[a.type] || "⚠️"}</span>
      <span>${esc(a.message)}</span>
    </div>`).join("");
}

/* ══════════════════════════════════════════════════
   ECO CALCULATOR & CHARTS
   ══════════════════════════════════════════════════ */
async function buildModes() {
  const modes = await api("/api/eco/modes");
  modes.forEach((m) => { S.modeLabels[m.id] = m.label; });
  S.mode = modes[0].id;

  const pillsContainer = $("ecoModePills");
  if (pillsContainer) {
    pillsContainer.innerHTML = modes.map((m) =>
      `<button type="button" class="mode-pill${m.id === S.mode ? " sel" : ""}" data-mode="${esc(m.id)}">
        <span>${MODE_ICON[m.id] || "🚗"}</span>
        ${esc(m.label.replace(/\s*\(.*\)/, ""))}
      </button>`).join("");

    pillsContainer.addEventListener("click", (e) => {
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

  if ($("homeCo2Val")) $("homeCo2Val").textContent = fmtCo2(sum.co2_saved_g) + " saved";
  setNum($("ecoCo2Metric"), sum.co2_saved_g, fmtCo2);
  setNum($("ecoKmMetric"), sum.distance_km, (v) => Number(v).toFixed(1) + " km");
  setNum($("ecoCarKmMetric"), sum.car_km_equivalent, (v) => Number(v).toFixed(1) + " km");

  renderDailyChart(daily);
  renderModeSplit(sum.by_mode);
}

function renderDailyChart(daily) {
  const container = $("dailyChartBox");
  if (!container) return;
  const W = 320, H = 120, top = 16, bot = 20, n = daily.length, bw = (W - 12) / n;
  const kg = daily.map((d) => d.co2_saved_g / 1000);
  const max = Math.max(...kg, 0.1);

  if (!kg.some((v) => v > 0)) {
    container.innerHTML = '<div class="empty-state" style="padding:12px;">Log your first bus ride to view carbon savings.</div>';
    return;
  }

  let g = "";
  daily.forEach((d, i) => {
    const h = (kg[i] / max) * (H - top - bot);
    const x = 6 + i * bw + bw * 0.16;
    const w = bw * 0.68;
    const y = H - bot - h;
    const wd = new Date(d.date + "T00:00:00").toLocaleDateString(undefined, { weekday: "short" }).slice(0, 3);

    g += `<rect class="cbar${i === n - 1 ? " today" : ""}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(h, 2).toFixed(1)}">
            <title>${esc(d.date)}: ${d.trips} trips, ${fmtCo2(d.co2_saved_g)} CO₂</title>
          </rect>
          <text x="${(x + w / 2).toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle">${kg[i] > 0 ? kg[i].toFixed(1) : ""}</text>
          <text x="${(x + w / 2).toFixed(1)}" y="${H - 4}" text-anchor="middle">${esc(wd)}</text>`;
  });

  container.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="CO2 saved">${g}</svg>`;
}

function renderModeSplit(byMode) {
  const container = $("modeSplitContainer");
  if (!container) return;
  const total = byMode.reduce((a, m) => a + m.co2_saved_g, 0);

  if (!total) {
    container.innerHTML = '<div class="empty-state" style="padding:10px;">No trips logged yet.</div>';
    return;
  }

  const bar = byMode.map((m) =>
    `<i style="width:${((m.co2_saved_g / total) * 100).toFixed(1)}%;background:${MODE_COLOR[m.alt_mode] || "#888"}"></i>`).join("");

  const legend = byMode.map((m) =>
    `<span><i style="background:${MODE_COLOR[m.alt_mode] || "#888"}"></i>${esc((S.modeLabels[m.alt_mode] || m.alt_mode).replace(/\s*\(.*\)/, ""))} ${((m.co2_saved_g / total) * 100).toFixed(0)}%</span>`).join("");

  container.innerHTML = `<div class="split-bar">${bar}</div><div class="split-legend">${legend}</div>`;
}

async function logTrip() {
  const box = $("tripResultBox");
  if (!box) return;
  box.hidden = false;

  const fromSel = $("ecoFromStop");
  const toSel = $("ecoToStop");
  if (!fromSel || !toSel) return;

  try {
    const r = await api("/api/eco/trip", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        from_stop_id: +fromSel.value,
        to_stop_id: +toSel.value,
        alt_mode: S.mode
      })
    });

    box.className = "trip-result-box";
    const label = (S.modeLabels[r.alt_mode] || r.alt_mode).replace(/\s*\(.*\)/, "").toLowerCase();
    box.innerHTML = r.co2_saved_g > 0
      ? `<strong>${fmtCo2(r.co2_saved_g)} CO₂ Saved! 🎉</strong>
         <span>${r.distance_km} km by BMSIT&amp;M bus instead of a ${esc(label)} · Saved ~${r.fuel_saved_l.toFixed(3)} L fuel</span>`
      : `<strong>No CO₂ saving</strong>
         <span>For this short segment, solo transport emission is equivalent to the bus passenger share.</span>`;

    refreshEco().catch(() => {});
  } catch (e) {
    box.className = "trip-result-box";
    box.style.background = "var(--red-light)";
    box.style.color = "var(--red)";
    box.textContent = e.message;
  }
}

/* ══════════════════════════════════════════════════
   ROUTES DIRECTORY (TAB 4)
   ══════════════════════════════════════════════════ */
function renderRoutesDirectory() {
  const container = $("routesDirectoryList");
  if (!container) return;

  container.innerHTML = ROUTE_DIRECTORY.map((r, i) => `
    <div class="route-dir-card">
      <div class="route-dir-top">
        <span class="route-dir-badge">${esc(r.num)}</span>
        <span class="route-dir-time">${esc(r.timing)}</span>
      </div>
      <h3 class="route-dir-title">${esc(r.title)}</h3>
      <div class="route-coordinator-box">
        <div>
          <span style="font-size:0.65rem; color:var(--muted); display:block;">ROUTE COORDINATOR</span>
          <span class="coord-name">${esc(r.coord)}</span>
        </div>
        <a href="tel:${esc(r.phone)}" class="coord-phone">
          📞 ${esc(r.phone)}
        </a>
      </div>
      <button class="route-stops-expand-btn" data-ridx="${i}">
        Track Live on Map →
      </button>
    </div>`).join("");

  container.querySelectorAll(".route-stops-expand-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const idx = +btn.dataset.ridx;
      await switchRoute(idx);
      switchTab("tab-map");
    });
  });
}

/* ══════════════════════════════════════════════════
   BOOT
   ══════════════════════════════════════════════════ */
init().catch((e) => {
  console.error("Init error:", e);
  setConn(false);
});
