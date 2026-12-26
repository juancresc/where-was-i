'use strict';
/* ---------- Dialog ---------- */

// One question at a time: a password prompt must not replace a note being written.
let lastAnswer = Promise.resolve();
const ask = options => lastAnswer = lastAnswer.then(() => showDialog(options));
function showDialog({ title, value = '', quote = '', type = 'text', ok = 'Save', canDelete = false }) {
  const d = $('dialog'), area = d.querySelector('textarea'), input = d.querySelector('input');
  const long = type === 'note', field = long ? area : input;
  d.querySelector('h2').textContent = title;
  d.querySelector('blockquote').textContent = quote;
  d.querySelector('blockquote').hidden = !quote;
  area.hidden = !long;
  input.hidden = long;
  input.type = type === 'password' ? 'password' : 'text';
  field.value = value;
  field.setAttribute('aria-label', title);
  d.querySelector('[value=delete]').hidden = !canDelete;
  d.querySelector('[value=ok]').textContent = ok;
  d.returnValue = '';
  d.showModal();
  field.focus();
  return new Promise(resolve => {
    d.onclose = () => { const result = { action: d.returnValue, value: field.value }; field.value = ''; resolve(result); };
  });
}
$('dialog').querySelector('[data-cancel]').onclick = () => $('dialog').close('');
// Enter in the single-line field must press Save, not the first button (Delete).
$('dialog').querySelector('input').onkeydown = e => {
  if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('dialog').close('ok'); }
};
$('dialog').querySelector('textarea').onkeydown = e => {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $('dialog').close('ok'); }
};
