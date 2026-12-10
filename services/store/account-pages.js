const fs = require('node:fs');
const path = require('node:path');

module.exports = function registerAccountPages(app, source) {
  const template = source ?? fs.readFileSync(path.join(__dirname, '../../views/account.html'), 'utf8');
  const pages = [
    ['/login.html', 'login', 'Welcome back'],
    ['/signup.html', 'signup', 'Create your account'],
    ['/reset-password.html', 'reset', 'Reset your password']
  ];
  for (const [url, page, title] of pages) {
    const html = template.replaceAll('{{page}}', page).replaceAll('{{title}}', title);
    app.get(url, (_req, res) => res.type('html').send(html));
  }
};
