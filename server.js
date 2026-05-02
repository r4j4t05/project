const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const PORT = Number(process.env.PORT || 3000);
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7;
const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-change-this-before-production";
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, "teamtask.sqlite");
const PUBLIC_DIR = path.join(__dirname, "public");

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA foreign_keys = ON;");
db.exec("PRAGMA journal_mode = WAL;");

class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function todayPlus(days) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT,
      owner_id INTEGER NOT NULL,
      due_date TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS memberships (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
      joined_at TEXT NOT NULL,
      UNIQUE (project_id, user_id),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      assignee_id INTEGER,
      status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done')),
      priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
      due_date TEXT,
      created_by INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (assignee_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships(user_id);
    CREATE INDEX IF NOT EXISTS idx_memberships_project ON memberships(project_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON tasks(due_date);
  `);
}

function seedDemoData() {
  if (process.env.SEED_DEMO === "false") return;

  const existing = db.prepare("SELECT COUNT(*) AS count FROM users").get();
  if (existing.count > 0) return;

  const createdAt = nowIso();
  const adminPassword = hashPassword("Password123");
  const memberPassword = hashPassword("Password123");

  withTransaction(() => {
    const admin = db
      .prepare("INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)")
      .run("Demo Admin", "admin@example.com", adminPassword, createdAt);
    const member = db
      .prepare("INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)")
      .run("Demo Member", "member@example.com", memberPassword, createdAt);

    const project = db
      .prepare(
        "INSERT INTO projects (name, description, owner_id, due_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .run(
        "Launch Sprint",
        "Prepare the product dashboard, API, and submission assets.",
        Number(admin.lastInsertRowid),
        todayPlus(10),
        createdAt,
        createdAt
      );

    const projectId = Number(project.lastInsertRowid);
    const adminId = Number(admin.lastInsertRowid);
    const memberId = Number(member.lastInsertRowid);

    db.prepare("INSERT INTO memberships (project_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)")
      .run(projectId, adminId, "admin", createdAt);
    db.prepare("INSERT INTO memberships (project_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)")
      .run(projectId, memberId, "member", createdAt);

    const insertTask = db.prepare(`
      INSERT INTO tasks
        (project_id, title, description, assignee_id, status, priority, due_date, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertTask.run(
      projectId,
      "Connect authentication flow",
      "Signup, login, secure password hashing, and signed tokens.",
      adminId,
      "done",
      "high",
      todayPlus(-2),
      adminId,
      createdAt,
      createdAt
    );
    insertTask.run(
      projectId,
      "Design task dashboard",
      "Show task status, due dates, overdue work, and role badges.",
      memberId,
      "in_progress",
      "medium",
      todayPlus(2),
      adminId,
      createdAt,
      createdAt
    );
    insertTask.run(
      projectId,
      "Record demo video",
      "Capture a 2-5 minute walkthrough for the assignment submission.",
      memberId,
      "todo",
      "high",
      todayPlus(-1),
      adminId,
      createdAt,
      createdAt
    );
  });
}

function withTransaction(work) {
  db.exec("BEGIN");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function validateEmail(email) {
  const normalized = normalizeEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new ApiError(400, "Enter a valid email address.");
  }
  return normalized;
}

function validateRequiredString(value, field, maxLength = 160) {
  const text = String(value || "").trim();
  if (!text) throw new ApiError(400, `${field} is required.`);
  if (text.length > maxLength) throw new ApiError(400, `${field} must be ${maxLength} characters or fewer.`);
  return text;
}

function optionalString(value, maxLength = 1000) {
  const text = String(value || "").trim();
  if (!text) return null;
  if (text.length > maxLength) throw new ApiError(400, `Text must be ${maxLength} characters or fewer.`);
  return text;
}

function validateDate(value, field) {
  if (value === undefined || value === null || value === "") return null;
  const text = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new ApiError(400, `${field} must be a YYYY-MM-DD date.`);

  const date = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    throw new ApiError(400, `${field} must be a real date.`);
  }

  return text;
}

function validateRole(role) {
  if (!["admin", "member"].includes(role)) throw new ApiError(400, "Role must be admin or member.");
  return role;
}

function validateStatus(status) {
  if (!["todo", "in_progress", "done"].includes(status)) {
    throw new ApiError(400, "Status must be todo, in_progress, or done.");
  }
  return status;
}

function validatePriority(priority) {
  if (!["low", "medium", "high"].includes(priority)) throw new ApiError(400, "Priority must be low, medium, or high.");
  return priority;
}

function hashPassword(password) {
  const text = String(password || "");
  if (text.length < 8) throw new ApiError(400, "Password must be at least 8 characters.");

  const salt = crypto.randomBytes(16).toString("base64url");
  const hash = crypto.scryptSync(text, salt, 64).toString("base64url");
  return `scrypt:${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  const [scheme, salt, hash] = String(storedHash || "").split(":");
  if (scheme !== "scrypt" || !salt || !hash) return false;

  const actual = crypto.scryptSync(String(password || ""), salt, 64);
  const expected = Buffer.from(hash, "base64url");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function signToken(userId) {
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS
    })
  ).toString("base64url");
  const signature = crypto.createHmac("sha256", JWT_SECRET).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function verifyToken(token) {
  const [payload, signature] = String(token || "").split(".");
  if (!payload || !signature) throw new ApiError(401, "Authentication is required.");

  const expected = crypto.createHmac("sha256", JWT_SECRET).update(payload).digest("base64url");
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) {
    throw new ApiError(401, "Invalid authentication token.");
  }

  let data;
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    throw new ApiError(401, "Invalid authentication token.");
  }

  if (!data.sub || !data.exp || data.exp < Math.floor(Date.now() / 1000)) {
    throw new ApiError(401, "Authentication token expired.");
  }

  return data;
}

function sanitizeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.created_at || user.createdAt
  };
}

function getUserById(userId) {
  return db.prepare("SELECT id, name, email, password_hash, created_at FROM users WHERE id = ?").get(userId);
}

function requireAuth(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const payload = verifyToken(token);
  const user = getUserById(payload.sub);
  if (!user) throw new ApiError(401, "User account no longer exists.");
  return user;
}

function numericId(value, field = "id") {
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1) throw new ApiError(400, `${field} must be a valid id.`);
  return id;
}

function getMembership(projectId, userId) {
  return db
    .prepare(
      "SELECT id, project_id AS projectId, user_id AS userId, role FROM memberships WHERE project_id = ? AND user_id = ?"
    )
    .get(projectId, userId);
}

function requireProjectMember(projectId, userId) {
  const membership = getMembership(projectId, userId);
  if (!membership) throw new ApiError(403, "You are not a member of this project.");
  return membership;
}

function requireProjectAdmin(projectId, userId) {
  const membership = requireProjectMember(projectId, userId);
  if (membership.role !== "admin") throw new ApiError(403, "Only project admins can do that.");
  return membership;
}

function getProjectOr404(projectId) {
  const project = db
    .prepare(
      `SELECT p.id, p.name, p.description, p.owner_id AS ownerId, p.due_date AS dueDate,
              p.created_at AS createdAt, p.updated_at AS updatedAt,
              u.name AS ownerName, u.email AS ownerEmail
       FROM projects p
       JOIN users u ON u.id = p.owner_id
       WHERE p.id = ?`
    )
    .get(projectId);
  if (!project) throw new ApiError(404, "Project not found.");
  return project;
}

function getTaskOr404(taskId) {
  const task = db
    .prepare(
      `SELECT id, project_id AS projectId, title, description, assignee_id AS assigneeId,
              status, priority, due_date AS dueDate, created_by AS createdBy,
              created_at AS createdAt, updated_at AS updatedAt
       FROM tasks
       WHERE id = ?`
    )
    .get(taskId);
  if (!task) throw new ApiError(404, "Task not found.");
  return task;
}

function assertAssigneeIsProjectMember(projectId, assigneeId) {
  if (!assigneeId) return null;
  const id = numericId(assigneeId, "assigneeId");
  const membership = getMembership(projectId, id);
  if (!membership) throw new ApiError(400, "Assignee must be a member of the project.");
  return id;
}

function projectStats(projectId) {
  const stats = db
    .prepare(
      `SELECT
          COUNT(*) AS totalTasks,
          COALESCE(SUM(CASE WHEN status = 'todo' THEN 1 ELSE 0 END), 0) AS todoTasks,
          COALESCE(SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END), 0) AS inProgressTasks,
          COALESCE(SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END), 0) AS doneTasks,
          COALESCE(SUM(CASE WHEN due_date IS NOT NULL AND due_date < date('now') AND status != 'done' THEN 1 ELSE 0 END), 0) AS overdueTasks
       FROM tasks
       WHERE project_id = ?`
    )
    .get(projectId);

  return {
    ...stats,
    completionRate: stats.totalTasks ? Math.round((stats.doneTasks / stats.totalTasks) * 100) : 0
  };
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new ApiError(413, "Request body is too large.");
    chunks.push(chunk);
  }

  if (!chunks.length) return {};

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ApiError(400, "Request body must be valid JSON.");
  }
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS"
  });
  res.end(JSON.stringify(data));
}

function sendError(res, error) {
  const status = error instanceof ApiError ? error.status : 500;
  const message = error instanceof ApiError ? error.message : "Something went wrong.";
  if (!(error instanceof ApiError)) console.error(error);
  sendJson(res, status, { error: message, details: error.details || null });
}

const routes = [];

function route(method, pattern, handler) {
  routes.push({
    method,
    pattern,
    parts: pattern.split("/").filter(Boolean),
    handler
  });
}

function matchRoute(routeParts, pathParts) {
  if (routeParts.length !== pathParts.length) return null;

  const params = {};
  for (let i = 0; i < routeParts.length; i += 1) {
    const routePart = routeParts[i];
    const pathPart = pathParts[i];
    if (routePart.startsWith(":")) {
      params[routePart.slice(1)] = decodeURIComponent(pathPart);
    } else if (routePart !== pathPart) {
      return null;
    }
  }

  return params;
}

route("POST", "/api/auth/signup", async (req, res) => {
  const body = await readJsonBody(req);
  const name = validateRequiredString(body.name, "Name", 80);
  const email = validateEmail(body.email);
  const passwordHash = hashPassword(body.password);
  const createdAt = nowIso();

  let result;
  try {
    result = db
      .prepare("INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)")
      .run(name, email, passwordHash, createdAt);
  } catch (error) {
    if (String(error.message).includes("UNIQUE")) throw new ApiError(409, "An account with this email already exists.");
    throw error;
  }

  const user = getUserById(Number(result.lastInsertRowid));
  sendJson(res, 201, { user: sanitizeUser(user), token: signToken(user.id) });
});

route("POST", "/api/auth/login", async (req, res) => {
  const body = await readJsonBody(req);
  const email = validateEmail(body.email);
  const password = String(body.password || "");
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);

  if (!user || !verifyPassword(password, user.password_hash)) {
    throw new ApiError(401, "Email or password is incorrect.");
  }

  sendJson(res, 200, { user: sanitizeUser(user), token: signToken(user.id) });
});

route("GET", "/api/auth/me", async (req, res) => {
  const user = requireAuth(req);
  sendJson(res, 200, { user: sanitizeUser(user) });
});

route("GET", "/api/users", async (req, res) => {
  requireAuth(req);
  const users = db
    .prepare("SELECT id, name, email, created_at AS createdAt FROM users ORDER BY name COLLATE NOCASE ASC")
    .all();
  sendJson(res, 200, { users });
});

route("GET", "/api/dashboard", async (req, res) => {
  const user = requireAuth(req);

  const stats = db
    .prepare(
      `SELECT
          COUNT(DISTINCT p.id) AS projectCount,
          COUNT(t.id) AS totalTasks,
          COALESCE(SUM(CASE WHEN t.assignee_id = ? THEN 1 ELSE 0 END), 0) AS assignedToMe,
          COALESCE(SUM(CASE WHEN t.status = 'done' THEN 1 ELSE 0 END), 0) AS doneTasks,
          COALESCE(SUM(CASE WHEN t.due_date IS NOT NULL AND t.due_date < date('now') AND t.status != 'done' THEN 1 ELSE 0 END), 0) AS overdueTasks
       FROM memberships m
       JOIN projects p ON p.id = m.project_id
       LEFT JOIN tasks t ON t.project_id = p.id
       WHERE m.user_id = ?`
    )
    .get(user.id, user.id);

  const statusRows = db
    .prepare(
      `SELECT t.status, COUNT(*) AS count
       FROM memberships m
       JOIN tasks t ON t.project_id = m.project_id
       WHERE m.user_id = ?
       GROUP BY t.status`
    )
    .all(user.id);
  const statusCounts = { todo: 0, in_progress: 0, done: 0 };
  for (const row of statusRows) statusCounts[row.status] = row.count;

  const dueSoon = db
    .prepare(
      `SELECT t.id, t.title, t.status, t.priority, t.due_date AS dueDate,
              p.id AS projectId, p.name AS projectName,
              u.name AS assigneeName
       FROM memberships m
       JOIN tasks t ON t.project_id = m.project_id
       JOIN projects p ON p.id = t.project_id
       LEFT JOIN users u ON u.id = t.assignee_id
       WHERE m.user_id = ?
         AND t.due_date IS NOT NULL
         AND t.status != 'done'
         AND t.due_date <= date('now', '+7 day')
       ORDER BY t.due_date ASC
       LIMIT 8`
    )
    .all(user.id);

  sendJson(res, 200, {
    stats: {
      ...stats,
      completionRate: stats.totalTasks ? Math.round((stats.doneTasks / stats.totalTasks) * 100) : 0
    },
    statusCounts,
    dueSoon
  });
});

route("GET", "/api/projects", async (req, res) => {
  const user = requireAuth(req);
  const projects = db
    .prepare(
      `SELECT
          p.id, p.name, p.description, p.owner_id AS ownerId, p.due_date AS dueDate,
          p.created_at AS createdAt, p.updated_at AS updatedAt,
          m.role AS currentUserRole,
          owner.name AS ownerName,
          COUNT(t.id) AS totalTasks,
          COALESCE(SUM(CASE WHEN t.status = 'todo' THEN 1 ELSE 0 END), 0) AS todoTasks,
          COALESCE(SUM(CASE WHEN t.status = 'in_progress' THEN 1 ELSE 0 END), 0) AS inProgressTasks,
          COALESCE(SUM(CASE WHEN t.status = 'done' THEN 1 ELSE 0 END), 0) AS doneTasks,
          COALESCE(SUM(CASE WHEN t.due_date IS NOT NULL AND t.due_date < date('now') AND t.status != 'done' THEN 1 ELSE 0 END), 0) AS overdueTasks
       FROM memberships m
       JOIN projects p ON p.id = m.project_id
       JOIN users owner ON owner.id = p.owner_id
       LEFT JOIN tasks t ON t.project_id = p.id
       WHERE m.user_id = ?
       GROUP BY p.id
       ORDER BY p.updated_at DESC`
    )
    .all(user.id)
    .map((project) => ({
      ...project,
      completionRate: project.totalTasks ? Math.round((project.doneTasks / project.totalTasks) * 100) : 0
    }));

  sendJson(res, 200, { projects });
});

route("POST", "/api/projects", async (req, res) => {
  const user = requireAuth(req);
  const body = await readJsonBody(req);
  const name = validateRequiredString(body.name, "Project name", 120);
  const description = optionalString(body.description, 1000);
  const dueDate = validateDate(body.dueDate, "Project due date");
  const createdAt = nowIso();

  const projectId = withTransaction(() => {
    const result = db
      .prepare(
        "INSERT INTO projects (name, description, owner_id, due_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .run(name, description, user.id, dueDate, createdAt, createdAt);
    const id = Number(result.lastInsertRowid);
    db.prepare("INSERT INTO memberships (project_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)")
      .run(id, user.id, "admin", createdAt);
    return id;
  });

  sendJson(res, 201, { project: getProjectDetails(projectId, user.id) });
});

route("GET", "/api/projects/:id", async (req, res, params) => {
  const user = requireAuth(req);
  const projectId = numericId(params.id);
  sendJson(res, 200, { project: getProjectDetails(projectId, user.id) });
});

route("PATCH", "/api/projects/:id", async (req, res, params) => {
  const user = requireAuth(req);
  const projectId = numericId(params.id);
  requireProjectAdmin(projectId, user.id);
  const body = await readJsonBody(req);

  const name = validateRequiredString(body.name, "Project name", 120);
  const description = optionalString(body.description, 1000);
  const dueDate = validateDate(body.dueDate, "Project due date");
  db.prepare("UPDATE projects SET name = ?, description = ?, due_date = ?, updated_at = ? WHERE id = ?")
    .run(name, description, dueDate, nowIso(), projectId);

  sendJson(res, 200, { project: getProjectDetails(projectId, user.id) });
});

route("DELETE", "/api/projects/:id", async (req, res, params) => {
  const user = requireAuth(req);
  const projectId = numericId(params.id);
  requireProjectAdmin(projectId, user.id);
  db.prepare("DELETE FROM projects WHERE id = ?").run(projectId);
  sendJson(res, 200, { ok: true });
});

route("POST", "/api/projects/:id/members", async (req, res, params) => {
  const user = requireAuth(req);
  const projectId = numericId(params.id);
  requireProjectAdmin(projectId, user.id);
  const body = await readJsonBody(req);
  const role = validateRole(body.role || "member");
  const email = validateEmail(body.email);
  const target = db.prepare("SELECT id FROM users WHERE email = ?").get(email);

  if (!target) throw new ApiError(404, "That user must sign up before they can be added.");

  const joinedAt = nowIso();
  db.prepare(
    `INSERT INTO memberships (project_id, user_id, role, joined_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(project_id, user_id) DO UPDATE SET role = excluded.role`
  ).run(projectId, target.id, role, joinedAt);
  db.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(joinedAt, projectId);

  sendJson(res, 200, { project: getProjectDetails(projectId, user.id) });
});

route("PATCH", "/api/projects/:id/members/:userId", async (req, res, params) => {
  const user = requireAuth(req);
  const projectId = numericId(params.id);
  const targetUserId = numericId(params.userId, "userId");
  requireProjectAdmin(projectId, user.id);
  const project = getProjectOr404(projectId);
  if (project.ownerId === targetUserId) throw new ApiError(400, "The project owner must stay an admin.");

  const body = await readJsonBody(req);
  const role = validateRole(body.role);
  const result = db
    .prepare("UPDATE memberships SET role = ? WHERE project_id = ? AND user_id = ?")
    .run(role, projectId, targetUserId);
  if (!result.changes) throw new ApiError(404, "Project member not found.");

  sendJson(res, 200, { project: getProjectDetails(projectId, user.id) });
});

route("DELETE", "/api/projects/:id/members/:userId", async (req, res, params) => {
  const user = requireAuth(req);
  const projectId = numericId(params.id);
  const targetUserId = numericId(params.userId, "userId");
  requireProjectAdmin(projectId, user.id);
  const project = getProjectOr404(projectId);
  if (project.ownerId === targetUserId) throw new ApiError(400, "The project owner cannot be removed.");

  const result = db.prepare("DELETE FROM memberships WHERE project_id = ? AND user_id = ?").run(projectId, targetUserId);
  if (!result.changes) throw new ApiError(404, "Project member not found.");
  db.prepare("UPDATE tasks SET assignee_id = NULL, updated_at = ? WHERE project_id = ? AND assignee_id = ?")
    .run(nowIso(), projectId, targetUserId);

  sendJson(res, 200, { project: getProjectDetails(projectId, user.id) });
});

route("POST", "/api/projects/:id/tasks", async (req, res, params) => {
  const user = requireAuth(req);
  const projectId = numericId(params.id);
  requireProjectAdmin(projectId, user.id);
  const body = await readJsonBody(req);
  const title = validateRequiredString(body.title, "Task title", 160);
  const description = optionalString(body.description, 1000);
  const assigneeId = assertAssigneeIsProjectMember(projectId, body.assigneeId);
  const status = validateStatus(body.status || "todo");
  const priority = validatePriority(body.priority || "medium");
  const dueDate = validateDate(body.dueDate, "Task due date");
  const createdAt = nowIso();

  db.prepare(
    `INSERT INTO tasks
      (project_id, title, description, assignee_id, status, priority, due_date, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(projectId, title, description, assigneeId, status, priority, dueDate, user.id, createdAt, createdAt);
  db.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(createdAt, projectId);

  sendJson(res, 201, { project: getProjectDetails(projectId, user.id) });
});

route("PATCH", "/api/tasks/:id", async (req, res, params) => {
  const user = requireAuth(req);
  const taskId = numericId(params.id);
  const task = getTaskOr404(taskId);
  const membership = requireProjectMember(task.projectId, user.id);
  const body = await readJsonBody(req);
  const now = nowIso();

  if (membership.role !== "admin") {
    const fields = Object.keys(body);
    if (task.assigneeId !== user.id || fields.some((field) => field !== "status")) {
      throw new ApiError(403, "Members can only update the status of tasks assigned to them.");
    }
    const status = validateStatus(body.status);
    db.prepare("UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?").run(status, now, taskId);
    db.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(now, task.projectId);
    sendJson(res, 200, { project: getProjectDetails(task.projectId, user.id) });
    return;
  }

  const updates = {
    title: body.title !== undefined ? validateRequiredString(body.title, "Task title", 160) : task.title,
    description: body.description !== undefined ? optionalString(body.description, 1000) : task.description,
    assigneeId: body.assigneeId !== undefined ? assertAssigneeIsProjectMember(task.projectId, body.assigneeId) : task.assigneeId,
    status: body.status !== undefined ? validateStatus(body.status) : task.status,
    priority: body.priority !== undefined ? validatePriority(body.priority) : task.priority,
    dueDate: body.dueDate !== undefined ? validateDate(body.dueDate, "Task due date") : task.dueDate
  };

  db.prepare(
    `UPDATE tasks
     SET title = ?, description = ?, assignee_id = ?, status = ?, priority = ?, due_date = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    updates.title,
    updates.description,
    updates.assigneeId,
    updates.status,
    updates.priority,
    updates.dueDate,
    now,
    taskId
  );
  db.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(now, task.projectId);
  sendJson(res, 200, { project: getProjectDetails(task.projectId, user.id) });
});

route("DELETE", "/api/tasks/:id", async (req, res, params) => {
  const user = requireAuth(req);
  const taskId = numericId(params.id);
  const task = getTaskOr404(taskId);
  requireProjectAdmin(task.projectId, user.id);
  db.prepare("DELETE FROM tasks WHERE id = ?").run(taskId);
  db.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(nowIso(), task.projectId);
  sendJson(res, 200, { project: getProjectDetails(task.projectId, user.id) });
});

function getProjectDetails(projectId, userId) {
  const membership = requireProjectMember(projectId, userId);
  const project = getProjectOr404(projectId);

  const members = db
    .prepare(
      `SELECT u.id, u.name, u.email, m.role, m.joined_at AS joinedAt,
              CASE WHEN p.owner_id = u.id THEN 1 ELSE 0 END AS isOwner
       FROM memberships m
       JOIN users u ON u.id = m.user_id
       JOIN projects p ON p.id = m.project_id
       WHERE m.project_id = ?
       ORDER BY m.role ASC, u.name COLLATE NOCASE ASC`
    )
    .all(projectId);

  const tasks = db
    .prepare(
      `SELECT t.id, t.title, t.description, t.assignee_id AS assigneeId,
              t.status, t.priority, t.due_date AS dueDate,
              t.created_by AS createdBy, t.created_at AS createdAt, t.updated_at AS updatedAt,
              assignee.name AS assigneeName, assignee.email AS assigneeEmail,
              creator.name AS creatorName,
              CASE WHEN t.due_date IS NOT NULL AND t.due_date < date('now') AND t.status != 'done' THEN 1 ELSE 0 END AS isOverdue
       FROM tasks t
       LEFT JOIN users assignee ON assignee.id = t.assignee_id
       JOIN users creator ON creator.id = t.created_by
       WHERE t.project_id = ?
       ORDER BY
         CASE t.status WHEN 'todo' THEN 1 WHEN 'in_progress' THEN 2 ELSE 3 END,
         t.due_date IS NULL,
         t.due_date ASC,
         t.created_at DESC`
    )
    .all(projectId);

  return {
    ...project,
    currentUserRole: membership.role,
    stats: projectStats(projectId),
    members,
    tasks
  };
}

async function handleApi(req, res, pathname) {
  if (req.method === "OPTIONS") {
    sendJson(res, 204, {});
    return;
  }

  const pathParts = pathname.split("/").filter(Boolean);

  for (const candidate of routes) {
    if (candidate.method !== req.method) continue;
    const params = matchRoute(candidate.parts, pathParts);
    if (!params) continue;
    await candidate.handler(req, res, params);
    return;
  }

  throw new ApiError(404, "API route not found.");
}

function contentTypeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return (
    {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".svg": "image/svg+xml"
    }[ext] || "application/octet-stream"
  );
}

function serveStatic(req, res, pathname) {
  const requested = pathname === "/" ? "/index.html" : pathname;
  const decoded = decodeURIComponent(requested);
  const safePath = path.normalize(decoded).replace(/^(\.\.[/\\])+/, "");
  let filePath = path.join(PUBLIC_DIR, safePath);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(PUBLIC_DIR, "index.html");
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    res.writeHead(200, { "Content-Type": contentTypeFor(filePath) });
    res.end(data);
  });
}

initDatabase();
seedDemoData();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url.pathname);
      return;
    }
    serveStatic(req, res, url.pathname);
  } catch (error) {
    sendError(res, error);
  }
});

server.listen(PORT, () => {
  console.log(`Team Task Manager running at http://localhost:${PORT}`);
});
