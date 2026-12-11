const form = document.getElementById('form');
const server = document.getElementById('server');
const plain = document.getElementById('plain');
const plainRow = document.getElementById('plain-row');
const submit = document.getElementById('submit');
const message = document.getElementById('message');

server.value = window.laconicDesktop.serverUrl ?? '';
server.addEventListener('input', () => {
  plain.checked = false;
  plainRow.style.display = 'none';
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  submit.disabled = true;
  message.textContent = '';
  const result = await window.laconicDesktop.setServer(server.value, plain.checked);
  submit.disabled = false;
  if (result.ok) return;
  if (result.plainText) plainRow.style.display = 'flex';
  message.textContent = result.error;
});
