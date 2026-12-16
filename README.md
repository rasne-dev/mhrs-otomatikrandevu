# MHRS Appointment Tracker

**English** | [Türkçe](README.tr.md)

Watches your regular doctor or clinic on MHRS (Turkey's central hospital appointment system) and alerts you when an appointment opens within your chosen date range. It can optionally send a free phone notification via `ntfy.sh` and try to book automatically.

> **Note:** For testing and personal tracking only. It exists because MHRS's own alert cannot be set when a far-off date is already shown, so you can catch a cancellation at your own doctor. Not intended for bulk or abusive use; you are responsible for how you use it.
>
> **Status:** Actively tested on the real MHRS site. Try it first with "Auto book" turned off.

## Install

### Desktop (Chrome / Edge / Brave / Firefox)
1. Install the **Tampermonkey** extension.
2. On Chrome / Edge / Brave, enable **Developer mode** in `chrome://extensions` or turn on **Allow User Scripts** in Tampermonkey's details.
3. Open [mhrs-otomatikrandevu.user.js](https://github.com/rasne-dev/mhrs-otomatikrandevu/releases/latest/download/mhrs-otomatikrandevu.user.js) and click **Install / Update**.
4. Open `mhrs.gov.tr`; the **MHRS Takipçi** panel appears on the right edge.

### Android app (works with the screen off)
1. Download and install [mhrs-takipci.apk](https://github.com/rasne-dev/mhrs-otomatikrandevu/releases/latest/download/mhrs-takipci.apk). *If 0.6.2 or older is installed, uninstall it once first; later updates work normally.*
2. Allow notifications and tap **Pil İzni** once to exempt the app from battery optimization.
3. Log in to MHRS inside the app, open **Favorites**, add your search buttons from the panel and tap **▶ Takibi Başlat**.
4. A persistent notification shows tracking is active. When a matching slot opens you get an alarm and a notification with **Book** / **Keep searching** buttons.

### Android (Firefox + Tampermonkey)
Install Firefox, add Tampermonkey from its add-ons menu, then open the userscript link above. Keep the screen and Firefox open while tracking.

## Usage
- Add the doctors/clinics you want to track to MHRS **Favorites**, then use **+ Favori / Ara butonu ekle** in the panel. Profiles let you save and switch groups.
- Pick a date range (shortcuts: tomorrow, 3, 5, 7 days) and start tracking.
- **Auto book** is off by default: you only get notified. When on, it tries to book the slot and stops for manual approval if you already have a conflicting appointment.
- Advanced settings: time-of-day filter, start/stop schedule, check interval (min. 30 s, randomized, with automatic rest breaks) and a daily check limit (default 200).

## Phone notifications (ntfy.sh)
Install the free **ntfy** app, subscribe to a hard-to-guess channel name, enter the same name in the panel and tap **Test**. Only the found date/time or a stop warning is sent; never your ID number, name or MHRS session.

## Limits
- Stops on captcha, session expiry or rate-limit messages; it never tries to bypass them.
- Waits while offline and resumes when the connection returns; on slow connections it waits for the Favorites list and reloads the page if it never loads.
- In a desktop browser the tab must stay open.
- Always confirm auto-booked appointments under "Randevularım" in MHRS.
