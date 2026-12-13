let clicks = 0;
const btn = document.getElementById('demo-btn');
const label = document.getElementById('demo-count');
if (btn && label) {
  btn.addEventListener('click', () => {
    clicks += 1;
    label.textContent = `Clicks: ${clicks}`;
  });
}