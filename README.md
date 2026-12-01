# FizZon Kick Data API (Netlify Functions)

A separate backend for the FizZon website. It fetches official Kick channel/live metadata without exposing app credentials to the browser.

## API
- `GET /api/kick-data?channel=FizZon`
- Returns live/offline status, viewers, stream title, category, start time and thumbnail.
- Donor rankings are not implemented yet. They need authorized Kick events and persistent storage.

## Netlify environment variables
Set in Site configuration → Environment variables:
- `KICK_CLIENT_ID`
- `KICK_CLIENT_SECRET`

Never place the client secret in frontend HTML or JavaScript.

## Deploy
Connect this repository to the separate Netlify site `kick-data-server`. Build settings can stay empty; functions are in `netlify/functions`.

## Next: donor rankings
Weekly/monthly/all-time Kicks and Gifts ranking requires Kick event access (including the gifted-Kicks event where available) and durable storage. Verify the broadcaster's permissions/subscription requirements before enabling events. Netlify Functions are request-based; event data must be written to a database or other persistent store.
