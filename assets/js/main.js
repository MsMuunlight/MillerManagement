"use strict";

const message = document.querySelector("#status");
let expiry;
let activeUser;
let canRevokeAdmins = false;
let isAdmin = false;
let isOwner = false;
let accessVersion = 0;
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
    const { user, remaining, admin, owner, canRevoke, notes } = await response.json();
    const changed = isAdmin !== Boolean(admin) || isOwner !== Boolean(owner) ||
      canRevokeAdmins !== Boolean(owner || canRevoke);
    isAdmin = Boolean(admin);
    isOwner = Boolean(owner);
    canRevokeAdmins = Boolean(owner || canRevoke);
    el("#notes-link").hidden = !admin && !notes?.canView;
    if (!el("#notes").hidden && (el("#notes-link").hidden ||
        (!el("#new-note").hidden && !admin && !notes?.canEdit) || changed)) render();
    el("#delegation").hidden = !owner;
    el("#grant").hidden = !admin;
    el(".title-panel").hidden = !admin;
    el("#owner-badge").hidden = !owner;
    el("#owner-status").hidden = !owner;
    el("#access").hidden = !admin && !canRevokeAdmins;
    el("#admin-link").hidden = !admin && !canRevokeAdmins;
    el("#signins-link").hidden = !admin;
    if (!admin && !el("#signins").hidden) render();
    if (el("#admin-link").hidden && !el("#admin").hidden) render();
    if (changed) {
      accessVersion++;
      el("#grants").replaceChildren();
      el("#known-accounts").replaceChildren();
      el("#grant").reset();
      el("#permission-table").hidden = true;
      if (el("#access").open && !el("#access").hidden) manageAccess();
    }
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
const permissions = Array.from(document.querySelectorAll('#grant input[name="permission"]'), input => {
  const label = input.parentElement.textContent.trim();
  return {role: input.value, label};
});

function adminAction(id, role, assigned) {
  const action = role === "administrator" ? (assigned ? "revoke" : "grant")
    : (assigned ? "undelegate" : "delegate");
  const prompt = {
    grant: "Grant administrator access to " + id + "?",
    revoke: "Remove administrator access from " + id + "? Other permissions will remain.",
    delegate: "Allow " + id + " to remove administrators except the Super Admin?",
    undelegate: "Stop " + id + " from removing administrators?"
  };
  return confirm(prompt[action]) ? ["/api/admins", {action, id}] : null;
}

async function manageAccess(changes = []) {
  const version = ++accessVersion;
  const status = el("#access-status");
  const list = el("#grants");
  const panel = el("#access");
  panel.inert = true;
  let feedback = "";
  try {
    for (const [url, change] of changes) {
      const result = await fetch(url, {
        method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(change)
      });
      if (version !== accessVersion) return;
      if (result.status === 401) return signIn();
      if (!result.ok && result.status !== 409) {
        feedback = result.status === 400 ? "Enter a valid Discord user ID. Super Admin permissions cannot be changed."
          : result.status === 403 ? "You no longer have permission for this action. Refresh the page."
          : "Could not load access settings. Check the table before retrying.";
        break;
      }
    }
    if (changes.length && !feedback) el("#grant").reset();
    const urls = isAdmin ? ["/api/admins", "/api/access", "/api/signins"] : ["/api/admins"];
    const responses = await Promise.all(urls.map(url => fetch(url)));
    if (version !== accessVersion) return;
    if (responses.some(r => r.status === 401)) return signIn();
    if (responses.some(r => !r.ok)) throw Error();
    const [admins, grants, directory] = await Promise.all(responses.map(r => r.json()));
    if (version !== accessVersion) return;
    const names = new Map();
    const options = el("#known-accounts");
    options.replaceChildren();
    for (const user of directory?.rows ?? []) {
      names.set(user.id, user);
      options.append(new Option(user.name + " (@" + user.username + ")", user.id));
    }
    const accounts = new Map();
    function add(user, role) {
      const {id} = user;
      const {name, username} = names.get(id) ?? user;
      if (!accounts.has(id)) accounts.set(id, {name, username, roles: new Set()});
      accounts.get(id).roles.add(role);
    }
    for (const grant of grants?.rows ?? []) add(grant, grant.role);
    for (const user of admins.rows) add(user, "administrator");
    if (isOwner) for (const user of admins.revokers ?? []) add(user, "revoker");
    const columns = permissions.filter(({role}) => role === "administrator" ||
      (role === "revoker" ? isOwner : isAdmin));
    const headers = el("#permission-table thead tr");
    headers.replaceChildren(headers.firstElementChild);
    for (const {label} of columns) {
      const header = document.createElement("th");
      header.scope = "col";
      header.textContent = label;
      headers.append(header);
    }
    list.replaceChildren();
    status.textContent = feedback || (accounts.size ? "Assigned permissions" : "No additional permissions assigned.");
    el("#permission-table").hidden = !accounts.size;
    for (const [id, {name, username, roles}] of accounts) {
      const row = list.insertRow();
      const account = document.createElement("th");
      account.scope = "row";
      row.append(account);
      if (name) account.append(name);
      if (username) {
        const handle = document.createElement("small");
        handle.textContent = "@" + username;
        account.append(handle);
      }
      const number = document.createElement(name || username ? "small" : "span");
      number.textContent = id;
      account.append(number);
      for (const {role, label} of columns) {
        const assigned = roles.has(role);
        const cell = row.insertCell();
        cell.classList.toggle("assigned", assigned);
        cell.append(assigned ? "Granted" : "Not granted");
        if (role === "administrator" && assigned && !canRevokeAdmins) continue;
        const button = document.createElement("button");
        button.textContent = assigned ? "Revoke" : "Grant";
        button.setAttribute("aria-label", button.textContent + " " + label + " for " + id);
        button.onclick = () => {
          if (role === "administrator" || role === "revoker") {
            const change = adminAction(id, role, assigned);
            if (change) manageAccess([change]);
          } else if (!assigned || confirm("Revoke " + label + " for " + id + "?")) {
            manageAccess([["/api/access", assigned ? {action:"revoke", id, role} : {action:"grant", id, roles:[role]}]]);
          }
        };
        cell.append(button);
      }
    }
  } catch {
    if (version === accessVersion) status.textContent = "Could not load access settings. Refresh and try again.";
  } finally {
    if (version === accessVersion) panel.inert = false;
  }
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
  const id = data.get("id");
  const changes = [];
  const ordinary = roles.filter(role => role !== "administrator" && role !== "revoker");
  if (ordinary.length) changes.push(["/api/access", {action:"grant", id, roles:ordinary}]);
  for (const role of ["administrator", "revoker"]) {
    if (!roles.includes(role)) continue;
    const change = adminAction(id, role, false);
    if (!change) return;
    changes.push(change);
  }
  manageAccess(changes);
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
  for (const field of editor.querySelectorAll("input[name]")) field.value = row?.[field.name] ?? "";
  if (!row) editor.elements.namedItem("discord").value = discord;
  const select = editor.elements.namedItem("title");
  select.replaceChildren(new Option("Select a role", ""));
  const extras = row?.additionalTitles ?? [];
  const roles = new Set([...titleOptions, ...(row ? [row.title, ...extras] : [])]);
  const choices = el("#extra-roles div");
  choices.replaceChildren();
  for (const title of roles) {
    const label = titleOptions.includes(title) ? title : title + " (current only)";
    select.add(new Option(label, title));
    const item = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.value = title;
    box.checked = extras.includes(title);
    item.append(box, label);
    choices.append(item);
  }
  select.value = row?.title ?? "";
  function updateRoles() {
    el("#extra-roles").hidden = roles.size < 2 || !select.value;
    for (const box of choices.querySelectorAll("input")) {
      box.parentElement.hidden = box.value === select.value;
      if (box.parentElement.hidden) box.checked = false;
    }
  }
  select.onchange = updateRoles;
  updateRoles();
  dialog.showModal();
}

async function save(change) {
  const response = await fetch("/api/roster", {
    method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(change)
  });
  if (response.status === 401) return signIn();
  if (!response.ok) throw Error(response.status === 400 ? "Complete all three fields. Names cannot contain angle brackets." :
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
    const fields = Object.fromEntries(new FormData(editor));
    const extras = [...editor.querySelectorAll("#extra-roles input:checked")].map(box => box.value);
    if (extras.length || selection?.additionalTitles?.length) fields.additionalTitles = extras;
    await save({...fields, action: selection ? "edit" : "add", id: selection?.id});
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
  el("#note-dialog").close();
}

const memberPicker = el("#member-picker");
const selectedMembers = new Set();
function showAssignments() {
  const container = el("#assigned-members");
  container.replaceChildren();
  memberPicker.value = "";
  for (const option of memberPicker.options) {
    const id = Number(option.value);
    option.disabled = selectedMembers.has(id);
    if (!option.disabled) continue;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = option.text + " ×";
    remove.setAttribute("aria-label", "Remove " + option.text);
    remove.onclick = () => {
      selectedMembers.delete(id);
      showAssignments();
      memberPicker.focus();
    };
    container.append(remove);
  }
}
memberPicker.onchange = () => {
  if (memberPicker.value) selectedMembers.add(Number(memberPicker.value));
  showAssignments();
};

function openProject(row, detailsOnly = false) {
  memberPicker.closest("label").hidden = el("#assigned-members").hidden = detailsOnly;
  memberPicker.disabled = detailsOnly;
  el("#project-heading").textContent = row ? "Edit project" : "Add project";
  el("#project-error").textContent = "";
  projectForm.dataset.id = row?.id ?? "";
  for (const field of projectForm.querySelectorAll("input, textarea"))
    field.value = row?.[field.name] ?? "";
  selectedMembers.clear();
  for (const member of row?.assigned ?? []) selectedMembers.add(member.id);
  if (row?.memberId) selectedMembers.add(row.memberId);
  showAssignments();
  projectDialog.showModal();
}
el("#new-project").onclick = () => openProject();
el("#dismiss").onclick = () => projectDialog.close();

async function changeProject(data) {
  const response = await fetch("/api/projects", {
    method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(data)
  });
  if (response.status === 401) return signIn();
  if (data.action === "edit" && response.status === 403)
    throw Error("You no longer have permission to edit this project. Refresh the page.");
  if (data.action === "assign" && !response.ok) {
    if (response.status === 403) throw Error("You no longer have permission to assign employees.");
    if (response.status === 409) throw Error("That assignment is no longer available. Refresh the project.");
    throw Error("Could not assign this employee. Please try again.");
  }
  if (response.status === 400) {
    if (data.image?.trim()) {
      let url;
      try { url = new URL(data.image.trim()); } catch { /* Invalid link */ }
      if (url?.protocol !== "https:" || url.username || url.password)
        throw Error("Use an HTTPS image URL without a username or password.");
    }
    for (const [key, label] of Object.entries({title:"Title", description:"Description", materials:"Needed materials"}))
      if (typeof data[key] === "string" && !data[key].trim()) throw Error(label + " cannot be blank.");
    throw Error(data.memberIds?.length ? "Could not save the project. Check that all assigned members are still on the roster."
      : "Could not save the project. Check the text fields and use HTTPS for any image link.");
  }
  if (!response.ok) throw Error("Could not save the project. Please try again.");
  await render();
}

projectForm.onsubmit = async event => {
  event.preventDefault();
  const id = Number(projectForm.dataset.id);
  const submit = projectForm.querySelector("[type=submit]");
  submit.disabled = true;
  try {
    const fields = Object.fromEntries(new FormData(projectForm));
    if (!memberPicker.disabled) fields.memberIds = [...selectedMembers];
    await changeProject({...fields, id, action: id ? "edit" : "add"});
    projectDialog.close();
  } catch (error) { el("#project-error").textContent = error.message; }
  finally { submit.disabled = false; }
};

let selectedProjectId;

function materialLines(row) {
  return row.materials.split("\n").map(s => s.trim()).filter(Boolean);
}

function projectCard(row, canEdit, canAssign, members, canAdd) {
  const card = document.createElement("article");
  function append(parent, tag, text = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  }
  const heading = append(card, "header");
  append(heading, "h3", row.title);
  const badge = append(heading, "span", row.completed ? "✓ Completed" : "Ongoing");
  badge.className = row.completed ? "project-state finished" : "project-state";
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
  function box(title) {
    const section = append(content, "div");
    append(section, "h4", title);
    return section;
  }
  append(box("Description"), "p", row.description);
  const list = append(box("Needed materials"), "ul");
  const team = box("Assignees");
  append(team, "p", row.assigned?.map(m => m.name).join(", ") || row.memberName || "Unassigned");
  if (canAssign && !row.completed) {
    const header = document.createElement("header");
    header.append(team.firstElementChild);
    team.prepend(header);
    const toggle = append(header, "button", "Assign employee");
    toggle.className = "assign-employee";
    toggle.setAttribute("aria-expanded", "false");
    const form = append(team, "form");
    form.hidden = true;
    form.className = "employee-picker";
    const select = append(form, "select");
    select.setAttribute("aria-label", "Choose an employee");
    select.required = true;
    select.add(new Option("Choose an employee", ""));
    const assigned = new Set(row.assigned?.map(m => m.id));
    for (const member of members) {
      if (assigned.has(member.id) || member.id === row.memberId) continue;
      select.add(new Option(member.character + " (" + member.discord + ")", member.id));
    }
    const submit = append(form, "button", "Assign");
    const status = append(form, "span");
    status.setAttribute("role", "status");
    if (select.options.length === 1) {
      select.hidden = submit.hidden = true;
      status.textContent = members.length ? "Everyone on the roster is already assigned." : "The roster is empty.";
    }
    toggle.onclick = () => {
      form.hidden = !form.hidden;
      toggle.setAttribute("aria-expanded", String(!form.hidden));
      toggle.textContent = form.hidden ? "Assign employee" : "Cancel";
      if (!form.hidden && !select.hidden) select.focus();
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (!select.value) return;
      submit.disabled = select.disabled = toggle.disabled = true;
      try {
        await changeProject({action:"assign", id:row.id, memberId:Number(select.value)});
      } catch (error) {
        status.textContent = error.message;
        submit.disabled = select.disabled = toggle.disabled = false;
      }
    };
  }
  list.className = "material-list";
  materialLines(row).forEach((line, index) => {
    const item = append(list, "li");
    append(item, "span", line);
    const previous = row.materialStates?.[index] || "needed";
    const labels = {needed:"Needed", requested:"Requested from Logistics", gathered:"✓ Gathered"};
    const actions = {needed:"Mark needed", requested:"Request from Logistics", gathered:"Mark gathered"};
    append(item, "small", labels[previous]).className = previous;
    if (row.completed) return;
    const manage = canEdit || canAssign;
    if (!manage && (!(canAdd || row.canEditDetails) || previous === "gathered")) return;
    for (const state of Object.keys(actions)) {
      if (state === previous || (state === "gathered" && !manage) ||
          (previous === "gathered" && state === "requested")) continue;
      const button = append(item, "button", actions[state]);
      button.setAttribute("aria-label", actions[state] + " — " + line);
      button.onclick = async () => {
        const controls = item.querySelectorAll("button");
        controls.forEach(b => b.disabled = true);
        try {
          await changeProject({action:"material", id:row.id, materials:row.materials, index, previous, state});
        } catch {
          el("#project-status").textContent = "Could not update this material. Refresh to check its status and your access.";
          controls.forEach(b => b.disabled = false);
        }
      };
    }
  });
  if (canEdit || row.canEditDetails) {
    const controls = append(card, "footer");
    append(controls, "button", "Edit").onclick = () => openProject(row, !canEdit);
    if (!canEdit) return card;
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
    const {rows, canEdit, canAdd, canAssign, members = []} = await response.json();
    if (version !== revision) return;
    const select = memberPicker;
    select.replaceChildren(new Option(members.length ? "Add a roster member…" : "No roster members", ""));
    for (const member of members) select.add(new Option(member.character + " (" + member.discord + ")", member.id));
    el("#new-project").hidden = !canAdd;
    const picker = el("#project-picker");
    const buttons = new Map();
    const groups = ["Ongoing projects", "Completed projects"].map(label => {
      const group = document.createElement("optgroup");
      group.label = label;
      return group;
    });
    function selectProject(row) {
      buttons.get(selectedProjectId)?.removeAttribute("aria-current");
      selectedProjectId = row.id;
      buttons.get(row.id).setAttribute("aria-current", "true");
      picker.value = String(row.id);
      if (row.completed) el("#archive").open = true;
      el("#project-detail").replaceChildren(projectCard(row, canEdit, canAssign, members, canAdd));
    }
    for (const row of rows) {
      const button = document.createElement("button");
      button.textContent = row.title;
      button.onclick = () => selectProject(row);
      buttons.set(row.id, button);
      el(row.completed ? "#completed" : "#ongoing").append(button);
      groups[row.completed ? 1 : 0].append(new Option(row.title, row.id));
    }
    const queue = el("#logistics div");
    for (const row of rows) {
      if (row.completed) continue;
      materialLines(row).forEach((line, index) => {
        if (row.materialStates?.[index] !== "requested") return;
        const button = document.createElement("button");
        button.textContent = row.title + " — " + line;
        button.onclick = () => {
          selectProject(row);
          const item = el(".material-list").children[index];
          item.tabIndex = -1;
          item.focus();
        };
        queue.append(button);
      });
    }
    el("#logistics summary").textContent = "Logistics requests (" + queue.childElementCount + ")";
    el("#logistics").hidden = !queue.childElementCount;
    picker.append(...groups.filter(group => group.childElementCount));
    picker.onchange = () => selectProject(rows.find(row => String(row.id) === picker.value));
    el("#project-browser").hidden = !rows.length;
    const initial = rows.find(row => row.id === selectedProjectId) || rows.find(row => !row.completed) || rows[0];
    if (initial) selectProject(initial);
    else selectedProjectId = undefined;
    const count = el("#ongoing").childElementCount;
    status.textContent = count ? count + (count === 1 ? " ongoing project" : " ongoing projects") : "No ongoing projects.";
    el("#ongoing-label").hidden = !count;
    el("#completed-count").textContent = rows.length - count;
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

function addProjectDisclosure(tr, employee, canAssign, canEdit) {
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "employee-projects";
  toggle.textContent = employee.character;
  toggle.setAttribute("aria-label", "Assigned projects for " + employee.character);
  toggle.setAttribute("aria-expanded", "false");
  tr.cells[0].replaceChildren(toggle);
  const detail = tr.parentElement.insertRow();
  detail.hidden = true;
  detail.id = "employee-projects-" + employee.id;
  toggle.setAttribute("aria-controls", detail.id);
  const panel = detail.insertCell();
  panel.colSpan = canEdit ? 4 : 3;
  panel.className = "employee-detail";
  let request = 0;
  async function load(message = "") {
    const version = ++request;
    panel.textContent = "Loading projects…";
    try {
      const response = await fetch("/api/projects");
      if (response.status === 401) return signIn();
      if (!response.ok) throw Error();
      const {rows} = await response.json();
      if (version !== request || !detail.isConnected) return;
      const assigned = rows.filter(p => p.assigned?.some(m => m.id === employee.id) || p.memberId === employee.id);
      const heading = document.createElement("strong");
      heading.textContent = "Assigned projects";
      const list = document.createElement("ul");
      for (const project of assigned) {
        const item = document.createElement("li");
        item.textContent = project.title + (project.completed ? " (Completed)" : "");
        list.append(item);
      }
      const status = document.createElement("p");
      status.setAttribute("role", "status");
      status.textContent = message;
      panel.replaceChildren(heading, list, status);
      if (!assigned.length) list.replaceWith("No projects assigned.");
      if (!canAssign) return;
      const available = rows.filter(p => !p.completed && !assigned.includes(p));
      if (!available.length) {
        status.textContent = (message ? message + " " : "") + "No other ongoing projects available.";
        return;
      }
      const form = document.createElement("form");
      const select = document.createElement("select");
      select.required = true;
      select.setAttribute("aria-label", "Choose a project for " + employee.character);
      select.add(new Option("Choose an ongoing project", ""));
      for (const project of available) select.add(new Option(project.title, project.id));
      const submit = document.createElement("button");
      submit.textContent = "Assign project";
      form.append(select, submit);
      panel.insertBefore(form, status);
      form.onsubmit = async event => {
        event.preventDefault();
        submit.disabled = select.disabled = true;
        try {
          const result = await fetch("/api/projects", {
            method:"POST", headers:{"Content-Type":"application/json"},
            body:JSON.stringify({action:"assign", id:Number(select.value), memberId:employee.id})
          });
          if (result.status === 401) return signIn();
          if (version !== request) return;
          if (result.status === 403) {
            form.remove();
            status.textContent = "You no longer have permission to assign projects.";
            return;
          }
          if (result.status === 409) return load("That assignment is no longer available.");
          if (!result.ok) throw Error();
          await load("Project assigned.");
        } catch {
          status.textContent = "Could not assign this project. Please try again.";
          submit.disabled = select.disabled = false;
        }
      };
    } catch {
      if (version === request) panel.textContent = "Could not load projects. Close and reopen to retry.";
    }
  }
  toggle.onclick = () => {
    detail.hidden = !detail.hidden;
    toggle.setAttribute("aria-expanded", String(!detail.hidden));
    if (!detail.hidden) load();
  };
}

async function render() {
  const version = ++revision;
  const page = location.hash === "#notes" && !el("#notes-link").hidden ? "#notes" :
    location.hash === "#signins" && !el("#signins-link").hidden ? "#signins" :
    location.hash === "#admin" && !el("#admin-link").hidden ? "#admin" :
    location.hash === "#roster" ? "#roster" : "#projects";
  for (const section of document.querySelectorAll("main section"))
    section.hidden = "#" + section.id !== page;
  for (const link of document.querySelectorAll("nav a"))
    link.setAttribute("aria-current", link.hash === page ? "page" : "false");
  el("#logistics").hidden = true;
  el("#logistics div").replaceChildren();
  el("#ongoing").replaceChildren();
  el("#project-browser").hidden = true;
  el("#project-picker").replaceChildren();
  el("#project-detail").replaceChildren();
  el("#completed").replaceChildren();
  el("#archive").hidden = el("#new-project").hidden = true;
  el("#roster tbody").replaceChildren();
  el("#roster table").hidden = el("#add").hidden = true;
  el("#signins tbody").replaceChildren();
  el("#signins table").hidden = true;
  el("#note-dialog").close();
  el("#note-form").reset();
  el("#note-form").onsubmit = el("#new-note").onclick = el("#note-picker").onchange = null;
  for (const selector of ["#active-notes","#past-notes","#note-picker","#note-detail"])
    el(selector).replaceChildren();
  el("#note-browser").hidden = el("#new-note").hidden = true;
  if (page === "#notes") return showNotes(version);
  if (page === "#signins") return showSignIns(version);
  if (page === "#admin") {
    if (!el(".title-panel").hidden) return manageTitles();
    el("#access").open = true;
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
    const {rows, canEdit, canAdd, canAssign, titles} = await response.json();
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
      for (const value of [row.character, row.discord, [row.title, ...(row.additionalTitles ?? [])].join(", ")])
        tr.insertCell().textContent = value;
      addProjectDisclosure(tr, row, canAssign, canEdit);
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

let selectedNoteId;
async function showNotes(version) {
  const status = el("#note-status");
  const editor = el("#note-dialog");
  const form = el("#note-form");
  const picker = el("#note-picker");
  status.textContent = "Loading notes…";
  try {
    const response = await fetch("/api/notes");
    if (version !== revision) return;
    if (response.status === 401) return signIn();
    if (response.status === 403) {
      el("#notes-link").hidden = true;
      return render();
    }
    if (!response.ok) throw Error();
    const {rows, canEdit, canDelete} = await response.json();
    if (version !== revision) return;
    async function saveNote(change) {
      const feedback = editor.open ? el("#note-error") : status;
      feedback.textContent = "Saving…";
      form.inert = true;
      try {
        const result = await fetch("/api/notes", {
          method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(change)
        });
        if (version !== revision) return;
        if (result.status === 401) return signIn();
        if (result.status === 409) {
          feedback.textContent = "Someone changed or deleted this note. Copy any draft, then refresh to see the latest version.";
          return;
        }
        if (result.status === 403) return showSession();
        if (!result.ok) throw Error();
        if (change.action === "add") selectedNoteId = (await result.json()).id;
        return render();
      } catch {
        feedback.textContent = "Could not confirm the save. Copy any draft and refresh before retrying.";
      } finally { form.inert = false; }
    }
    function openNote(row) {
      el("#note-heading").textContent = row ? "Edit note" : "Add note";
      el("#note-title").value = row?.title ?? "";
      el("#note-body").value = row?.description ?? "";
      el("#note-error").textContent = "";
      el("#cancel-note").onclick = () => editor.close();
      form.onsubmit = event => {
        event.preventDefault();
        const title = el("#note-title").value.trim();
        const description = el("#note-body").value;
        if (!title || !description.trim()) {
          el("#note-error").textContent = "Enter a title and note.";
          return;
        }
        saveNote({action:row ? "edit" : "add", id:row?.id, version:row?.version, title, description});
      };
      editor.showModal();
    }
    el("#new-note").hidden = !canEdit;
    el("#new-note").onclick = () => openNote();
    status.textContent = rows.length ? rows.length + (rows.length === 1 ? " note" : " notes") : "No research notes yet.";
    if (!rows.length) return;
    const groups = ["Active notes","Archived notes"].map(label => {
      const group = document.createElement("optgroup");
      group.label = label;
      return group;
    });
    const buttons = new Map();
    function select(row) {
      buttons.get(selectedNoteId)?.removeAttribute("aria-current");
      selectedNoteId = row.id;
      buttons.get(row.id).setAttribute("aria-current","true");
      picker.value = String(row.id);
      if (row.archived) el("#note-archive").open = true;
      const card = document.createElement("article");
      const heading = document.createElement("h3");
      heading.textContent = row.title;
      const body = document.createElement("p");
      body.textContent = row.description;
      card.append(heading,body);
      if (canEdit) {
        const footer = document.createElement("footer");
        card.append(footer);
        for (const label of ["Edit", row.archived ? "Restore" : "Archive", ...(canDelete ? ["Delete"] : [])]) {
          const button = document.createElement("button");
          button.textContent = label;
          button.onclick = () => {
            if (label === "Edit") return openNote(row);
            if (label === "Delete" && !confirm("Permanently delete " + row.title + "?")) return;
            saveNote({action:label.toLowerCase(),id:row.id,version:row.version});
          };
          footer.append(button);
        }
      }
      el("#note-detail").replaceChildren(card);
    }
    for (const row of rows) {
      const button = document.createElement("button");
      button.textContent = row.title;
      button.onclick = () => select(row);
      buttons.set(row.id,button);
      el(row.archived ? "#past-notes" : "#active-notes").append(button);
      groups[row.archived].append(new Option(row.title,row.id));
    }
    el("#note-archive").hidden = !groups[1].childElementCount;
    picker.append(...groups.filter(group => group.childElementCount));
    picker.onchange = () => select(rows.find(row => row.id === Number(picker.value)));
    el("#note-browser").hidden = false;
    select(rows.find(row => row.id === selectedNoteId) ?? rows[0]);
  } catch { status.textContent = "Could not load research notes. Refresh to retry."; }
}
