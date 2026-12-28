# Shipping Tidecut to the App Store

This file has everything to paste into App Store Connect, plus the steps only you can do there. The app's build settings are in `app/eas.json` and `app/app.config.js`.

## Build profiles (`app/eas.json`)

| Profile | Who it's for | Server | Plain-HTTP servers |
| --- | --- | --- | --- |
| `development` | You, with the dev client and Metro | `http://localhost:8000` unless you set `EXPO_PUBLIC_API_URL` | Allowed, so a laptop on your Wi-Fi works |
| `preview` | Testers' phones (internal distribution) | `https://tidecut-api.onrender.com` | Blocked (HTTPS only, plus localhost) |
| `production` | App Store / TestFlight | `https://tidecut-api.onrender.com` | Blocked |

If Render gave your service a different address (for example `tidecut-api-x1y2.onrender.com`), change `EXPO_PUBLIC_API_URL` in both `preview` and `production`, and `HOSTED_SERVER_URL` in `app/src/lib/server.ts`.

Each profile also needs the RevenueCat key. Add it once as an EAS environment variable rather than in the file:

```bash
cd app && npx eas-cli env:create --name EXPO_PUBLIC_REVENUECAT_IOS_KEY --value appl_xxx --environment production --environment preview --visibility plaintext
```

Build and send to TestFlight:

```bash
cd app && npx eas-cli build --platform ios --profile production
```

```bash
cd app && npx eas-cli submit --platform ios --latest
```

## Listing

**Name** (30 max): `Tidecut: Beach Detecting`

**Subtitle** (30 max): `Best tides to metal detect`

**Promotional text** (170 max):
> Know the best hour to hit the beach. Tidecut scores every low tide from 1 to 10 using surf, wind and storms, so you detect when the sand is cut and finds are exposed.

**Description:**

> Tidecut tells beach metal detectorists when to go.
>
> Every low tide gets a score from 1 to 10. The score looks at how low the tide drops, recent surf and swell that cut away sand, wind direction, and whether it's daylight, using the direction your beach faces. A 9 after a storm means heavy erosion at a low tide in daylight. A 2 means a calm, high-sand day.
>
> FEATURES
> • Scores for every upcoming low tide, with the best window of the week
> • Tide chart, sunrise and sunset, surf height and wind
> • Any beach in the world: pick it on the map or search by name. US beaches use NOAA tide stations; elsewhere tides come from a global ocean model
> • Finds the beaches near you when you share your location
> • Set the direction your beach faces for better scores
> • Log your finds with photos, depth, detector reading and location
> • Identify a find from photos with AI: coins, jewelry, relics and more
> • In your language: 46 languages, with heights and wind in feet or meters
> • Works offline: your saved beaches are kept on your phone for when there's no signal
>
> TIDECUT PRO
> • See what other hunters are finding: photos, finds and the conditions they were found in, shared near your beaches
> • Hot beaches: where the most finds are being shared right now
> • Find values: an estimated value for every identified find, checked against today's metal prices and recent sales, in your local currency, and your whole collection added up
> • Unlimited saved beaches
> • Storm alerts: one notification when a storm has cut a beach and a good low tide follows
> • Great window alerts: a heads-up the evening before a daylight low tide that scores 8 or more
> • Personal insights: the scores, tides and surf your finds came at, and your best beaches
> • Unlimited find scans
>
> Tidecut Pro is $39.99 a year with a 3-day free trial. Payment is charged to your Apple ID when you confirm after the trial. It renews automatically unless you turn it off at least 24 hours before the end of the period. Manage or cancel in your Apple ID settings.
>
> Scores are forecasts and can't promise finds. Always follow local rules on beach metal detecting.
>
> Terms of Use: https://tidecut-api.onrender.com/terms
> Privacy Policy: https://tidecut-api.onrender.com/privacy

**Keywords** (100 max, no spaces after commas):
`metal detector,beachcombing,tide chart,low tide,treasure,coin identifier,relic,surf,erosion,storm`

(The name already covers "beach" and "detecting"; Apple counts words from the name, so they're left out here.)

**Category:** Primary: Sports. Secondary: Weather.

**Age rating:** answer the questionnaire honestly. Everything is "None" except **user-generated content** (community finds), which you answer Yes to, with reporting and blocking in place. Apple then shows the rating it works out.

**Support URL:** a page with your contact email. The privacy page works if you have nothing else: `https://tidecut-api.onrender.com/privacy` (its Contact section lists Tide.cut1@gmail.com).

**Privacy Policy URL:** `https://tidecut-api.onrender.com/privacy`

**Copyright:** `2026 <your name or company>`

**Screenshots:** 6.9" iPhone (1320 × 2868) are required. Good choices: the beach list with scores, a beach's detail with chart and best window, the find log, a scan result, the paywall. Take them in the Simulator from a production build (`Cmd+S`).

## App Privacy ("nutrition label")

Tidecut doesn't track anyone and has no ads or analytics. Answer **"Yes, we collect data"**, then mark these. For every item: **Linked to the user: Yes. Used for tracking: No.**

| Data type | Collected because | Purpose to select |
| --- | --- | --- |
| Contact Info → Email Address | Sign in with Apple shares one (can be a relay address) | App Functionality |
| Location → Precise Location | Saved with each find and marked spot | App Functionality |
| User Content → Photos or Videos | Find photos, and photos sent for a scan | App Functionality |
| User Content → Other User Content | Find notes, depth, beach names you add, community name, reports | App Functionality |
| Identifiers → User ID | Account ID (guest or Apple) | App Functionality |
| Identifiers → Device ID | Push notification token (storm alerts) | App Functionality |
| Purchases → Purchase History | Pro status from RevenueCat | App Functionality |

Don't select Diagnostics, Usage Data or Browsing History: the app sends none.

**Encryption:** the app only uses standard HTTPS, so `ITSAppUsesNonExemptEncryption` is set to `false` in the build and App Store Connect won't ask about export compliance for each build.

## Review notes (App Review Information → Notes)

> Tidecut works without signing in: the app creates a guest account on first launch, so every feature can be reviewed without credentials.
>
> SIGN IN WITH APPLE: Profile tab → Account → Sign in with Apple. It upgrades the guest account and keeps all data. Profile tab → Account → Delete my account removes the account and all its data from our server, and revokes the Apple sign-in.
>
> IN-APP PURCHASE: Tidecut Pro (auto-renewable, 1 year, $39.99, 3-day free trial). To open the paywall: Profile tab → See Tidecut Pro, or try to save a second beach on the Beaches tab. "Restore Purchases" is at the bottom of the paywall and on the Profile tab. Terms and privacy links are on the paywall.
>
> FIND SCANNER: on the Finds tab, tap "Identify a find from photos" and take or choose a photo of a coin, ring or other metal object (any coin from your pocket works). The photo is sent to our server, which identifies it with Anthropic's Claude, looks up current metal prices and recent sales for the value, and returns the result in under a minute while the screen shows its progress. Free accounts get 3 scans a month; Pro is unlimited.
>
> LOCATION is asked for on the intro's home-beach step and on the Map tab, to show beaches near you; it's optional, and every feature works without it (beaches can be searched or picked on the map). It's also used to save where a find was made. NOTIFICATIONS are asked for only when you turn on storm alerts (Pro). Settings (the gear at the top left of every tab) → Storm alerts also holds great-window alert settings (minimum score, quiet hours).
>
> COMMUNITY FINDS (user-generated content): a find is shared only if its owner turns on "Share with the Tidecut community" when logging it (or on the find's page). Shared finds never include the exact location or notes. Pro members see shared finds near a beach in "Hunters' finds here" on a beach's page; free users see how many there are. Every shared find has a "…" menu to report it (inappropriate, spam, shows a private spot) or block its author; a reported find disappears for the reporter at once and for everyone after 3 reports. Blocked hunters can be unblocked in Profile tab → Community. The Terms of Use forbid objectionable content. Every report is recorded on our server and reviewed by the developer within 24 hours; users can also email Tide.cut1@gmail.com.
>
> LANGUAGES: the app follows the phone's language, or Settings → Language. The first time a language is used, the app shows English for a minute or two while our server prepares that language.
>
> Scores come from NOAA tide predictions and Open-Meteo marine and tide forecasts.

Leave the demo account fields empty and untick "Sign-in required".

## What you must do yourself

In **Apple Developer** (developer.apple.com → Certificates, Identifiers & Profiles):

1. Make sure the identifier `app.tidecut` exists with **Sign In with Apple** and **Push Notifications** turned on. `eas build` offers to create it and the certificates for you the first time; say yes.
2. Create an **APNs key** (Keys → +, Apple Push Notifications service) if EAS didn't. Upload it to Expo with `npx eas-cli credentials` so push notifications work.

In **App Store Connect** (appstoreconnect.apple.com):

1. **Apps → + → New App**: platform iOS, name "Tidecut: Beach Detecting", bundle ID `app.tidecut`, SKU `tidecut`.
2. **Agreements, Tax, and Banking**: sign the Paid Apps agreement and add bank and tax details. Subscriptions can't be tested or sold until this is active.
3. **Subscriptions**: create a group "Tidecut Pro" and an auto-renewable subscription `tidecut_pro_annual`, 1 year, $39.99. Add an introductory offer: Free, 3 days, new subscribers. Add its display name, description and a review screenshot of the paywall. Then link it in RevenueCat to the `pro` entitlement (see `app/README.md`, "Tidecut Pro").
4. **App Store Server Notifications**: paste the URL RevenueCat gives you (RevenueCat → app settings → Apple Server Notifications), for both Production and Sandbox.
5. **In-App Purchase key**: Users and Access → Integrations → In-App Purchase → generate a key and upload it to RevenueCat.
6. Fill in the **listing**, **App Privacy**, **age rating** and **review notes** above, and upload screenshots.
7. Under the version, choose the build from TestFlight, and **add the subscription** in the "In-App Purchases and Subscriptions" section. The first subscription must be submitted together with an app version.
8. Create a **Sandbox tester** (Users and Access → Sandbox) and test buying, the trial and Restore on a TestFlight build before you submit.
9. **Submit for Review.**

**Testing Pro without paying:** in the app, open Settings (gear, top left) → About → **Copy my account ID**. In RevenueCat, open **Customers**, search for that ID, and use **Grant entitlement** to give it `pro`. The app picks it up the next time it opens. This needs the `REVENUECAT_IOS_KEY` GitHub secret, or RevenueCat isn't set up in the build at all.

Before submitting, check that the server is up and has its secrets set (see `DEPLOY.md`): the review team will scan a find, and the scan needs `TIDECUT_ANTHROPIC_API_KEY` on Render. Use a paid Render plan: on the free plan the server sleeps when idle, and a reviewer's first screen could take a minute to load.

## Moderating community finds

Apple requires apps with shared content to act on reports within 24 hours (guideline 1.2), and the Terms of Use promise it. Each report writes a line like `community find … reported (spam); 2 report(s)` to the server log. In Render, open **tidecut-api → Logs** and search for `reported` once a day. A find with 3 reports is hidden automatically.

**Launch with an empty feed:** while a beach has fewer than 3 shared finds in the last 30 days, its section shows finds from within 25 miles over the last 90 days instead, labelled "nearby", with each find's distance. After saving a private find, the app asks once whether to share it (with "Don't ask again"). Don't seed fake finds: App Review rejects made-up content (guideline 2.3). To remove a find yourself, open Render's database shell and run `UPDATE finds SET hidden=1 WHERE id='<find id>';`.
