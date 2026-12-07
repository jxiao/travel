import type { Coordinates, MapConfig } from "./models.js";
import { locationCoordinates } from "./locations.js";
import { directions, link, node } from "./ui.js";

declare global {
  interface Window {
    travelMapsReady: () => void;
    gm_authFailure: () => void;
  }
}

type Libraries = [
  google.maps.MapsLibrary, google.maps.MarkerLibrary, google.maps.GeocodingLibrary, google.maps.CoreLibrary,
];

export interface RouteStop {
  id: string;
  title: string;
  number: string;
  kind: "hotel" | "planned" | "optional";
  query: string;
  inTimeline?: boolean;
  pin?: boolean;
  coordinates?: Coordinates;
}

interface RouteOptions {
  stops: RouteStop[];
  nearby: RouteStop[];
  config?: MapConfig;
  onSelect: (id: string) => void;
  onShow?: (id: string) => void;
  area?: string;
}

let libraries: Promise<Libraries> | undefined;
let geocoder: google.maps.Geocoder | undefined;
const coordinates = new Map<string, Promise<google.maps.LatLng | null>>();

const areaCenters = new Map<string, [number, number]>([
  ["Tokyo", [35.6812, 139.7671]], ["Hakone", [35.2375, 139.0425]], ["Kyoto", [35.0116, 135.7681]],
  ["Osaka", [34.6937, 135.5023]], ["Nara", [34.685, 135.85]],
]);

function previewMap(entries: RouteStop[], onSelect: (id: string) => void, area?: string) {
  const located = entries.flatMap((stop) => {
    const coordinate = stop.pin !== false && (stop.coordinates ?? locationCoordinates(stop.query));
    return coordinate ? [{ stop, coordinate }] : [];
  });
  const center = area ? areaCenters.get(area) : undefined;
  if (!located.length && !center) return null;
  const width = 600;
  const height = 390;
  const tile = 256;
  const positions = located.length ? located.map(({ coordinate }) => coordinate) : [center!];
  const points = positions.map(([lat, lng]) => {
    const sin = Math.sin(lat * Math.PI / 180);
    return [(lng + 180) / 360, 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)];
  });
  const bounds = [0, 1].map((axis) => {
    const values = points.map((point) => point[axis]);
    return [Math.min(...values), Math.max(...values)];
  });
  const span = Math.max((bounds[0][1] - bounds[0][0]) * tile / (width - 105),
    (bounds[1][1] - bounds[1][0]) * tile / (height - 100));
  const zoom = located.length ? Math.max(3, Math.min(15, Math.floor(-Math.log2(span)))) : 12;
  const scale = tile * 2 ** zoom;
  const left = (bounds[0][0] + bounds[0][1]) * scale / 2 - width / 2;
  const top = (bounds[1][0] + bounds[1][1]) * scale / 2 - height / 2;
  const frame = node("div", "", "preview-map");
  frame.setAttribute("aria-label", located.length ? "Map of located stops" : "Map of " + area);
  for (let row = Math.floor(top / tile); row < Math.ceil((top + height) / tile); row++) {
    for (let column = Math.floor(left / tile); column < Math.ceil((left + width) / tile); column++) {
      const image = node("img");
      image.src = `https://tile.openstreetmap.org/${zoom}/${column}/${row}.png`;
      image.alt = "";
      image.referrerPolicy = "strict-origin-when-cross-origin";
      image.addEventListener("error", () => image.remove(), { once: true });
      image.style.cssText = `left:${(column * tile - left) / width * 100}%;top:${(row * tile - top) / height * 100}%;width:${tile / width * 100}%;height:${tile / height * 100}%`;
      frame.append(image);
    }
  }
  const projected = points.map(([x, y]) => [x * scale - left, y * scale - top]);
  const namespace = "http://www.w3.org/2000/svg";
  const line = document.createElementNS(namespace, "svg");
  line.setAttribute("viewBox", `0 0 ${width} ${height}`);
  line.setAttribute("preserveAspectRatio", "none");
  line.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(namespace, "polyline");
  path.setAttribute("points", projected.filter((_, i) => located[i] && located[i].stop.kind !== "optional").map((point) => point.join(",")).join(" "));
  line.append(path);
  frame.append(line);
  located.forEach(({ stop }, i) => {
    const [x, y] = projected[i];
    const pin = node("button", stop.number, "map-pin " + stop.kind);
    pin.type = "button";
    pin.setAttribute("aria-label", stop.title);
    pin.dataset.stop = stop.id;
    pin.style.left = x / width * 100 + "%";
    pin.style.top = y / height * 100 + "%";
    pin.addEventListener("click", () => onSelect(stop.id));
    frame.append(pin);
  });
  frame.append(link("© OpenStreetMap contributors", "https://www.openstreetmap.org/copyright", "map-credit"));
  return { frame, pinned: new Set(located.map(({ stop }) => stop.id)) };
}

async function loadMaps(config: MapConfig) {
  if (!libraries) {
    libraries = (async (): Promise<Libraries> => {
      if (typeof google === "undefined" || !google.maps?.importLibrary) {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement("script");
          window.travelMapsReady = resolve;
          window.gm_authFailure = () => reject(new Error("Map authorization failed."));
          const url = new URL("https://maps.googleapis.com/maps/api/js");
          url.search = new URLSearchParams({
            key: config.key, loading: "async", callback: "travelMapsReady", auth_referrer_policy: "origin",
          }).toString();
          script.src = url.href;
          script.referrerPolicy = "strict-origin";
          script.onerror = () => reject(new Error("Map script unavailable."));
          document.head.append(script);
          setTimeout(() => reject(new Error("Map service timed out.")), 8000);
        });
      }
      const googleMaps = google.maps;
      return Promise.all([
        googleMaps.importLibrary("maps") as Promise<google.maps.MapsLibrary>,
        googleMaps.importLibrary("marker") as Promise<google.maps.MarkerLibrary>,
        googleMaps.importLibrary("geocoding") as Promise<google.maps.GeocodingLibrary>,
        googleMaps.importLibrary("core") as Promise<google.maps.CoreLibrary>,
      ]);
    })();
  }
  return libraries;
}

function locate(query: string, Geocoder: typeof google.maps.Geocoder) {
  geocoder ??= new Geocoder();
  const cached = coordinates.get(query);
  if (cached) return cached;
  const lookup = geocoder.geocode({ address: query }).then(({ results }) => {
    const result = results[0];
    if (!result || result.partial_match || !["ROOFTOP", "RANGE_INTERPOLATED", "GEOMETRIC_CENTER"].includes(result.geometry.location_type)) return null;
    return result.geometry.location;
  }).catch(() => null);
  coordinates.set(query, lookup);
  return lookup;
}

export function routePanel({ stops, nearby, config, onSelect, onShow, area }: RouteOptions) {
  const section = node("aside", "", "route-panel");
  const title = node("h3", "Places on this day");
  const status = node("p", "", "route-status");
  const list = node("ol", "", "route-stops");
  const showNearby = node("input");
  showNearby.type = "checkbox";
  const filter = node("label", "", "map-filter");
  filter.append(showNearby, " Include nearby saved places");
  filter.hidden = !nearby.length;
  const canvas = node("div", "", "map-canvas");
  const simple = node("div");
  canvas.hidden = true;
  const selected = node("div", "", "map-selection");
  selected.hidden = true;
  section.append(title, status, simple, canvas, selected, filter, list);
  let map: google.maps.Map | undefined;
  let active: string | undefined;
  let markers: { marker: google.maps.marker.AdvancedMarkerElement; pin: HTMLSpanElement; stop: RouteStop }[] = [];
  let loaded: Libraries | undefined;
  let generation = 0;
  const buttons = new Map<string, HTMLButtonElement>();
  const entries = () => showNearby.checked ? [...stops, ...nearby] : stops;

  function select(id?: string) {
    active = id;
    for (const [key, button] of buttons) button.setAttribute("aria-pressed", String(key === id));
    const chosen = entries().find((stop) => stop.id === id);
    selected.hidden = !chosen;
    if (chosen) {
      selected.replaceChildren(node("strong", chosen.title), directions(chosen.query));
      if (chosen.inTimeline && onShow) {
        const show = node("button", "Show in itinerary", "subtle");
        show.addEventListener("click", () => onShow(chosen.id));
        selected.append(show);
      }
    }
    for (const { marker, pin, stop } of markers) {
      pin.classList.toggle("selected", stop.id === id);
      marker.zIndex = stop.id === id ? 10 : null;
    }
    for (const pin of simple.querySelectorAll<HTMLElement>("button[data-stop]")) {
      pin.setAttribute("aria-pressed", String(pin.dataset.stop === id));
    }
  }

  function renderList() {
    list.replaceChildren();
    buttons.clear();
    for (const stop of entries()) {
      const item = node("li");
      const button = node("button", "", "route-stop");
      button.append(node("span", stop.number, "route-index " + stop.kind), node("span", stop.title));
      button.addEventListener("click", () => { select(stop.id); onSelect(stop.id); });
      buttons.set(stop.id, button);
      item.append(button, directions(stop.query, undefined, undefined, "Go"));
      list.append(item);
    }
    if (!entries().length) list.append(node("li", "There are no mapped stops on this day.", "muted"));
    select(active);
  }

  function markPinCoverage(pinned: Set<string>) {
    for (const [id, button] of buttons) {
      button.querySelector(".route-unpinned")?.remove();
      if (!pinned.has(id)) button.append(node("span", "Directions only", "route-unpinned"));
    }
  }

  async function draw() {
    if (!loaded || !config) return;
    const version = ++generation;
    const [{ Map: GoogleMap }, { AdvancedMarkerElement }, { Geocoder }, { LatLngBounds }] = loaded;
    const candidates = entries().filter((stop) => stop.pin !== false).slice(0, 12);
    status.textContent = "Finding places…";
    // Resolve public place names only. Booking references and private notes never leave this site.
    const resolved = [];
    for (const stop of candidates) {
      if (version !== generation) return;
      const position = stop.coordinates ? { lat: stop.coordinates[0], lng: stop.coordinates[1] } : await locate(stop.query, Geocoder);
      if (position) resolved.push({ stop, position });
    }
    if (version !== generation) return;
    for (const entry of markers) entry.marker.map = null;
    markers = [];
    canvas.hidden = !resolved.length;
    if (!resolved.length) {
      status.textContent = "The map couldn’t locate these stops. Use the directions below.";
      return;
    }
    map ??= new GoogleMap(canvas, { mapId: config.mapId, center: resolved[0].position, zoom: 12,
      streetViewControl: false, mapTypeControl: false, fullscreenControl: false });
    const bounds = new LatLngBounds();
    for (const { stop, position } of resolved) {
      const pin = node("span", stop.number, "map-pin " + stop.kind);
      const marker = new AdvancedMarkerElement({ map, position, title: stop.title, gmpClickable: true });
      marker.append(pin);
      marker.addEventListener("gmp-click", () => { select(stop.id); onSelect(stop.id); });
      markers.push({ marker, pin, stop });
      bounds.extend(position);
    }
    if (resolved.length === 1) {
      map.setCenter(resolved[0].position);
      map.setZoom(14);
    } else {
      map.fitBounds(bounds, 36);
    }
    status.textContent = resolved.length === entries().length
      ? "Select a pin to see its stop. Use Directions for live routing."
      : "Some stops are available in the list only. Use Directions for live routing.";
    markPinCoverage(new Set(resolved.map(({ stop }) => stop.id)));
    select(active);
  }

  status.textContent = "Open a stop in Google Maps for live directions.";
  let previewVisible = false;
  function drawPreview() {
    if (!previewVisible || loaded) return;
    const preview = previewMap(entries(), (id) => { select(id); onSelect(id); }, area);
    simple.replaceChildren(...(preview ? [preview.frame] : []));
    const pinned = preview?.pinned ?? new Set<string>();
    markPinCoverage(pinned);
    const planned = entries().filter(({ kind }) => kind === "planned");
    const count = planned.filter(({ id }) => pinned.has(id)).length;
    if (planned.length) {
      status.textContent = `${count} of ${planned.length} itinerary ${planned.length === 1 ? "stop" : "stops"} pinned.`;
      if (count > 1) status.textContent += " The line shows stop order.";
    } else {
      status.textContent = "Open a stop in Google Maps for live directions.";
    }
    select(active);
  }
  if (typeof IntersectionObserver !== "undefined") {
    const observer = new IntersectionObserver((records) => {
      if (!records.some((record) => record.isIntersecting)) return;
      previewVisible = true;
      observer.disconnect();
      drawPreview();
    });
    observer.observe(section);
  }
  if (config?.key && config?.mapId && (stops.length || nearby.length)) {
    const open = node("button", "Load Google map", "subtle");
    section.insertBefore(open, canvas);
    open.addEventListener("click", async () => {
      open.disabled = true;
      status.textContent = "Loading Google Maps…";
      try {
        loaded = await loadMaps(config);
        await draw();
        if (!canvas.hidden) simple.replaceChildren();
        open.hidden = true;
      } catch {
        status.textContent = "The map is unavailable. Directions are still available below.";
        open.hidden = true;
      }
    });
  }
  showNearby.addEventListener("change", () => { renderList(); drawPreview(); void draw(); });
  renderList();
  return { section, select };
}
