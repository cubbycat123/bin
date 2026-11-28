// The website's settings: fill these in once, before publishing.
// `npm run build:site` refuses to build without `url` and `email`, so the
// site can't go live with a pilot form that sends nowhere.
// (SITE_URL, SITE_EMAIL and SITE_APP_URL environment variables override them.)

export default {
  // The product name, as the page says it.
  name: 'Binlet',

  // Your domain, with https:// and no trailing slash, e.g. 'https://binlet.ca'.
  // Search engines and link previews (LinkedIn, iMessage, email) use it.
  url: '',

  // Where pilot requests go. The form opens the visitor's email app with a
  // message to this address; the page also shows it.
  email: '',

  // Optional: the address of your real dashboard, e.g. 'https://app.binlet.ca'.
  // Adds "Sign in" to the menu. Leave empty to leave it out.
  appUrl: '',

  // The public source code. The investors page links to it, and to the
  // research files in it, so the numbers there can be checked.
  repoUrl: 'https://github.com/cubbycat123/bin',
}
