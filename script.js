/* ============================================================
   Atmos — script.js (vanilla JS, no dependencies)
   Open-Meteo Forecast + Geocoding APIs, no API key required.
   ============================================================ */

(() => {
  "use strict";

  const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
  const GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search";

  const CURRENT_VARS = [
    "temperature_2m",
    "relative_humidity_2m",
    "apparent_temperature",
    "is_day",
    "precipitation",
    "weather_code",
    "cloud_cover",
    "pressure_msl",
    "wind_speed_10m",
    "wind_direction_10m",
    "wind_gusts_10m",
    "visibility",
  ].join(",");

  const HOURLY_VARS = [
    "temperature_2m",
    "weather_code",
    "relative_humidity_2m",
    "precipitation_probability",
    "wind_speed_10m",
  ].join(",");

  const DAILY_VARS = [
    "weather_code",
    "temperature_2m_max",
    "temperature_2m_min",
    "uv_index_max",
    "sunrise",
    "sunset",
    "precipitation_probability_max",
  ].join(",");

  // Fallback location if geolocation is unavailable.
  const DEFAULT_PLACE = {
    name: "London",
    country: "United Kingdom",
    lat: 51.5074,
    lon: -0.1278,
  };

  const els = {
    viewLoading: document.getElementById("view-loading"),
    viewError: document.getElementById("view-error"),
    viewData: document.getElementById("view-data"),
    errorTitle: document.getElementById("error-title"),
    errorMessage: document.getElementById("error-message"),
    retryBtn: document.getElementById("retry-btn"),
    searchForm: document.getElementById("search-form"),
    cityInput: document.getElementById("city-input"),
    suggestions: document.getElementById("search-suggestions"),
    unitToggle: document.querySelector(".unit-toggle"),
    themeToggle: document.getElementById("theme-toggle"),
    locateBtn: document.getElementById("locate-btn"),
    hourlyRow: document.getElementById("hourly-row"),
    dailyList: document.getElementById("daily-list"),
  };

  const state = {
    unit: localStorage.getItem("atmos-unit") === "f" ? "f" : "c",
    place: null,
    data: null,
  };

  /* ---------------- Utilities ---------------- */

  // Author CSS in style.css forces display on some views (e.g. .view--loading,
  // .view--error), which overrides the UA "[hidden] { display: none }" rule.
  // Set inline display as well so exactly one view is visible at a time;
  // clearing the inline style on the active view lets its author CSS apply.
  function setView(name) {
    const views = [els.viewLoading, els.viewError, els.viewData];
    for (const el of views) {
      el.hidden = name !== el.id.replace("view-", "");
      el.style.display = el.hidden ? "none" : "";
    }
    if (name !== "data") clearDataView();
  }

  // Wipe rendered weather content so stale data can never linger behind
  // the loading or error views.
  function clearDataView() {
    const textIds = [
      "city-name",
      "country-name",
      "datetime-line",
      "temp-value",
      "condition-text",
      "temp-high",
      "temp-low",
      "meta-clouds",
      "meta-wind",
      "meta-humidity",
      "val-feels",
      "sub-feels",
      "val-humidity",
      "val-wind",
      "sub-wind",
      "val-visibility",
      "sub-visibility",
      "val-pressure",
      "val-uv",
      "sub-uv",
    ];
    for (const id of textIds) {
      const el = document.getElementById(id);
      if (el) el.textContent = "";
    }
    document.getElementById("hero-art").innerHTML = "";
    els.hourlyRow.innerHTML = "";
    els.dailyList.innerHTML = "";
    document.getElementById("meter-humidity").style.width = "0%";
  }

  async function fetchJSON(url, timeoutMs = 15000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  function escapeHtml(str) {
    return String(str).replace(
      /[&<>"']/g,
      (ch) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[ch],
    );
  }

  /* ---------------- Formatting helpers ---------------- */

  function tempLabel(celsius) {
    const v = state.unit === "c" ? celsius : (celsius * 9) / 5 + 32;
    return Math.round(v) + "\u00B0";
  }

  const COMPASS = [
    "N",
    "NNE",
    "NE",
    "ENE",
    "E",
    "ESE",
    "SE",
    "SSE",
    "S",
    "SSW",
    "SW",
    "WSW",
    "W",
    "WNW",
    "NW",
    "NNW",
  ];
  function compass(deg) {
    return COMPASS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
  }

  function uvLevel(v) {
    if (v < 3) return "Low";
    if (v < 6) return "Moderate";
    if (v < 8) return "High";
    if (v < 11) return "Very high";
    return "Extreme";
  }

  function visibilityLabel(meters) {
    return meters >= 1000
      ? (meters / 1000).toFixed(1) + " km"
      : Math.round(meters) + " m";
  }

  // API returns local-time ISO strings; convert to a real Date using the
  // location's UTC offset so Intl can format with the correct timezone.
  function wallClock(isoLocal, offsetSeconds) {
    const [datePart, timePart] = isoLocal.split("T");
    const [y, mo, d] = datePart.split("-").map(Number);
    const [h, mi] = (timePart || "00:00").split(":").map(Number);
    return new Date(Date.UTC(y, mo - 1, d, h, mi) - offsetSeconds * 1000);
  }

  function formatDateTime(isoLocal, offsetSeconds, timeZone) {
    const dt = wallClock(isoLocal, offsetSeconds);
    return new Intl.DateTimeFormat("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
    }).format(dt);
  }

  function dayName(isoLocal, timeZone) {
    const [y, mo, d] = isoLocal.slice(0, 10).split("-").map(Number);
    const dt = new Date(Date.UTC(y, mo - 1, d, 12)); // noon avoids DST edge cases
    return new Intl.DateTimeFormat("en", { weekday: "short", timeZone }).format(
      dt,
    );
  }

  /* ---------------- Weather codes (WMO) ---------------- */

  const WMO = {
    0: ["Clear sky", "clear"],
    1: ["Mainly clear", "partly"],
    2: ["Partly cloudy", "partly"],
    3: ["Overcast", "overcast"],
    45: ["Fog", "fog"],
    48: ["Freezing fog", "fog"],
    51: ["Light drizzle", "drizzle"],
    53: ["Moderate drizzle", "rain"],
    55: ["Dense drizzle", "rain"],
    56: ["Freezing drizzle", "rain"],
    57: ["Freezing rain", "rain"],
    61: ["Light rain", "rain"],
    63: ["Moderate rain", "rain"],
    65: ["Heavy rain", "rain"],
    66: ["Freezing rain", "rain"],
    67: ["Freezing rain", "rain"],
    71: ["Light snow", "snow"],
    73: ["Moderate snow", "snow"],
    75: ["Heavy snow", "snow"],
    77: ["Ice pellets", "snow"],
    80: ["Light showers", "showers"],
    81: ["Moderate showers", "showers"],
    82: ["Violent showers", "showers"],
    85: ["Light snow showers", "snow"],
    86: ["Heavy snow showers", "snow"],
    95: ["Thunderstorm", "thunder"],
    96: ["Thunderstorm with hail", "thunder"],
    99: ["Thunderstorm with heavy hail", "thunder"],
  };

  function wmoInfo(code) {
    return WMO[code] || ["Unknown conditions", "overcast"];
  }

  /* ---------------- Small weather icons (inline SVG) ---------------- */

  const CLOUD_PATH = "M17.5 19H4a3.5 3.5 0 1 1 0-7h11.5a5.5 5.5 0 1 1 0 11Z";
  const DROP_PATH =
    "M7 16.3c2.9-2.9 4.5-6.4 4.5-8.3a4.5 4.5 0 1 0-9 0c0 1.9 1.6 5.4 4.5 8.3Z";

  const ICONS = {
    clear:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.6"/><path d="M12 5V3.5"/><path d="M12 20.5V19"/><path d="m6.8 7.2-1.1-1.1"/><path d="m18.3 17.9 1.1 1.1"/><path d="M5.5 12H4"/><path d="M20 12h-1.5"/><path d="m6.8 16.8-1.1 1.1"/><path d="m18.3 6.1 1.1-1.1"/></svg>',
    partly:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="15.5" cy="7.5" r="2.6"/><path d="M15.5 3.5v-1.5"/><path d="m19 4-1 1"/><path d="m12 4 1 1"/><path d="M19.5 7.5H21"/><path d="M6 18h9a3.5 3.5 0 1 0-1-6.9A4.5 4.5 0 0 0 6 18Z"/></svg>',
    overcast:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
      CLOUD_PATH +
      '"/></svg>',
    fog: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9h13"/><path d="M7 13h12"/><path d="M5 17h10"/></svg>',
    drizzle:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
      CLOUD_PATH +
      '"/><path d="M9 21v-1.5"/><path d="M13 21v-1.5"/></svg>',
    rain:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
      CLOUD_PATH +
      '"/><path d="M9 21v-2"/><path d="M13 21v-2"/><path d="M17 21v-2"/></svg>',
    showers:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
      CLOUD_PATH +
      '"/><path d="M9 21v-2"/><path d="M13 21v-2"/><path d="M17 21v-2"/></svg>',
    snow:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
      CLOUD_PATH +
      '"/><circle cx="9" cy="21" r=".7" fill="currentColor" stroke="none"/><circle cx="13" cy="21" r=".7" fill="currentColor" stroke="none"/><circle cx="17" cy="21" r=".7" fill="currentColor" stroke="none"/></svg>',
    thunder:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
      CLOUD_PATH.replace(
        "M17.5 19H4a3.5 3.5 0 1 1 0-7h11.5a5.5 5.5 0 1 1 0 11Z",
        "M17.5 16H4a3.5 3.5 0 1 1 0-7h11.5a5.5 5.5 0 1 1 0 11Z",
      ) +
      '"/><path d="m12.5 18-1.5 3h3l-1.5 3"/></svg>',
  };

  function weatherIcon(key) {
    return ICONS[key] || ICONS.overcast;
  }

  /* ---------------- Hero illustration (theme-aware SVG) ---------------- */

  const CLOUD_GROUP =
    '<g class="cloud">' +
    '<ellipse cx="150" cy="132" rx="64" ry="28"/>' +
    '<ellipse cx="96" cy="118" rx="40" ry="22"/>' +
    '<ellipse cx="204" cy="116" rx="44" ry="24"/>' +
    "</g>";

  const SUN_GROUP = (cx, cy, r) => {
    const rays = [];
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const x1 = cx + Math.cos(a) * (r + 10);
      const y1 = cy + Math.sin(a) * (r + 10);
      const x2 = cx + Math.cos(a) * (r + 22);
      const y2 = cy + Math.sin(a) * (r + 22);
      rays.push(
        '<line x1="' +
          x1.toFixed(1) +
          '" y1="' +
          y1.toFixed(1) +
          '" x2="' +
          x2.toFixed(1) +
          '" y2="' +
          y2.toFixed(1) +
          '"/>',
      );
    }
    return (
      '<g class="sun-ray" stroke-width="4">' +
      rays.join("") +
      "</g>" +
      '<circle class="sun-core" cx="' +
      cx +
      '" cy="' +
      cy +
      '" r="' +
      r +
      '"/>'
    );
  };

  const MOON_GROUP = (cx, cy) =>
    '<circle class="moon-body" cx="' +
    cx +
    '" cy="' +
    cy +
    '" r="26"/>' +
    '<circle cx="' +
    (cx + 9) +
    '" cy="' +
    (cy - 7) +
    '" r="22" fill="url(#atmos-sky)"/>';

  function heroArtSVG(key, isDay) {
    let parts = [];
    parts.push(
      '<defs><linearGradient id="atmos-sky" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="240">' +
        '<stop class="sky-a" offset="0"/><stop class="sky-b" offset="1"/></linearGradient></defs>',
    );
    parts.push('<rect width="320" height="240" fill="url(#atmos-sky)"/>');

    if (key === "clear") {
      parts.push(isDay ? SUN_GROUP(252, 78, 30) : MOON_GROUP(252, 78));
    } else if (key === "partly") {
      parts.push(SUN_GROUP(246, 66, 22));
      parts.push(CLOUD_GROUP);
    } else if (key === "overcast") {
      parts.push(CLOUD_GROUP);
      parts.push(
        '<g class="cloud" opacity=".55"><ellipse cx="70" cy="180" rx="46" ry="18"/><ellipse cx="238" cy="184" rx="52" ry="19"/></g>',
      );
    } else if (key === "fog") {
      parts.push(
        '<g class="fog-line" stroke-width="6" stroke-linecap="round">' +
          '<line x1="58" y1="118" x2="240" y2="118"/>' +
          '<line x1="78" y1="142" x2="232" y2="142"/>' +
          '<line x1="66" y1="166" x2="250" y2="166"/></g>',
      );
    } else if (key === "drizzle" || key === "rain" || key === "showers") {
      parts.push(CLOUD_GROUP);
      parts.push(
        '<g class="rain-line" stroke-width="4" stroke-linecap="round">' +
          '<line x1="108" y1="172" x2="108" y2="190"/>' +
          '<line x1="138" y1="180" x2="138" y2="200"/>' +
          '<line x1="168" y1="172" x2="168" y2="192"/>' +
          '<line x1="196" y1="182" x2="196" y2="202"/></g>',
      );
    } else if (key === "snow") {
      parts.push(CLOUD_GROUP);
      parts.push(
        '<g class="snow-dot">' +
          '<circle cx="108" cy="178" r="4.5"/><circle cx="136" cy="192" r="4.5"/>' +
          '<circle cx="164" cy="178" r="4.5"/><circle cx="192" cy="194" r="4.5"/>' +
          '<circle cx="216" cy="180" r="4.5"/></g>',
      );
    } else if (key === "thunder") {
      parts.push(CLOUD_GROUP);
      parts.push(
        '<polygon class="bolt" points="158,164 138,200 152,200 134,236 166,194 150,194"/>',
      );
    }

    return (
      '<svg viewBox="0 0 320 240" role="img" aria-hidden="true">' +
      parts.join("") +
      "</svg>"
    );
  }

  /* ---------------- Rendering ---------------- */

  function renderAll() {
    const data = state.data;
    const place = state.place;
    if (!data || !place) return;

    const c = data.current;
    const [label, artKey] = wmoInfo(c.weather_code);

    // Hero
    document.getElementById("city-name").textContent = place.name;
    const countryEl = document.getElementById("country-name");
    if (place.country) {
      countryEl.textContent = ", " + place.country;
      countryEl.style.display = "";
    } else {
      countryEl.textContent = "";
      countryEl.style.display = "none";
    }
    document.getElementById("datetime-line").textContent = formatDateTime(
      c.time,
      data.utc_offset_seconds,
      data.timezone,
    );
    document.getElementById("temp-value").textContent = tempLabel(
      c.temperature_2m,
    );
    document.getElementById("condition-text").textContent = label;
    document.getElementById("temp-high").textContent = tempLabel(
      data.daily.temperature_2m_max[0],
    );
    document.getElementById("temp-low").textContent = tempLabel(
      data.daily.temperature_2m_min[0],
    );
    document.getElementById("meta-clouds").textContent = c.cloud_cover + "%";
    document.getElementById("meta-wind").textContent =
      compass(c.wind_direction_10m) +
      " " +
      Math.round(c.wind_speed_10m) +
      " km/h";
    document.getElementById("meta-humidity").textContent =
      c.relative_humidity_2m + "%";
    document.getElementById("hero-art").innerHTML = heroArtSVG(
      artKey,
      c.is_day === 1,
    );

    // Detail cards
    const feelsDiff = Math.round(c.apparent_temperature - c.temperature_2m);
    document.getElementById("val-feels").textContent = tempLabel(
      c.apparent_temperature,
    );
    document.getElementById("sub-feels").textContent =
      Math.abs(feelsDiff) < 1
        ? "Similar to air temperature"
        : feelsDiff > 0
          ? feelsDiff + "\u00B0 warmer than actual"
          : -feelsDiff + "\u00B0 cooler than actual";

    document.getElementById("val-humidity").textContent =
      c.relative_humidity_2m + "%";
    document.getElementById("meter-humidity").style.width =
      c.relative_humidity_2m + "%";

    document.getElementById("val-wind").textContent =
      Math.round(c.wind_speed_10m) + " km/h";
    document.getElementById("sub-wind").textContent =
      compass(c.wind_direction_10m) +
      " · gusts " +
      Math.round(c.wind_gusts_10m) +
      " km/h";

    const vis = c.visibility;
    document.getElementById("val-visibility").textContent =
      visibilityLabel(vis);
    document.getElementById("sub-visibility").textContent =
      vis >= 20000 ? "Excellent" : vis >= 5000 ? "Good" : "Reduced";

    document.getElementById("val-pressure").textContent =
      Math.round(c.pressure_msl) + " hPa";

    const uv = data.daily.uv_index_max[0];
    document.getElementById("val-uv").textContent = (
      Math.round(uv * 10) / 10
    ).toString();
    document.getElementById("sub-uv").textContent = uvLevel(uv);

    // Hourly forecast — next 24 hours starting from the current hour
    const times = data.hourly.time;
    const curHour = Number(c.time.slice(11, 13));
    let start = times.findIndex((t) => Number(t.slice(11, 13)) >= curHour);
    if (start === -1) start = 0;
    const slice = times.slice(start, start + 24);

    els.hourlyRow.innerHTML = slice
      .map((t, i) => {
        const code = data.hourly.weather_code[i];
        const temp = tempLabel(data.hourly.temperature_2m[i]);
        const prob = data.hourly.precipitation_probability[i] || 0;
        const precipHtml =
          prob > 0
            ? '<span class="hourly-precip"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
              DROP_PATH +
              "</svg>" +
              Math.round(prob) +
              "%</span>"
            : "";
        return (
          '<div class="hourly-card card' +
          (i === 0 ? " hourly-now" : "") +
          '">' +
          '<span class="hourly-time">' +
          t.slice(11, 16) +
          "</span>" +
          '<span class="hourly-icon">' +
          weatherIcon(wmoInfo(code)[1]) +
          "</span>" +
          '<span class="hourly-temp">' +
          temp +
          "</span>" +
          precipHtml +
          "</div>"
        );
      })
      .join("");

    // 5-day forecast
    els.dailyList.innerHTML = data.daily.time
      .slice(0, 5)
      .map((t, i) => {
        const name = dayName(t, data.timezone);
        const high = tempLabel(data.daily.temperature_2m_max[i]);
        const low = tempLabel(data.daily.temperature_2m_min[i]);
        const prob = Math.round(
          data.daily.precipitation_probability_max[i] || 0,
        );
        return (
          '<li class="daily-row card">' +
          '<span class="daily-icon">' +
          weatherIcon(wmoInfo(data.daily.weather_code[i])[1]) +
          "</span>" +
          '<span class="daily-name">' +
          name +
          "</span>" +
          '<span class="daily-hl">High <b>' +
          high +
          "</b> · Low <b>" +
          low +
          "</b></span>" +
          (prob > 0
            ? '<span class="daily-precip"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
              DROP_PATH +
              "</svg>" +
              prob +
              "%</span>"
            : "") +
          "</li>"
        );
      })
      .join("");
  }

  /* ---------------- Errors ---------------- */

  function showError(title, message) {
    els.errorTitle.textContent = title;
    els.errorMessage.textContent = message;
    setView("error");
  }

  function friendlyError(err) {
    if (err instanceof TypeError)
      return "The request timed out. Please check your connection and try again.";
    if (err.message && err.message.startsWith("HTTP"))
      return "The weather service returned an error (" + err.message + ").";
    return "We could not reach the weather service. Please check your connection.";
  }

  /* ---------------- Weather loading ---------------- */

  async function loadWeather() {
    const p = state.place;
    if (!p) return;
    setView("loading");
    try {
      const url =
        FORECAST_URL +
        "?latitude=" +
        encodeURIComponent(p.lat) +
        "&longitude=" +
        encodeURIComponent(p.lon) +
        "&timezone=auto" +
        "&current=" +
        CURRENT_VARS +
        "&hourly=" +
        HOURLY_VARS +
        "&daily=" +
        DAILY_VARS;
      const data = await fetchJSON(url);
      if (data.error) throw new Error(data.reason || "API error");
      state.data = data;
      renderAll();
      setView("data");
    } catch (err) {
      showError("Weather unavailable", friendlyError(err));
    }
  }

  function selectPlace(place) {
    state.place = place;
    els.cityInput.value = place.name;
    hideSuggestions();
    loadWeather();
  }

  /* ---------------- City search (geocoding) ---------------- */

  let sugTimer = null;
  let sugResults = [];
  let sugSeq = 0;

  function hideSuggestions() {
    els.suggestions.hidden = true;
    els.suggestions.innerHTML = "";
  }

  async function searchSuggestions(query) {
    const seq = ++sugSeq; // stale responses are ignored once a newer query/submit happens
    try {
      const data = await fetchJSON(
        GEOCODE_URL +
          "?name=" +
          encodeURIComponent(query) +
          "&count=6&language=en",
      );
      if (seq !== sugSeq) return;
      sugResults = (data.results || []).slice(0, 6);
      if (!sugResults.length) {
        els.suggestions.innerHTML =
          '<li class="sug-empty">No matches for &ldquo;' +
          escapeHtml(query) +
          "&rdquo;</li>";
      } else {
        els.suggestions.innerHTML = sugResults
          .map(
            (r, i) =>
              '<li data-idx="' +
              i +
              '"><span>' +
              escapeHtml(r.name) +
              '</span><span class="sug-country">' +
              escapeHtml(r.country || "") +
              "</span></li>",
          )
          .join("");
      }
      els.suggestions.hidden = false;
    } catch (err) {
      if (seq === sugSeq) hideSuggestions();
    }
  }

  els.cityInput.addEventListener("input", () => {
    const q = els.cityInput.value.trim();
    clearTimeout(sugTimer);
    if (!q) {
      hideSuggestions();
      return;
    }
    sugTimer = setTimeout(() => searchSuggestions(q), 250);
  });

  els.suggestions.addEventListener("click", (e) => {
    const li = e.target.closest("li[data-idx]");
    if (!li) return;
    const r = sugResults[Number(li.dataset.idx)];
    if (r)
      selectPlace({
        name: r.name,
        country: r.country || "",
        lat: r.latitude,
        lon: r.longitude,
      });
  });

  els.cityInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hideSuggestions();
  });

  els.searchForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = els.cityInput.value.trim();
    if (!q) return;
    sugSeq++; // invalidate any in-flight suggestion request
    hideSuggestions();
    try {
      const data = await fetchJSON(
        GEOCODE_URL + "?name=" + encodeURIComponent(q) + "&count=1&language=en",
      );
      const r = (data.results || [])[0];
      if (!r) {
        showError(
          "City not found",
          "We couldn\u2019t find \u201C" +
            q +
            "\u201D. Check the spelling and try again.",
        );
        return;
      }
      selectPlace({
        name: r.name,
        country: r.country || "",
        lat: r.latitude,
        lon: r.longitude,
      });
    } catch (err) {
      showError(
        "Search failed",
        "The search service is unreachable. Please check your connection.",
      );
    }
  });

  /* ---------------- Geolocation ---------------- */

  function getPosition(timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      if (!("geolocation" in navigator)) {
        reject(new Error("Geolocation is not supported by this browser."));
        return;
      }
      const timer = setTimeout(
        () => reject(new Error("Location request timed out.")),
        timeoutMs,
      );
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          clearTimeout(timer);
          resolve(pos);
        },
        () => {
          clearTimeout(timer);
          reject(new Error("Location permission was denied or unavailable."));
        },
        { maximumAge: 600000, timeout: timeoutMs },
      );
    });
  }

  async function locate() {
    els.locateBtn.disabled = true;
    try {
      const pos = await getPosition();
      selectPlace({
        name: "My Location",
        country: "",
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
      });
    } catch (err) {
      showError(
        "Location unavailable",
        err.message + " You can search for a city instead.",
      );
    } finally {
      els.locateBtn.disabled = false;
    }
  }

  els.locateBtn.addEventListener("click", locate);

  /* ---------------- Unit toggle ---------------- */

  function applyUnit(unit) {
    state.unit = unit;
    localStorage.setItem("atmos-unit", unit);
    for (const btn of els.unitToggle.querySelectorAll("button")) {
      const active = btn.dataset.unit === unit;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
  }

  els.unitToggle.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-unit]");
    if (!btn || btn.dataset.unit === state.unit) return;
    applyUnit(btn.dataset.unit);
    if (state.data && !els.viewData.hidden) renderAll();
  });

  /* ---------------- Theme toggle ---------------- */

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("atmos-theme", theme);
    els.themeToggle.setAttribute(
      "aria-label",
      theme === "dark" ? "Switch to light theme" : "Switch to dark theme",
    );
  }

  els.themeToggle.addEventListener("click", () => {
    const next =
      document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    applyTheme(next);
  });

  /* ---------------- Retry ---------------- */

  els.retryBtn.addEventListener("click", loadWeather);

  /* ---------------- Init ---------------- */

  applyUnit(state.unit);
  applyTheme(document.documentElement.dataset.theme || "dark");

  (async function init() {
    setView("loading");
    let place = null;
    try {
      const pos = await getPosition();
      place = {
        name: "My Location",
        country: "",
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
      };
    } catch (err) {
      place = DEFAULT_PLACE; // graceful fallback to London
    }
    state.place = place;
    els.cityInput.value = place.name;
    await loadWeather();
  })();
})();
