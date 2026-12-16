# A first app with data 5

A task list in the browser. One source holds the tasks. Five views are made
from it once: the open tasks, the done tasks, the three biggest open tasks,
the hours left and how many tasks are open. From then on data keeps each
view up to date as you add, tick or remove a task, and does work only for
the task that changed. Nothing in the app redraws the page by hand:
`render()` keeps it in step with the views.

**See it running:** [the live page](https://raw.githack.com/pemrouz/data/data-5/examples/first-app/live.html),
served straight from this branch by raw.githack.com, a free service that
serves GitHub files to a browser. It works on a phone.

- [model.js](model.js) holds the data: the source, the views and the writes.
- [app.js](app.js) draws the views on the page.
- [check.mjs](check.mjs) tests the views in Node, with no browser.
- [serve.mjs](serve.mjs) serves this folder on your own computer, so the
  page can load its modules. [index.html](index.html) points the name
  `data` at the installed package, so there is no bundler.
- [live.html](live.html) is the same page, with `data` pointed at
  `site/lib` in this repo instead: data 5's own sources with their types
  stripped, which the landing page also runs. It needs no install, so it
  is the one the live link opens. Copy `index.html`, not this one.

## Run it

You need Node 22.13 or later (`node --version` tells you).

1. Copy this folder somewhere of your own, and open a terminal in the copy.
2. Install data 5.
   - Once it is on npm: `npm install`.
   - Before that, from a packed copy. In a checkout of this repo on the
     `data-5` branch, run `npm install`, then `npm run build`, then
     `npm pack`. That makes `data-5.0.0-pre.0.tgz`. Back in your copy of
     this folder, run `npm install <path to>/data-5.0.0-pre.0.tgz`.
3. `npm run check`. It ends with `ok first-app`.
4. `npm start`, then open http://127.0.0.1:5173 in a browser. Ctrl-C in
   the terminal stops it. If that port is busy, pick another:
   `$env:PORT=5174; npm start` in PowerShell, `PORT=5174 npm start` in a
   Linux or WSL shell.

## Things to try

- Tick a task done. It leaves "Open" and "Biggest open tasks" and joins
  "Done", and the count and the hours at the top move with it.
- Add a task of 5 hours. It goes to the top of the biggest.
- Make a view of your own. In `model.js`, add
  `const quick = open.filter(t => t.hours <= 1)` and return `quick` with the
  others. In `app.js`, draw it with `el('ul', null, list(b.quick, task))`.
- Change `open.za('hours', 3)` to `open.az('hours', 3)` to see the three
  smallest open tasks instead.
- Other views to make from `tasks` or `open`: `avg('hours')`,
  `max('hours')`, `group(t => t.hours)`. The whole list is at the top of
  data's [README](https://github.com/pemrouz/data/tree/data-5#readme).
