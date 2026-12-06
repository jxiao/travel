import type { MapConfig } from "./models.js";
import { directions, node } from "./ui.js";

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
}

interface RouteOptions {
  stops: RouteStop[];
  nearby: RouteStop[];
  config?: MapConfig;
  onSelect: (id: string) => void;
  onShow?: (id: string) => void;
}

let libraries: Promise<Libraries> | undefined;
let geocoder: google.maps.Geocoder | undefined;
const coordinates = new Map<string, Promise<google.maps.LatLng | null>>();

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

export function routePanel({ stops, nearby, config, onSelect, onShow }: RouteOptions) {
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
  canvas.hidden = true;
  const selected = node("div", "", "map-selection");
  selected.hidden = true;
  section.append(title, status, canvas, selected, filter, list);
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
      const position = await locate(stop.query, Geocoder);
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
    select(active);
  }

  status.textContent = "Open a stop in Google Maps for live directions.";
  if (config?.key && config?.mapId && (stops.length || nearby.length)) {
    const open = node("button", "Load Google map", "subtle");
    section.insertBefore(open, canvas);
    open.addEventListener("click", async () => {
      open.disabled = true;
      status.textContent = "Loading Google Maps…";
      try {
        loaded = await loadMaps(config);
        await draw();
        open.hidden = true;
      } catch {
        status.textContent = "The map is unavailable. Directions are still available below.";
        open.hidden = true;
      }
    });
  }
  showNearby.addEventListener("change", () => { renderList(); draw(); });
  renderList();
  return { section, select };
}
