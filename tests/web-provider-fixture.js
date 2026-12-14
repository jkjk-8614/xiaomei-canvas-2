import * as react from 'react'
import * as dom from 'react-dom/client'
import {SettingsView} from '../src/views/SettingsView.tsx'
import {api} from '../src/api.ts'
import '../src/theme.css'
import '../src/App.css'
import '../src/index.css'
window.fixture={api,react,dom,SettingsView}
