# Team Task Manager

A full-stack team task manager for creating projects, adding team members, assigning tasks, and tracking progress with project-level role-based access control.

## Features

- Authentication with signup and login
- Secure password hashing using Node `crypto.scrypt`
- Signed bearer tokens for protected REST APIs
- Project creation, editing, deletion, and progress tracking
- Team membership with Admin and Member roles
- Task creation, assignment, priority, due dates, and status tracking
- Dashboard for projects, tasks, assigned work, completion, and overdue tasks
- SQLite database with relationships and foreign keys
- Server-side validation and authorization checks

## Tech Stack

- Node.js 22
- Native Node HTTP server
- Native Node SQLite database
- HTML, CSS, and JavaScript frontend

## Demo Accounts

The app seeds demo data when the database is empty.

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@example.com` | `Password123` |
| Member | `member@example.com` | `Password123` |

Set `SEED_DEMO=false` to disable demo seeding.

## Local Setup

```bash
npm start
```

Open `http://localhost:3000`.

For development:

```bash
npm run dev
```

## REST API Summary

### Auth

- `POST /api/auth/signup`
- `POST /api/auth/login`
- `GET /api/auth/me`

### Dashboard

- `GET /api/dashboard`

### Users

- `GET /api/users`

### Projects

- `GET /api/projects`
- `POST /api/projects`
- `GET /api/projects/:id`
- `PATCH /api/projects/:id`
- `DELETE /api/projects/:id`

### Members

- `POST /api/projects/:id/members`
- `PATCH /api/projects/:id/members/:userId`
- `DELETE /api/projects/:id/members/:userId`

### Tasks

- `POST /api/projects/:id/tasks`
- `PATCH /api/tasks/:id`
- `DELETE /api/tasks/:id`

## Role-Based Access

- Project Admins can update projects, manage team members, create tasks, assign tasks, update any task, and delete tasks.
- Project Members can view projects they belong to and update the status of tasks assigned to them.
- The server validates access on every protected API route.

## Railway Deployment

1. Push this project to GitHub.
2. Create a new Railway project from the GitHub repository.
3. Add environment variables:
   - `JWT_SECRET`: a long random secret
   - `SEED_DEMO`: `true` for demo data or `false` for a clean production database
   - `DB_PATH`: `./data/teamtask.sqlite`
4. Deploy with the start command:

```bash
npm start
```

For persistent SQLite storage, attach a Railway volume and set `DB_PATH` to a path inside the mounted volume.

## Submission Checklist

- Live Railway URL
- GitHub repository URL
- README
- 2-5 minute demo video
