# Task Management Tool

A comprehensive task management application built with Angular 20, featuring user authentication, task organization, and a modern, responsive UI.

## ✨ Features

### 🔐 Authentication System
- **User Registration**: Create new accounts with email, username, and password
- **User Login**: Secure authentication with remember me functionality
- **User Profiles**: Manage personal information and preferences
- **Route Protection**: Protected routes for authenticated users only
- **Session Management**: Automatic login state persistence

### 📋 Task Management
- **CRUD Operations**: Create, read, update, and delete tasks
- **Task Organization**: Categorize tasks with custom categories and tags
- **Priority Levels**: Set high, medium, or low priority for tasks
- **Status Tracking**: Track task progress (pending, in-progress, completed)
- **Due Dates**: Set deadlines and reminders for tasks
- **Time Tracking**: Estimate and track actual time spent on tasks

### 🎯 Smart Filtering & Views
- **Multiple Views**: All tasks, today, this week, or overdue
- **Advanced Filters**: Filter by priority, status, and category
- **Search Functionality**: Search across task titles, descriptions, and tags
- **Real-time Updates**: Reactive UI with Angular Signals

### 📊 Analytics & Insights
- **Task Statistics**: Overview of task counts and completion rates
- **Progress Tracking**: Visual progress indicators and status overview
- **Performance Metrics**: Track productivity and task completion trends

### 🎨 Modern UI/UX
- **Responsive Design**: Works seamlessly on desktop, tablet, and mobile
- **Glassmorphism Design**: Beautiful, modern interface with backdrop blur effects
- **Dark Theme**: Eye-friendly dark color scheme
- **Smooth Animations**: Engaging user interactions and transitions
- **Accessibility**: Keyboard navigation and screen reader support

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
- **JWT-like Tokens**: Secure authentication with localStorage persistence
- **Route Guards**: Protected routes for authenticated users
- **User Sessions**: Automatic login state restoration
- **Profile Management**: User preferences and settings

## 🧪 Testing

### Unit Tests
```bash
npm test
```

### E2E Tests
```bash
npm run e2e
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

- **Input Validation**: Client-side and server-side validation
- **XSS Protection**: Sanitized user inputs
- **Route Protection**: Guarded routes for authenticated users
- **Secure Storage**: Encrypted sensitive data storage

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

**Built with ❤️ using Angular 20 and modern web technologies**
