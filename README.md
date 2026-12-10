# Margin

Margin is an advanced notes app: pages you write like in Notion, and notebooks where AI answers only
from the sources you give it, like Google NotebookLM. It grew out of the TaskFlow task manager, so tasks,
voice input and the secure account system are all still here.

Same stack as before: Angular 20 (standalone components, signals), Vercel Functions in `api/`,
Upstash Redis for storage and Groq for Whisper voice input and the language model.

## ✨ Features

### 📝 Pages (the Notion side)
- **Block editor**: text, three heading sizes, bulleted and numbered lists, to dos, quotes, callouts, code and dividers
- **Slash menu**: type `/` on an empty line to insert any block or run an AI action
- **Markdown shortcuts**: `#`, `##`, `###`, `-`, `1.`, `[]`, `>`, `!` (callout), ` ``` ` and `---`
- **Keyboard first**: Enter splits, Backspace merges, Tab and Shift+Tab nest lists, arrow keys move between blocks,
  Ctrl+Shift+Up or Down moves a block, Ctrl+Enter ticks a to do, Shift+Enter adds a line break
- **Drag handles** to reorder blocks, and a block menu to turn a block into another type, duplicate or delete it
- **Nested pages** in a sidebar tree: drag a page onto another to nest it, favorites, breadcrumbs, pages inside pages
- **Templates**: meeting notes, daily journal, project brief, reading notes, lecture notes
- **Paste Markdown** and it becomes real blocks; **export** any page as a Markdown file or copy it
- **Trash** with restore, **full width** pages, page icons, word count
- **Command palette**: Ctrl+K (Cmd+K on a Mac) searches every page and runs actions
- **Ask AI on a page**: summarise, continue writing, improve writing, find action items, explain, outline, or ask anything
- **Dictation** into any page with the existing Whisper voice input

### 📚 Notebooks (the NotebookLM side)
- **Sources**: paste text, upload text, Markdown, CSV, JSON or HTML files, or add your own pages (they stay live)
- **Grounded chat**: answers use only the ticked sources and cite them with numbered chips; click a chip to read
  the passage and open it highlighted inside the source
- **Studio**: one click summary, study guide with quiz, FAQ, briefing doc, timeline, flashcards you can flip,
  and an audio overview script read aloud by your device in two voices
- **Save to page**: keep any answer or studio result as a normal page
- Retrieval runs on the server (BM25 ranking over source passages), so only the most relevant passages are sent to the model

### ✅ Tasks (from TaskFlow)
Everything below still works, now under **Tasks** in the sidebar.

### 🔐 Authentication System
- **User Registration**: Create new accounts with email, username, and password
- **User Login**: Secure authentication with remember me functionality
- **User Profiles**: Manage personal information and preferences
- **Route Protection**: Protected routes for authenticated users only
- **Session Management**: Automatic login state persistence

### 📋 Task Management
- **CRUD Operations**: Create, read, edit (pre-filled dialog), and delete tasks, with **Undo**
- **Checklists**: Up to 20 sub-items per task, with a live progress bar on each card
- **Pin, duplicate, cycle status**: Click a status chip to go pending → in progress → completed
- **Bulk actions**: Clear all completed tasks (undoable)
- **Import / export**: Back up your tasks to JSON and restore them (validated, max 2 MB)
- **Voice input (speech-to-text)**: Tap the mic next to the title, description, notes or checklist to dictate.
  Accurate mode records a clip and transcribes it with Whisper (like Handy); live mode shows words as you speak.
  Pick your language (English India, Tamil, Hindi, Telugu, Malayalam, Kannada…) in Profile. On the dashboard, **"Speak a task"** turns a sentence like
  *"pay rent on Friday, urgent, for finance"* into a pre-filled task (title, due date, priority, category)
  for you to confirm. Works in Chrome and Edge.
- **Reminders**: In-app reminders when a reminder time passes, plus optional browser notifications
- **Task Organization**: Categorize tasks with custom categories and tags
- **Priority Levels**: Set high, medium, or low priority for tasks
- **Status Tracking**: Track task progress (pending, in-progress, completed)
- **Due Dates**: Set deadlines and reminders for tasks
- **Time Tracking**: Estimate and track actual time spent on tasks

### 🎯 Smart Filtering & Views
- **Multiple Views**: All tasks, today, this week, or overdue
- **Advanced Filters**: Filter by priority, status, and category
- **Search Functionality**: Search across titles, descriptions, tags, notes, and checklist items
- **Sorting**: Smart (priority + due date), due date, priority, newest, or title; pinned tasks stay on top
- **Keyboard shortcuts**: `N` new task, `/` search, `1`–`4` views, `Ctrl+Enter` save, `Esc` close, `?` help
- **Real-time Updates**: Reactive UI with Angular Signals

### 📊 Analytics & Insights
- **Task Statistics**: Overview of task counts and completion rates
- **Progress Tracking**: Visual progress indicators and status overview
- **Performance Metrics**: Track productivity and task completion trends

### 🎨 Design

Built with tasteskill's dealt system ("Soot and lime" palette, Mona Sans + Geist Mono, soft 8/12/20 radius)
plus the minimalist-ui rules for workspace tools: warm monochrome, 1px hairlines, almost no shadows, one accent.
Dark and light themes (follows the system by default, switch it from the account menu or Ctrl+K).
All notes styles live in `src/notes.css`.

### 🎨 Modern UI/UX
- **Responsive Design**: Works seamlessly on desktop, tablet, and mobile
- **Glassmorphism Design**: Beautiful, modern interface with backdrop blur effects
- **Dark Theme**: Eye-friendly dark color scheme
- **Animations**: Staggered card entrances, animated leave on delete, spring-in dialogs, count-up
  statistics, a completion "burst", sliding toasts with countdown bars, a shake on invalid forms,
  an animated password-strength meter, and route cross-fades (View Transitions API). All of it is
  turned off when the OS asks for reduced motion.
- **Accessibility**: Skip link, focus-visible rings, ARIA live regions for toasts, labelled dialogs

## 🚀 Getting Started

### Prerequisites
- Node.js (v18 or higher)
- npm or yarn package manager

### Installation

1. **Clone the repository**
   ```bash
   git clone <repository-url>
   cd TaskManagement
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Start the development server**
   ```bash
   npm start
   ```

4. **Open your browser**
   Navigate to `http://localhost:4200`

### Build for Production

```bash
npm run build
```

## 🏗️ Project Structure

```
src/
├── app/
│   ├── components/
│   │   ├── auth/                 # Authentication components
│   │   │   ├── login.component.ts
│   │   │   ├── register.component.ts
│   │   │   └── ...
│   │   ├── dashboard/            # Main dashboard
│   │   ├── profile/              # User profile management
│   │   ├── task-card/            # Individual task display
│   │   ├── task-form/            # Task creation/editing
│   │   ├── task-filters/         # Task filtering controls
│   │   └── task-stats/           # Task statistics display
│   ├── models/                   # TypeScript interfaces
│   │   ├── task.model.ts         # Task-related interfaces
│   │   └── user.model.ts         # User and auth interfaces
│   ├── services/                 # Business logic services
│   │   ├── auth.service.ts       # Authentication logic
│   │   ├── task.service.ts       # Task management logic
│   │   └── utils.service.ts      # Utility functions
│   ├── guards/                   # Route protection
│   │   └── auth.guard.ts         # Authentication guard
│   ├── app.routes.ts             # Application routing
│   ├── app.config.ts             # App configuration
│   └── app.ts                    # Root component
└── main.ts                       # Application entry point
```

## 🔧 Technical Details

### Frontend Framework
- **Angular 20**: Latest version with standalone components
- **TypeScript**: Strong typing for better development experience
- **Angular Signals**: Modern reactive state management
- **Standalone Components**: No NgModules required

### State Management
- **Angular Signals**: Reactive state management with `signal()`, `computed()`, and `effect()`
- **Service-based Architecture**: Centralized business logic in injectable services
- **Local Storage**: Persistent data storage for tasks and user preferences

### Styling & UI
- **CSS3**: Modern CSS features including Grid, Flexbox, and CSS Variables
- **Responsive Design**: Mobile-first approach with CSS Grid and Flexbox
- **Custom Components**: Reusable UI components with consistent styling
- **Animations**: CSS transitions and keyframe animations

### Authentication
- **Session tokens**: 256-bit random tokens; only their SHA-256 hash is stored with the account
- **Route Guards**: Protected routes for authenticated users
- **User Sessions**: Automatic login state restoration
- **Profile Management**: User preferences and settings

## 🧪 Testing

### Unit Tests
```bash
npm test
```


## 🌐 Browser Support

- Chrome (latest)
- Firefox (latest)
- Safari (latest)
- Edge (latest)

## 📱 Responsive Design

The application is fully responsive and optimized for:
- **Desktop**: 1200px and above
- **Tablet**: 768px to 1199px
- **Mobile**: 320px to 767px

## 🔒 Security Features

See **[SECURITY.md](SECURITY.md)** for the full threat model. In short:

- **PBKDF2-SHA256 password hashing** (210k iterations, per-user salt). Older base64 records are upgraded on login.
- **Random session tokens** with expiry, a 30-minute idle timeout, sign-out across tabs, and token rotation when the password changes
- **Brute-force lockout** with exponential back-off and no account enumeration
- **Strong password policy** with a common-password blocklist and live strength meter
- **Strict CSP + Trusted Types**, HSTS, anti-clickjacking, and other headers for Cloudflare Pages (`public/_headers`)
- **Untrusted-data hygiene**: every stored or imported task is re-validated; prototype-pollution and Unicode-spoofing guards
- **Change password** and **delete account** in the profile page

## ▲ Deploying to Vercel

Accounts and tasks are stored on the server, so the same login works on your phone and laptop.
Before the first deploy of this version, in the Vercel dashboard for the project:

1. **Storage → Connect Database → Upstash for Redis** (free tier) → connect it to this project.
   This adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` automatically.
2. For AI answers and accurate voice input: create a free API key at console.groq.com and add it under
   **Settings → Environment Variables** as `GROQ_API_KEY`. The same key powers Whisper voice input and
   the notes AI (model `llama-3.3-70b-versatile`, change it with `GROQ_CHAT_MODEL`). Without a key,
   notebook chat still works in "passages mode" (it shows the best matching passages with citations),
   page writing help is switched off, and voice input falls back to the browser's live recognition.
3. Redeploy (or push to `main`).

`vercel.json` sets the build command, the output folder (`dist/taskmanagement/browser`), sends
every non-`/api` path to the app, and applies the security headers.

## ☁️ Deploying to Cloudflare Pages

1. Build command: `npm run build`, output directory: `dist/taskmanagement/browser`
2. `public/_headers` (security headers) and `public/_redirects` (SPA fallback) are copied into the
   build automatically.

## 🚀 Performance Features

- **Lazy Loading**: Components loaded on demand
- **Signal-based Updates**: Efficient reactive updates
- **Optimized Bundles**: Tree-shaking and code splitting
- **Caching**: Local storage for improved performance

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🙏 Acknowledgments

- Angular team for the amazing framework
- Modern CSS techniques and design patterns
- Open source community for inspiration and tools

## 📞 Support

For support and questions:
- Create an issue in the repository
- Check the documentation
- Review the code examples

---

## 🔌 API

| Endpoint | What it does |
| --- | --- |
| `GET/PUT /api/notes` | All pages and notebooks, with a revision number so two devices never overwrite each other |
| `GET/POST/DELETE /api/sources` | Notebook source text, stored one key per source |
| `GET/POST /api/ai` | Grounded chat, studio items and page writing help through Groq |
| `/api/tasks`, `/api/auth/*`, `/api/transcribe` | Unchanged from TaskFlow |

Every write is re validated on the server (ids, block types, sizes, control characters), uses the same CSRF
header check as before, and is rate limited per user. AI answers render through Angular templates only,
never `innerHTML`, so model output can not inject markup. Deleting an account also deletes its notes and sources.

**Built with Angular 20 and modern web technologies**
