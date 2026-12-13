import type { Api } from "./api.js";
import { details, errorMessage, node } from "./ui.js";

export function feedbackTools(api: Api, trip: string) {
  const endpoint = "feedback/" + encodeURIComponent(trip);
  function compose(stop?: string) {
    const dialog = node("dialog");
    const heading = stop ? "Suggest a change" : "Send app feedback";
    dialog.setAttribute("aria-label", heading);
    const form = node("form");
    const label = node("label", "Private note");
    const input = node("textarea");
    input.required = true;
    input.maxLength = 1000;
    label.append(input);
    const status = node("p");
    status.setAttribute("role", "status");
    const send = node("button", "Send", "primary");
    const close = node("button", "Cancel");
    close.type = "button";
    close.onclick = () => dialog.close();
    const id = crypto.randomUUID();
    form.onsubmit = async event => {
      event.preventDefault();
      if (!input.value.trim() || send.disabled) return;
      send.disabled = close.disabled = true;
      try {
        await api.request(endpoint, { method: "POST", headers: { "Content-Type": "application/json", "X-Travel-Edit": "1" },
          body: JSON.stringify({ id, stop, note: input.value.trim() }) });
        input.disabled = true;
        send.hidden = true;
        status.textContent = "Sent. Your note is in Trip → More → Your feedback.";
        close.textContent = "Done";
        close.disabled = false;
        close.focus();
      } catch (error) { status.textContent = errorMessage(error); send.disabled = false; }
      finally { close.disabled = false; }
    };
    dialog.oncancel = event => { if (close.disabled) event.preventDefault(); };
    dialog.onclose = () => dialog.remove();
    form.append(node("h2", heading), label, status, send, close);
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
  }
  function more() {
    const send = node("button", "Send app feedback");
    send.onclick = () => compose();
    const body = node("div");
    const review = details("Your feedback", body);
    review.ontoggle = async () => {
      if (!review.open) return;
      try {
        const rows = await api.request<{note: string; created: number}[]>(endpoint);
        body.replaceChildren(...rows.map(row => node("p", new Date(row.created).toLocaleDateString() + " · " + row.note)));
        if (!rows.length) body.textContent = "No feedback yet.";
      } catch (error) { body.textContent = errorMessage(error); }
    };
    return details("More", send, review);
  }
  return { compose, more };
}
