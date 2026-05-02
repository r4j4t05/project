const state = {
  authMode: "login",
  token: localStorage.getItem("ttm_token") || "",
  user: null,
  dashboard: null,
  projects: [],
  users: [],
  selectedProjectId: null,
  selectedProject: null,
  error: ""
};

const app = document.querySelector("#app");

const statusLabels = {
  todo: "To do",
  in_progress: "In progress",
  done: "Done"
};

const priorityLabels = {
  low: "Low",
  medium: "Medium",
  high: "High"
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function initials(name) {
  return String(name || "U")
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function dateText(date) {
  if (!date) return "No date";
  return new Date(`${date}T00:00:00`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric"
  });
}

function setError(message) {
  state.error = message || "";
  render();
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      ...(options.headers || {})
    }
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) logout(false);
    throw new Error(data.error || "Request failed.");
  }
  return data;
}

async function boot() {
  if (!state.token) {
    render();
    return;
  }

  try {
    const me = await api("/api/auth/me");
    state.user = me.user;
    await loadAppData();
  } catch {
    logout(false);
  }
}

async function loadAppData(preferredProjectId = state.selectedProjectId) {
  const [dashboard, projectData, usersData] = await Promise.all([
    api("/api/dashboard"),
    api("/api/projects"),
    api("/api/users")
  ]);

  state.dashboard = dashboard;
  state.projects = projectData.projects;
  state.users = usersData.users;

  if (!state.projects.length) {
    state.selectedProjectId = null;
    state.selectedProject = null;
    render();
    return;
  }

  const selected =
    state.projects.find((project) => project.id === preferredProjectId) ||
    state.projects.find((project) => project.id === state.selectedProjectId) ||
    state.projects[0];

  state.selectedProjectId = selected.id;
  const detail = await api(`/api/projects/${selected.id}`);
  state.selectedProject = detail.project;
  render();
}

function saveSession(data) {
  state.token = data.token;
  state.user = data.user;
  localStorage.setItem("ttm_token", data.token);
}

function logout(shouldRender = true) {
  localStorage.removeItem("ttm_token");
  state.token = "";
  state.user = null;
  state.dashboard = null;
  state.projects = [];
  state.selectedProjectId = null;
  state.selectedProject = null;
  state.error = "";
  if (shouldRender) render();
}

function render() {
  if (!state.token || !state.user) {
    renderAuth();
    return;
  }

  renderApp();
}

function renderAuth() {
  app.innerHTML = `
    <main class="auth-page">
      <section class="auth-panel">
        <div class="brand-row">
          <div class="brand-mark">TT</div>
          <span>Team Task Manager</span>
        </div>
        <h1>Projects, roles, tasks, and progress in one place.</h1>
        <p>Admin users manage projects, teams, and assignments. Members track their assigned work and update task status.</p>
      </section>
      <section class="auth-card">
        <div class="brand-row">
          <div class="brand-mark">TT</div>
          <span>${state.authMode === "login" ? "Welcome back" : "Create account"}</span>
        </div>
        <div class="auth-tabs">
          <button class="tab-button ${state.authMode === "login" ? "active" : ""}" data-action="auth-mode" data-mode="login">Login</button>
          <button class="tab-button ${state.authMode === "signup" ? "active" : ""}" data-action="auth-mode" data-mode="signup">Signup</button>
        </div>
        <form class="form-grid" data-form="${state.authMode}">
          ${
            state.authMode === "signup"
              ? `<label class="field"><span>Name</span><input name="name" autocomplete="name" required /></label>`
              : ""
          }
          <label class="field"><span>Email</span><input name="email" type="email" autocomplete="email" required /></label>
          <label class="field"><span>Password</span><input name="password" type="password" autocomplete="${state.authMode === "login" ? "current-password" : "new-password"}" required minlength="8" /></label>
          <button class="primary-button" type="submit">${state.authMode === "login" ? "Login" : "Signup"}</button>
        </form>
        ${state.error ? `<div class="alert">${escapeHtml(state.error)}</div>` : ""}
        <p class="muted" style="margin-top: 18px;">Demo: admin@example.com / Password123</p>
      </section>
    </main>
  `;
}

function renderApp() {
  app.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar">
        <div class="sidebar-header">
          <div class="brand-row">
            <div class="brand-mark">TT</div>
            <span>Task Manager</span>
          </div>
          <button class="icon-button" title="Logout" data-action="logout">Exit</button>
        </div>
        <form class="form-grid" data-form="project">
          <label class="field"><span>Project name</span><input name="name" maxlength="120" required /></label>
          <label class="field"><span>Due date</span><input name="dueDate" type="date" /></label>
          <label class="field"><span>Description</span><textarea name="description" maxlength="1000"></textarea></label>
          <button class="primary-button" type="submit">Create project</button>
        </form>
        <div class="project-list">
          ${renderProjectButtons()}
        </div>
      </aside>
      <main class="workspace">
        <header class="topbar">
          <div>
            <h2>Dashboard</h2>
            <p class="muted">Signed in as ${escapeHtml(state.user.email)}</p>
          </div>
          <div class="user-chip">
            <div class="avatar">${escapeHtml(initials(state.user.name))}</div>
            <div><strong>${escapeHtml(state.user.name)}</strong><span>${escapeHtml(state.user.email)}</span></div>
          </div>
        </header>
        ${renderDashboard()}
        ${
          state.selectedProject
            ? `<div class="content-grid">${renderProjectPanel()}${renderRightRail()}</div>`
            : renderEmptyProjects()
        }
        ${state.error ? `<div class="alert">${escapeHtml(state.error)}</div>` : ""}
      </main>
    </div>
  `;
}

function renderProjectButtons() {
  if (!state.projects.length) {
    return `<div class="empty-state"><p>No projects yet.</p></div>`;
  }

  return state.projects
    .map(
      (project) => `
        <button class="project-button ${project.id === state.selectedProjectId ? "active" : ""}" data-action="select-project" data-id="${project.id}">
          <strong>${escapeHtml(project.name)}</strong>
          <span class="progress-track"><span class="progress-bar" style="--value:${project.completionRate}%"></span></span>
          <span class="mini-meta">
            <span>${project.completionRate}% done</span>
            <span>${project.totalTasks} tasks</span>
            <span class="badge ${project.currentUserRole}">${project.currentUserRole}</span>
          </span>
        </button>
      `
    )
    .join("");
}

function renderDashboard() {
  const stats = state.dashboard?.stats || {};
  return `
    <section class="dashboard-grid">
      ${statTile("Projects", stats.projectCount || 0)}
      ${statTile("Tasks", stats.totalTasks || 0)}
      ${statTile("Assigned", stats.assignedToMe || 0)}
      ${statTile("Overdue", stats.overdueTasks || 0)}
      ${statTile("Done", `${stats.completionRate || 0}%`)}
    </section>
  `;
}

function statTile(label, value) {
  return `<article class="stat-tile"><span>${label}</span><strong>${value}</strong></article>`;
}

function renderEmptyProjects() {
  return `
    <section class="empty-state">
      <h3>No project selected</h3>
      <p>Create a project to begin assigning tasks.</p>
    </section>
  `;
}

function renderProjectPanel() {
  const project = state.selectedProject;
  const canManage = project.currentUserRole === "admin";

  return `
    <section class="panel">
      <div class="section-heading">
        <div>
          <h3>${escapeHtml(project.name)}</h3>
          <p>${escapeHtml(project.description || "No description")}</p>
        </div>
        <div class="badge-row">
          <span class="badge ${project.currentUserRole}">${project.currentUserRole}</span>
          ${project.dueDate ? `<span class="badge">Due ${dateText(project.dueDate)}</span>` : ""}
          ${project.stats.overdueTasks ? `<span class="badge overdue">${project.stats.overdueTasks} overdue</span>` : ""}
        </div>
      </div>
      <div class="progress-track" aria-label="Project progress">
        <span class="progress-bar" style="--value:${project.stats.completionRate}%"></span>
      </div>
      <div class="mini-meta" style="margin: 12px 0 18px;">
        <span>${project.stats.todoTasks} to do</span>
        <span>${project.stats.inProgressTasks} in progress</span>
        <span>${project.stats.doneTasks} done</span>
        <span>${project.stats.completionRate}% complete</span>
      </div>
      ${canManage ? renderProjectSettings(project) : ""}
      <div class="section-heading">
        <h3>Tasks</h3>
        <span class="badge">${project.tasks.length} total</span>
      </div>
      ${renderTasks(project)}
    </section>
  `;
}

function renderProjectSettings(project) {
  return `
    <form class="form-grid" data-form="project-settings" style="margin-bottom: 22px;">
      <div class="split-fields">
        <label class="field"><span>Project name</span><input name="name" maxlength="120" required value="${escapeHtml(project.name)}" /></label>
        <label class="field"><span>Due date</span><input name="dueDate" type="date" value="${escapeHtml(project.dueDate || "")}" /></label>
      </div>
      <label class="field"><span>Description</span><textarea name="description" maxlength="1000">${escapeHtml(project.description || "")}</textarea></label>
      <div class="button-row">
        <button class="secondary-button" type="submit">Save project</button>
        <button class="danger-button" type="button" data-action="delete-project">Delete project</button>
      </div>
    </form>
  `;
}

function renderTasks(project) {
  if (!project.tasks.length) {
    return `<div class="empty-state"><p>No tasks in this project.</p></div>`;
  }

  const canManage = project.currentUserRole === "admin";
  return `
    <div class="task-list">
      ${project.tasks
        .map((task) => {
          const canUpdateStatus = canManage || task.assigneeId === state.user.id;
          return `
            <article class="task-item">
              <div class="task-title">
                <strong>${escapeHtml(task.title)}</strong>
                <p>${escapeHtml(task.description || "No description")}</p>
                <div class="badge-row">
                  <span class="badge ${task.status}">${statusLabels[task.status]}</span>
                  <span class="badge ${task.priority}">${priorityLabels[task.priority]}</span>
                  ${task.isOverdue ? `<span class="badge overdue">Overdue</span>` : ""}
                </div>
              </div>
              <div>
                <p class="muted">Assignee</p>
                <strong>${escapeHtml(task.assigneeName || "Unassigned")}</strong>
                <p class="muted">${dateText(task.dueDate)}</p>
              </div>
              <div class="form-grid">
                <label class="field">
                  <span>Status</span>
                  <select data-action="task-status" data-id="${task.id}" ${canUpdateStatus ? "" : "disabled"}>
                    ${statusOption(task.status, "todo")}
                    ${statusOption(task.status, "in_progress")}
                    ${statusOption(task.status, "done")}
                  </select>
                </label>
                ${canManage ? `<button class="ghost-button" data-action="delete-task" data-id="${task.id}">Delete</button>` : ""}
              </div>
            </article>
          `;
        })
        .join("")}
    </div>
  `;
}

function statusOption(current, value) {
  return `<option value="${value}" ${current === value ? "selected" : ""}>${statusLabels[value]}</option>`;
}

function renderRightRail() {
  const project = state.selectedProject;
  const canManage = project.currentUserRole === "admin";

  return `
    <aside>
      <section class="panel">
        <div class="section-heading">
          <h3>Team</h3>
          <span class="badge">${project.members.length} people</span>
        </div>
        <div class="member-list">
          ${project.members.map((member) => renderMember(member, canManage, project.ownerId)).join("")}
        </div>
        ${canManage ? renderMemberForm() : ""}
      </section>
      ${canManage ? renderTaskForm(project.members) : ""}
      <section class="panel">
        <div class="section-heading">
          <h3>Due soon</h3>
          <span class="badge">${state.dashboard?.dueSoon?.length || 0}</span>
        </div>
        ${renderDueSoon()}
      </section>
    </aside>
  `;
}

function renderMember(member, canManage, ownerId) {
  const canRemove = canManage && member.id !== ownerId;
  return `
    <article class="member-item">
      <div class="member-name">
        <strong>${escapeHtml(member.name)}</strong>
        <span>${escapeHtml(member.email)}</span>
        <span class="badge ${member.role}" style="margin-top: 8px;">${member.role}${member.isOwner ? " owner" : ""}</span>
      </div>
      ${
        canRemove
          ? `<div class="form-grid">
              <label class="field">
                <span>Role</span>
                <select data-action="member-role" data-id="${member.id}">
                  <option value="member" ${member.role === "member" ? "selected" : ""}>Member</option>
                  <option value="admin" ${member.role === "admin" ? "selected" : ""}>Admin</option>
                </select>
              </label>
              <button class="ghost-button" data-action="remove-member" data-id="${member.id}">Remove</button>
            </div>`
          : ""
      }
    </article>
  `;
}

function renderMemberForm() {
  const emails = state.users.map((user) => `<option value="${escapeHtml(user.email)}">${escapeHtml(user.name)}</option>`).join("");
  return `
    <form class="form-grid" data-form="member" style="margin-top: 16px;">
      <label class="field">
        <span>Email</span>
        <input name="email" type="email" list="user-emails" required />
        <datalist id="user-emails">${emails}</datalist>
      </label>
      <label class="field">
        <span>Role</span>
        <select name="role">
          <option value="member">Member</option>
          <option value="admin">Admin</option>
        </select>
      </label>
      <button class="secondary-button" type="submit">Add member</button>
    </form>
  `;
}

function renderTaskForm(members) {
  return `
    <section class="panel">
      <div class="section-heading">
        <h3>New task</h3>
      </div>
      <form class="form-grid" data-form="task">
        <label class="field"><span>Title</span><input name="title" maxlength="160" required /></label>
        <label class="field"><span>Description</span><textarea name="description" maxlength="1000"></textarea></label>
        <div class="split-fields">
          <label class="field">
            <span>Assignee</span>
            <select name="assigneeId">
              <option value="">Unassigned</option>
              ${members.map((member) => `<option value="${member.id}">${escapeHtml(member.name)}</option>`).join("")}
            </select>
          </label>
          <label class="field">
            <span>Priority</span>
            <select name="priority">
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="low">Low</option>
            </select>
          </label>
        </div>
        <div class="split-fields">
          <label class="field"><span>Due date</span><input name="dueDate" type="date" /></label>
          <label class="field">
            <span>Status</span>
            <select name="status">
              <option value="todo">To do</option>
              <option value="in_progress">In progress</option>
              <option value="done">Done</option>
            </select>
          </label>
        </div>
        <button class="primary-button" type="submit">Create task</button>
      </form>
    </section>
  `;
}

function renderDueSoon() {
  const items = state.dashboard?.dueSoon || [];
  if (!items.length) return `<div class="empty-state"><p>No upcoming deadlines.</p></div>`;

  return `
    <div class="due-list">
      ${items
        .map(
          (item) => `
            <article class="due-item">
              <strong>${escapeHtml(item.title)}</strong>
              <div class="mini-meta">
                <span>${escapeHtml(item.projectName)}</span>
                <span>${dateText(item.dueDate)}</span>
                <span class="badge ${item.status}">${statusLabels[item.status]}</span>
              </div>
            </article>
          `
        )
        .join("")}
    </div>
  `;
}

document.addEventListener("click", async (event) => {
  const target = event.target.closest("[data-action]");
  if (!target) return;

  const action = target.dataset.action;
  state.error = "";

  try {
    if (action === "auth-mode") {
      state.authMode = target.dataset.mode;
      state.error = "";
      render();
    }

    if (action === "logout") logout();

    if (action === "select-project") {
      await loadAppData(Number(target.dataset.id));
    }

    if (action === "delete-project") {
      if (confirm("Delete this project and all of its tasks?")) {
        await api(`/api/projects/${state.selectedProjectId}`, { method: "DELETE" });
        await loadAppData(null);
      }
    }

    if (action === "delete-task") {
      if (confirm("Delete this task?")) {
        await api(`/api/tasks/${target.dataset.id}`, { method: "DELETE" });
        await loadAppData(state.selectedProjectId);
      }
    }

    if (action === "remove-member") {
      if (confirm("Remove this member from the project?")) {
        await api(`/api/projects/${state.selectedProjectId}/members/${target.dataset.id}`, { method: "DELETE" });
        await loadAppData(state.selectedProjectId);
      }
    }
  } catch (error) {
    setError(error.message);
  }
});

document.addEventListener("change", async (event) => {
  const target = event.target.closest("[data-action]");
  if (!target) return;

  try {
    if (target.dataset.action === "task-status") {
      await api(`/api/tasks/${target.dataset.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: target.value })
      });
      await loadAppData(state.selectedProjectId);
    }

    if (target.dataset.action === "member-role") {
      await api(`/api/projects/${state.selectedProjectId}/members/${target.dataset.id}`, {
        method: "PATCH",
        body: JSON.stringify({ role: target.value })
      });
      await loadAppData(state.selectedProjectId);
    }
  } catch (error) {
    setError(error.message);
  }
});

document.addEventListener("submit", async (event) => {
  const form = event.target.closest("[data-form]");
  if (!form) return;

  event.preventDefault();
  state.error = "";
  const values = Object.fromEntries(new FormData(form).entries());

  try {
    if (form.dataset.form === "login" || form.dataset.form === "signup") {
      const endpoint = form.dataset.form === "login" ? "/api/auth/login" : "/api/auth/signup";
      const data = await api(endpoint, {
        method: "POST",
        body: JSON.stringify(values)
      });
      saveSession(data);
      await loadAppData();
      return;
    }

    if (form.dataset.form === "project") {
      const data = await api("/api/projects", {
        method: "POST",
        body: JSON.stringify(values)
      });
      form.reset();
      await loadAppData(data.project.id);
      return;
    }

    if (form.dataset.form === "project-settings") {
      await api(`/api/projects/${state.selectedProjectId}`, {
        method: "PATCH",
        body: JSON.stringify(values)
      });
      await loadAppData(state.selectedProjectId);
      return;
    }

    if (form.dataset.form === "member") {
      await api(`/api/projects/${state.selectedProjectId}/members`, {
        method: "POST",
        body: JSON.stringify(values)
      });
      form.reset();
      await loadAppData(state.selectedProjectId);
      return;
    }

    if (form.dataset.form === "task") {
      await api(`/api/projects/${state.selectedProjectId}/tasks`, {
        method: "POST",
        body: JSON.stringify({
          ...values,
          assigneeId: values.assigneeId ? Number(values.assigneeId) : null
        })
      });
      form.reset();
      await loadAppData(state.selectedProjectId);
    }
  } catch (error) {
    setError(error.message);
  }
});

boot();
