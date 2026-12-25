// The app's data: one source of tasks, and the views made from it.
//
// A view is made once. After that, data keeps it up to date as the tasks
// change, and only does work for the rows that changed. Nothing here knows
// about the page: app.js draws these views, and check.mjs tests them in Node.
import { $, rowOf } from 'data'

export function board () {
  const tasks = $({
    t1: { title: 'Read the README', hours: 1, done: true },
    t2: { title: 'Add a task of your own', hours: 2, done: false },
    t3: { title: 'Sort the open tasks by size', hours: 3, done: false },
  })

  const open = tasks.filter(t => !t.done) // the tasks not done yet
  const done = tasks.filter(t => t.done) // the tasks done
  const biggest = open.za('hours', 3) // the three biggest open tasks, largest first
  const left = open.sum('hours') // hours of work left
  const count = open.length() // how many tasks are open

  let last = 3
  return {
    tasks, open, done, biggest, left, count,
    // Each write below is one change. Every view above follows it.
    add (title, hours) {
      const key = 't' + ++last
      tasks.at(key).set({ title, hours, done: false })
      return key
    },
    toggle (key) {
      const task = rowOf(tasks, key)
      if (task) tasks.at(key, 'done').set(!task.done)
    },
    remove (key) {
      tasks.at(key).remove()
    },
  }
}
