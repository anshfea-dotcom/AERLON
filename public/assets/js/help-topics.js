const helpSearch = document.querySelector('#help-search');
const helpTopics = [...document.querySelectorAll('#help-topics a')];
helpSearch.addEventListener('input', () => {
  const query = helpSearch.value.trim().toLowerCase();
  for (const topic of helpTopics) {
    topic.hidden = !topic.textContent.toLowerCase().includes(query);
  }
  document.querySelector('#empty-topics').hidden = helpTopics.some(topic => !topic.hidden);
});
