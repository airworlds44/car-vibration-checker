# Car Vibration Checker

**[Open the app](https://airworlds44.github.io/car-vibration-checker/)**

**Does your car shake or vibrate at highway speed?** This free web app uses your phone to answer one question: does the shake follow the wheels, so should a garage check them first?

Put the phone in a holder and drive at two steady speeds where you feel the vibration, for example 60 and 66 mph or 95 and 105 km/h. The app checks whether the shake comes once per wheel turn at both speeds. When it can't be sure, it says so.

It is a first check and not a diagnosis. It never says a car is safe, names a wheel, or tells you what is broken. If a shake is sudden, violent or getting worse, stop safely and contact a mechanic.

> **Status:** every automated test with simulated drives passes, and the app has been tried in one real browser, Chrome 159 on Linux. It has **not been tested yet on a real phone or in a real car.** See [Test results](#test-results).

- Plain HTML, CSS and JavaScript. No server code, no build step, no outside files.
- Everything stays on the device. Positions are never saved or exported, only speed and GPS accuracy.
- Installable, and works without internet after the first visit.

## Folders

| Folder | What it holds |
| --- | --- |
| `app/` | The app. This is all you need to host. |
| `app/js/settings.js` | Every threshold, in one place. |
| `tests/` | The automated tests, and a test page for real browsers and phones. |
| `tools/` | A small local web server, an icon maker, and a one-file preview builder. |

## Putting it online (HTTPS)

Phones only share motion and location with pages opened over **https**. Any static host works, in the main folder or a subfolder.

**GitHub Pages:** put this project in a repository. In the repository choose Settings, Pages, "Deploy from a branch", your main branch and the `/ (root)` folder. The app is then at `https://YOUR-NAME.github.io/YOUR-REPOSITORY/app/`, and the test page at `.../tests/`. The first page of the site forwards to the app.

**Any other host:** upload the contents of `app/`. Files must keep their names and folders. The host should send `.js` files as JavaScript, which nearly all do.

**When you change any file in `app/`**, also change `VERSION` in `app/sw.js`. Phones keep the old copy until you do. The new version is used after the app has been fully closed and opened again.

## Trying it on a computer

    npm start

Then open `http://localhost:8080/app/`. Most computers have no motion sensor, so use the demo or open a saved recording. `node tools/serve.mjs 8080 /some/folder` serves it from a subfolder.

## Testing on a phone

1. Put it online as above and open the https address on the phone.
2. Open the `tests/` page first and tap **Check this device**. It shows the real number of readings a second, GPS quality and whether the screen can be kept on. You want at least 40 readings a second.
3. Open the app, enter a tyre size, and go through to **Ready to drive** while parked.
4. Lock the phone, take a call and switch apps during a short recording. The result should mention interruptions.
5. Turn on flight mode with location still on, close the app and open it again. It should still open.
6. On an iPhone, also try it from the Home Screen (Share, then Add to Home Screen), which behaves a little differently from Safari.

If you once refused motion on an iPhone, close the page completely and open it again. Safari does not ask twice on the same page.

## Running the tests

Needs Node.js 22 or newer.

    npm install        # only for the screen tests: jsdom and fake-indexeddb
    npm test           # everything, about 6 minutes on 4 cores
    npm run test:unit  # tyre sizes, CSV, wording, offline list (seconds)
    npm run test:ui    # the whole flow with a simulated phone (seconds)
    npm run test:stats # all random cases, 200 runs each
    node tests/run-stats.mjs 1000 engine   # more runs, only cases whose id starts with "engine"

**In a real browser:** open `tests/` on your site or at `http://localhost:8080/tests/` and tap **Run 200 of each**. It runs the same cases inside that browser and names the browser at the top. **Quick run, 20 of each** does fewer. To see the first screen at 320 pixels wide, in the dark theme and on its side, open `tests/sizes.html`.

The synthetic drives (`tests/synth.js`) share no code with the app. They build a car, road, phone and GPS from scratch, with road noise, potholes, wandering speed, late and wrong GPS, uneven and rounded timestamps, lost and doubled readings, and values rounded to 0.1 as Chrome does.

## Test results

Results for this version, on December 23, 2026.

### 1. Tested automatically

**The numbers in these tables** come from Node.js 22.24.0 on Linux, which shares its JavaScript engine with Chrome but is not a browser.

| Must match at least 95% of the time (200 drives each) | Matched |
| --- | --- |
| Clear wheel shake at two speeds | 200 of 200 |
| Tyre really 2% larger than typed | 199 of 200 |
| Tyre really 2% smaller than typed | 200 of 200 |
| Uneven timestamps | 200 of 200 |
| 2% size error and uneven timestamps together | 200 of 200 |
| Two wheels out of balance, drifting in and out of step | 200 of 200 |
| GPS gives positions but no speed | 200 of 200 |
| 95 and 105 km/h, the example in the app | 200 of 200 |

| Must match at most 1% of the time | Matched |
| --- | --- |
| Road noise only | 0 of 1,000 |
| Fixed vibration equal to wheel speed at one of the two speeds | 0 of 1,000 |
| Fixed vibration midway between two speeds that are only just far enough apart | 0 of 1,000 |
| Phone mount resonance | 0 of 1,000 |
| Phone mount resonance midway between two speeds that are only just far enough apart | 0 of 1,000 |
| Engine vibration folded down by a 60 Hz phone, everyday spread of engines and gears | 1 of 1,000 |
| Only engines that land on wheel speed at one of the two speeds | 0 of 1,000 |

| Must say "Not enough good data" (200 drives each) | Said so |
| --- | --- |
| Short drives, long GPS dropouts, only one speed, sample rate too low | 200 of 200 each |
| Also: very uneven timing, never above 60 km/h, poor GPS accuracy, phone moved about | 200 of 200 each |

| Measured without a limit, so nobody is surprised | Matched |
| --- | --- |
| Worst case: only engines that land on wheel speed at **both** speeds | 8 of 3,000 |
| The same worst case, with speed held almost perfectly, as with cruise control | 298 of 3,000 (9.9%) |
| Slow-revving engine whose half-speed shake truly is once per wheel turn in top gear | 200 of 200 |
| Exactly 60 and 66 mph, 10.0% apart | 199 of 200 |
| Faint wheel shake (0.1 to 0.2 m/s²) | 108 of 200 |

The two worst engine cases were chosen on purpose to be unlucky and are rare among all engines. They are why the app does not suggest cruise control. (The 3,000-drive figures were measured just before a small fix to how repeated readings are counted. The 200-drive figures were the same before and after it: 1 and 25.)

Also passing: 22 checks of tyre sizes, CSV export and import giving exactly the same result, wording, privacy, search details and the offline file list, and 23 checks of the whole flow with a simulated phone, in jsdom 26.1.0, a simulated page without layout. These cover permission order, every parked-check problem, the unchanging driving screen, crash recovery, results hidden while moving, demo labels and deleting data.

**In a real browser: Chrome 159 on Linux** (a computer without a screen or motion sensor; the browser reports itself as 159.0.0.0), on the public address:

| Checked | Result |
| --- | --- |
| The same 29 cases on the test page, 20 drives each, 580 in all | All limits met. Every count was the same as in Node.js |
| CSV export and import on the test page | Same result |
| Opening a 2.3 MB recording in the app | Same result and same details as in Node.js |
| All three demos | The expected result, each labelled as a demo |
| Wrong and right tyre sizes | Explained, or accepted |
| Start without a motion sensor | Says that the device sent no movement readings, and leaves nothing behind |
| First screen at about 600 and 1280 pixels wide; at 320 pixels in the light and dark themes; at 667 by 340 pixels, on its side | Nothing cut off or overlapping |
| Keyboard: Tab, Enter and Space through the first screens | Works, with a visible focus mark. Not every screen was tried |
| Storing the app for use without internet | The app says that it is ready. Opening it with the internet off was not tried |

The 200-drive runs were not finished in this browser. Two faults found this way were fixed and now have tests: a failed parked check left a false note about an unfinished drive, and deleting one drive claimed that nothing at all was left on the device.

### 2. Tested on a real device

Nothing yet.

### 3. Not tested

- Any phone, and any browser except Chrome 159 on Linux: Safari, Firefox, Edge, Samsung Internet, and Chrome on Android, Windows or Mac.
- Touch, screen readers, installing, and opening the app with the internet off.
- Real sensors: the true reading rate, timing and rounding of each phone and browser.
- Real screen lock, calls, app switching and battery saver.
- Any real car.

**What still needs a real car:**

1. A car with a known wheel balance problem, before and after balancing. The first should match and the second should not.
2. A smooth car, answering Yes on purpose. It should not match.
3. The same drive with different phones, holders and browsers.
4. Different engines and gearboxes at the same two speeds, above all slow-revving diesels in top gear.
5. Rough roads, worn tyres and low tyre pressure.
6. Whether 8 dB is the right level for shakes that drivers really notice.

## How it decides

1. Measure the real reading rate from the timestamps. Drop doubled readings, note gaps, and place the readings on an even grid.
2. Remove gravity. Throw out stretches with poor GPS, changing speed, a moved phone, or interruptions.
3. Turn speed into wheel angle using the tyre size, and read the vibration at even steps of wheel angle, with a filter so nothing fast can fold down in this step.
4. Cut it into windows of 64 wheel turns, half overlapping. Add up the three directions and average the windows at each steady speed.
5. A speed counts only if its strongest peak is within 5% of once per turn, at least 8 dB above its surroundings, present in half the windows, and based on 60 seconds of good data.
6. A match needs two such speeds at least 10% apart, with peaks within 3% of each other.

### Thresholds

Every number given in the specification is used unchanged. These choices were left open and are added in `settings.js`:

| Added | Value | Why |
| --- | --- | --- |
| Peak must stay put inside one speed | slope between -1.2 and 0.3 | Catches folded engine vibration when speed wanders a little. It can only turn a match into "no match". |
| Window peak counts as "the same" | within 2% | Needed to define "appears in at least half the windows". |
| Speeds that belong together | within 3% of their average | Keeps the two speeds apart. If their averages come out just under 10% apart, the windows nearest the other speed are dropped until they are 10% apart. The 10% rule itself is never relaxed. |
| Longest hole filled in | 0.25 s | A longer hole makes that stretch unusable. |
| "Very uneven" readings | more than 25% are over 8 ms off beat | |
| Repeated values | more than 25% at speed | Finds sensors slower than the browser claims. |
| Phone moved | turning over 25° a second, or tilting over 12° | Slow movement only, so vibration does not trigger it. |

## Questions drivers ask

**Why does my car vibrate at 60 mph but not in town?** Many shakes grow at certain speeds. Unbalanced wheels and tyres are one common reason, and there are others. This app only checks whether the shake keeps in step with the wheels.

**Can it tell me if my wheels need balancing?** No. If the shake follows the wheels, it suggests asking a garage to check wheel balance and tyres first. Other parts that turn with the wheels can feel the same.

**Does "no clear match" mean the wheels are fine?** No. It means the app can't tell.

**Does it record where I drive?** No. It saves movement, speed and GPS accuracy on your device, and never your position.

## Known limits

- **Engine vibration can still fool it in rare cases.** Phones sample slowly, so fast vibration can show up as a false slow one, and that can't be undone afterwards. The two-speed rule stops nearly all of these. See the worst cases in the results above.
- **Some engine shake truly is once per wheel turn.** In some cars in top gear the engine turns almost exactly twice per wheel turn, and one rough cylinder then shakes once per wheel turn. No test at one gear can tell the two apart. This is why the app says "check first" and never "it is the wheels".
- **A faint shake may be missed.** The app then says there is no clear match.
- **Browsers can't keep recording with the screen off or in the background.** The app keeps the screen on where it can and explains what to do where it can't.
- The Generic Sensor API is not used, because nothing here has shown that it gives a higher real rate.
