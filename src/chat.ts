import type { ChatReply, ChatTurn, SavePlan } from "./models.js";
import { errorMessage, link, node, panel } from "./ui.js";

export function tripChat(available: boolean, ask: (messages: ChatTurn[]) => Promise<ChatReply>, save: SavePlan) {
  const section = panel("chat", "Ask Travel Journal");
  if (!available) {
    section.append(node("p", "Chat needs an OpenAI API key configured on the trip server.", "notice"));
    return section;
  }
  const messages: ChatTurn[] = [];
  const conversation = node("div", "", "chat-history");
  conversation.setAttribute("role", "log");
  conversation.setAttribute("aria-label", "Conversation");
  const form = node("form", "", "chat-form");
  const field = node("textarea");
  field.rows = 3;
  field.required = true;
  field.maxLength = 1500;
  const label = node("label", "Ask about this trip");
  label.append(field);
  const submit = node("button", "Send", "primary");
  submit.type = "submit";
  const status = node("p", "", "muted");
  status.setAttribute("role", "status");
  const prompts = node("div", "", "toolbar chat-prompts");
  for (const [name, prompt] of [
    ["Find ramen", "Find two ramen options near Shibuya, including a lower-key neighborhood shop. Link each rating to its source."],
    ["Make a day easier", "Which busy day could use more rest? Suggest one flexible change."],
  ]) {
    const button = node("button", name);
    button.addEventListener("click", () => { field.value = prompt; field.focus(); });
    prompts.append(button);
  }
  form.append(label, submit, status);
  section.append(prompts, conversation, form);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const question = field.value.trim();
    if (!question || submit.disabled) return;
    submit.disabled = true;
    field.disabled = true;
    status.textContent = "Thinking…";
    const user: ChatTurn = { role: "user", content: question };
    try {
      const turns = [...messages, user].slice(-9);
      const response = await ask(turns);
      messages.push(user, { role: "assistant", content: response.message.slice(0, 1800) });
      const answer = node("article", "", "chat-answer");
      answer.append(node("p", response.message));
      if (response.sources.length) {
        const sources = node("ul", "", "chat-sources");
        for (const source of response.sources) {
          const item = node("li");
          item.append(link(source.title, source.url));
          sources.append(item);
        }
        answer.append(sources);
      }
      const proposal = response.proposal;
      if (proposal) {
        const review = node("div", "", "chat-proposal");
        const apply = node("button", "Apply change", "primary");
        const outcome = node("p", "", "muted");
        outcome.setAttribute("role", "status");
        apply.addEventListener("click", async () => {
          apply.disabled = true;
          try {
            await save(proposal.update, false);
            apply.hidden = true;
            outcome.textContent = "Saved to the shared trip.";
          } catch (error) {
            apply.disabled = false;
            outcome.textContent = errorMessage(error);
          }
        });
        review.append(node("strong", proposal.summary), apply, outcome);
        answer.append(review);
      }
      conversation.append(node("p", question, "chat-question"), answer);
      field.value = "";
      status.textContent = "";
    } catch (error) {
      status.textContent = errorMessage(error);
    } finally {
      field.disabled = false;
      submit.disabled = false;
      field.focus();
    }
  });
  return section;
}
