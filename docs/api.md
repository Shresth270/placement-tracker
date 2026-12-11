# Placement Tracker API (Phase 4: auth, roles, feed)

Base URL: `http://localhost:5000` locally, `https://placement-tracker-lq9r.onrender.com` on Render.
All bodies are JSON. Every error looks like `{ "error": "message" }`.

## Logging in

Routes marked 🔒 need the token from signup or login in a header:

```
Authorization: Bearer <token>
```

Tokens last 7 days. A missing, fake or expired token gets `401`; the frontend should then send the user to the login page.
A logged-in user without the right role gets `403`.

## Auth

### POST /api/auth/signup

```json
{ "name": "Shresth Pathak", "email": "firstname.lastname2024@vitstudent.ac.in", "password": "at least 8 chars" }
```

- Only `@vitstudent.ac.in` emails. Name 2–60 characters. Password 8 characters to 72 bytes.
- Every new account is a `student`; a `role` field in the body is ignored.
- `201` → `{ token, expiresIn: "7d", user }` · `400` bad input · `409` email already has an account

### POST /api/auth/login

```json
{ "email": "firstname.lastname2024@vitstudent.ac.in", "password": "..." }
```

- `200` → `{ token, expiresIn, user }` · `400` email or password missing · `401` "Invalid email or password" (same message whether the email or the password is wrong)

### GET /api/auth/me 🔒

- `200` → `{ user }`

The `user` object (never contains the password hash):

```json
{
  "id": "6b1b…", "name": "Shresth Pathak", "email": "…@vitstudent.ac.in", "role": "student",
  "regNo": "", "branch": "", "batch": null, "cgpa": null, "tenthPercent": null,
  "twelfthPercent": null, "activeBacklogs": 0, "skills": [], "createdAt": "2026-12-11T…Z"
}
```

## Feed

### GET /api/opportunities 🔒

| Param | Values | Default |
|---|---|---|
| `type` | `placement`, `internship`, `other` | all |
| `kind` | `registration`, `test`, `shortlist`, `result`, `info` | all |
| `q` | search text, matched in company and role (max 50 chars) | none |
| `batch` | a year like `2028`: items for that batch plus items that list no batch | all |
| `upcoming` | `true`: only items with a deadline or event date still ahead, soonest first | `false` |
| `status` | admins only: `published`, `review`, `rejected`, `expired`, `all` | `published` |
| `page` | 1, 2, 3 … | 1 |
| `limit` | 1–50 | 20 |

Two views:
- **latest** (default): newest mail first, sorted by `postedAt` (the date of the source mail).
- **upcoming** (`upcoming=true`): sorted by `nextDate`, the nearest deadline or event date that is still ahead.

`200` →

```json
{
  "view": "latest", "page": 1, "limit": 20, "total": 65, "totalPages": 4,
  "items": [
    {
      "_id": "6b1b2df6ef680b2593a8c3b5", "type": "internship", "kind": "test", "company": "Cisco",
      "role": "", "ctc": "", "stipend": "", "location": "own location",
      "deadline": null, "eventDate": "2026-07-11T13:30:00.000Z",
      "eligibility": { "minCgpa": null, "maxBacklogs": null, "branches": [], "batches": [2028] },
      "applyLink": "", "status": "published", "postedAt": "2026-07-05T09:12:00.000Z"
    }
  ]
}
```

In the upcoming view each item also has `nextDate`. Cards do not include `description`; open the detail route for it.
Errors: `400` bad parameter value or a parameter sent twice · `403` a student asking for a `status` other than `published`.

### GET /api/opportunities/:id 🔒

`200` →

```json
{
  "opportunity": {
    "…all card fields…": "",
    "description": "first 600 characters of the cleaned mail",
    "postedAt": "2026-06-20T05:00:00.000Z",
    "sourceMail": { "subject": "Cisco Summer Internship Registration - 2028 Batch", "date": "…", "attachments": ["JD.pdf"] },
    "createdAt": "…", "updatedAt": "…"
  },
  "related": [
    { "_id": "…", "type": "internship", "kind": "test", "company": "Cisco", "role": "", "deadline": null,
      "eventDate": "…", "status": "published", "postedAt": "…" }
  ]
}
```

- `related` = other opportunities from the same company (same `relatedKey`), oldest mail first, so it reads as a timeline: registration → test → shortlist → result. Up to 20.
- Admins also get `confidence`, `extractionMethod` and `relatedKey`, and can open items of any status.
- `400` invalid id · `404` not found (students also get 404 for items that are not published)

## Admin

### GET /api/admin/stats 🔒 admin only

`200` →

```json
{
  "users": { "student": 12, "admin": 1, "total": 13 },
  "opportunities": { "published": 65, "review": 15, "rejected": 0, "expired": 0, "total": 80 },
  "mails": { "new": 0, "extracted": 120, "needs_review": 15, "failed": 0, "ignored": 194, "total": 329 }
}
```

## Making an admin

There is no route for this on purpose. Sign up on the app, then run on your machine:

```
npm run make-admin -- firstname.lastname2024@vitstudent.ac.in
npm run make-admin -- firstname.lastname2024@vitstudent.ac.in --remove
```

The change works at once, without logging in again: the server reads the role from the database on every request.
