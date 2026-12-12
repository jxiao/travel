import { icon, link, node } from "./ui.js";

import type { Coordinates } from "./models.js";

interface Landmark {
  match: RegExp;
  coordinates: Coordinates;
  photo?: [file: string, creator: string, license: string, commonsFile: string];
}

const landmarks: Landmark[] = [
  { match: /\bkikanbo\s+kanda(?:\s+honten)?\b/i, coordinates: [35.693706, 139.772414] },
  { match: /\ball day place shibuya\b/i, coordinates: [35.661448, 139.703109] },
  { match: /sensō-ji|senso-ji|nakamise/i, coordinates: [35.71472, 139.79675],
    photo: ["sensoji", "Akonnchiroll", "CC0", "Sensoji_2023.jpg"] },
  { match: /meiji (?:jingu|shrine)/i, coordinates: [35.67611, 139.69917],
    photo: ["meiji", "Akonnchiroll", "CC BY-SA 4.0", "Meiji_Jingu_2023-3.jpg"] },
  { match: /kiyomizu-dera/i, coordinates: [34.995, 135.785],
    photo: ["kiyomizu", "Jordy Meow", "CC BY-SA 3.0", "Kiyomizu.jpg"] },
  { match: /fushimi inari/i, coordinates: [34.96722, 135.77278],
    photo: ["fushimi", "Basile Morin", "CC BY-SA 4.0", "Torii_path_with_lantern_at_Fushimi_Inari_Taisha_Shrine,_Kyoto,_Japan.jpg"] },
  { match: /d[oō]tonbori/i, coordinates: [34.668507, 135.480684],
    photo: ["dotonbori", "Type specimen", "CC BY-SA 3.0", "Osaka_Dotonbori_Ebisu_Bridge.jpg"] },
  { match: /nara park/i, coordinates: [34.685, 135.85],
    photo: ["nara", "Feri88", "CC BY 3.0", "Nara_Park_-_panoramio_(2).jpg"] },
  { match: /[oō]wakudani/i, coordinates: [35.241916, 139.020667] },
  { match: /lake ashi/i, coordinates: [35.20972, 139.00444],
    photo: ["lake-ashi", "663highland", "CC BY-SA 4.0", "260505_Moto-Hakone_Hakone_Japan01s3.jpg"] },
  { match: /yasaka shrine/i, coordinates: [35.00361, 135.77861] },
  { match: /kyoto station/i, coordinates: [34.985444, 135.757778] },
  { match: /haneda airport/i, coordinates: [35.55333, 139.78111] },
  { match: /tokyo big sight/i, coordinates: [35.62972, 139.79417] },
  { match: /shibuya sky/i, coordinates: [35.65806, 139.70139] },
  { match: /akihabara/i, coordinates: [35.69833, 139.77306] },
  { match: /azabudai hills|teamlab borderless/i, coordinates: [35.66056, 139.74028] },
  { match: /shimokitazawa/i, coordinates: [35.66160556, 139.6665611] },
  { match: /shinjuku station/i, coordinates: [35.69056, 139.69944] },
  // Coordinates from the linked public landmark records.
  // https://en.wikipedia.org/wiki/John_F._Kennedy_International_Airport
  { match: /john f\. kennedy international airport/i, coordinates: [40.63972, -73.77889] },
  // https://en.wikipedia.org/wiki/Itami_Airport
  { match: /osaka itami airport/i, coordinates: [34.78444, 135.43917] },
  // https://en.wikipedia.org/wiki/Tokyo_Metropolitan_Government_Building
  { match: /tokyo metropolitan government building/i, coordinates: [35.68972, 139.69222] },
  // https://en.wikipedia.org/wiki/Odawara_Station
  { match: /odawara station/i, coordinates: [35.25639, 139.15500] },
  // https://en.wikipedia.org/wiki/Kintetsu_Nara_Station
  { match: /kintetsu[- ]nara station/i, coordinates: [34.6844361, 135.8274194] },
];

export function locationCoordinates(query: string) {
  return landmarks.find(({ match }) => match.test(query))?.coordinates;
}

export function stopThumbnail(title: string, hint = "") {
  const landmark = landmarks.find(({ match }) => match.test(title));
  if (landmark?.photo) {
    const [file, creator, license, source] = landmark.photo;
    const credit = creator + " · " + license;
    const figure = link("", "https://commons.wikimedia.org/wiki/File:" + encodeURIComponent(source), "stop-thumbnail");
    figure.title = credit;
    figure.setAttribute("aria-label", title + " photo, " + credit);
    const image = node("img");
    image.src = "photos/" + file + ".jpg";
    image.alt = "";
    image.loading = "lazy";
    figure.append(image);
    return figure;
  }
  const tile = node("span", "", "stop-thumbnail thumbnail-icon");
  const description = title + " " + hint;
  const glyph = /\b(rest|recovery|slow start|break|onsen)\b/i.test(title) ? "rest" :
    /\b(train|airport|flight|taxi|arriv|depart|shinkansen)\w*/i.test(description) ? "train" :
      /\b(food|ramen|sushi|dinner|lunch|café|cafe|izakaya)\b/i.test(description) ? "food" : "pin";
  tile.append(icon(glyph));
  return tile;
}
