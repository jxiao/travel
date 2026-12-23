import type { Day, SavePlan, Trip } from "./models.js";
import { details, directions, displayTimes, errorMessage, formatDate, link, node, routeDate } from "./ui.js";

export function trainingPanel(day: Day, save?: SavePlan, print = false) {
  if (!day.training) return;
  const section = node("section", "", "training-panel");
  section.tabIndex = -1;
  section.append(node("h3", "Training & recovery", "subheading"));
  const windows = node("div", "", "training-windows");
  for (const [traveler, notes] of Object.entries(day.training)) {
    const block = node("div");
    block.append(node("strong", traveler), node("p", displayTimes(notes), "muted"));
    if (save && !print) {
      const form = node("form", "", "training-form");
      const label = node("label", "Protected window for " + traveler);
      const input = node("textarea");
      input.defaultValue = notes;
      input.maxLength = 400;
      input.rows = 3;
      input.required = true;
      label.append(input);
      const submit = node("button", "Save window", "subtle");
      submit.type = "submit";
      const feedback = node("p", "", "muted");
      feedback.setAttribute("role", "status");
      form.append(label, submit, feedback);
      form.onsubmit = async (event) => {
        event.preventDefault();
        submit.disabled = true;
        try {
          await save({ action: "training", day: day.date, traveler, notes: input.value });
        } catch (error) {
          feedback.textContent = errorMessage(error);
          submit.disabled = false;
        }
      };
      block.append(details("Edit " + traveler + "’s window", form));
    }
    windows.append(block);
  }
  section.append(windows);
  return section;
}

function carbCalculator() {
  const area = node("div", "", "carb-calculator");
  const label = node("label", "Current weight (kg)");
  const input = node("input");
  input.type = "number";
  input.min = "1";
  input.step = "any";
  input.inputMode = "decimal";
  label.append(input);
  const target = node("p", "", "muted");
  target.setAttribute("aria-live", "polite");
  input.oninput = () => {
    const kg = input.valueAsNumber;
    target.textContent = kg > 0 && input.validity.valid
      ? `${Math.round(kg * 10)}–${Math.round(kg * 12)} g/day at 10–12 g/kg. Lower reference: ${Math.round(kg * 8)} g/day at 8 g/kg.`
      : "";
  };
  area.append(label, target);
  return area;
}

export function travelGuides(trip: Trip) {
  const section = node("section", "", "trip-guides");
  const transport = trip.transport.filter((leg) => leg.status !== "Booked");
  if (transport.length) {
    const rows = transport.map((leg) => {
      const item = node("article", "", "guide-entry");
      item.append(node("h4", leg.title), node("p", displayTimes(leg.notes)));
      if (leg.destination) item.append(directions(leg.destination, leg.origin, leg.mode, "Live directions"));
      if (leg.url) item.append(link("Operator information", leg.url, "action"));
      return item;
    });
    section.append(details("Transfers to plan", ...rows));
  }
  if (trip.luggage.length) {
    section.append(details("Luggage by day", ...trip.luggage.map((entry) => {
      const item = node("article", "", "guide-entry");
      item.append(link(formatDate(entry.date, routeDate) + " · " + entry.title, "#day-" + entry.date),
        node("p", displayTimes(entry.notes)));
      return item;
    })));
  }
  for (const guide of trip.guides ?? []) {
    const block = node("div", "", "guide-entry");
    for (const paragraph of guide.notes) block.append(node("p", paragraph));
    if (guide.id === "carbs") block.append(carbCalculator());
    for (const source of guide.links ?? []) block.append(link(source.title, source.url, "action"));
    section.append(details(guide.title, block));
  }
  return section;
}
