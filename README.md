# Lexie · Strength

Gym logger for Lexie's 3-phase, 2-day strength program. It's a static site for GitHub Pages and logs every set to a Google Sheet.

- Rate every set **1 Didn't complete · 2 Shaky form · 3 Comfortable · 4 Conquered**. Level 3 is the target.
- The next set's weight updates straight away (DAPRE-style), and the next session's start weight comes from the last session (APRE-style). The rules are at the top of `js/engine.js`.
- Works offline: sets queue on the phone and sync when there's signal.
- Random warm-ups, rest timer, and timers for all four circuits (EMOM, AMRAP ladder, for-time ladder, row intervals).

## 1. Google Sheet + Apps Script (about 5 min)

1. Create a new Google Sheet, then go to **Extensions → Apps Script**.
2. Replace `Code.gs` with `apps-script/Code.gs`. Add a second script file called `Engine` and paste in `apps-script/Engine.gs`.
3. Choose `setup` in the function dropdown and click **Run**. Approve the permissions. This creates the **Log**, **Circuits**, **Config** and **Suggest** tabs.
4. **Deploy → New deployment → Web app.** Set Execute as: *Me* and Who has access: *Anyone*. Copy the `/exec` URL.
5. Optional: under **Project Settings → Script properties**, add `TOKEN` = any secret. Enter the same value in the app's Settings.

Whenever you change the script, use **Deploy → Manage deployments → Edit → New version**. That keeps the same URL.

## 2. GitHub Pages

1. Push this folder to a repo, e.g. `lexie-gym`.
2. Paste the `/exec` URL into `js/config.js` (`url: '…'`) so every device picks it up. You can also enter it on each device's Settings screen.
3. **Settings → Pages → Deploy from branch → main / root.**
4. On Lexie's phone, open the site and use **Share → Add to Home Screen**.

## Tuning

- **Increments, percentages, deload and competition-week amounts:** edit the **Config** tab. The app pulls it in on its next load.
- **Exercises, sets, reps, notes, stations, warm-up pools and circuits:** edit `js/program.js`. Keep exercise `id`s the same once logging has started, because history is tracked by id.
- **Suggest tab:** shows the next start weight for every lift. It rebuilds after every sync.
- **If you change `js/engine.js`:** copy it into `Engine.gs` as well, so the sheet and the app use the same rules.
