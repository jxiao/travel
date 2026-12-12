import type { Api } from "./api.js";
import { $, errorMessage } from "./ui.js";

export async function supported(api: Api) {
  if (!window.isSecureContext || !window.PublicKeyCredential ||
    !PublicKeyCredential.parseRequestOptionsFromJSON || !PublicKeyCredential.parseCreationOptionsFromJSON ||
    !PublicKeyCredential.prototype.toJSON) return false;
  try { return (await api.request<{ enabled: boolean }>("passkeys/support")).enabled; }
  catch { return false; }
}

function post<T>(api: Api, route: string, data: object = {}) {
  return api.request<T>("passkeys/" + route, { method: "POST",
    headers: { "Content-Type": "application/json", "X-Travel-Edit": "1" }, body: JSON.stringify(data) });
}

export async function signInWithPasskey<T>(api: Api) {
  const { flow, options } = await post<{ flow: string; options: PublicKeyCredentialRequestOptionsJSON }>(api, "login/start");
  const credential = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) });
  if (!(credential instanceof PublicKeyCredential)) throw new Error("Sign-in canceled.");
  return post<T>(api, "login/finish", { flow, response: credential.toJSON() });
}

export function managePasskeys(api: Api) {
  const open = $("manage-passkeys") as HTMLButtonElement;
  const dialog = $("passkey-dialog") as HTMLDialogElement;
  const status = $("passkey-status");
  const list = $("passkey-list");
  const add = $("add-passkey") as HTMLButtonElement;
  const refresh = async () => {
    const { keys } = await post<{ keys: { id: string; created_at: number }[] }>(api, "list");
    list.replaceChildren();
    for (const key of keys) {
      const row = document.createElement("li");
      row.append("Added " + new Date(key.created_at).toLocaleString() + " ");
      const remove = document.createElement("button");
      remove.textContent = "Remove";
      remove.onclick = async () => {
        remove.disabled = true;
        try { await post(api, "remove", { id: key.id }); await refresh(); status.textContent = "Passkey removed."; }
        catch (error) { status.textContent = errorMessage(error); }
        finally { remove.disabled = false; }
      };
      row.append(remove);
      list.append(row);
    }
  };
  open.hidden = false;
  open.onclick = () => {
    status.textContent = "";
    list.replaceChildren();
    dialog.showModal();
    void refresh().catch(error => { status.textContent = errorMessage(error); });
  };
  add.onclick = async () => {
    add.disabled = true;
    try {
      const { flow, options } = await post<{ flow: string; options: PublicKeyCredentialCreationOptionsJSON }>(api, "register/start");
      const credential = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options) });
      if (!(credential instanceof PublicKeyCredential)) throw new Error("Registration canceled.");
      await post(api, "register/finish", { flow, response: credential.toJSON() });
      await refresh();
      status.textContent = "Passkey added.";
    } catch (error) { status.textContent = errorMessage(error); }
    finally { add.disabled = false; }
  };
}
