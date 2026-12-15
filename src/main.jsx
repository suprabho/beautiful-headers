import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import App from './App.jsx'
import SavedScenesPage from './components/SavedScenesPage.jsx'
import DashboardPage from './components/DashboardPage.jsx'
import SceneViewPage from './components/SceneViewPage.jsx'
import SceneEmbedPage from './components/SceneEmbedPage.jsx'
import AboutPage from './components/AboutPage.jsx'
import { SHARE_PATHS } from './sharePaths.js'
import { Analytics } from '@vercel/analytics/react'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<App />} />
        <Route path="/scenes" element={<SavedScenesPage />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/scenes/:slug" element={<SceneViewPage />} />
        <Route path="/embed/:slug" element={<SceneEmbedPage />} />
        <Route path="/about" element={<AboutPage />} />
        {Object.keys(SHARE_PATHS).map((path) => (
          <Route key={path} path={`/${path}`} element={<App />} />
        ))}
      </Routes>
    </BrowserRouter>
    <Analytics />
  </React.StrictMode>,
)
