# SafeHaven Responder (Expo)

The volunteer ground-team app for SafeHaven Aerial. When a Central Coordinator confirms a Match Alert, the
child's information is dispatched to every responder on duty. The first to accept leads the response: en
route, on scene, searching, child found, reunification and handover.

Built with Expo (React Native + TypeScript). It runs on Android/iOS through Expo Go or a development build,
and in a browser through React Native Web.

## Flow

| Screen | What happens |
| --- | --- |
| Join | Venue code + name/phone/role. The server returns a bearer token; only its SHA-256 is stored server-side. |
| Respond | Standby radar, the active mission, and the live response board. Polls every 5 s in the foreground. |
| Missions | Active missions and your completed history. |
| Mission | Child Portfolio, drone match frame, attribute evidence, venue map, responder, timeline. The footer action follows the mission status. |
| Report found | Condition, note and GPS position, then `Notify coordinator` (status `child_found`). |
| Reunification | Walk to the reunification point, checklist, `Confirm handover` (status `reunited`). |
| Complete | Summary and back to standby. |
| Profile | Availability, server URL, responder identity, sign out. |

## Run it

Backend first (from the repo root, with AWS credentials):

```powershell
cd backend
$env:AWS_PROFILE = 'safehaven'      # or the AWS_* variables from .secrets/.env
$env:VOLUNTEER_ACCESS_CODE = 'safehaven-demo'
npm run dev                        # http://localhost:3001
```

Volunteer app:

```powershell
cd volunteer-app
npm install
$env:EXPO_PUBLIC_API_URL = 'http://localhost:3001'
$env:EXPO_PUBLIC_VOLUNTEER_ACCESS_CODE = 'safehaven-demo'
npm run web                        # or: npm start, then scan the QR with Expo Go
```

On a phone, `localhost` is the phone itself: set `EXPO_PUBLIC_API_URL` (or the field under the venue code) to
the laptop's Wi-Fi address, for example `http://192.168.1.20:3001`, and allow port 3001 through the firewall.

### Demo without a live Match Alert

The model providers are currently blocked/throttled, so no real Match Alert can be produced on demand.
Sign in to the console (`/console`), open **Volunteer Response** and press **Dispatch demo mission**: a
clearly marked demo mission appears in the app within a few seconds. Accept it and walk the statuses.

## Environment

| Variable | Meaning |
| --- | --- |
| `EXPO_PUBLIC_API_URL` | Backend origin. Default `http://localhost:3001` (`http://10.0.2.2:3001` on the Android emulator). |
| `EXPO_PUBLIC_VOLUNTEER_ACCESS_CODE` | Prefills the venue code field. The server's code is `VOLUNTEER_ACCESS_CODE`. |

No secret is baked into the app: the venue code is typed once and the session token stays in SecureStore
(Keychain/Keystore) on a phone, or localStorage on web.

## Layout

```
App.tsx                     providers, fonts, splash
src/api.ts                  typed API client (fetch, bearer token)
src/state/AppContext.tsx    session, polling, mission actions, toasts
src/navigation/            hand-rolled stack + tabs with animated transitions
src/screens/               Join, TabShell (Respond/Missions/Profile), Mission, Found, Reunite, Complete
src/components/            design system: Text, Button, Field, Badge, Card, Icon, VenueMap, ScoreRing…
src/theme.ts               colour, type, spacing, radii tokens
```

## Checks

```powershell
npx tsc --noEmit
npx expo export --platform web
```

The backend volunteer API is covered by `backend/test/volunteers.test.ts` (service against real DynamoDB
and S3) and `backend/test/volunteers.api.test.ts` (HTTP routes).

## Known limits

- Dispatch reaches the app through 5 s polling. A local notification fires for a new mission while the app
  is open; there is no push service (Expo push tokens and an APNs/FCM project would be the next step).
- The web preview is for development and demos; the product target is the mobile app.
- Location is used only when the responder taps `Use GPS` on the found screen or when the app sends the
  mission's last known position.
