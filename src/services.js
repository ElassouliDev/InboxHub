// Every service InboxHub can host. Loaded by the window (index.html) and
// by the main process (require), so both agree on how each service behaves.
//
//   url         page an account opens on
//   color       default account colour and the service marker colour
//   unread      where the unread count comes from: 'title' and/or 'badge'
//               (navigator.setAppBadge). With both, the higher one wins.
//   titleCount  pattern for a count in the page title (default: "(3) ...")
//   titleDot    pattern for "something unread" without a count; shows a dot
//   hosts       sites the account may move between inside the app; links to
//               anything else open in the browser
//   sso         true when sign-in can go through a company's own login page,
//               so the account may move to any site; its own pop-out windows
//               (hosts) and blank popups also open inside the app
//   reloadOn    console message that means the page is stuck; reload it
//   signIn      { when, url }: when the account lands on a page matching
//               `when` (a signed-out product page), open `url` to sign in
//   keeps       what stays safe when the account is removed from the app
//   hint        sign-in tip shown on the Add account page
(function () {
  const { trKey } = typeof module !== 'undefined' && module.exports ? require('./i18n') : window;
  const SERVICES = {
    whatsapp: {
      label: 'WhatsApp',
      url: 'https://web.whatsapp.com/',
      color: '#25D366',
      unread: ['title'],
      hosts: ['web.whatsapp.com'],
      keeps: trKey('Your chats stay on your phone.'),
      hint: trKey('scan the QR code with that phone (WhatsApp → Linked devices).'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 3a9 9 0 0 0-7.8 13.5L3 21l4.6-1.2A9 9 0 1 0 12 3Zm4.4 12.4c-.2.5-1.1 1-1.6 1-.4.1-.9.1-1.5-.1-.3-.1-.8-.3-1.4-.5-2.4-1-4-3.5-4.1-3.6-.1-.2-1-1.3-1-2.5s.6-1.8.9-2c.2-.2.5-.3.6-.3h.5c.1 0 .3 0 .5.4l.7 1.7c.1.1.1.3 0 .4l-.3.4-.3.3c-.1.1-.2.3-.1.5.2.3.7 1.1 1.4 1.7.9.8 1.7 1.1 2 1.2.2.1.4.1.5-.1l.6-.8c.2-.2.3-.2.5-.1l1.6.8c.2.1.4.2.4.3.1.1.1.6-.1 1.2Z"/></svg>',
    },
    telegram: {
      label: 'Telegram',
      url: 'https://web.telegram.org/a/',
      color: '#2AABEE',
      unread: ['badge'],
      hosts: ['web.telegram.org'],
      keeps: trKey('Your chats stay in your Telegram account.'),
      hint: trKey('scan the QR code in Telegram on your phone (Settings → Devices → Add Device), or log in with your phone number.'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M21.4 4.3 2.9 11.4c-1.2.5-1.2 1.2-.2 1.5l4.7 1.5 1.8 5.6c.2.6.1.9.8.9.5 0 .7-.2 1-.5l2.3-2.2 4.7 3.5c.9.5 1.5.2 1.7-.8l3.1-14.6c.3-1.3-.5-1.8-1.4-1.4ZM8.7 14.1l9.6-6.1c.5-.3.9-.1.5.2l-8 7.3-.3 3.4-1.8-4.8Z"/></svg>',
    },
    teams: {
      label: 'Teams',
      fullName: 'Microsoft Teams',
      url: 'https://teams.microsoft.com/v2/',
      color: '#5B5FC7',
      unread: ['title', 'badge'],
      hosts: ['teams.microsoft.com', 'teams.cloud.microsoft', 'teams.live.com'],
      sso: true,
      // Teams' startup loader sometimes gives up on a cold start and leaves a blank page.
      reloadOn: /Pre-loader startup failed/,
      keeps: trKey('Your chats stay in your Microsoft account.'),
      hint: trKey('sign in with your Microsoft work, school, or personal account.'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M3 6.5A1.5 1.5 0 0 1 4.5 5h9A1.5 1.5 0 0 1 15 6.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 3 15.5v-9Zm3 2.2v1.6h2.2V15h1.6v-4.7H12V8.7H6Zm10 .3h3.5c.8 0 1.5.7 1.5 1.5v4a3.5 3.5 0 0 1-5 3.2V9Zm2-1.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm-6-3a2.3 2.3 0 0 0-2.2 1.5H12c.4 0 .8.1 1.2.3A2.3 2.3 0 0 0 12 4.5Z"/></svg>',
    },
    slack: {
      label: 'Slack',
      url: 'https://app.slack.com/client',
      color: '#611F69',
      unread: ['title', 'badge'],
      // Slack marks unread with "*" (and mentions with "!") at the start of the title.
      titleDot: /^[*!]\s/,
      hosts: ['slack.com'],
      sso: true,
      keeps: trKey('Your messages stay in your Slack workspace.'),
      hint: trKey('sign in to your Slack workspace (email, Google, Apple, or your company sign-in).'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M9.5 3A1.5 1.5 0 0 1 11 4.5V8h2V4.5a1.5 1.5 0 0 1 3 0V8h3.5a1.5 1.5 0 0 1 0 3H16v2h3.5a1.5 1.5 0 0 1 0 3H16v3.5a1.5 1.5 0 0 1-3 0V16h-2v3.5a1.5 1.5 0 0 1-3 0V16H4.5a1.5 1.5 0 0 1 0-3H8v-2H4.5a1.5 1.5 0 0 1 0-3H8V4.5A1.5 1.5 0 0 1 9.5 3Zm1.5 8v2h2v-2h-2Z"/></svg>',
    },
    messenger: {
      label: 'Messenger',
      url: 'https://www.messenger.com/',
      color: '#0084FF',
      unread: ['title', 'badge'],
      hosts: ['messenger.com', 'facebook.com'],
      keeps: trKey('Your chats stay in your Facebook account.'),
      hint: trKey('log in with your Facebook account.'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 2.5c-5.4 0-9.5 3.9-9.5 8.9 0 2.8 1.3 5.2 3.4 6.8v3.3l3.1-1.7c.9.2 1.9.4 3 .4 5.4 0 9.5-3.9 9.5-8.8S17.4 2.5 12 2.5Zm1 11.9-2.4-2.6-4.7 2.6 5.2-5.5 2.5 2.6 4.6-2.6-5.2 5.5Z"/></svg>',
    },
    facebook: {
      label: 'Facebook',
      url: 'https://www.facebook.com/',
      color: '#1877F2',
      unread: ['title', 'badge'],
      hosts: ['facebook.com', 'fb.com'],
      keeps: trKey('Your account is not affected.'),
      hint: trKey('log in with your Facebook account.'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M22 12a10 10 0 1 0-11.6 9.9v-7H7.9V12h2.5V9.8c0-2.5 1.5-3.9 3.8-3.9 1.1 0 2.2.2 2.2.2v2.5h-1.3c-1.2 0-1.6.8-1.6 1.6V12h2.8l-.4 2.9h-2.4v7A10 10 0 0 0 22 12Z"/></svg>',
    },
    instagram: {
      label: 'Instagram',
      url: 'https://www.instagram.com/direct/inbox/',
      color: '#E1306C',
      unread: ['title', 'badge'],
      hosts: ['instagram.com', 'facebook.com'],
      keeps: trKey('Your account is not affected.'),
      hint: trKey('log in with your Instagram account (or with Facebook).'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M7.5 2.5h9a5 5 0 0 1 5 5v9a5 5 0 0 1-5 5h-9a5 5 0 0 1-5-5v-9a5 5 0 0 1 5-5Zm0 2a3 3 0 0 0-3 3v9a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3v-9a3 3 0 0 0-3-3h-9ZM12 7.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Zm0 2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm5-3.3a1.1 1.1 0 1 1 0 2.2 1.1 1.1 0 0 1 0-2.2Z"/></svg>',
    },
    linkedin: {
      label: 'LinkedIn',
      url: 'https://www.linkedin.com/feed/',
      color: '#0A66C2',
      unread: ['title', 'badge'],
      hosts: ['linkedin.com'],
      keeps: trKey('Your account is not affected.'),
      hint: trKey('sign in with your LinkedIn account (or with Google or Apple).'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M4.5 3a2 2 0 1 1 0 4 2 2 0 0 1 0-4ZM3 8.5h3V21H3V8.5Zm5 0h2.9v1.7h.1c.4-.8 1.4-1.9 3.1-1.9 3.3 0 3.9 2.2 3.9 5V21h-3v-6.9c0-1.6 0-3.7-2.3-3.7s-2.6 1.8-2.6 3.6v7H8V8.5Z"/></svg>',
    },
    x: {
      label: 'X',
      fullName: 'X (Twitter)',
      url: 'https://x.com/home',
      color: '#000000',
      unread: ['title', 'badge'],
      hosts: ['x.com', 'twitter.com'],
      keeps: trKey('Your account is not affected.'),
      hint: trKey('sign in with your X account (or with Google or Apple).'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M17.8 3h3.1l-6.8 7.7 8 10.3h-6.3l-4.9-6.4L5.3 21H2.2l7.3-8.3L1.8 3h6.4l4.4 5.8L17.8 3Zm-1.1 16.2h1.7L7.4 4.7H5.6l11.1 14.5Z"/></svg>',
    },
    discord: {
      label: 'Discord',
      url: 'https://discord.com/app',
      color: '#5865F2',
      unread: ['title', 'badge'],
      // Discord shows "(3)" for mentions and a leading "•" for other unread messages.
      titleDot: /^•\s?/,
      hosts: ['discord.com'],
      keeps: trKey('Your messages stay in your Discord account.'),
      hint: trKey('log in with your Discord account, or scan the QR code with the Discord app.'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M19.3 5.3A16.4 16.4 0 0 0 15.2 4l-.5 1a15 15 0 0 0-5.4 0l-.5-1a16.4 16.4 0 0 0-4.1 1.3C2.1 9.2 1.4 13 1.7 16.8a16.6 16.6 0 0 0 5 2.5l1.1-1.7c-.6-.2-1.2-.5-1.7-.9l.4-.3a11.8 11.8 0 0 0 11 0l.4.3c-.5.4-1.1.7-1.7.9l1.1 1.7a16.6 16.6 0 0 0 5-2.5c.4-4.4-.7-8.2-3-11.5ZM8.7 14.5c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Zm6.6 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Z"/></svg>',
    },
    gmail: {
      label: 'Gmail',
      url: 'https://mail.google.com/mail/u/0/#inbox',
      color: '#EA4335',
      unread: ['title', 'badge'],
      // "Inbox (3) - you@gmail.com - Gmail"
      titleCount: /\((\d+)\)/,
      // Google Workspace accounts may sign in through a company login page.
      hosts: ['mail.google.com'],
      sso: true,
      keeps: trKey('Your email stays in your Google account.'),
      hint: trKey('sign in with your Google account (Gmail or Google Workspace).'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M3.5 5h17A1.5 1.5 0 0 1 22 6.5v11a1.5 1.5 0 0 1-1.5 1.5H18V9.8l-6 4.5-6-4.5V19H3.5A1.5 1.5 0 0 1 2 17.5v-11A1.5 1.5 0 0 1 3.5 5Zm.9 1.8L12 12.5l7.6-5.7H4.4Z"/></svg>',
    },
    googlechat: {
      label: 'Google Chat',
      url: 'https://chat.google.com/',
      color: '#00AC47',
      // Signed out, Google Chat shows a product page; go to Google sign-in instead.
      signIn: {
        when: /^https:\/\/workspace\.google\.com\/(intl\/[^/]+\/)?products\/chat/,
        url: 'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fchat.google.com%2F&followup=https%3A%2F%2Fchat.google.com%2F',
      },
      unread: ['title', 'badge'],
      titleCount: /\((\d+)\)/,
      hosts: ['chat.google.com'],
      sso: true,
      keeps: trKey('Your chats stay in your Google account.'),
      hint: trKey('sign in with your Google account (Gmail or Google Workspace).'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M4.5 3h15A1.5 1.5 0 0 1 21 4.5v11a1.5 1.5 0 0 1-1.5 1.5H9l-5 4V4.5A1.5 1.5 0 0 1 4.5 3ZM7 8v2h10V8H7Zm0 3.5v2h7v-2H7Z"/></svg>',
    },
    outlook: {
      label: 'Outlook',
      fullName: 'Outlook (Microsoft mail)',
      url: 'https://outlook.office.com/mail/',
      color: '#0078D4',
      // Outlook on the web is an installable web app and sets the app badge.
      unread: ['badge', 'title'],
      titleCount: /\((\d+)\)/,
      hosts: ['outlook.office.com', 'outlook.office365.com', 'outlook.live.com'],
      sso: true,
      keeps: trKey('Your email stays in your Microsoft account.'),
      hint: trKey('sign in with your Microsoft work, school, or personal account (Outlook.com, Hotmail, Live).'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M13 5h7.5A1.5 1.5 0 0 1 22 6.5v11a1.5 1.5 0 0 1-1.5 1.5H13v-6.2l2.2 1.6L21 10V7.6l-5.8 4.1L13 10.2V5ZM2 4.8 12 3v18L2 19.2V4.8Zm5 3.7c-1.7 0-2.8 1.5-2.8 3.5s1.1 3.5 2.8 3.5 2.8-1.5 2.8-3.5S8.7 8.5 7 8.5Zm0 1.6c.7 0 1.1.8 1.1 1.9s-.4 1.9-1.1 1.9-1.1-.8-1.1-1.9.4-1.9 1.1-1.9Z"/></svg>',
    },
    pinterest: {
      label: 'Pinterest',
      url: 'https://www.pinterest.com/',
      color: '#E60023',
      unread: ['title', 'badge'],
      hosts: ['pinterest.com'],
      keeps: trKey('Your account is not affected.'),
      hint: trKey('log in with your Pinterest account (or with Google or Facebook).'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12.017 0C5.396 0 .029 5.367.029 11.987c0 5.079 3.158 9.417 7.618 11.162-.105-.949-.199-2.403.041-3.439.219-.937 1.406-5.957 1.406-5.957s-.359-.72-.359-1.781c0-1.663.967-2.911 2.168-2.911 1.024 0 1.518.769 1.518 1.688 0 1.029-.653 2.567-.992 3.992-.285 1.193.6 2.165 1.775 2.165 2.128 0 3.768-2.245 3.768-5.487 0-2.861-2.063-4.869-5.008-4.869-3.41 0-5.409 2.562-5.409 5.199 0 1.033.394 2.143.889 2.741.099.12.112.225.085.345-.09.375-.293 1.199-.334 1.363-.053.225-.172.271-.401.165-1.495-.69-2.433-2.878-2.433-4.646 0-3.776 2.748-7.252 7.92-7.252 4.158 0 7.392 2.967 7.392 6.923 0 4.135-2.607 7.462-6.233 7.462-1.214 0-2.354-.629-2.758-1.379l-.749 2.848c-.269 1.045-1.004 2.352-1.498 3.146 1.123.345 2.306.535 3.55.535 6.607 0 11.985-5.365 11.985-11.987C23.97 5.39 18.592.026 11.985.026L12.017 0z"/></svg>',
    },
    upwork: {
      label: 'Upwork',
      url: 'https://www.upwork.com/ab/messages/',
      color: '#14A800',
      unread: ['title', 'badge'],
      hosts: ['upwork.com'],
      keeps: trKey('Your messages and contracts stay in your Upwork account.'),
      hint: trKey('log in with your Upwork account (or with Google or Apple).'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M18.561 13.158c-1.102 0-2.135-.467-3.074-1.227l.228-1.076.008-.042c.207-1.143.849-3.06 2.839-3.06 1.492 0 2.703 1.212 2.703 2.703-.001 1.489-1.212 2.702-2.704 2.702zm0-8.14c-2.539 0-4.51 1.649-5.31 4.366-1.22-1.834-2.148-4.036-2.687-5.892H7.828v7.112c-.002 1.406-1.141 2.546-2.547 2.548-1.405-.002-2.543-1.143-2.545-2.548V3.492H0v7.112c0 2.914 2.37 5.303 5.281 5.303 2.913 0 5.283-2.389 5.283-5.303v-1.19c.529 1.107 1.182 2.229 1.974 3.221l-1.673 7.873h2.797l1.213-5.71c1.063.679 2.285 1.109 3.686 1.109 3 0 5.439-2.452 5.439-5.45 0-3-2.439-5.439-5.439-5.439z"/></svg>',
    },
    fiverr: {
      label: 'Fiverr',
      url: 'https://www.fiverr.com/inbox',
      color: '#1DBF73',
      unread: ['title', 'badge'],
      hosts: ['fiverr.com'],
      keeps: trKey('Your messages and orders stay in your Fiverr account.'),
      hint: trKey('sign in with your Fiverr account (or with Google, Apple or Facebook).'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M9 21V11H7V8h2V7a4 4 0 0 1 4-4h2v3h-2a1 1 0 0 0-1 1v1h7v13h-3V11h-4v10H9Zm8.5-14.5a1.75 1.75 0 1 1 0-3.5 1.75 1.75 0 0 1 0 3.5Z"/></svg>',
    },
    freelancer: {
      label: 'Freelancer',
      fullName: 'Freelancer.com',
      url: 'https://www.freelancer.com/messages',
      color: '#29B2FE',
      unread: ['title', 'badge'],
      hosts: ['freelancer.com'],
      keeps: trKey('Your messages and projects stay in your Freelancer account.'),
      hint: trKey('log in with your Freelancer.com account (or with Google, Apple or Facebook).'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M14.096 3.076l1.634 2.292L24 3.076M5.503 20.924l4.474-4.374-2.692-2.89m6.133-10.584L11.027 5.23l4.022.15M4.124 3.077l.857 1.76 4.734.294m-3.058 7.072l3.497-6.522L0 5.13m7.064 7.485l3.303 3.548 3.643-3.57 1.13-6.652-4.439-.228Z"/></svg>',
    },
    mostaql: {
      label: 'Mostaql',
      fullName: 'Mostaql (مستقل)',
      url: 'https://mostaql.com/',
      color: '#2386C8',
      unread: ['title', 'badge'],
      hosts: ['mostaql.com'],
      keeps: trKey('Your messages and projects stay in your Mostaql account.'),
      hint: trKey('log in with your Mostaql account.'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M9 3h6a2 2 0 0 1 2 2v1h3.5A1.5 1.5 0 0 1 22 7.5V11H2V7.5A1.5 1.5 0 0 1 3.5 6H7V5a2 2 0 0 1 2-2Zm0 3h6V5H9v1ZM2 12.5h8V14h4v-1.5h8v6A1.5 1.5 0 0 1 20.5 20h-17A1.5 1.5 0 0 1 2 18.5v-6Z"/></svg>',
    },
    github: {
      label: 'GitHub',
      url: 'https://github.com/notifications',
      color: '#24292F',
      unread: ['title', 'badge'],
      hosts: ['github.com'],
      keeps: trKey('Your repositories and notifications stay in your GitHub account.'),
      hint: trKey('sign in with your GitHub account (or with Google or Apple).'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>',
    },
    gitlab: {
      label: 'GitLab',
      url: 'https://gitlab.com/dashboard/todos',
      color: '#FC6D26',
      unread: ['title', 'badge'],
      // "Sign in with GitHub / Bitbucket" goes through those sites and back.
      hosts: ['gitlab.com', 'github.com', 'bitbucket.org'],
      keeps: trKey('Your projects and to-dos stay in your GitLab account.'),
      hint: trKey('sign in with your GitLab account (or with Google, GitHub or Bitbucket).'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 21.6 2.4 14.5a1.1 1.1 0 0 1-.4-1.2l1.5-4.7 2.6-7.4a.5.5 0 0 1 .9 0l2.5 7.4h5l2.5-7.4a.5.5 0 0 1 .9 0l2.6 7.4 1.5 4.7a1.1 1.1 0 0 1-.4 1.2Z"/></svg>',
    },
    behance: {
      label: 'Behance',
      url: 'https://www.behance.net/',
      color: '#1769FF',
      unread: ['title', 'badge'],
      // Behance signs in with an Adobe account.
      hosts: ['behance.net', 'adobe.com', 'adobelogin.com'],
      keeps: trKey('Your projects and messages stay in your Behance account.'),
      hint: trKey('sign in with your Adobe account (or with Google, Apple or Facebook).'),
      icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M2 6h5.2c2 0 3.3 1 3.3 2.7 0 1-.5 1.8-1.4 2.2 1.2.3 1.9 1.3 1.9 2.5 0 2-1.5 3.1-3.7 3.1H2V6Zm2.4 2v2.6h2.5c.8 0 1.3-.5 1.3-1.3S7.7 8 6.9 8H4.4Zm0 4.5v2.9h2.8c.9 0 1.5-.5 1.5-1.4s-.6-1.5-1.5-1.5H4.4Zm13.2-3.3c2.6 0 4.2 1.9 4 4.7h-5.9c.1 1.3.9 2 2 2 .8 0 1.4-.4 1.6-1h2.2c-.5 1.8-1.9 2.8-3.8 2.8-2.6 0-4.2-1.7-4.2-4.2s1.6-4.3 4.1-4.3Zm-1.8 3.3h3.6c-.1-1.1-.8-1.7-1.8-1.7s-1.7.6-1.8 1.7Zm-.6-6h5v1.3h-5V6.5Z"/></svg>',
    },
  };

  // Sign-in pages any service may use ("Continue with Google/Apple/Microsoft").
  // They open inside the app so the login lands in the right account.
  const SIGN_IN_HOSTS = [
    'accounts.google.com', 'appleid.apple.com',
    'login.microsoftonline.com', 'login.microsoft.com', 'login.live.com', 'account.live.com',
  ];

  // ---------- sharing ----------
  // Sites put "Share on WhatsApp / Telegram / Facebook / X / LinkedIn" buttons
  // and mail links on their pages. Instead of the browser, InboxHub asks which
  // of your accounts should send it.
  //
  // shareFromLink(url) reads such a link: { service, text, url, phone, chat,
  // to, subject, link } or null. `service` is the service it was meant for;
  // 'email' means any mail account.
  const enc = encodeURIComponent;
  const param = (u, name) => u.searchParams.get(name) || '';
  const joinText = (...parts) => parts.map((x) => (x || '').trim()).filter(Boolean).join('\n');
  const onHostOf = (host, h) => host === h || host.endsWith('.' + h);

  function shareFromLink(link, depth = 0) {
    let u;
    try {
      u = new URL(link);
    } catch {
      return null;
    }
    const host = u.hostname.toLowerCase();
    const path = u.pathname.replace(/\/+$/, '').toLowerCase();
    const is = (h) => onHostOf(host, h);
    const out = (service, fields) => ({ service, text: '', url: '', phone: '', chat: '', to: '', subject: '', link, ...fields });

    if (u.protocol === 'mailto:') {
      let to = u.pathname || '';
      try {
        to = decodeURIComponent(to);
      } catch {}
      to = to || param(u, 'to');
      return out('email', { to, subject: param(u, 'subject'), text: param(u, 'body') });
    }
    // WhatsApp: wa.me/<number>?text=, api.whatsapp.com/send?phone=&text=, whatsapp://send
    if (u.protocol === 'whatsapp:' && /^\/*send/.test(u.host + u.pathname)) {
      return out('whatsapp', { text: param(u, 'text'), phone: param(u, 'phone').replace(/\D/g, '') });
    }
    if (is('wa.me') && !/^\/(message|qr|c)\//.test(path + '/')) {
      return out('whatsapp', { text: param(u, 'text'), phone: path.slice(1).replace(/\D/g, '') });
    }
    if ((is('api.whatsapp.com') || is('web.whatsapp.com')) && path === '/send') {
      return out('whatsapp', { text: param(u, 'text'), phone: param(u, 'phone').replace(/\D/g, '') });
    }
    // Telegram: t.me/share/url?url=&text=, tg://msg_url
    if ((is('t.me') || is('telegram.me')) && (path === '/share/url' || path === '/share')) {
      return out('telegram', { url: param(u, 'url'), text: param(u, 'text') });
    }
    if (u.protocol === 'tg:' && /^\/*msg_url/.test(u.host + u.pathname)) {
      return out('telegram', { url: param(u, 'url'), text: param(u, 'text') });
    }
    // Messenger: m.me/<name> opens a chat; the send dialog and fb-messenger://share carry a link.
    if (is('m.me') && path.length > 1 && !path.startsWith('/j/')) {
      return out('messenger', { chat: u.pathname.slice(1).split('/')[0] });
    }
    if (u.protocol === 'fb-messenger:' && /share/.test(u.host + u.pathname)) {
      return out('messenger', { url: param(u, 'link') });
    }
    if (is('facebook.com') && path === '/dialog/send') return out('messenger', { url: param(u, 'link') });
    // Facebook
    if (is('facebook.com') && (path === '/sharer/sharer.php' || path === '/sharer.php' || path === '/share.php')) {
      return out('facebook', { url: param(u, 'u'), text: param(u, 'quote') });
    }
    if (is('facebook.com') && path === '/dialog/share') return out('facebook', { url: param(u, 'href'), text: param(u, 'quote') });
    // X
    if ((is('x.com') || is('twitter.com')) && (path === '/intent/tweet' || path === '/intent/post' || path === '/share')) {
      return out('x', { text: param(u, 'text'), url: param(u, 'url') });
    }
    // LinkedIn
    if (is('linkedin.com') && (path === '/sharing/share-offsite' || path === '/sharearticle')) {
      return out('linkedin', { url: param(u, 'url'), text: param(u, 'title') });
    }
    // Many sites send outside links through their own redirect page first:
    // pinterest.com/offsite/?url=…, l.facebook.com/l.php?u=…, google.com/url?q=…
    // A share link inside one counts as that share link.
    if (/^https?:$/.test(u.protocol) && depth < 2) {
      for (const [, value] of u.searchParams) {
        if (!/^(https?|whatsapp|tg|mailto|fb-messenger):/i.test(value)) continue;
        const inner = shareFromLink(value, depth + 1);
        if (inner) return inner;
      }
    }
    return null;
  }

  // The message text, with the link after it unless the text has it already.
  const shareText = (share) =>
    share.url && !share.text.includes(share.url) ? joinText(share.text, share.url) : share.text.trim();

  // How a service opens a message ready to send. Returns an address for the
  // account's page, or '' when the service has no such address: then the text
  // is copied and the account opened, ready to paste.
  // `origin` is where the account's page is now (Outlook work vs personal).
  const SHARE_TO = {
    whatsapp: (s) => `https://web.whatsapp.com/send?${s.phone ? `phone=${s.phone}&` : ''}text=${enc(shareText(s))}`,
    telegram: (s) => {
      const tg = `tg://msg_url?url=${enc(s.url || s.text)}${s.url && s.text ? `&text=${enc(s.text)}` : ''}`;
      return `https://web.telegram.org/a/#?tgaddr=${enc(tg)}`;
    },
    messenger: (s) => (s.chat ? `https://www.messenger.com/t/${enc(s.chat)}` : ''),
    facebook: (s) => (s.url ? `https://www.facebook.com/sharer/sharer.php?u=${enc(s.url)}` : ''),
    x: (s) => `https://x.com/intent/post?text=${enc(shareText(s))}`,
    linkedin: (s) => (s.url ? `https://www.linkedin.com/sharing/share-offsite/?url=${enc(s.url)}` : ''),
    gmail: (s) =>
      `https://mail.google.com/mail/?view=cm&fs=1&to=${enc(s.to)}&su=${enc(s.subject)}&body=${enc(shareText(s))}`,
    outlook: (s, origin) => {
      const base = /^https:\/\/outlook\.(office|office365|live)\.com$/.test(origin || '') ? origin : 'https://outlook.office.com';
      return `${base}/mail/deeplink/compose?to=${enc(s.to)}&subject=${enc(s.subject)}&body=${enc(shareText(s))}`;
    },
  };

  // Which services a share suits best (listed first in the picker).
  const shareServices = (share) => (share.service === 'email' ? ['gmail', 'outlook'] : [share.service]);

  const SHARE = { shareFromLink, shareText, SHARE_TO, shareServices };

  const api = { SERVICES, SIGN_IN_HOSTS, SHARE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(window, api);
})();
