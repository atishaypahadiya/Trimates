// Stands in for the build: it reads the class lists out of Button.jsx and Head.jsx, so an edit there reaches the page.
const lists = (file) => { const r = new XMLHttpRequest(); r.open('GET', file, false); r.send(); return [...r.responseText.matchAll(/(?:className="|')([^'"]*)['"]/g)].map((m) => m[1]); };
const make = (tag, text, ...classes) => { const el = document.createElement(tag); if (text) el.textContent = text; el.className = classes.filter(Boolean).join(' '); return el; };
const [base, small, main] = lists('Button.jsx'), [row] = lists('Head.jsx');
for (const at of document.querySelectorAll('[data-button]')) at.append(make('button', at.dataset.button, base, at.dataset.size ? small : main, at.hasAttribute('data-wide') && 'w-full', at.hasAttribute('data-middle') && 'justify-center'));
for (const at of document.querySelectorAll('[data-head]')) {
  const head = make('div', '', row), words = make('div', '');
  words.append(make('h2', at.dataset.head), make('p', at.dataset.text ?? ''));
  head.append(words, make('button', at.dataset.right, base, small));
  at.append(head);
}
