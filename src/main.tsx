import { runBench } from './app/bench'
import { createRoot } from 'react-dom/client'
import './index.css'
import { lab } from './app/lab'
import { setUI, ui } from './app/store'
import { App } from './ui/App'
createRoot(document.getElementById('root')!).render(<App />)
// 供自动化测试与控制台调试使用
Object.assign(window, { lab, ui, setUI, runBench })
