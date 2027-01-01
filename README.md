# Routecast
React + Django trip comparison prototype. Python 3.12. Bundled UI included.

## Windows quick start
Extract the ZIP. In the Routecast folder run:
```
py -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m unittest
.venv\Scripts\python app.py
```
Open http://127.0.0.1:8000. Sample trip always uses simulated Chicago–Detroit data. Plan live trip uses the entered cities. Select a route, click a checkpoint and drag the forecast slider. Browser local time is used for all displayed times.
For UI edits use Node 24, npm ci and npm run build. For Docker hosting set HOSTS to the public hostname without scheme, comma-separated for multiple domains. Set PORT if needed. Use HTTPS and gateway rate limiting before public use.

## Design and limitations
Open-Meteo first city match and hourly forecasts, OSRM public driving profile with via points if fewer than three alternatives, OpenStreetMap tiles. Requires internet. Public demos can throttle or fail. Verify city names. Alternatives can overlap. Driving routes do not model truck restrictions. Never rely on this for dispatch.
Live trips use full road geometry and OSRM segment distances and durations. Arrival times interpolate along each segment and scale to the provider trip duration. The sample uses constant speed. Forecast data uses the closest hourly record. All times use the browser's time zone.

At shared rain/snow boundaries choose the higher tier. Exactly 1 inch rain and 3 inches snow are Severe. Use the worst weather or load tier. Charge each interval to its worse endpoint. Exclude No Travel routes, then compare severe miles, high miles, distance-weighted mean tier (0–4), then duration. Shading uses the worst tier at overlapping pixels. The slider previews all routes for the selected hour. Dots and rankings remain tied to arrival times. Maximum 120 intervals per route. Requests outside forecast coverage fail visibly.

## Verification — January 1, 2027
Run python -m unittest -v. Fourteen tests cover risk boundaries, load overrides, worst condition, route ranking, irregular road speeds, spacing, total mileage and forecast timing. Live checks at 25 miles and 45,000 lb returned three routes each for Chicago–Detroit and Dallas–Austin. All were Low at test time. Browser checks replayed Chicago data at 1308 and 390 px widths, with 39 checkpoint markers, three route cards and a slider sweep through +48 h. These checks do not measure frame rate or guarantee third-party availability. The assessment still requires a repository, a public deployment and a personal 5–10 minute Loom recording.

## 5–7 minute walkthrough outline
1. Explain driver inputs and run a live trip (1 min).
2. Compare route summaries, checkpoint ETAs and the slider (2 min).
3. Show the sample trip with 32,000 lb and 30,000 lb and explain the wind override (1 min).
4. Show risk(), score(), tests and tradeoffs (2 min).
Submit your GitHub, deployed app and recorded Loom links after verifying them.
