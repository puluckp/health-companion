# Health Companion

Step 1: a simple food log.

Type what you ate, then press Send (Enter does nothing, so nothing is sent by accident). Use "When" under the text to log something you ate earlier, tap an entry's time to change it, and tap "Estimate calories" under an entry to get calories. Entries are saved with date and time in this browser's localStorage, and uploaded to a small backend once you set one up.

- `index.html` - input page
- `log.html` - history, grouped by day
- `entry-ui.js` - calories and time editing shown under each entry
- `store.js` - storage (change this to move to a database later)
- `style.css` - styling

No build step, no dependencies. Open `index.html` locally, or host with GitHub Pages
(Settings > Pages > Deploy from a branch > `main` / root).

Note: logs stay in the browser you typed them in. They are not stored in this repo and do not sync across devices.
