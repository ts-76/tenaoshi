const field = document.querySelector('input');
const buttons = document.querySelectorAll('.filters button');
const rows = document.querySelectorAll('tbody tr');
const empty = document.querySelector('.empty');
let filter = 'すべて';

function updateList() {
  let count = 0;
  for (const row of rows) {
    const status = row.querySelector('progress').value === 100 ? '完了' : '進行中';
    const matches = row.querySelector('b').textContent.includes(field.value);
    row.hidden = !matches || (filter !== 'すべて' && status !== filter);
    if (!row.hidden) count++;
  }
  empty.hidden = count !== 0;
  for (const button of buttons) {
    button.setAttribute('aria-pressed', String(button.textContent.trim() === filter));
  }
}

field.addEventListener('input', updateList);
for (const button of buttons) {
  button.addEventListener('click', () => {
    filter = button.textContent.trim();
    updateList();
  });
}
updateList();
