# Zidwellness backend

Express and MongoDB API for `zidwellness-frontend`. In development, Node 24 or later runs the TypeScript directly. For production, `pnpm build` compiles it to JavaScript in `dist`.

```sh
pnpm install
cp .env.example .env   # first time only: set your own MONGO_PASSWORD (twice) and INTERNAL_API_KEY
pnpm db:up             # MongoDB in Docker
pnpm seed:settings     # sample prices and company details, if none are saved yet
pnpm seed              # demo accounts; run again to reset them
pnpm dev               # http://localhost:4000
pnpm test              # uses its own temporary database
pnpm typecheck
```

To run the production build:

```sh
pnpm build             # compiles src to dist
pnpm start             # runs dist/server.js, so build first
```

MongoDB keeps the username and password it was first started with. Changing them in `.env` later does not change the database.

## Demo accounts

The password for all three is `Demo1234`.

| Email | Who |
| --- | --- |
| `adaeze.okafor@example.com` | Member with an active plan |
| `ngozi.setup@example.com` | Professional part-way through setup |
| `ngozi.eze@example.com` | Professional who is live. Her booking request expires after 14 minutes; seed again for a new one. |

## Endpoints

Served from the root, e.g. `http://localhost:4000/health`. Request and response shapes are in `src/contract.ts`, which is identical to `src/api/contract.ts` in the frontend: change both together.

| Endpoint | What it does |
| --- | --- |
| `GET /health` | Checks the API and database |
| `POST /auth/signup`, `/auth/login`, `/auth/logout` · `GET /auth/me` | Accounts and sessions |
| `GET`, `PATCH /onboarding` | Saved onboarding choices |
| `POST /plans` · `GET /plans/current` | Request a plan, and follow its status |
| `PATCH /auth/me` · `PUT /auth/password` · `POST /auth/forgot-password`, `/auth/reset-password` | Account details and passwords |
| `PUT /plans/current/frequency`, `/payment`, `/recurring` | How a member contributes |
| `POST`, `DELETE /plans/current/change` | Ask for another plan, or withdraw the request |
| `GET`, `POST /contributions` | History, and starting a contribution |
| `GET`, `POST /beneficiaries` · `PUT`, `DELETE /beneficiaries/:id` | People on the plan |
| `GET /cards` · `GET /cards/:token` | Health cards, and the public check behind the QR code |
| `GET`, `POST /claims` | Claims |
| `GET`, `POST /groups` · `POST /groups/invite-code`, `/groups/:id/leave` · `DELETE /groups/members/:id` | Group health |
| `GET /invites/:code` · `POST /invites/:code/join` | Group invites (viewing is public) |
| `GET /notifications` · `POST /notifications/read` | Notifications |
| `GET`, `POST /support` · `POST /contact` | Support, and the public contact form |
| `GET /dashboard` | Everything on the member dashboard |
| `GET /pro/setup` · `PUT /pro/category` | Setup progress, and category (which creates the professional profile) |
| `GET /pro/documents` · `POST /pro/documents/:type` | Verification documents (`file` as multipart form data) |
| `GET`, `POST`, `PUT /pro/services` | List, add, and switch services on or off |
| `GET`, `PUT /pro/availability` | Weekly availability |
| `GET /pro/home` · `PUT /pro/online` | Today's screen, and the Online switch |
| `GET`, `PUT /pro/profile` · `GET`, `POST /pro/photo` | Public profile and photo |
| `PUT /pro/travel` · `GET`, `POST /pro/time-off` · `DELETE /pro/time-off/:id` | Travel zones and time off |
| `GET /pro/payout-account` | Payout account, and the link to the provider's form |
| `GET /pro/bookings` · `GET`, `POST /pro/bookings/:id/messages` | All bookings, and messages with a customer |
| `GET /pro/reviews/all` · `PUT /pro/reviews/:id/reply` | All reviews, and replies |
| `GET /pro/bookings/:id` · `POST .../accept`, `.../decline`, `.../advance` | Bookings |
| `GET /pro/earnings` · `GET /pro/reviews` | Earnings and reviews |

### Internal endpoints

These stand in for systems that do not exist yet. Send the `INTERNAL_API_KEY` value in an `x-internal-key` header. They are off when the key is empty.

| Endpoint | Stands in for |
| --- | --- |
| `POST /internal/plans/:id/payment` `{ "status": "successful" }` or `"failed"` | Payment provider |
| `POST /internal/plans/:id/enrolment` | HMO partner |
| `PUT /internal/professionals/:id/documents/:type` `{ "status": "verified" }` or `"rejected"` | Document checks |
| `POST /internal/plans/:id/change` `{ "status": "approved" }` or `"declined"` | HMO partner, for a change of plan |
| `POST /internal/beneficiaries/:id/enrolment` | HMO partner |
| `POST /internal/claims/:id/decision` `{ "status": "approved" }` or `"declined"` | HMO partner |
| `GET /internal/support` · `POST /internal/support/:id/reply` `{ "reply": "..." }` | Support team |
| `PUT /internal/professionals/:id/payout-account` `{ "bank", "last4" }` | Payment provider's secure form |
| `POST /internal/bookings/:id/messages`, `/review` | Find Care customer app |
| `POST /internal/bookings` | Find Care customer app |
| `POST /internal/payouts/:id/paid` | Payouts |

## Email

Password reset links are emailed when `SMTP_URL` is set. While it is empty, development prints them in this terminal. Set `APP_URL` to the address of the frontend. Replies to messages from the public contact form have to be emailed by hand.

## Business settings

Prices, commission, payout day, HMO partner, benefits, company and support details are kept in the database. The app reads them from `GET /settings`. Change them with the internal key. Only the fields you send change, and each one is replaced whole, so send every price when changing `planAmounts`:

```sh
curl -X PATCH http://localhost:4000/internal/settings \
  -H "x-internal-key: $INTERNAL_API_KEY" -H "content-type: application/json" \
  -d '{"commissionPercent": 12, "hmoPartner": "Your HMO partner", "sample": false}'
```

The fields are described by `BusinessSettings` in `src/contract.ts`, plus `payoutSetupUrl`. New prices and rates apply to new plans and bookings. Existing ones keep what they were agreed at, unless they had none.

`pnpm seed` and `pnpm seed:settings` add **made-up** values marked `"sample": true`. Production ignores them, so replace them all and set `sample` to `false` before launch.
