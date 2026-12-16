// The page: draws the views from model.js. render() keeps the page in step
// with them, so no code here redraws anything after a change.
import { render, el, list, text } from 'data'
import { board } from './model.js'

const b = board()

// One task as a list item: a box to tick it done, its title, its hours and
// a button to remove it.
function task (t, key) {
  return el('li', null,
    el('label', null,
      el('input', { type: 'checkbox', checked: t.done, onchange: () => b.toggle(key) }),
      ' ', t.title, ' ', el('small', null, `${t.hours} h`)),
    ' ', el('button', { type: 'button', title: 'Remove', onclick: () => b.remove(key) }, '×'))
}

function add (event) {
  event.preventDefault()
  const form = event.target
  const title = form.elements.namedItem('title').value.trim()
  const hours = Number(form.elements.namedItem('hours').value) || 1
  if (title === '') return
  b.add(title, hours)
  form.reset()
}

render(document.getElementById('app'), [
  el('h1', null, 'Tasks'),
  el('p', { class: 'sum' },
    text(b.count, n => `${n} open`), ' · ', text(b.left, h => `${h} hours left`)),
  el('form', { onsubmit: add },
    el('input', { name: 'title', placeholder: 'A new task', required: true }),
    el('input', { name: 'hours', type: 'number', min: 1, value: 1, title: 'Hours' }),
    el('button', null, 'Add')),
  el('h2', null, 'Open'),
  el('ul', { id: 'open' }, list(b.open, task)),
  el('h2', null, 'Biggest open tasks'),
  el('ol', { id: 'biggest' }, list(b.biggest, t => el('li', null, t.title, ' ', el('small', null, `${t.hours} h`)))),
  el('h2', null, 'Done'),
  el('ul', { id: 'done' }, list(b.done, task)),
])
