# İz Peşinde — Firebase Ranked backend

This folder contains the trusted backend for Ranked Duel. ELO is never accepted from the browser.

## Deploy

1. Install Node.js 20 and Firebase CLI.
2. From the repository root, run `firebase init functions` only if the project has no Firebase Functions configuration yet. Keep JavaScript and Node 20.
3. In `functions/`, run `npm install`.
4. Make sure the Firebase project is on the Blaze plan and Cloud Functions billing is enabled.
5. Deploy with `firebase deploy --only functions`.

The callable functions are deployed to `europe-west1`. The Realtime Database trigger finalizes the ELO result after a ranked room reaches `finished`.

## Database rules

Merge the rules in the root `database.rules.json` into Firebase Realtime Database Rules and publish them. The rules allow each signed-in user to read their own match notification and profile. Queue state and match results remain server-only.

## Important

- Enable Google as a Firebase Authentication provider.
- The game must be served from an authorized HTTPS origin.
- The ranked room is created with the server-selected shared round list.
- A browser-only ELO calculation is intentionally not used.
