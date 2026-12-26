# Admin / verifier guide

Manual for the pdJ team using the verification dashboard at `/{lang}/admin`.
It covers what each screen does and the decisions behind it; the church protocol
itself (data model, copying rules, pastor bonus) is in
[church-registration.md](church-registration.md).

> Access is restricted to the wallets listed in
> `NEXT_PUBLIC_VERIFIER_WALLET` (comma-separated). The UI hides the dashboard
> for other wallets **and** every `/api/admin/*` route checks the same list
> server-side (`authenticateAdmin`), so the client-side check is only comfort.
> Route rules: [api-security.md](api-security.md).
>
> **`403 Access denied` has four causes** and the client sees the same answer for all of
> them: the request did not carry `?wallet=<address>` (the identity hint every panel call
> adds, `lib/admin-fetch.ts`), the session cookie does not belong to that wallet, the
> wallet is not in the list, or the list is empty in this build (`NEXT_PUBLIC_*` is baked
> at compile time, so editing `.env` needs `make prod`). Start the server with
> `DEBUG_AUTH=1` and each attempt logs which one it was — the address prefix only, never
> the list — e.g. `[admin-auth] 0x84272a6d… sin pista \`wallet\` en la petición`.
> To give a wallet access: add it to `NEXT_PUBLIC_VERIFIER_WALLET` and rebuild; anyone in
> that list can also **edit** users and churches, so remove it the same way.

## Dashboard (`/{lang}/admin`)

| Widget | Shows | Actions |
|---|---|---|
| **My Calendar** | Verifier availability, blocked slots and booked interviews (CalDAV/Radicale) | Block time, open an interview, delete a slot (✕, with a confirmation toast) |
| **Pending Verifications** | Users with a proposed interview date and no conducted date | Click a row to open the user modal |
| **Recent Users** | Last 20 users by `updated_at` | Click a row to open the user modal |
| **Recent Churches** | Last churches created | Click a row to open the church modal |
| **Premium Purchases** | Purchases per course (count, USDT, SLEARN, total) | Click a course to open the list of people **enrolled** (who bought it) |

Links at the bottom go to **All Users** (`/{lang}/admin/users`), **All
Churches** (`/{lang}/admin/churches`), **All Clusters**, **Issues to resolve**
and **Referral Graph** (`/{lang}/admin/referrals`).

## All Users (`/{lang}/admin/users`)

Table with ID, name (and email), WhatsApp, wallet, country, religion, church,
**Referred by** (`#id username`, from `referralrelationship`; dash when nobody
referred them), **Platform Score**, **Profile Score**, **In-App wallet** and actions
(`View Profile`, `Edit`, `Send USDT`). Platform Score is the same value as in the leaderboard
population (dash for users outside it); In-App wallet says **Yes** when the account
has signed in with the in-app wallet (from `userevent.event_data.wallet_source = 'in-app'`).
**Send USDT** opens the wallet panel on its **Send** tab with the user's oldest wallet as the
destination and **10% of the Platform Score rounded to whole USDT** as the amount (73.5 → 7,
37.51 → 4); it only pre-fills the form, the verifier still has to press Send and confirm in
the in-app wallet (and unlock it first if needed).
Every data column is **sortable server-side**: click a header to sort ascending and
click again to reverse (`sort=<column>&dir=asc|desc`; unknown columns are rejected);
the order is kept in the URL like the filters. Search looks in username, name, email, WhatsApp and wallet with a
300 ms debounce. The **Course**, **Country** and **Religion** selects filter the list
(R-#315): a course filter matches students with a premium purchase of that course or progress
in one of its guides, and the filters are kept in the URL so a course roster can be linked
directly (the **View enrolled** modal of Premium purchases links to `?courseId=<id>`). The
course options come from the admin-only `GET /api/admin/courses`, which also returns each
course's student count.

**Pagination is server-side** (`@pasosdejesus/m/pagination`, `m` R-#81): the page asks for
`pagina`/`limite` (50 rows) and the API counts and returns the page plus its metadata
(`from`–`to` / `total`, page `n` of `N`). Before, the API returned **every** user and the
browser cut the list, so the response grew with the table. A new search goes back to page 1,
and a page past the end is clamped to the last one. All Churches and Issues to resolve work
the same way.

## Oikos Map / Referral graph (`/{lang}/admin/referrals`)

The verifier can open the **complete referral graph** (`R-#324`, https://github.com/pasosdeJesus/learn.tg/issues/324):
users are nodes and `referralrelationship` edges show who referred whom. Both the
admin graph and the personal map use the same SVG component with a radial layout:
each connected component is drawn in concentric rings around its central node
(the user when present, otherwise the highest-degree node) and isolated users in
a compact grid; each branch gets its own angular sector, so the referred users of
a referred user fan out around their own referrer instead of around the center. The admin graph shows **only accounts and referral edges**: the
external contacts and private labels each user creates in their own Oikos Map are
not returned by the admin endpoint. Admin graph node labels show the person's
**name** (falling back to username when empty). In the admin graph nodes are shaded on a
gradient from **gray at profile score 0** to **vivid green at 100** (the legend
shows the scale); profile score **≥ 50** is considered verified and is shown in
the panel. The personal Oikos Map keeps its Pray/Care/Share/Disciple and
relationship-category colors and legend, and the
admin detail panel shows the node's profile score and verification status, plus
its name, WhatsApp and religion. Edges are drawn as **arrows** from the referrer
to the referred user (reciprocal pairs are offset so both arrows are visible). The
panel on the right has **Add relationship**: choose the relationship type
(`Referral` or `Oikos map`). For `Referral`, pick who refers (`Refers`) and the
referred user and save through `POST /api/admin/referrals/relationship` (same
`setReferrer` rules as the user modal: no self-referral, the referrer must not be
a newer account; the change is recorded in `verification_log` as
`update_referrer`). For `Oikos map`, pick the source and destination accounts and
its stage/relationship/alias/notes; it is saved as a non-referral edge owned by
the admin and shown in the **My Oikos map** view. You can also **drag from
the referrer node to the referred node**: a blue arrow follows the pointer, the
target node highlights, and releasing over another user creates the
`referrer → referred` relationship with the same rules. In the node detail, each
referral relationship involving the selected node has a **Remove** button
(`DELETE /api/admin/referrals/relationship`) to undo a relationship added by mistake
without opening the user modal. The node detail below shows
the node's id, links to its record in **All Users** and **Edit user** (`/{lang}/admin/user/{id}`). Filters: user id / root id,
country, religion, or search by username/name; a very large graph is truncated and the page says so.
The page also has a **My Oikos map / Mi Mapa Oikos** view: it loads the **viewing
verifier's own** Oikos map (`GET /api/admin/referrals/oikos`) — their self node, referral
neighborhood, private external contacts and labels/aliases — with the
Pray/Care/Share/Disciple colors and legend. There the verifier has the full Oikos map toolset for their own map: the
**Add relationship** card accepts both **Referral** and **Oikos map** types (from/to
accounts; Oikos adds stage, relationship, alias and notes) — stored as a non-referral
edge owned by the admin (`referral_oikos_relationship`) and also saving the
stage/category/alias/notes label of the destination account
(`POST /api/admin/referrals/oikos-relationship`). The selected user node panel lets the
admin update that label (`PUT /api/admin/referrals/oikos-label`), and each Oikos
relationship touching the selected node has a **Remove** button
(`DELETE /api/admin/referrals/oikos-relationship/[id]`). **Add contact** opens the same
kind of modal as the personal map (name, relationship, stage); the new external person
hangs from the focused node (user, contact or self) through
`POST /api/admin/referrals/oikos-contact`. Selecting an external contact lets the admin
edit its stage/relationship/notes (`PATCH /api/admin/referrals/oikos-contact/[id]`) or
delete it (`DELETE /api/admin/referrals/oikos-contact/[id]`). This does not expose other
users' private contacts or labels: the global graph endpoint still returns only accounts
and referral edges.

The same component is the **personal Oikos Map** at `/{lang}/referrals/graph`
(linked from `/{lang}/referrals` with «Ver mi Mapa Oikos»). It shows the user's
own node at the center with associated nodes in concentric rings, **who referred
them**, their own referred users and their private external contacts, with zoom
controls (`+`, `−`, `Reset`) and scrollbars. Each owner can also give a private
**Alias** to another account in their graph (alongside Relationship, Stage and
Notes); it is stored per owner and shown as the node label only in that owner's
map. The view starts focused on «yo»
(self), whose card has no Relationship/Stage/Notes fields. At the bottom of the
focused card are **Save** and **Add contact** (no Close button): the
latter saves and opens a modal (name, relationship, stage) whose title names the
focused person, so multi-level Oikos maps can be built by focusing another node
first. It is
available **only to Christian users**: the API requires
`usuario.religion_id = 2` (Cristianismo) and returns 403 otherwise; the page
shows an explanation and a link to the profile, and the link in `/referrals` is
hidden for non-Christian profiles. The admin graph keeps access via the verifier
wallet (`authenticateAdmin`).

## Reputation (`/{lang}/admin/reputation`)

Records and resolves **private** reputation evidence (R-#164 §2.4,
[church-directory.md](church-directory.md)). You enter a pastor's user id, a
reason (`dishonesty`, `sexual_abuse`, `zionism`, `other`), private notes and **at
least one file**; the evidence is stored privately and starts the private-first
process. A **different** verifier must resolve it (nobody is judge in their own
cause). What is **published** follows the process: a church appears in the
directory's "not recommended" section only after strong, unanswered evidence,
never with a crime label. Region type 2 churches are never published.

## The user modal (verification)

Opened from any user row or from a user id (`/{lang}/admin/user/{id}` is the
standalone page). A verifier viewing the public profile `/{lang}/user/{id}` also
gets an **Edit user** button that opens this same modal. It is the place where a
profile gets verified.

1. **Profile fields**: the public **display name** (`nusuario`, read-only — it is what
   the public profile and the leaderboard publish), the real name, email, WhatsApp,
   Telegram, country, religion, position on Israel/Gaza (shown **only for Christians**,
   like `/profile`), passport name and nationality.
2. **Church data depends on whether the church exists** (`usuario.church_id`):
   - **Church not in the `church` table yet**: the modal keeps the declared
     church name (*Place of Worship*) and the autocompleted town (*City of Place
     of Worship*), and shows the **pastor name and WhatsApp** (editable by the
     verifier) so you can contact the pastor. For a lead pastor or co-pastor it also shows the
     **registration number, the denomination and the registration document
     (editable by the verifier)**.
   - **Church already registered**: the modal shows the church's canonical
     **name, location, pastor and pastor WhatsApp** and hides the declaration.

   The church controls (items 3, 4 and 6) appear **only for Christians**
   (`usuario.religion_id = 2`, R-#281). For any other religion the modal hides
   *Assign Church*, *Church Role* and the yellow create panel; the place-of-worship
   declaration stays for everyone (it feeds the profile score).
3. **Assign Church** (`ChurchSelector`): pick the existing church of that
   community. Saving with a `church_id` copies the pastor's registration number,
   denomination and document to the church (only when the church is missing
   them), sets `church.pastor_id` and keeps the one-pastor-per-church rule
   (a second lead pastor gets a **409** with the current pastor's name).
4. **Create the church** (yellow panel): appears while no church is assigned and
   the declaration has a church name, a country and pastor data. It calls
   `POST /api/admin/churches` and assigns the new church; save the modal
   afterwards so the registration data is copied.
5. **Interviews**: proposed and conducted date/time (`datetime-local`).
6. **Church Role**: the user's `church_relationship` (`pastor`, `co_pastor`,
   `leader`, `member`). Selecting `pastor` reveals the registration block.
7. **Verified fields**: one checkbox per confirmable field. Checking one copies
   the user's own value into the `verified_*` column; that is what the profile
   score reads (rules in `lib/score-rules.ts`, the single source of truth):
   26 name, 24 country, 9 email, 9 WhatsApp/Telegram, 7 GoodDollar, 9 location,
   9 church/place of worship, 7 interview. The church is worth **9 points**
   (Christians: `church_id` + verified church role; others: verified place of
   worship). Saving recalculates the score (`recalculateProfileScore`).
8. **ID documents**: front and back photos (Sierra Leone). The registration
   document is shown in the pastor block above, and can be replaced or deleted there.
9. **Referrals** (`Referidos`, R-#163): shows the user's own **referral code** (the
   one others type to be referred by them; read-only, because it already travels in
   sent links) and **who referred them** (`#id username (name)`) or *none*. The
   field below accepts the referrer's **user id, username or referral code** (empty
   removes the referrer) to fix a wrong declaration; the same rules as the claim
   endpoint apply (no self-referral, the referrer must not be a newer account) and
   the change is recorded in `verification_log` as `update_referrer`. When that
   referrer already received rewards for this user, the modal says so: changing the
   referrer **does not move** what was already paid, only what comes next
   (`lib/referral-admin.ts`).
10. **Wallets and credentials** (`Billeteras y credenciales`, R-#265 and R-#325): shows
    the account's wallets and its minted SBTs (revoke/re-mint of a lost wallet in
    `doc/wallet-auth.md`). Under **Link in-app wallet** the verifier can enter a new
    in-app wallet address and confirm. The existing account is the **survivor**: its
    profile, profile score, verification flags, church data, privacy switches, progress,
    transactions, credentials and referrals are kept. If the address does not belong to
    any account it is added to this one; if it belongs to the temporary in-app account,
    that duplicate is absorbed and deleted only when it is unverified, is not a
    verifier and holds no value (same guard as R-#288), otherwise the action is refused
    with `409` and nothing changes. The action is recorded in `userevent` as
    `admin_wallet_link`.

## All Churches (`/{lang}/admin/churches`)

Table with ID, name, pastor, country, city, denomination and whether the
registration was verified. The church modal edits name, contact data, city,
denomination, **registration number** and the **registration document**
(view/upload/delete through
`/api/admin/church/{id}/registration-photo`), toggles
`registration_verified`, lists the members and soft-deletes the church.

Confirming `registration_verified` is what unlocks the **22 SLEARN pastor bonus**
(once per church; the conditions are in
[church-registration.md](church-registration.md) §4).

## All Clusters (`/{lang}/admin/clusters`)

Verifier view of the GD clusters (https://github.com/pasosdeJesus/learn.tg/issues/220
§5, updated by R-#299). The table lists ID, name, **public alias (slug)**, country,
initiator church, member count and **status** (pending / active / disbanded), with a
search box (name or alias) and two filters: status and country.

- **Edit** opens a dialog with the internal **name**, the public **alias (slug)** and the
  status (`PUT /api/admin/clusters/{id}`). Both `name` and `slug` are unique across
  learn.tg: the API answers **409** with `name_taken` or `slug_taken` (and, for an alias,
  a suffixed suggestion). The alias is what the public page `/{lang}/clusters/{slug}` and
  the ranking show; the **name is internal** and never published. A new alias is always an
  explicit choice here: it is not recomputed from the name (the initials are only the
  suggestion offered when the cluster is created).
- **Disband** applies the soft delete (`DELETE /api/admin/clusters/{id}`): the
  cluster leaves the public ranking and its history stays. A verifier can also
  disband: the auth model has no separate admin role, and `authenticateAdmin`
  only distinguishes verifiers (documented simplification in
  `gd-admin-clusters.ts`).
- Changes are recorded in `userevent` and `clustergd_history`.

**The cluster wallet is not set here.** `church.cluster_wallet` (the address the 10%
of GD purchases and guide scholarships is routed to) is configured by the **cluster
initiator** on the cluster page (`/{lang}/cluster`, the single private page since R-#299),
which recommends a multisig wallet shared by the cluster's pastors. The verifier can correct it
in the church modal (*Cluster wallet*) **while the cluster is `forming` and nobody approved it
yet**; from the initiator's approval (`wallet_fixed_at`) the API answers `409 gd_fields_locked` to
the initiator and to the verifier, and the church modal disables the field. A real emergency (a compromised wallet)
is solved by support, editing the database directly — never from the panel.

**The pastors approve the wallet, and that opens the fund.** In the *Cluster wallet* card, under
*Pastors approval for the cluster wallet* (phase `wallet` of
`GET|POST /api/cluster/[id]/approval`), the **initiator approves first** — that approval fixes the
address, and only then can the other two approve (`409 initiator_must_approve_first` otherwise).
With the third approval the cluster moves to `wallet_approved` and the cluster fund
starts existing — before that the 10% goes to the country fund and the Donate button does not
appear. Then the initiator uploads the fourth-year budget (`waiting_for_budget`) and the director's
offer (`waiting_for_pd_job_offer`), and the pastors approve the five data (phase `data`): with the
third approval the cluster becomes `requested`, which **is** the request to pdJ. The membership is
frozen from `wallet_approved` (`409 cluster_membership_locked`).

**Changing it with funds in it asks first.** The `ClusterFundsV2` fund is indexed by
the wallet address, so moving the wallet does not move the money: the old fund stays in
the old address, disappears from the ranking and cannot be released from the cluster
page. Both surfaces therefore answer **409 `cluster_wallet_has_funds`** when the current
wallet still holds funds; the cluster page and the church modal show a confirmation and
retry with `confirmMigrate: true`. The change is recorded in `clustergd_history` with
the amounts left behind, and the `userevent` carries `funds_left`.

### Presenting the cluster to Global Disciples

When the initiator requests the presentation (see
guide 6 of the GD course), the **GD** action appears for that cluster in
the table. The dialog shows a **suggested subject and body** (with a copy button) so you
can copy, paste, edit and send them from your own mail client to the GD contact you already
have — the app does not know or store that address; it also lets you mark the
email as **sent** and record **GD's answer** and the **email or channel to continue**; the initiator gets an in-app notification and sees the answer on
the cluster page. pdJ is not GD staff: it only asks for the nearest program director's
contact or the channel GD suggests.

The public ranking (`/{lang}/gdcluster/ranking`, Clusters tab) also shows the
status of each cluster, next to its alias and the fund columns, and each row links to the
public page `/{lang}/clusters/{slug}`.

The dialog only offers the transitions the flow allows (the list is in
`app/[lang]/admin/clusters/page.tsx`), so **"approved" is not a state**:

| From | You can move it to |
|---|---|
| `requested` | `under_review`, `returned` (with suggestions), `cancelled` |
| `under_review` | `returned`, `sent` |
| `returned` | `under_review`, `requested` (the initiator resubmits), `sent` |

`returned` unlocks the budget and the director offer again; the pastors approve once more and
the cluster comes back as `requested`. Sending the email is what makes it `sent`; the answer
from GD closes it as `answered`, and that also releases the cluster fund.

## Issues to resolve (`/{lang}/admin/solves`)

The dashboard widget **Issues to resolve** counts the open rows of `admin_solves`,
the queue the money routes fill when something fails **after** a transfer: the 10% of a
GD course or guide scholarship that could not be recorded in `transaction`
(`gd_cluster_ledger`) or could not be routed to the cluster fund (`gd_cluster_transfer`).
Until 2026-10-28 nothing read that table, so an unrecorded 10% was invisible.

The page lists ID, type, date, `metadata` and status, with filters by status
(pending / resolved / all) and by type. Each row shows the raw metadata needed to check
it (transaction hash, course, guide, user, amounts). **The platform does not retry by
itself**: check the transfer on the explorer, record the missing ledger row if it
corresponds, and then press **Mark resolved** with a short note. The resolution stores
`solved_at`, `solved_by` (your account) and the note, and logs `admin_solve_resolved` in
`userevent`.

Endpoints: `GET /api/admin/solves?status=&type=&limit=` and
`PUT /api/admin/solves/{id}` (`{ note }`), both verifier-only.

## Wallets and credentials

The user modal ends with **Wallets and credentials** (R-#265). It lists every wallet of the
account (an account may have several: the in-app one plus external ones) and every course
credential (SBT), with the wallet that **holds** it.

- A credential is minted to the wallet that completed the course. Losing or exposing that
  wallet does not lose the account (progress, scores and privacy switches follow the user),
  but an attacker holding the key would appear as the holder of the SBT.
- **Revoke** burns the credential of the compromised wallet (`POST
  /api/admin/credentials/revoke`); then choose another wallet **of the same account** and
  **Re-mint** (`POST /api/admin/credentials/re-mint`). Both actions are logged
  (`userevent`: `admin_credential_revoke`, `admin_credential_remint`).
- The automatic flow never re-mints a credential the learner revoked on purpose; only this
  explicit admin action does. Historical emissions may show no wallet (the column was
  added on 2026-10-16 and is not invented for old rows).

## Rules to keep in mind

- **Documents are private.** Identity and registration files are never in
  `public/`; they are served through APIs. `GET /api/user/id-photo/[userId]`
  answers only to the **owner or an admin**.
- **No PII in logs.** Console logs in routes must not print names, phones or
  emails; log booleans and reasons only.
- **Privacy switches win.** Public surfaces filter per-user visibility
  (https://github.com/pasosdeJesus/learn.tg/issues/259); a hidden item must look
  absent, never "shorter".
- **The pastor declares, the verifier confirms.** The registration number and
  denomination are edited by the pastor in their profile; the modal shows them
  **editable by the verifier** (number, denomination and the document), so a pastor who
  cannot upload it does not block the process. The pastor declares it first from the
  profile.

## Where it lives

- Dashboard and widgets: `app/[lang]/admin/page.tsx`,
  `components/admin/AdminWidgets.tsx` (`PendingWidget`, `RecentUsersWidget`,
  `RecentChurchesWidget`, `UserEditModal`, `ChurchEditModal`),
  `components/admin/CalendarWidget.tsx`, `PremiumPurchasesWidget.tsx`.
- Pages: `app/[lang]/admin/users/page.tsx`, `app/[lang]/admin/churches/page.tsx`,
  `app/[lang]/admin/user/[id]/page.tsx`, and the admin edit button on
  `app/[lang]/user/[id]/page.tsx`.
- APIs: `app/api/admin/*` (in the `app/api` submodule). Shared selects:
  `components/shared/{ChurchSelector,TownAutocomplete,PhotoUpload,FormSelects}`.
