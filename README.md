# Shared photos

A private, non-commercial site for a group of friends to share photos and videos between iPhones and Android phones. People sign in with Google, you approve them, and everyone approved can view, add and save, one at a time, a selection or everything at once. The site remembers what each person has saved, so **Save all** skips it next time, along with anything they added themselves. Once approved, anyone can also set a password, for places where Google is blocked. The site asks anyone without one, once a week at most, and it's on their Account page too. You can delete anything; everyone else can delete only the photos and videos they added. Do it one at a time, or pick several with **Select photos**. An album shows its newest photo on the home screen until you or whoever made it opens another, taps **⋯** and then **Set as cover**.

It runs on Cloudflare's free plan: a Worker for the site and API, D1 for the database, R2 for the files, Images for converting photos and Media Transformations for video thumbnails.

## Put it on a Home Screen

It then opens full screen, like an app. On an iPhone, open the site in Safari, tap **Share**, then **Add to Home Screen**. On Android, open it in Chrome, tap **⋮**, then **Add to Home screen**. iPhones keep the Home Screen version separate from Safari, so you'll need to sign in once more there.

## Set up Google sign-in

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project and open **Google Auth Platform**. Fill in the app name and contact email, and choose **External** as the audience.
2. Under **Clients**, create a **Web application** client with these redirect URIs:
   - `http://localhost:5173/api/auth/callback/google`
   - `https://photos.openhabits.app/api/auth/callback/google`
   - `https://friend-drop.<your-subdomain>.workers.dev/api/auth/callback/google`
3. Under **Audience**, publish the app. Until you do, only the test users you list there can sign in.
4. Copy `.env.example` to `.env` and fill it in. `ADMIN_EMAIL` is the Google account that approves everyone else.

## Run it locally

```sh
npm install
npx wrangler d1 migrations apply DB --local
npm run dev
```

Local files and data stay on your computer, with one exception below. The local image converter can't read HEIC, so those photos only show up locally if your browser can open them. The exception is a video thumbnail your browser can't make: Cloudflare's video service has no local version, so that video is sent to your Cloudflare account to make one.

```sh
npm test
npm run lint
```

## Deploy

The first time, send your secrets along with the code:

```sh
npm run deploy -- --secrets-file .env
```

After that, `npm run deploy` is enough. It builds the site, updates the live database and publishes the Worker.

The site answers on `photos.openhabits.app` as well as `workers.dev`, which China blocks. To use a different domain, change `routes` in `wrangler.jsonc`; the domain has to be in the same Cloudflare account.

Then open the site, sign in with your `ADMIN_EMAIL` account, and send friends the link. If a chat app opens it inside itself, they'll need to open it in Safari or Chrome, because Google blocks sign-in there. They'll appear under **Account** for you to approve.

## Limits

- Uploads stop at 9.5 GB in total, just under R2's free 10 GB. To go past that, tap **Turn off the limit** on your Account page; Cloudflare bills storage past 10 GB, and nothing caps it until you turn the limit back on. An unfinished upload counts too, until it's been idle for an hour and someone else needs the room.
- If an upload loses its connection, **Try again** carries on from where it stopped, as long as the site stays open. If the phone closes it, pick the same files again: anything you'd already added is skipped.
- Videos are stored and played as they were filmed. If a phone can't play a friend's video in the browser, saving it still works.
- Phones make the thumbnails for videos. When one can't, Cloudflare does it instead, but only for videos under 100 MB. That's free while it's in beta, and may later share the 5,000 below.
- Big photos open as a lighter copy so they load quickly. **Save** always gets the original. Cloudflare makes 5,000 of these a month for free; after that, new ones open as the original until the next month.
- HEIC photos over 20 MB can't be converted by Cloudflare, so other phones only see them if the uploading phone could read them.
- Shared photos keep their location data.
