// Stands in for what a build makes of Tool.jsx, so only the component holds the class lists.
const wear = (el, ...classes) => { el.classList.add(...classes); return el; };
const tool = (text, ...size) => Object.assign(wear(document.createElement('button'), 'tool', ...size), { textContent: text });
tools.append(tool('Open file', 'h-9', 'px-4'), tool('New file', 'h-9', 'px-4'));
alone.append(tool('Undo', 'h-8', 'px-3'));
for (const l of document.querySelectorAll('.label')) wear(l, 'text-sm');
wear(nick, 'label', 'text-[13px]');
