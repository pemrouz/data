// Checks the app's views in Node, with no browser: each write moves every
// view as it should. Ends with "ok first-app".
import assert from 'node:assert/strict'
import { value } from 'data'
import { board } from './model.js'

const b = board()
const titles = view => view[value].map(t => t.title)
const sorted = view => Object.values(view[value]).map(t => t.title).sort()

// The start: two open tasks, 5 hours left, the biggest first.
assert.equal(b.count[value], 2)
assert.equal(b.left[value], 5)
assert.deepEqual(titles(b.biggest), ['Sort the open tasks by size', 'Add a task of your own'])
assert.deepEqual(sorted(b.done), ['Read the README'])

// Add a big task: it goes to the top of the biggest, and the sums move.
const big = b.add('Write a view of your own', 5)
assert.equal(b.count[value], 3)
assert.equal(b.left[value], 10)
assert.equal(titles(b.biggest)[0], 'Write a view of your own')

// Tick it done: it leaves the open views and joins the done one.
b.toggle(big)
assert.equal(b.count[value], 2)
assert.equal(b.left[value], 5)
assert.ok(!titles(b.biggest).includes('Write a view of your own'))
assert.deepEqual(sorted(b.done), ['Read the README', 'Write a view of your own'])

// Untick the first task: it is open again, and the smallest of the three.
b.toggle('t1')
assert.deepEqual(titles(b.biggest), ['Sort the open tasks by size', 'Add a task of your own', 'Read the README'])

// Remove a task: it leaves every view.
b.remove('t3')
assert.equal(b.count[value], 2)
assert.equal(b.left[value], 3)
assert.deepEqual(titles(b.biggest), ['Add a task of your own', 'Read the README'])

console.log('ok first-app')
