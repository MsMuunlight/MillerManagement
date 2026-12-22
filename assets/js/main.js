"use strict";

const message = document.querySelector("#status");
let expiry;
let activeUser;
let canRevokeAdmins = false;
function signIn() {
  document.body.hidden = true;
  closeDialogs();
  location.replace("/");
}

async function showSession() {
  try {
    const response = await fetch("/api/session");
    if (response.status === 401) return signIn();
    if (!response.ok) throw Error();
    const { user, remaining, admin, owner, canRevoke } = await response.json();
    const previous = canRevokeAdmins;
    canRevokeAdmins = Boolean(owner || canRevoke);
    el("#admins").hidden = !admin && !canRevokeAdmins;
    el("#delegation").hidden = !owner;
    el("#admin-form").hidden = !admin;
    el(".title-panel").hidden = !admin;
    el("#owner-badge").hidden = !owner;
    el("#owner-status").hidden = !owner;
    el("#access").hidden = !admin;
    el("#admin-link").hidden = !admin && !canRevokeAdmins;
    el("#signins-link").hidden = !admin;
    if (!admin && !el("#signins").hidden) render();
    if (el("#admin-link").hidden && !el("#admin").hidden) render();
    if (previous !== canRevokeAdmins && el("#admins").open) manageAdmins();
    if (!user || (activeUser && activeUser !== user.id)) return signIn();
    activeUser = user.id;
    clearTimeout(expiry);
    expiry = setTimeout(signIn, remaining);
    if (document.body.hidden) {
      message.textContent = `Signed in as ${user.name} (@${user.username})`;
      document.querySelector("#identity").textContent = "Discord ID: " + user.id;
      document.body.hidden = false;
      render();
    }
  } catch {
    document.body.textContent = "Could not verify your session. Refresh to try again.";
    document.body.hidden = false;
  }
}

const el = selector => document.querySelector(selector);
const adminForm = el("#admin-form");
async function manageAdmins(change) {
  const status = el("#admin-status");
  const panel = el("#admins");
  const list = el("#admin-list");
  panel.inert = true;
  try {
    let feedback = "";
    if (change) {
      const result = await fetch("/api/admins", {
        method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(change)
      });
      if (result.status === 401) return signIn();
      if (result.status === 400) {
        status.textContent = "Enter a valid Discord user ID other than the owner’s.";
        return;
      }
      if (result.status === 403) {
        status.textContent = "You no longer have permission for this action. Refresh the page.";
        return;
      }
      if (result.status === 409) feedback = "No change needed.";
      else if (!result.ok) throw Error();
      else feedback = {grant:"Administrator added.",revoke:"Administrator removed.",
        delegate:"Admin removal allowed.",undelegate:"Admin removal permission revoked."}[change.action];
      if (change.action === "grant") adminForm.reset();
      if (change.action === "delegate") el("#delegate-form").reset();
    }
    const response = await fetch("/api/admins");
    if (response.status === 401) return signIn();
    if (!response.ok) throw Error();
    const {rows,revokers=[]} = await response.json();
    list.replaceChildren();
    status.textContent = feedback || (rows.length ? "Additional administrators" : "No additional administrators.");
    for (const {id} of rows) {
      const item = document.createElement("li");
      item.textContent = id;
      list.append(item);
      if (!canRevokeAdmins) continue;
      const remove = document.createElement("button");
      remove.textContent = "Remove";
      remove.onclick = () => {
        if (confirm("Remove admin access for " + id + "? Individual permissions will remain."))
          manageAdmins({action:"revoke",id});
      };
      item.append(remove);
    }
    el("#revokers").replaceChildren();
    for (const {id} of revokers) {
      const item = document.createElement("li");
      item.textContent = id;
      const button = document.createElement("button");
      button.textContent = "Revoke permission";
      button.onclick = () => {
        if (confirm("Stop " + id + " from removing admins?")) manageAdmins({action:"undelegate",id});
      };
      item.append(button);
      el("#revokers").append(item);
    }
  } catch { status.textContent = "Could not verify administrators. Reopen this panel to refresh."; }
  finally { panel.inert = false; }
}
el("#admins").ontoggle = () => { if (el("#admins").open) manageAdmins(); };
el("#delegate-form").onsubmit = event => {
  event.preventDefault();
  const id = event.target.elements.namedItem("id").value;
  if (confirm("Allow " + id + " to remove any administrator except the Super Admin?"))
    manageAdmins({action:"delegate",id});
};
adminForm.onsubmit = event => {
  event.preventDefault();
  const id = adminForm.elements.namedItem("id").value;
  if (confirm("Grant administrator access to Discord ID " + id + "? Verify the ID before continuing."))
    manageAdmins({action:"grant",id});
};
const titleForm = el("#title-form");
async function manageTitles(change) {
  const status = el("#title-status");
  const list = el("#title-list");
  const version = revision;
  const panel = el(".title-panel");
  panel.inert = true;
  try {
    if (change) {
      const result = await fetch("/api/titles", {
        method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(change)
      });
      if (result.status === 401) return signIn();
      if (result.status === 409 || result.status === 400) {
        status.textContent = result.status === 409 ? "That title already exists." : "Enter a title of 1–100 characters.";
        return;
      }
      if (!result.ok && result.status !== 404) throw Error();
      if (change.action === "add") titleForm.reset();
    }
    const response = await fetch("/api/titles");
    if (response.status === 401) return signIn();
    if (!response.ok) throw Error();
    const {rows} = await response.json();
    if (version !== revision) return;
    list.replaceChildren();
    status.textContent = rows.length ? rows.length + (rows.length === 1 ? " title" : " titles") :
      "Add a title before adding employees.";
    for (const title of rows) {
      const item = document.createElement("li");
      item.textContent = title;
      const remove = document.createElement("button");
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", "Remove " + title);
      remove.onclick = () => {
        if (confirm("Remove “" + title + "” from the roster dropdown? Existing employees keep this title."))
          manageTitles({action:"remove",title});
      };
      item.append(remove);
      list.append(item);
    }
  } catch { status.textContent = "Could not refresh titles. Reopen Admin to check the list."; }
  finally { panel.inert = false; }
}
titleForm.onsubmit = event => {
  event.preventDefault();
  manageTitles({action:"add",title:titleForm.elements.namedItem("title").value.trim()});
};
async function manageAccess(change) {
  const status = el("#access-status");
  const list = el("#grants");
  try {
    if (change) {
      const result = await fetch("/api/access", {
        method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(change)
      });
      if (result.status === 401) return signIn();
      if (result.status === 400) {
        status.textContent = "Enter a valid Discord user ID. Super Admin permissions cannot be changed.";
        return;
      }
      if (!result.ok) throw Error();
      el("#grant").reset();
    }
    const response = await fetch("/api/access");
    if (response.status === 401) return signIn();
    if (!response.ok) throw Error();
    const {rows} = await response.json();
    list.replaceChildren();
    status.textContent = rows.length ? "Assigned permissions" : "No additional permissions assigned.";
    for (const {id, role} of rows) {
      const field = Array.from(document.querySelectorAll('#grant input[name="permission"]'))
        .find(input => input.value === role);
      const name = field?.parentElement.textContent.trim() ?? role;
      const item = document.createElement("li");
      item.textContent = id + " · " + name;
      const remove = document.createElement("button");
      remove.textContent = "Revoke";
      remove.onclick = () => {
        if (confirm("Revoke " + name + " for " + id + "?")) manageAccess({action:"revoke", id, role});
      };
      item.append(remove);
      list.append(item);
    }
  } catch { status.textContent = "Could not load access settings. Refresh and try again."; }
}
el("#access").ontoggle = () => { if (el("#access").open) manageAccess(); };
el("#grant").onsubmit = event => {
  event.preventDefault();
  const data = new FormData(event.target);
  const roles = data.getAll("permission");
  if (!roles.length) {
    el("#access-status").textContent = "Select at least one permission.";
    return;
  }
  manageAccess({action:"grant", id:data.get("id"), roles});
};
const dialog = el("dialog");
const editor = el("#editor");
let selection;
let titleOptions = [];
let revision = 0;

function edit(row, discord = "") {
  selection = row;
  el("#heading").textContent = row ? "Edit employee" : "Add employee";
  el("#problem").textContent = "";
  for (const field of editor.querySelectorAll("input")) field.value = row?.[field.name] ?? "";
  if (!row) editor.elements.namedItem("discord").value = discord;
  const select = editor.elements.namedItem("title");
  select.replaceChildren(new Option("Select a title", ""));
  for (const title of titleOptions) select.add(new Option(title, title));
  if (row && !titleOptions.includes(row.title))
    select.add(new Option(row.title + " (current only)", row.title));
  select.value = row?.title ?? "";
  dialog.showModal();
}

async function save(change) {
  const response = await fetch("/api/roster", {
    method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(change)
  });
  if (response.status === 401) return signIn();
  if (!response.ok) throw Error(response.status === 400 ? "Complete all three fields." :
    "Could not save. Refresh the roster and check your sign-in.");
  if (!el("#signins").hidden && change.action === "add") {
    el("#signin-status").textContent = change.character.trim() + " added to the roster.";
    return;
  }
  await render();
}

editor.onsubmit = async event => {
  event.preventDefault();
  const button = editor.querySelector("button:last-child");
  button.disabled = true;
  try {
    await save({...Object.fromEntries(new FormData(editor)), action: selection ? "edit" : "add", id: selection?.id});
    dialog.close();
  } catch (error) { el("#problem").textContent = error.message; }
  finally { button.disabled = false; }
};
el("#cancel").onclick = () => dialog.close();
el("#add").onclick = () => edit(null);

const projectDialog = el("#project-dialog");
const projectForm = el("#project-form");
function closeDialogs() {
  dialog.close();
  projectDialog.close();
}

function openProject(row) {
  el("#project-heading").textContent = row ? "Edit project" : "Add project";
  el("#project-error").textContent = "";
  projectForm.dataset.id = row?.id ?? "";
  for (const field of projectForm.querySelectorAll("input, textarea"))
    field.value = row?.[field.name] ?? "";
  projectDialog.showModal();
}
el("#new-project").onclick = () => openProject();
el("#dismiss").onclick = () => projectDialog.close();

async function changeProject(data) {
  const response = await fetch("/api/projects", {
    method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(data)
  });
  if (response.status === 401) return signIn();
  if (!response.ok) throw Error(response.status === 400
    ? "Enter a title, description and materials. Image links must use HTTPS."
    : "Could not save the project. Please try again.");
  await render();
}

projectForm.onsubmit = async event => {
  event.preventDefault();
  const id = Number(projectForm.dataset.id);
  const submit = projectForm.querySelector("[type=submit]");
  submit.disabled = true;
  try {
    await changeProject({...Object.fromEntries(new FormData(projectForm)), id, action: id ? "edit" : "add"});
    projectDialog.close();
  } catch (error) { el("#project-error").textContent = error.message; }
  finally { submit.disabled = false; }
};

function projectCard(row, canEdit) {
  const card = document.createElement("article");
  function append(parent, tag, text = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  }
  let imageUrl;
  if (typeof row.image === "string" && row.image) {
    try { imageUrl = new URL(row.image); } catch { /* Ignore malformed saved links. */ }
  }
  if (imageUrl?.protocol === "https:" && !imageUrl.username && !imageUrl.password) {
    const link = append(card, "a");
    link.href = imageUrl.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    const img = append(link, "img");
    img.alt = "View image for " + row.title;
    img.loading = "lazy";
    img.onerror = () => { link.textContent = "Open image link ↗"; };
    img.src = imageUrl.href;
  }
  const content = append(card, "div");
  append(content, "h3", row.title);
  append(content, "p", row.description);
  append(content, "h4", "Needed materials");
  const list = append(content, "ul");
  for (const line of row.materials.split("\n")) if (line.trim()) append(list, "li", line.trim());
  if (canEdit) {
    const controls = append(content, "footer");
    append(controls, "button", "Edit").onclick = () => openProject(row);
    const toggle = append(controls, "button", row.completed ? "Reopen" : "Mark complete");
    toggle.onclick = async () => {
      toggle.disabled = true;
      try { await changeProject({id:row.id, action:row.completed ? "reopen" : "complete"}); }
      catch (error) { el("#project-status").textContent = error.message; }
      finally { toggle.disabled = false; }
    };
    const remove = append(controls, "button", "Delete");
    remove.className = "delete-project";
    remove.setAttribute("aria-label", "Delete project " + row.title);
    remove.onclick = async () => {
      if (!confirm('Permanently delete “' + row.title + '”? This cannot be undone.')) return;
      remove.disabled = true;
      try { await changeProject({id: row.id, action: "delete"}); }
      catch { alert("Could not confirm deletion. Refresh the project list before trying again."); }
      finally { remove.disabled = false; }
    };
  }
  return card;
}

async function showProjects(version) {
  const status = el("#project-status");
  status.textContent = "Loading projects…";
  try {
    const response = await fetch("/api/projects");
    if (response.status === 401) return signIn();
    if (!response.ok) throw Error();
    const {rows, canEdit, canAdd} = await response.json();
    if (version !== revision) return;
    el("#new-project").hidden = !canAdd;
    for (const row of rows)
      el(row.completed ? "#completed" : "#ongoing").append(projectCard(row, canEdit));
    const count = el("#ongoing").childElementCount;
    status.textContent = count ? count + (count === 1 ? " ongoing project" : " ongoing projects") : "No ongoing projects.";
    el("#archive").hidden = count === rows.length;
  } catch { status.textContent = "Could not load projects. Please refresh."; }
}

async function addFromSignIns(username, version) {
  const status = el("#signin-status");
  const table = el("#signins table");
  table.inert = true;
  try {
    const response = await fetch("/api/roster");
    if (response.status === 401) return signIn();
    if (!response.ok) throw Error();
    const {canAdd, titles} = await response.json();
    if (version !== revision) return;
    if (!canAdd) {
      status.textContent = "You don’t have permission to add employees.";
      return;
    }
    if (!titles?.length) {
      status.textContent = "Add a roster title on the Admin tab before adding employees.";
      return;
    }
    titleOptions = titles;
    edit(null, username);
  } catch {
    if (version === revision) status.textContent = "Could not load the roster. Please try again.";
  } finally { table.inert = false; }
}

async function showSignIns(version) {
  const status = el("#signin-status");
  status.textContent = "Loading sign-ins…";
  try {
    const response = await fetch("/api/signins");
    if (version !== revision) return;
    if (response.status === 401) return signIn();
    if (response.status === 403) {
      el("#signins-link").hidden = true;
      return render();
    }
    if (!response.ok) throw Error();
    const {rows} = await response.json();
    if (version !== revision) return;
    status.textContent = rows.length
      ? rows.length + (rows.length === 1 ? " account" : " accounts")
      : "No sign-ins recorded yet.";
    for (const row of rows) {
      const tr = el("#signins tbody").insertRow();
      for (const value of [row.name,"@" + row.username,row.id])
        tr.insertCell().textContent = value;
      const add = document.createElement("button");
      add.textContent = "Add to roster";
      add.setAttribute("aria-label", "Add to roster: @" + row.username);
      add.onclick = () => addFromSignIns(row.username, version);
      tr.insertCell().append(add);
    }
    el("#signins table").hidden = !rows.length;
  } catch {
    if (version === revision) status.textContent = "Could not load sign-ins. Select Refresh to retry.";
  }
}
el("#refresh-signins").onclick = () => render();

async function render() {
  const version = ++revision;
  const page = location.hash === "#signins" && !el("#signins-link").hidden ? "#signins" :
    location.hash === "#admin" && !el("#admin-link").hidden ? "#admin" :
    location.hash === "#roster" ? "#roster" : "#projects";
  for (const section of document.querySelectorAll("main section"))
    section.hidden = "#" + section.id !== page;
  for (const link of document.querySelectorAll("nav a"))
    link.setAttribute("aria-current", link.hash === page ? "page" : "false");
  el("#ongoing").replaceChildren();
  el("#completed").replaceChildren();
  el("#archive").hidden = el("#new-project").hidden = true;
  el("#roster tbody").replaceChildren();
  el("#roster table").hidden = el("#add").hidden = true;
  el("#signins tbody").replaceChildren();
  el("#signins table").hidden = true;
  if (page === "#signins") return showSignIns(version);
  if (page === "#admin") {
    if (!el(".title-panel").hidden) return manageTitles();
    el("#admins").open = true;
    return;
  }
  if (page === "#projects") return showProjects(version);
  if (page !== "#roster") return;
  const notice = el("#notice");
  notice.textContent = "Loading roster…";
  try {
    const response = await fetch("/api/roster");
    if (version !== revision) return;
    if (response.status === 401) return signIn();
    if (!response.ok) throw Error();
    const {rows, canEdit, canAdd, titles} = await response.json();
    if (version !== revision) return;
    titleOptions = titles ?? [];
    el("#add").hidden = !canAdd;
    el("#add").disabled = !titleOptions.length;
    el("#actions").hidden = !canEdit;
    notice.textContent = rows.length ? rows.length + (rows.length === 1 ? " employee" : " employees") :
      "No employees have been added yet.";
    if (canAdd && titles?.length === 0)
      notice.textContent = (rows.length ? notice.textContent + ". " : "") + "An admin must add a title before new employees can be added.";
    el("#roster table").hidden = !rows.length;
    for (const row of rows) {
      const tr = el("#roster tbody").insertRow();
      for (const value of [row.character, row.discord, row.title]) tr.insertCell().textContent = value;
      if (!canEdit) continue;
      const cell = tr.insertCell();
      for (const action of ["Edit", "Remove"]) {
        const button = document.createElement("button");
        button.textContent = action;
        button.setAttribute("aria-label", action + " " + row.character);
        button.onclick = async () => {
          if (action === "Edit") return edit(row);
          if (!confirm("Remove " + row.character + " from the roster?")) return;
          try { await save({action: "remove", id: row.id}); }
          catch (error) { notice.textContent = error.message; }
        };
        cell.append(button);
      }
    }
  } catch { notice.textContent = "Could not load the roster. Please refresh."; }
}
document.addEventListener("click", event => {
  if (!el("#account").contains(event.target)) el("#account").open = false;
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape") el("#account").open = false;
});
window.addEventListener("hashchange", () => { closeDialogs(); render(); window.scrollTo(0, 0); });
window.addEventListener("pagehide", () => { document.body.hidden = true; closeDialogs(); });
window.addEventListener("pageshow", showSession);
window.addEventListener("focus", showSession);
