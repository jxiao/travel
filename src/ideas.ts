import { parseRecommendation } from "./recommendation.js";
import { dayCity, scheduled } from "./journey.js";
import { periods, type Day, type Idea, type IdeaDetails, type PlanUpdate, type SavePlan, type ViewTrip } from "./models.js";
import { scheduleWarnings } from "./schedule.js";
import { $, errorMessage, formatDate, routeDate } from "./ui.js";

export type IdeaDraft = Partial<IdeaDetails> | Idea;
interface IdeaContext {
  fromTabelog?: boolean;
  day?: Day;
}
export type EditIdea = (draft?: IdeaDraft, context?: IdeaContext) => void;
interface SavedIdea {
  id?: string;
  created: boolean;
  scheduled: boolean;
}

export function ideaDialog(trip: ViewTrip, draft: IdeaDraft, { fromTabelog, day }: IdeaContext, save: SavePlan, onSaved: (result: SavedIdea) => void) {
  const element = $("idea-dialog");
  if (!(element instanceof HTMLDialogElement)) throw new Error("Missing idea dialog.");
  const dialog = element;
  const form = dialog.querySelector("form")!;
  const title = form.querySelector<HTMLInputElement>('[name="title"]')!;
  const city = form.querySelector<HTMLInputElement>('[name="city"]')!;
  const time = form.querySelector<HTMLSelectElement>('[name="slot"]')!;
  const notes = form.querySelector<HTMLTextAreaElement>('[name="notes"]')!;
  const address = form.querySelector<HTMLInputElement>('[name="address"]')!;
  const url = form.querySelector<HTMLInputElement>('[name="url"]')!;
  const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const cancel = form.querySelector<HTMLButtonElement>('#cancel-idea')!;
  const remove = form.querySelector<HTMLButtonElement>('#delete-idea')!;
  const rest = form.querySelector<HTMLButtonElement>('#rest-break')!;
  const extra = form.querySelector<HTMLDetailsElement>("#idea-details")!;
  const status = $("idea-status");
  const existing = "id" in draft ? draft : undefined;
  const place = existing?.id ?? "idea:" + crypto.randomUUID();

  $("idea-title").textContent = existing ? "Edit idea" : day ? "Add a stop · " + formatDate(day.date, routeDate) :
    fromTabelog ? "Save a restaurant" : "Save an idea";
  $("idea-cities").replaceChildren(...[...new Set(trip.days.map(dayCity))].map((name) => new Option(name)));
  title.value = draft.title ?? "";
  title.setCustomValidity("");
  city.value = draft.city ?? "";
  const placeholder = new Option("Choose a time", "");
  placeholder.disabled = true;
  time.replaceChildren(placeholder, ...periods.map((period) => new Option(period)), new Option("Keep as an idea", "later"));
  time.value = "";
  time.required = Boolean(day);
  time.disabled = !day;
  $("idea-slot").hidden = !day;
  rest.hidden = !day;
  rest.onclick = () => { title.value = "Rest break"; title.dispatchEvent(new Event("input", { bubbles: true })); time.focus(); };
  notes.value = draft.notes ?? "";
  address.value = draft.address ?? "";
  url.value = draft.url ?? "";
  url.placeholder = fromTabelog ? "Paste a Tabelog link" : "https://";
  extra.open = fromTabelog || Boolean(notes.value || address.value || url.value);
  remove.hidden = !existing || trip.activities.some((activity) => activity.place === place && scheduled(activity));
  remove.textContent = "Delete idea";
  const submitLabel = () => existing ? "Save changes" : day && time.value !== "later" ? "Add to this day" : "Save idea";
  submit.textContent = submitLabel();
  status.textContent = "";
  const paste = form.querySelector<HTMLDetailsElement>("#idea-paste")!;
  const source = paste.querySelector("textarea")!;
  const fill = paste.querySelector("button")!;
  const feedback = paste.querySelector('[role="status"]')!;
  paste.open = false;
  paste.hidden = Boolean(existing);
  source.value = "";
  feedback.textContent = "";
  fill.onclick = () => {
    try {
      const fields = parseRecommendation(source.value);
      for (const [key, input] of Object.entries({ name: title, city, address, link: url, notes })) {
        const value = fields[key as keyof typeof fields];
        if (value !== undefined) input.value = value;
      }
      extra.open ||= Boolean(notes.value || address.value || url.value);
      title.dispatchEvent(new Event("input", { bubbles: true }));
      paste.open = false;
      title.focus();
      status.textContent = "Review the details before saving.";
    } catch (error) {
      feedback.textContent = errorMessage(error);
    }
  };
  let confirmed = false;

  async function commit(update: PlanUpdate) {
    const controls = [fill, source, title, city, notes, address, url, submit, cancel, remove, ...(day ? [time, rest] : [])];
    for (const control of controls) control.disabled = true;
    try {
      await save(update, false);
      dialog.close();
      onSaved({ id: update.action === "delete-idea" ? undefined : place, created: !existing,
        scheduled: update.action === "save-idea" && Boolean(update.slot) });
    } catch (error) {
      status.textContent = errorMessage(error);
    } finally {
      for (const control of controls) control.disabled = false;
    }
  }

  url.oninvalid = () => { extra.open = true; };
  dialog.oncancel = (event) => { if (submit.disabled) event.preventDefault(); };
  cancel.onclick = () => dialog.close();
  form.oninput = () => {
    title.setCustomValidity("");
    status.textContent = "";
    remove.textContent = "Delete idea";
    submit.textContent = submitLabel();
    confirmed = false;
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    if (!title.value.trim()) {
      title.setCustomValidity("Enter a name for this idea.");
      title.reportValidity();
      return;
    }
    const period = periods.find((value) => value === time.value);
    const slot = day && period ? { day: day.date, period } : undefined;
    if (day && slot && !confirmed) {
      const warnings = scheduleWarnings(trip, day, { title: title.value, status: "Planned", period: slot.period });
      if (warnings.length) {
        status.textContent = warnings.join(" ");
        submit.textContent = "Save anyway";
        confirmed = true;
        return;
      }
    }
    void commit({ action: "save-idea", place, revision: existing?.revision ?? 0, slot,
      title: title.value, city: city.value, notes: notes.value, address: address.value, url: url.value });
  };
  remove.onclick = () => {
    if (!existing) return;
    if (remove.textContent === "Delete idea") {
      status.textContent = "Delete this idea for everyone on the trip?";
      remove.textContent = "Confirm delete";
      return;
    }
    void commit({ action: "delete-idea", place, revision: existing.revision });
  };
  dialog.showModal();
}
