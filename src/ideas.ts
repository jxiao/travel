import { dayCity, scheduled } from "./journey.js";
import type { Idea, IdeaDetails, PlanUpdate, SavePlan, ViewTrip } from "./models.js";
import { $, errorMessage } from "./ui.js";

export type IdeaDraft = Partial<IdeaDetails> | Idea;
export type EditIdea = (draft?: IdeaDraft, fromTabelog?: boolean) => void;

export function ideaDialog(trip: ViewTrip, draft: IdeaDraft, fromTabelog: boolean, save: SavePlan, onSaved: (id?: string, created?: boolean) => void) {
  const element = $("idea-dialog");
  if (!(element instanceof HTMLDialogElement)) throw new Error("Missing idea dialog.");
  const dialog = element;
  const form = dialog.querySelector("form")!;
  const title = form.querySelector<HTMLInputElement>('[name="title"]')!;
  const city = form.querySelector<HTMLInputElement>('[name="city"]')!;
  const notes = form.querySelector<HTMLTextAreaElement>('[name="notes"]')!;
  const address = form.querySelector<HTMLInputElement>('[name="address"]')!;
  const url = form.querySelector<HTMLInputElement>('[name="url"]')!;
  const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const cancel = form.querySelector<HTMLButtonElement>('#cancel-idea')!;
  const remove = form.querySelector<HTMLButtonElement>('#delete-idea')!;
  const extra = form.querySelector<HTMLDetailsElement>("#idea-details")!;
  const status = $("idea-status");
  const existing = "id" in draft ? draft : undefined;
  const place = existing?.id ?? "idea:" + crypto.randomUUID();

  $("idea-title").textContent = existing ? "Edit idea" : fromTabelog ? "Save a restaurant" : "Save an idea";
  $("idea-cities").replaceChildren(...[...new Set(trip.days.map(dayCity))].map((name) => new Option(name)));
  title.value = draft.title ?? "";
  title.setCustomValidity("");
  city.value = draft.city ?? "";
  notes.value = draft.notes ?? "";
  address.value = draft.address ?? "";
  url.value = draft.url ?? "";
  url.placeholder = fromTabelog ? "Paste a Tabelog link" : "https://";
  extra.open = fromTabelog || Boolean(notes.value || address.value || url.value);
  remove.hidden = !existing || trip.activities.some((activity) => activity.place === place && scheduled(activity));
  remove.textContent = "Delete idea";
  submit.textContent = existing ? "Save changes" : "Save idea";
  status.textContent = "";

  async function commit(update: PlanUpdate) {
    const controls = [title, city, notes, address, url, submit, cancel, remove];
    for (const control of controls) control.disabled = true;
    try {
      await save(update, false);
      dialog.close();
      onSaved(update.action === "delete-idea" ? undefined : place, !existing);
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
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    if (!title.value.trim()) {
      title.setCustomValidity("Enter a name for this idea.");
      title.reportValidity();
      return;
    }
    void commit({ action: "save-idea", place, revision: existing?.revision ?? 0,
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
