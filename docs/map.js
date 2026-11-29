// Leaflet map that follows the janus green theme.
//
// Leaflet owns the DOM inside `host`. The janus renderer leaves live nodes
// passed as template values untouched, so App puts `${countryMap.host}` in
// its template and the map survives re-renders.
//
// Leaflet itself is loaded as a classic script in index.html (global `L`).

// Keyless OSM tiles; the theme look comes from CSS filters below.
// Usage policy: https://operations.osmfoundation.org/policies/tiles/
const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const WORLD_CENTER = [20, 0];
const WORLD_ZOOM = 1;
const COUNTRY_ZOOM = 4;

/** Pixel distance under which nearby country markers share tooltip / click. */
const PROXIMITY_PX = 40;

const mapStylesheet = `
.ip2c-map {
  height: 340px;
  border-radius: var(--janus-radius);
  border: 1px solid var(--janus-border);
  overflow: hidden;
  background: var(--janus-raised);
  font-family: var(--janus-font);
}

.ip2c-map.leaflet-container {
  background: var(--janus-raised);
}

/* Recolour OSM tiles toward the green palette (dark = inverted). */
.ip2c-map[data-theme="dark"] .leaflet-tile-pane {
  filter: grayscale(1) invert(1) contrast(0.78) sepia(0.6) hue-rotate(65deg)
    saturate(1.6);
}
.ip2c-map[data-theme="light"] .leaflet-tile-pane {
  filter: grayscale(1) brightness(1.04) sepia(0.25) hue-rotate(70deg)
    saturate(1.3);
}

.ip2c-map .leaflet-bar {
  border: 1px solid var(--janus-border);
  border-radius: var(--janus-radius);
  box-shadow: var(--janus-shadow);
}
.ip2c-map .leaflet-bar a {
  background: var(--janus-surface);
  color: var(--janus-text);
  border-bottom-color: var(--janus-border);
}
.ip2c-map .leaflet-bar a:hover,
.ip2c-map .leaflet-bar a:focus {
  background: var(--janus-raised);
  color: var(--janus-accent);
}
.ip2c-map .leaflet-bar a.leaflet-disabled {
  background: var(--janus-surface);
  color: var(--janus-text-muted);
  opacity: 0.5;
}

.ip2c-map .leaflet-control-attribution {
  background: color-mix(in oklab, var(--janus-surface) 80%, transparent);
  color: var(--janus-text-muted);
}
.ip2c-map .leaflet-control-attribution a {
  color: var(--janus-accent);
}

.ip2c-map .leaflet-tooltip,
.ip2c-map .leaflet-tooltip.ip2c-tooltip {
  background: var(--janus-surface);
  color: var(--janus-text);
  border: 1px solid var(--janus-border-strong);
  border-radius: var(--janus-radius);
  box-shadow: var(--janus-shadow);
  font-size: 0.85rem;
  padding: 8px 12px;
  max-width: none;
  width: max-content;
  white-space: normal;
}
.ip2c-map .leaflet-tooltip-top::before,
.ip2c-map .leaflet-tooltip.ip2c-tooltip-top::before {
  border-top-color: var(--janus-border-strong);
}

.ip2c-map .ip2c-tooltip-group + .ip2c-tooltip-group {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--janus-border);
}
.ip2c-map .ip2c-tooltip-title {
  font-weight: 600;
}
.ip2c-map .ip2c-tooltip-meta {
  color: var(--janus-text-muted);
  font-size: 0.8rem;
  margin-top: 2px;
}
.ip2c-map .ip2c-tooltip-ips {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.75rem;
  margin-top: 4px;
  white-space: nowrap;
}

/* SVG paths: CSS beats Leaflet's presentation attributes. */
.ip2c-map .ip2c-marker {
  stroke: var(--janus-accent);
  fill: var(--janus-accent);
  fill-opacity: 0.35;
}
.ip2c-map .ip2c-marker-dot {
  stroke: var(--janus-surface);
  fill: var(--janus-accent);
  fill-opacity: 1;
}
.ip2c-map .ip2c-marker-selected {
  stroke: var(--janus-focus);
  fill: var(--janus-focus);
}
.ip2c-map .ip2c-marker-dot.ip2c-marker-selected {
  stroke: var(--janus-surface);
  fill: var(--janus-focus);
}

.ip2c-map .ip2c-count-icon {
  background: transparent;
  border: none;
}
.ip2c-map .ip2c-count-badge {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 22px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--janus-accent);
  color: var(--janus-bg);
  font-size: 0.72rem;
  font-weight: 700;
  line-height: 1;
  box-shadow: var(--janus-shadow);
  border: 2px solid var(--janus-surface);
  pointer-events: none;
}
.ip2c-map .ip2c-count-badge.ip2c-count-selected {
  background: var(--janus-focus);
}
`;

const ensureMapStylesheet = () => {
  let style = document.getElementById("ip2c-map-style");
  if (!style) {
    style = document.createElement("style");
    style.id = "ip2c-map-style";
    document.head.appendChild(style);
  }
  style.textContent = mapStylesheet;
};

const lightQuery = window.matchMedia("(prefers-color-scheme: light)");
const reducedMotionQuery = window.matchMedia(
  "(prefers-reduced-motion: reduce)",
);

// Mirrors theme.js: dark unless forced light, or system mode on a light OS.
const effectiveTheme = () => {
  const forced = document.documentElement.dataset.janusTheme;
  if (forced === "light" || forced === "dark") {
    return forced;
  }
  return lightQuery.matches ? "light" : "dark";
};

const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const formatGroupTooltip = (group) => {
  const name = escapeHtml(group.description || group.code);
  const code = escapeHtml(group.countryCode || group.code);
  const ips = Array.isArray(group.ips) ? group.ips : [];
  const count = ips.length || 1;
  const ipPreview = ips.slice(0, 4).map(escapeHtml).join(", ");
  const more =
    ips.length > 4 ? ` · +${ips.length - 4} more` : ips.length ? "" : "";
  return `<div class="ip2c-tooltip-group">
    <div class="ip2c-tooltip-title">${name}</div>
    <div class="ip2c-tooltip-meta">${code} · ${count} hit${count === 1 ? "" : "s"}</div>
    ${
      ips.length
        ? `<div class="ip2c-tooltip-ips">${ipPreview}${escapeHtml(more)}</div>`
        : ""
    }
  </div>`;
};

const formatTooltipHtml = (groups) => groups.map(formatGroupTooltip).join("");

export class CountryMap {
  constructor() {
    ensureMapStylesheet();
    this.host = document.createElement("div");
    this.host.className = "ip2c-map";
    this.host.setAttribute("role", "region");
    this.host.setAttribute("aria-label", "Map of resolved countries");
    this.map = null;
    this.markers = null;
    this.pending = null;
    this.countries = [];
    this.markerEntries = [];
    this.selectedCodes = new Set();
    this.onSelect = null;

    // Leaflet needs a measured container; wait until the host has a size.
    this.resizeObserver = new ResizeObserver(() => {
      if (!this.host.isConnected || this.host.clientWidth === 0) return;
      if (!this.map) {
        this.init();
      } else {
        this.map.invalidateSize();
      }
    });
    this.resizeObserver.observe(this.host);
  }

  setOnSelect(handler) {
    this.onSelect = handler;
  }

  init() {
    if (typeof L === "undefined") {
      this.host.textContent = "Map unavailable (Leaflet failed to load)";
      return;
    }
    this.map = L.map(this.host, {
      center: WORLD_CENTER,
      zoom: WORLD_ZOOM,
      minZoom: 1,
      worldCopyJump: true,
      scrollWheelZoom: false,
    });
    L.tileLayer(TILE_URL, { attribution: ATTRIBUTION, maxZoom: 19 }).addTo(
      this.map,
    );
    this.markers = L.layerGroup().addTo(this.map);

    this.applyTheme();
    new MutationObserver(() => this.applyTheme()).observe(
      document.documentElement,
      { attributes: true, attributeFilter: ["data-janus-theme"] },
    );
    lightQuery.addEventListener("change", () => this.applyTheme());

    this.map.on("click", () => {
      this.clearSelection();
      if (this.onSelect) this.onSelect([]);
    });

    if (this.pending) {
      this.show(this.pending);
      this.pending = null;
    }
  }

  applyTheme() {
    this.host.dataset.theme = effectiveTheme();
  }

  nearbyGroups(group) {
    if (!this.map) return [group];
    const origin = this.map.latLngToContainerPoint([group.lat, group.lon]);
    return this.countries.filter((other) => {
      const point = this.map.latLngToContainerPoint([other.lat, other.lon]);
      return origin.distanceTo(point) <= PROXIMITY_PX;
    });
  }

  clearSelection() {
    this.selectedCodes = new Set();
    this.refreshSelectionStyles();
  }

  setSelection(groups) {
    this.selectedCodes = new Set(groups.map((g) => g.code));
    this.refreshSelectionStyles();
  }

  refreshSelectionStyles() {
    for (const entry of this.markerEntries) {
      const selected = this.selectedCodes.has(entry.group.code);
      if (entry.halo._path) {
        entry.halo._path.classList.toggle("ip2c-marker-selected", selected);
      }
      if (entry.dot._path) {
        entry.dot._path.classList.toggle("ip2c-marker-selected", selected);
      }
      if (entry.badgeEl) {
        entry.badgeEl.classList.toggle("ip2c-count-selected", selected);
      }
    }
  }

  /**
   * Show one or many resolve groups on the map.
   * Accepts a single legacy result, an array of country groups, or null.
   */
  show(input) {
    if (!this.map) {
      this.pending = input;
      return;
    }

    this.markers.clearLayers();
    this.markerEntries = [];
    this.clearSelection();

    let countries = [];
    if (Array.isArray(input)) {
      countries = input;
    } else if (input && typeof input.lat === "number") {
      countries = [
        {
          ...input,
          ips: input.ips || (input.ip ? [input.ip] : []),
        },
      ];
    }
    this.countries = countries.filter(
      (c) => typeof c.lat === "number" && typeof c.lon === "number",
    );

    const animate = !reducedMotionQuery.matches;

    if (this.countries.length === 0) {
      this.map.setView(WORLD_CENTER, WORLD_ZOOM, { animate });
      return;
    }

    for (const group of this.countries) {
      this.addCountryMarker(group);
    }

    if (this.countries.length === 1) {
      const only = this.countries[0];
      const position = [only.lat, only.lon];
      if (animate) {
        this.map.flyTo(position, COUNTRY_ZOOM, { duration: 1.2 });
      } else {
        this.map.setView(position, COUNTRY_ZOOM, { animate: false });
      }
      return;
    }

    const bounds = L.latLngBounds(
      this.countries.map((c) => [c.lat, c.lon]),
    ).pad(0.35);
    this.map.fitBounds(bounds, {
      animate,
      maxZoom: COUNTRY_ZOOM + 1,
      padding: [28, 28],
    });
  }

  addCountryMarker(group) {
    const position = [group.lat, group.lon];
    const count = Array.isArray(group.ips) ? group.ips.length : 1;

    const halo = L.circleMarker(position, {
      radius: count > 1 ? 26 : 22,
      weight: 2,
      className: "ip2c-marker",
    }).addTo(this.markers);

    const dot = L.circleMarker(position, {
      radius: 5,
      weight: 2,
      className: "ip2c-marker-dot",
      interactive: false,
    }).addTo(this.markers);

    const entry = { group, halo, dot, badge: null, badgeEl: null };
    if (count > 1) {
      entry.badge = L.marker(position, {
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: "ip2c-count-icon",
          html: `<span class="ip2c-count-badge">${count}</span>`,
          iconSize: [28, 22],
          iconAnchor: [14, 36],
        }),
      }).addTo(this.markers);
      entry.badgeEl =
        entry.badge.getElement()?.querySelector(".ip2c-count-badge") || null;
    }

    this.markerEntries.push(entry);

    halo.bindTooltip(formatTooltipHtml([group]), {
      className: "ip2c-tooltip",
      direction: "top",
      offset: [0, -10],
      sticky: false,
      opacity: 1,
    });
    halo.on("mouseover", () => {
      const nearby = this.nearbyGroups(group);
      halo.setTooltipContent(formatTooltipHtml(nearby));
    });
    halo.on("click", (event) => {
      L.DomEvent.stopPropagation(event);
      const nearby = this.nearbyGroups(group);
      this.setSelection(nearby);
      if (this.onSelect) this.onSelect(nearby);
    });
  }
}
