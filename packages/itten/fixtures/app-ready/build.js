// Stands in for what a build makes of Button.jsx and Head.jsx, so only the components hold the class lists.
const make = (tag, text, ...lists) => { const el = document.createElement(tag); if (text) el.textContent = text; for (const c of lists) el.classList.add(...c); return el; };
const BUTTON = ['inline-flex', 'items-center', 'gap-2', 'whitespace-nowrap', 'rounded', 'bg-brand', 'text-sm', 'text-white'];
const SIZE = { small: ['h-8', 'px-3'], main: ['h-10', 'px-4'] };
for (const at of document.querySelectorAll('[data-button]')) at.append(make('button', at.dataset.button, BUTTON, SIZE[at.dataset.size ?? 'main'], at.hasAttribute('data-wide') ? ['w-full'] : [], at.hasAttribute('data-middle') ? ['justify-center'] : []));
for (const at of document.querySelectorAll('[data-head]')) {
  const head = make('div', '', ['flex', 'flex-wrap', 'items-start', 'justify-between', 'gap-3']), words = make('div', '');
  words.append(make('h2', at.dataset.head), make('p', at.dataset.text ?? ''));
  head.append(words, make('button', at.dataset.right, BUTTON, SIZE.small));
  at.append(head);
}
