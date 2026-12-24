# Loop Courier

Ride a delivery loop through a night city. When the shift ends, see the one splice, out of every splice at every minute, that would have earned you the most, and take the handlebars back at that minute.

[Play tonight's city](https://loop-courier-game.vercel.app/) or [open city METRO-7](https://loop-courier-game.vercel.app/?seed=METRO-7). It runs in the browser, with a mouse, a finger or a keyboard. No account.

**Zero dependencies.** The game is plain JavaScript on the browser's own WebGL2 and Web Audio: no packages and no game engine. TypeScript checks the types and Playwright drives the browser tests, and neither one ships.

[![A model city at night seen from above. A delivery loop runs through its streets as a line of pale light, and a chart below shows what the best splice was worth at every minute of the shift.](docs/opening.webp)](https://loop-courier-game.vercel.app/)

## The night

You have from 20:00 to midnight, which takes two minutes. Drag from door to door and the tape follows the streets. The courier rides that loop again and again. Pass a door while a parcel is ready and it goes in the bag, which holds three. Pass its destination before the deadline and you are paid.

Some orders are on the board at 20:00. The rest are called over the radio while you ride, and you get three splices to deal with them. Pull the tape onto a door to add that stop. Pull it onto another stretch of tape to cross the two, which reverses the run between them. Before you let go you see what the splice is worth on the orders you have heard.

A week has five nights in the same city: clear, rush hour, rain, a night market, and a bridge that shuts at 21:30. After each one you add something to your kit.

## The solver

The solver rides your city, with your orders, in the same simulator. It's told all the orders at the start, but it gets one loop and no splices. It builds that loop greedily, then improves it with a large neighbourhood search. This is a heuristic, so a better loop may exist.

The ceiling is proven. It is the most a courier could earn who knew everything, could ride anywhere and was not tied to a loop, worked out exactly by dynamic programming over which parcels are waiting, aboard and delivered. Every ride the game allows is also open to that courier, so nothing can beat it.

## The turning point

After a shift the coach goes back to every minute, tries every splice that was legal there, and rides each one out to midnight. That's about 15,000 rides for a typical shift. It reports the splice worth the most and the last minute it was still worth that much.

It judges the splice twice. Once on what happened, and once on only the orders the radio had called by then. The second number is what "you could have known" means. On some nights the radio hadn't told you enough.

![The shift report. The solver won, $245 to $197. The desk says the night turned at 22:09 and offers to take over from there.](docs/report.webp)

Then you can take over from that minute, with the bag, the street position and the tape you had. Drag along the chart to see the best splice left at any other minute and take over there instead.

"One splice" has a strict meaning: everything you did up to that minute, this splice, then nothing more. It has to fit in the tape you still had. [How well the advice holds up](docs/coach.md) has the measurements, including where it does badly.

## Same code, same night

A city code draws the streets, addresses, orders and weather. A finished shift is a short code too, so a shared link opens on that exact ride and its turning point. Results and your week stay in this browser.

## Run it

```bash
git clone https://github.com/fortunexbt/loop-courier.git
cd loop-courier
npm ci
npm run dev
```

Open [127.0.0.1:4173](http://127.0.0.1:4173). There is no build step in development and no runtime dependency. [CONTRIBUTING.md](CONTRIBUTING.md) has the tests and the project map.

## Limits

- The city is invented. So are the orders, the fees and the speeds.
- One courier, one loop. Real dispatch has many couriers and handovers between them.
- The coach tries splices one at a time, on whole minutes. It won't find two splices that only pay as a pair.
- Without WebGL2, or when the model takes more than a quarter of a second a frame, you get a flat map instead.

The typeface is [Anybody](https://github.com/Etcetera-Type-Co/Anybody), self-hosted under the SIL Open Font License. Code is under the [MIT License](LICENSE).
